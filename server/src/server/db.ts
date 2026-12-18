/**
 * In-memory working copy of the database.
 *
 * - The Node API server installs a PostgreSQL writer with `setPersistence()` and loads the
 *   last saved state with `hydrateDb()` at startup (see server/database.ts).
 * - Without a writer (unit tests) tests can seed via `hydrateDb(...)` or start clean via `createEmptyDatabase()`.
 */
import type { Database } from '../domain/types';
import { createEmptyDatabase } from './seed';

let db: Database | null = null;
let persist: ((next: Database) => void | Promise<void>) | null = null;
let writeQueue: Promise<void> = Promise.resolve();

export function setPersistence(fn: ((next: Database) => void | Promise<void>) | null) {
  persist = fn;
}

export function hydrateDb(next: Database) {
  db = next;
}

export function getDb(): Database {
  if (!db) db = createEmptyDatabase();
  return db;
}

export async function save() {
  const current = getDb();
  if (persist) {
    const snapshot = structuredClone(current);
    const job = writeQueue.then(() => persist!(snapshot));
    writeQueue = job.then(() => undefined, () => undefined);
    await job;
  }
}

export function resetDb(next?: Database) {
  db = next ?? createEmptyDatabase();
}
