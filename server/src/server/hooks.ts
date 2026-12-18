/**
 * Optional server hooks for Firebase Auth provisioning/reset and FCM push delivery.
 * Registered by server/firebase.ts at startup; left as no-ops during isolated unit tests.
 */
import type { ID, User } from '../domain/types';

export interface PushPayload {
  userIds: ID[];
  title: string;
  body: string;
  data?: Record<string, string>;
}

export interface FirebaseHooks {
  syncUser: (user: User, initialPassword?: string) => Promise<void>;
  resetPassword: (user: User, temporaryPassword: string) => Promise<void>;
  setDisabled: (user: User, disabled: boolean) => Promise<void>;
  push: (msg: PushPayload) => void;
}

let hooks: FirebaseHooks = {
  syncUser: async () => undefined,
  resetPassword: async () => undefined,
  setDisabled: async () => undefined,
  push: () => undefined,
};

export function setFirebaseHooks(next: FirebaseHooks) {
  hooks = next;
}

export const firebaseHooks = {
  syncUser: (user: User, initialPassword?: string) => hooks.syncUser(user, initialPassword),
  resetPassword: (user: User, temporaryPassword: string) => hooks.resetPassword(user, temporaryPassword),
  setDisabled: (user: User, disabled: boolean) => hooks.setDisabled(user, disabled),
  push: (msg: PushPayload) => hooks.push(msg),
};
