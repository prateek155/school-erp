/**
 * Session tokens.
 *
 * A sign-in returns a random bearer token once. Only a SHA-256 hash of it is kept in the
 * database, so a leaked database dump cannot be used to sign in. Sessions also expire:
 * they have a fixed lifetime and an idle timeout, whichever comes first.
 */
import { createHash, randomBytes } from 'node:crypto';
import type { Database, ID } from '../domain/types';

const positive = (value: string | undefined, fallback: number) => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

/** Longest a session may live, even if it is used constantly. */
export const SESSION_TTL_MS = positive(process.env.SESSION_TTL_HOURS, 12) * 60 * 60 * 1000;
/** A session that has not been used for this long ends. */
export const SESSION_IDLE_MS = positive(process.env.SESSION_IDLE_MINUTES, 120) * 60 * 1000;
/**
 * Heartbeats do not need to hit PostgreSQL on every request. The in-memory timestamp is
 * refreshed at most once per interval (and never less often than half the idle timeout).
 */
export const SESSION_TOUCH_INTERVAL_MS = Math.min(
  positive(process.env.SESSION_TOUCH_SECONDS, 60) * 1000,
  Math.max(1000, SESSION_IDLE_MS / 2),
);

/** The value stored in the database for a token: a one-way hash, not the token. */
export const sessionKey = (token: string) => createHash('sha256').update(token).digest('hex');

/** 256 bits of randomness, safe to hand to the browser as a bearer token. */
export const newSessionToken = () => randomBytes(32).toString('base64url');

/** Starts a session for a user and returns the raw token, which is never stored. */
export function openSession(db: Database, userId: ID): string {
  const token = newSessionToken();
  const now = new Date().toISOString();
  db.sessions[sessionKey(token)] = { userId, createdAt: now, lastSeenAt: now };
  return token;
}

/**
 * Resolves a raw token to a user, enforcing the lifetime and idle limits. Returns
 * undefined when the token is unknown, expired or idle for too long, and removes the
 * dead session so the store stays tidy.
 */
export function sessionUserId(db: Database, token: string | null | undefined): ID | undefined {
  if (!token) return undefined;
  const key = sessionKey(token);
  const session = db.sessions[key];
  if (!session) return undefined;
  const now = Date.now();
  const created = Date.parse(session.createdAt);
  const seen = Date.parse(session.lastSeenAt);
  if (!Number.isFinite(created) || !Number.isFinite(seen) || now - created > SESSION_TTL_MS || now - seen > SESSION_IDLE_MS) {
    delete db.sessions[key];
    return undefined;
  }
  if (now - seen >= SESSION_TOUCH_INTERVAL_MS) session.lastSeenAt = new Date(now).toISOString();
  return session.userId;
}

/** Ends one session by its raw token. */
export function closeSession(db: Database, token: string | null | undefined) {
  if (token) delete db.sessions[sessionKey(token)];
}

/** Ends every session for a user, optionally keeping the one making the change open. */
export function closeUserSessions(db: Database, userId: ID, keep?: string | null) {
  const keepKey = keep ? sessionKey(keep) : null;
  for (const [key, session] of Object.entries(db.sessions)) {
    if (session.userId === userId && key !== keepKey) delete db.sessions[key];
  }
}
