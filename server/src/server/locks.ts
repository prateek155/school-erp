/**
 * Small concurrency primitives shared by the service layer and persistence.
 */
import type { DatabaseChanges, RowUpsert } from './changeTracker';
import { COLLECTION_KEYS } from './changeTracker';

/**
 * Fair async reader/writer lock. Multiple readers can hold the lock concurrently; a writer
 * waits for current readers to finish and blocks later readers until it has run.
 */
export class AsyncRWLock {
  private readers = 0;
  private writer = false;
  private queue: Array<{ kind: 'read' | 'write'; grant: () => void }> = [];

  private drain(): void {
    while (this.queue.length) {
      const next = this.queue[0];
      if (next.kind === 'read' && !this.writer) {
        this.queue.shift();
        this.readers += 1;
        next.grant();
        continue;
      }
      if (next.kind === 'write' && !this.writer && this.readers === 0) {
        this.queue.shift();
        this.writer = true;
        next.grant();
        break;
      }
      break;
    }
  }

  async acquireRead(): Promise<() => void> {
    if (!this.writer && this.queue.length === 0) {
      this.readers += 1;
      return () => this.releaseRead();
    }
    return new Promise((resolve) => {
      this.queue.push({
        kind: 'read',
        grant: () => resolve(() => this.releaseRead()),
      });
    });
  }

  async acquireWrite(): Promise<() => void> {
    if (!this.writer && this.readers === 0 && this.queue.length === 0) {
      this.writer = true;
      return () => this.releaseWrite();
    }
    return new Promise((resolve) => {
      this.queue.push({
        kind: 'write',
        grant: () => resolve(() => this.releaseWrite()),
      });
    });
  }

  private releaseRead(): void {
    this.readers -= 1;
    this.drain();
  }

  private releaseWrite(): void {
    this.writer = false;
    this.drain();
  }
}

function mergeDatabaseChanges(older: DatabaseChanges, newer: DatabaseChanges): DatabaseChanges {
  const out: DatabaseChanges = {
    collections: {},
    sessions: { upserts: [], deletes: [] },
    meta: {
      seq: newer.meta.seq ?? older.meta.seq,
      version: newer.meta.version ?? older.meta.version,
      support: newer.meta.support ?? older.meta.support,
    },
    scopeKey: newer.scopeKey,
  };

  for (const key of COLLECTION_KEYS) {
    const a = older.collections[key];
    const b = newer.collections[key];
    if (!a && !b) continue;
    const upserts = new Map<string, RowUpsert>();
    const deletes = new Set<string>();
    const add = (c: { upserts: RowUpsert[]; deletes: string[] }) => {
      for (const id of c.deletes) {
        deletes.add(id);
        upserts.delete(id);
      }
      for (const row of c.upserts) {
        deletes.delete(row.id);
        upserts.set(row.id, row);
      }
    };
    if (a) add(a);
    if (b) add(b);
    out.collections[key] = { upserts: [...upserts.values()], deletes: [...deletes] };
  }

  const sessionUpserts = new Map<string, DatabaseChanges['sessions']['upserts'][number]>();
  const sessionDeletes = new Set<string>();
  const addSessions = (c: DatabaseChanges['sessions']) => {
    for (const token of c.deletes) {
      sessionDeletes.add(token);
      sessionUpserts.delete(token);
    }
    for (const row of c.upserts) {
      sessionDeletes.delete(row.token);
      sessionUpserts.set(row.token, row);
    }
  };
  addSessions(older.sessions);
  addSessions(newer.sessions);
  out.sessions = { upserts: [...sessionUpserts.values()], deletes: [...sessionDeletes] };

  return out;
}

interface QueuedJob {
  changes: DatabaseChanges;
  resolve: () => void;
  reject: (reason: unknown) => void;
}

/**
 * Persistence scheduler.
 *
 * - School-scoped change sets are disjoint by school and may persist concurrently, except
 *   that changes for the same school stay in capture order.
 * - A global change set (platform data, support text, cross-school rows) runs exclusively:
 *   it waits for all earlier jobs and blocks later jobs until it commits, preserving the
 *   order in which changes were captured.
 * - Failed batches are retained and merged with the next batch (newer rows win) so data is
 *   not silently dropped after a transient database error.
 */
export class PersistenceQueue {
  private pending: QueuedJob[] = [];
  private active = 0;
  private activeScopes = new Set<string>();
  private globalActive = false;
  private failed = new Map<string, DatabaseChanges>();
  private generation = 0;
  private idleWaiters: Array<() => void> = [];

  constructor(private readonly persist: (changes: DatabaseChanges) => Promise<void>) {}

  enqueue(changes: DatabaseChanges): Promise<void> {
    return new Promise((resolve, reject) => {
      this.pending.push({ changes, resolve, reject });
      this.pump();
    });
  }

  /** Resolves once all currently queued and in-flight persistence jobs have settled. */
  flush(): Promise<void> {
    if (this.active === 0 && this.pending.length === 0) return Promise.resolve();
    return new Promise((resolve) => {
      this.idleWaiters.push(resolve);
    });
  }

  private notifyIdle(): void {
    if (this.active !== 0 || this.pending.length !== 0) return;
    const waiters = this.idleWaiters.splice(0, this.idleWaiters.length);
    for (const resolve of waiters) resolve();
  }

  /** Clears queued work (used by tests/hydration). In-flight work finishes but its
   * failure is not retained across the reset. */
  reset(): void {
    this.generation += 1;
    const queued = this.pending;
    this.pending = [];
    this.failed.clear();
    for (const job of queued) job.reject(new Error('Persistence queue was reset before the save completed.'));
    this.notifyIdle();
  }

  /**
   * Combines retained failed batches (older) with the next captured batch (newer). When the
   * failed data and the new batch span more than one school the combined job must run
   * exclusively, exactly like any cross-school change set.
   */
  private foldFailed(changes: DatabaseChanges): DatabaseChanges {
    if (!this.failed.size) return changes;
    let merged: DatabaseChanges | null = null;
    const scopes = new Set<string>();
    for (const [scope, batch] of this.failed) {
      scopes.add(scope);
      merged = merged ? mergeDatabaseChanges(merged, batch) : batch;
    }
    scopes.add(changes.scopeKey);
    const out = mergeDatabaseChanges(merged!, changes);
    out.scopeKey = scopes.size === 1 && !scopes.has('global') ? [...scopes][0] : 'global';
    return out;
  }

  private start(job: QueuedJob, effective: DatabaseChanges, global: boolean): void {
    const scope = effective.scopeKey;
    const generation = this.generation;
    this.active += 1;
    if (global) this.globalActive = true;
    else this.activeScopes.add(scope);
    Promise.resolve()
      .then(() => this.persist(effective))
      .then(() => { job.resolve(); }, (error: unknown) => {
        if (this.generation === generation) this.failed.set(scope, effective);
        job.reject(error);
      })
      .finally(() => {
        this.active -= 1;
        if (global) this.globalActive = false;
        else this.activeScopes.delete(scope);
        this.pump();
        this.notifyIdle();
      });
  }

  private pump(): void {
    if (this.globalActive) return;
    let i = 0;
    while (i < this.pending.length) {
      const job = this.pending[i];
      const effective = this.foldFailed(job.changes);
      if (effective.scopeKey === 'global') {
        if (this.active > 0) return;
        this.pending.splice(i, 1);
        this.failed.clear();
        this.start(job, effective, true);
        return;
      }
      if (this.activeScopes.has(effective.scopeKey)) {
        i += 1;
        continue;
      }
      this.pending.splice(i, 1);
      this.failed.clear();
      this.start(job, effective, false);
    }
  }
}

export { mergeDatabaseChanges };
