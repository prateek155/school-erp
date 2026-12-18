/**
 * Firebase Admin integration for:
 * 1. Verifying Firebase Auth ID tokens sent by Flutter (Web & Android) clients.
 * 2. Provisioning, updating, disabling, and resetting passwords for Firebase Auth users.
 * 3. Sending Firebase Cloud Messaging (FCM) push notifications across Web & Android.
 */
import { applicationDefault, cert, getApps, initializeApp, type App } from 'firebase-admin/app';
import { getAuth, type Auth } from 'firebase-admin/auth';
import { getMessaging, type Messaging } from 'firebase-admin/messaging';
import { existsSync, readFileSync } from 'node:fs';
import type { ID, User } from './src/domain/types';
import { getDb, save } from './src/server/db';
import { setFirebaseVerifier, type VerifiedFirebaseUser } from './src/server/authz';
import { setFirebaseHooks } from './src/server/hooks';

let app: App | null = null;
let initialized = false;

export function initFirebaseAdmin(): boolean {
  if (initialized) return app !== null;
  initialized = true;

  if (getApps().length > 0) {
    app = getApps()[0];
    wireHooks();
    return true;
  }

  try {
    const rawJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
    const credsPath = process.env.GOOGLE_APPLICATION_CREDENTIALS?.trim();
    const projectId = process.env.FIREBASE_PROJECT_ID?.trim();

    if (rawJson) {
      const parsed = JSON.parse(rawJson) as Record<string, unknown>;
      app = initializeApp({
        credential: cert(parsed as Parameters<typeof cert>[0]),
        projectId: (parsed.project_id as string | undefined) || projectId,
      });
    } else if (credsPath && existsSync(credsPath)) {
      const parsed = JSON.parse(readFileSync(credsPath, 'utf8')) as Record<string, unknown>;
      app = initializeApp({
        credential: cert(parsed as Parameters<typeof cert>[0]),
        projectId: (parsed.project_id as string | undefined) || projectId,
      });
    } else if (process.env.FIREBASE_AUTH_EMULATOR_HOST || projectId) {
      app = initializeApp({
        credential: applicationDefault(),
        projectId,
      });
    } else {
      console.log('[firebase] credentials not configured (set FIREBASE_SERVICE_ACCOUNT_JSON or GOOGLE_APPLICATION_CREDENTIALS for Firebase Auth & FCM)');
      return false;
    }

    wireHooks();
    console.log(`[firebase] admin ready (project: ${app.options.projectId ?? 'default'})`);
    return true;
  } catch (e) {
    console.warn('[firebase] initialization skipped:', e instanceof Error ? e.message : e);
    app = null;
    return false;
  }
}

function authClient(): Auth | null {
  return app ? getAuth(app) : null;
}

function messagingClient(): Messaging | null {
  return app ? getMessaging(app) : null;
}

export function isFirebaseReady(): boolean {
  return app !== null;
}

function wireHooks() {
  setFirebaseVerifier(async (idToken: string): Promise<VerifiedFirebaseUser | null> => {
    const auth = authClient();
    if (!auth) return null;
    try {
      const decoded = await auth.verifyIdToken(idToken, true);
      return {
        uid: decoded.uid,
        email: decoded.email ?? '',
        emailVerified: !!decoded.email_verified,
      };
    } catch {
      return null;
    }
  });
  setFirebaseHooks({
    syncUser: syncFirebaseUser,
    resetPassword: resetFirebaseUserPassword,
    setDisabled: setFirebaseUserDisabled,
    push: dispatchFcm,
  });
}

export async function syncFirebaseUser(user: User, initialPassword?: string): Promise<void> {
  const auth = authClient();
  if (!auth || !user.email) return;
  try {
    let fbUser = user.firebaseUid
      ? await auth.getUser(user.firebaseUid).catch(() => null)
      : await auth.getUserByEmail(user.email).catch(() => null);

    if (!fbUser) {
      fbUser = await auth.createUser({
        email: user.email,
        displayName: user.name,
        disabled: !user.active,
        ...(initialPassword ? { password: initialPassword } : {}),
      });
    } else {
      await auth.updateUser(fbUser.uid, {
        email: user.email,
        displayName: user.name,
        disabled: !user.active,
      });
    }
    user.firebaseUid = fbUser.uid;
    await auth.setCustomUserClaims(fbUser.uid, {
      role: user.role,
      schoolId: user.schoolId,
      userId: user.id,
      loginId: user.loginId,
    });
  } catch (e) {
    console.warn(`[firebase] syncFirebaseUser(${user.loginId}) failed:`, e instanceof Error ? e.message : e);
  }
}

export async function resetFirebaseUserPassword(user: User, temporaryPassword: string): Promise<void> {
  const auth = authClient();
  if (!auth || !user.email) return;
  try {
    const fbUser = user.firebaseUid
      ? await auth.getUser(user.firebaseUid).catch(() => null)
      : await auth.getUserByEmail(user.email).catch(() => null);
    if (!fbUser) {
      await syncFirebaseUser(user, temporaryPassword);
      return;
    }
    user.firebaseUid = fbUser.uid;
    await auth.updateUser(fbUser.uid, { password: temporaryPassword, disabled: !user.active });
    await auth.revokeRefreshTokens(fbUser.uid);
  } catch (e) {
    console.warn(`[firebase] resetFirebaseUserPassword(${user.loginId}) failed:`, e instanceof Error ? e.message : e);
  }
}

export async function setFirebaseUserDisabled(user: User, disabled: boolean): Promise<void> {
  const auth = authClient();
  if (!auth || !user.email) return;
  try {
    const fbUser = user.firebaseUid
      ? await auth.getUser(user.firebaseUid).catch(() => null)
      : await auth.getUserByEmail(user.email).catch(() => null);
    if (!fbUser) return;
    user.firebaseUid = fbUser.uid;
    await auth.updateUser(fbUser.uid, { disabled });
    if (disabled) await auth.revokeRefreshTokens(fbUser.uid);
  } catch (e) {
    console.warn(`[firebase] setFirebaseUserDisabled(${user.loginId}) failed:`, e instanceof Error ? e.message : e);
  }
}

export interface PushMessage {
  userIds: ID[];
  title: string;
  body: string;
  data?: Record<string, string>;
}

export function dispatchFcm(msg: PushMessage): void {
  const messaging = messagingClient();
  if (!messaging || !msg.userIds.length) return;

  const db = getDb();
  const targets = new Set(msg.userIds);
  const tokens = db.fcmTokens
    .filter((t) => targets.has(t.userId) && t.token)
    .map((t) => t.token);
  const unique = [...new Set(tokens)];
  if (!unique.length) return;

  const payloadData = Object.fromEntries(
    Object.entries(msg.data ?? {}).map(([k, v]) => [k, String(v)]),
  );

  void (async () => {
    const badTokens: string[] = [];
    for (let i = 0; i < unique.length; i += 500) {
      const chunk = unique.slice(i, i + 500);
      try {
        const res = await messaging.sendEachForMulticast({
          tokens: chunk,
          notification: { title: msg.title, body: msg.body },
          data: payloadData,
          android: {
            priority: 'high',
            notification: { channelId: 'kaksha_erp_alerts' },
          },
          webpush: {
            notification: { title: msg.title, body: msg.body },
          },
        });
        res.responses.forEach((r, idx) => {
          const code = r.error?.code;
          if (code === 'messaging/registration-token-not-registered' || code === 'messaging/invalid-registration-token') {
            badTokens.push(chunk[idx]);
          }
        });
      } catch (e) {
        console.warn('[fcm] sendEachForMulticast failed:', e instanceof Error ? e.message : e);
      }
    }
    if (badTokens.length) {
      const drop = new Set(badTokens);
      const current = getDb();
      current.fcmTokens = current.fcmTokens.filter((t) => !drop.has(t.token));
      await save().catch(() => undefined);
    }
  })();
}
