/**
 * In-memory working copy of the database.
 *
 * - The Node API server installs a PostgreSQL writer with `setPersistence()` and loads the
 *   last saved state with `hydrateDb()` at startup (see server/database.ts).
 * - Mutating service functions run inside `run()`/`runChanged()` (util.ts), which mutate
 *   this working copy and then call `save()`. `save()` captures only the rows/sessions that
 *   actually changed via the change tracker and persists them with row-level SQL.
 * - Without a writer (unit tests) tests can seed via `hydrateDb(...)` / `resetDb(...)` or
 *   start clean via `createEmptyDatabase()`.
 */
import type { Database } from '../domain/types';
import { createEmptyDatabase } from './seed';
import {
  createChangeTracker,
  hasDatabaseChanges,
  unwrapValue,
  type ChangeTracker,
  type DatabaseChanges,
} from './changeTracker';
import { AsyncRWLock, PersistenceQueue } from './locks';

/** The lock that keeps reads consistent while mutations are in progress. */
export const dbLock = new AsyncRWLock();

let tracker: ChangeTracker | null = null;
let persist: ((changes: DatabaseChanges) => void | Promise<void>) | null = null;
let persistenceQueue: PersistenceQueue | null = null;
let dbEpoch = 0;

function ensureTracker(): ChangeTracker {
  if (!tracker) tracker = createChangeTracker(createEmptyDatabase());
  return tracker;
}

function ensureQueue(): PersistenceQueue {
  if (!persistenceQueue) {
    persistenceQueue = new PersistenceQueue(async (changes) => {
      if (persist) await persist(changes);
    });
  }
  return persistenceQueue;
}

export function setPersistence(fn: ((changes: DatabaseChanges) => void | Promise<void>) | null) {
  persist = fn;
  if (!fn) persistenceQueue = null;
}

export function hydrateDb(next: Database) {
  const raw = unwrapValue(next);
  tracker = createChangeTracker(raw);
  dbEpoch += 1;
  persistenceQueue?.reset();
}

export function getDb(): Database {
  return ensureTracker().proxy;
}

/**
 * Captures the accumulated row-level changes synchronously (call inside the write lock) and
 * persists them asynchronously. No-op batches are skipped. Failures are kept in the
 * persistence queue and merged into the next batch so newer changes win.
 */
export function save(): Promise<void> {
  const current = ensureTracker();
  const changes = current.takeChanges();
  if (!hasDatabaseChanges(changes)) return Promise.resolve();
  if (!persist) return Promise.resolve();
  return ensureQueue().enqueue(changes);
}

/** Waits for any queued/in-flight database persistence batches to finish before shutdown. */
export async function flushPersistence(): Promise<void> {
  await save().catch(() => undefined);
  await persistenceQueue?.flush();
}

/** Monotonic in-memory data revision, used to invalidate request-scoped lookups. */
export function getDbRevision(): number {
  return ensureTracker().revision;
}

/** Changes every time the working copy is replaced (hydrate/reset), unlike per-tracker revisions. */
export function getDbEpoch(): number {
  return dbEpoch;
}

/** Number of tracked, not-yet-captured mutations (used by tests and diagnostics). */
export function pendingChangeCount(): number {
  return tracker?.pendingCount() ?? 0;
}

/** Raw (untracked) database object. Intended for read-only diagnostics/tests. */
export function getRawDb(): Database {
  return ensureTracker().raw;
}

export function resetDb(next?: Database) {
  const raw = next ? unwrapValue(next) : createEmptyDatabase();
  tracker = createChangeTracker(raw);
  dbEpoch += 1;
  persistenceQueue?.reset();
}
