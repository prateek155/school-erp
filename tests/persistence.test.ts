/**
 * Phase 1 persistence tests: row-level change tracking, SQL diffs, concurrency/consistency,
 * school-scoped queues, audit retention and backup restore.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Pool } from 'pg';
import { portalOfRole } from '../server/src/domain/accounts';
import type { Database, Invoice, User } from '../server/src/domain/types';
import { todayISO } from '../server/src/lib/dates';
import { applyChanges, backupBeforeMigration, loadDatabase, restoreDatabaseBackup, saveDatabase } from '../server/database';
import { cloneValue, COLLECTION_KEYS, type DatabaseChanges } from '../server/src/server/changeTracker';
import { flushPersistence, getDb, getRawDb, resetDb, save, setPersistence } from '../server/src/server/db';
import { sessionKey } from '../server/src/server/sessions';
import { AsyncRWLock, PersistenceQueue, mergeDatabaseChanges } from '../server/src/server/locks';
import { createEmptyDatabase } from '../server/src/server/seed';
import { api } from '../server/src/server/api.local';
import { log, read, run, trimAudit } from '../server/src/server/util';
import { createTestDb, testPasswordFor } from './fixtures';

interface QueryRecord { sql: string; params: unknown[] }

class FakePool {
  queries: QueryRecord[] = [];
  failOn: RegExp | null = null;
  constructor(public existing: Record<string, string[]> = {}) {}
  async connect(): Promise<FakeClient> {
    return new FakeClient(this);
  }
  async query(sql: string, params: unknown[] = []) {
    this.queries.push({ sql, params });
    return { rows: [], rowCount: 0 };
  }
}

class FakeClient {
  constructor(private pool: FakePool) {}
  async query(sql: string, params: unknown[] = []) {
    this.pool.queries.push({ sql, params });
    if (this.pool.failOn?.test(sql)) throw new Error('simulated SQL failure');
    const fromTable = /^SELECT id FROM (\w+)/.exec(sql.trim());
    if (fromTable) {
      const ids = this.pool.existing[fromTable[1]] ?? [];
      return { rows: ids.map((id) => ({ id })), rowCount: ids.length };
    }
    if (/^SELECT token FROM sessions/.test(sql.trim())) {
      const tokens = this.pool.existing.sessions ?? [];
      return { rows: tokens.map((token) => ({ token })), rowCount: tokens.length };
    }
    return { rows: [], rowCount: 0 };
  }
  release() { /* no-op */ }
}

function minimalDbWithSchools(): Database {
  const db = createEmptyDatabase();
  db.schools.push(
    { id: 'sch_a', schoolId: undefined, name: 'A' } as never,
    { id: 'sch_b', schoolId: undefined, name: 'B' } as never,
  );
  db.users.push(
    { id: 'usr_a1', schoolId: 'sch_a', role: 'admin', name: 'Admin A', loginId: 'A-ADM-1', email: '' } as never,
    { id: 'usr_b1', schoolId: 'sch_b', role: 'admin', name: 'Admin B', loginId: 'B-ADM-1', email: '' } as never,
  );
  db.students.push(
    { id: 'stu_a1', schoolId: 'sch_a', name: 'A One' } as never,
    { id: 'stu_a2', schoolId: 'sch_a', name: 'A Two' } as never,
    { id: 'stu_b1', schoolId: 'sch_b', name: 'B One' } as never,
  );
  db.guardians.push({ id: 'grd_a1', schoolId: 'sch_a', name: 'G', studentIds: [] } as never);
  db.invoices.push({ id: 'inv_a1', schoolId: 'sch_a', amount: 100, payments: [] } as never);
  return db;
}

const deferred = () => {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => { resolve = r; });
  return { promise, resolve };
};

const tick = () => new Promise<void>((r) => setTimeout(r, 5));

describe('row-level change tracking', () => {
  afterEach(() => { setPersistence(null); });

  it('captures only changed rows, nested mutations, new rows, deletes and sessions', async () => {
    const batches: DatabaseChanges[] = [];
    resetDb(minimalDbWithSchools());
    setPersistence((changes) => { batches.push(cloneValue(changes)); });

    expect(batches.length).toBe(0);

    const db = getDb();
    db.students.find((s) => s.id === 'stu_a1')!.name = 'Changed';
    db.guardians.find((g) => g.id === 'grd_a1')!.studentIds.push('stu_a1');
    db.invoices.find((i) => i.id === 'inv_a1')!.payments.push({
      id: 'pay_1', amount: 10, paidOn: todayISO(), method: 'Cash', receiptNo: 'R1', recordedBy: 'Admin',
    } as never);
    db.seq = (db.seq ?? 0) + 1;
    db.sessions['tok_1'] = { userId: 'usr_a1', createdAt: new Date().toISOString(), lastSeenAt: new Date().toISOString() };
    await save();

    expect(batches).toHaveLength(1);
    const first = batches[0];
    expect(first.collections.students?.upserts.map((r) => r.id)).toEqual(['stu_a1']);
    expect(first.collections.students?.deletes).toEqual([]);
    expect(first.collections.guardians?.upserts.map((r) => r.id)).toEqual(['grd_a1']);
    expect(first.collections.guardians?.upserts[0].data).toMatchObject({ studentIds: ['stu_a1'] });
    expect(first.collections.invoices?.upserts.map((r) => r.id)).toEqual(['inv_a1']);
    expect((first.collections.invoices?.upserts[0].data as { payments: unknown[] }).payments).toHaveLength(1);
    // Unchanged tables are not present in the change set at all.
    expect(first.collections.classes).toBeUndefined();
    expect(first.sessions.upserts.map((s) => s.token)).toEqual(['tok_1']);
    expect(first.meta.seq).toBeGreaterThan(0);
    expect(first.scopeKey).toBe('school:sch_a');

    // A second save with no changes is a no-op.
    await save();
    expect(batches).toHaveLength(1);

    // New row gets the next position after existing rows.
    db.guardians.push({ id: 'grd_a2', schoolId: 'sch_a', name: 'New', studentIds: [] } as never);
    await save();
    const second = batches[1];
    expect(second.collections.guardians?.upserts.map((r) => r.id)).toEqual(['grd_a2']);
    expect(second.collections.guardians?.upserts[0].position).toBe(1);

    // Replacing a collection with filter deletes the removed row without rewriting untouched rows.
    db.students = db.students.filter((s) => s.id !== 'stu_a2');
    await save();
    const third = batches[2];
    expect(third.collections.students?.deletes).toEqual(['stu_a2']);
    expect(third.collections.students?.upserts.map((r) => r.id)).toEqual([]);

    // Session delete and support update.
    delete db.sessions['tok_1'];
    await save();
    expect(batches[3].sessions.deletes).toEqual(['tok_1']);
    expect(batches[3].scopeKey).toBe('global');

    db.support = { ...db.support, helpNote: 'Updated' };
    await save();
    expect(batches[4].meta.support).toMatchObject({ helpNote: 'Updated' });
    expect(batches[4].scopeKey).toBe('global');
  });

  it('persists adding, replacing and removing an optional school logo as a row update', async () => {
    const batches: DatabaseChanges[] = [];
    resetDb(minimalDbWithSchools());
    setPersistence(async (c) => { batches.push(cloneValue(c)); });
    const db = getDb();
    const school = db.schools.find((s) => s.id === 'sch_a')!;

    school.logo = 'data:image/png;base64,AAAA';
    await save();
    expect(batches).toHaveLength(1);
    expect(batches[0].collections.schools?.upserts.map((r) => r.id)).toEqual(['sch_a']);
    expect((batches[0].collections.schools?.upserts[0].data as { logo?: string }).logo).toBe('data:image/png;base64,AAAA');

    school.logo = 'data:image/png;base64,BBBB';
    await save();
    expect((batches[1].collections.schools?.upserts[0].data as { logo?: string }).logo).toBe('data:image/png;base64,BBBB');

    delete school.logo;
    await save();
    expect((batches[2].collections.schools?.upserts[0].data as { logo?: string }).logo).toBeUndefined();
  });

  it('keeps a failed batch for the next save and lets newer changes win', async () => {
    let fail = true;
    const persisted: DatabaseChanges[] = [];
    resetDb(minimalDbWithSchools());
    setPersistence(async (changes) => {
      if (fail) throw new Error('transient database error');
      persisted.push(cloneValue(changes));
    });
    const db = getDb();
    db.students.find((s) => s.id === 'stu_a1')!.name = 'First';
    await expect(save()).rejects.toThrow('transient database error');
    // A new mutation on the same row plus an unrelated row.
    db.students.find((s) => s.id === 'stu_a1')!.name = 'Second';
    db.students.find((s) => s.id === 'stu_b1')!.name = 'Other';
    fail = false;
    await save();
    expect(persisted).toHaveLength(1);
    const students = persisted[0].collections.students?.upserts ?? [];
    expect(students.map((r) => r.id).sort()).toEqual(['stu_a1', 'stu_b1']);
    expect((students.find((r) => r.id === 'stu_a1')!.data as { name: string }).name).toBe('Second');
  });

  it('tracks deletions in structure-scan fallback (splice/sort) accurately', async () => {
    const batches: DatabaseChanges[] = [];
    resetDb(minimalDbWithSchools());
    setPersistence(async (c) => { batches.push(cloneValue(c)); });
    const db = getDb();
    db.students.splice(0, 1);
    await save();
    expect(batches[0].collections.students?.deletes).toEqual(['stu_a1']);
    // Remaining rows keep their relative order and are not rewritten just because they shifted in memory.
    expect(batches[0].collections.students?.upserts.map((r) => r.id)).toEqual([]);

    db.students.sort((a, b) => b.id.localeCompare(a.id));
    await save();
    const moved = batches[1].collections.students?.upserts ?? [];
    // Only the row whose stored position had to change is written; relative order is preserved.
    expect(moved.map((r) => r.id)).toEqual(['stu_b1']);
    expect(moved[0].position).toBe(0);
    expect(db.students.map((s) => s.id)).toEqual(['stu_b1', 'stu_a2']);
    await save();
    expect(batches).toHaveLength(2);
  });

  it('replays captured change sets onto a replica and matches the in-memory database exactly', async () => {
    const batches: DatabaseChanges[] = [];
    resetDb(minimalDbWithSchools());
    setPersistence(async (c) => { batches.push(cloneValue(c)); });
    const db = getDb();
    const replica = cloneValue(getRawDb());
    const positions = new Map<string, Map<string, number>>();
    for (const key of COLLECTION_KEYS) {
      const map = new Map<string, number>();
      ((replica as unknown as Record<string, { id: string }[]>)[key] ?? []).forEach((row, index) => map.set(row.id, index));
      positions.set(key, map);
    }
    const apply = (c: DatabaseChanges) => {
      for (const key of COLLECTION_KEYS) {
        const batch = c.collections[key];
        if (!batch) continue;
        const pos = positions.get(key)!;
        const target = replica as unknown as Record<string, { id: string }[]>;
        const rows = new Map<string, unknown>((target[key] ?? []).map((row) => [row.id, row]));
        for (const id of batch.deletes) { rows.delete(id); pos.delete(id); }
        for (const row of batch.upserts) {
          rows.set(row.id, cloneValue(row.data));
          pos.set(row.id, row.position);
        }
        target[key] = [...rows.entries()]
          .sort((a, b) => (pos.get(a[0]) ?? 0) - (pos.get(b[0]) ?? 0))
          .map(([, row]) => row as { id: string });
      }
      for (const s of c.sessions.upserts) {
        replica.sessions[s.token] = { userId: s.userId, createdAt: s.createdAt, lastSeenAt: s.lastSeenAt };
      }
      for (const token of c.sessions.deletes) delete replica.sessions[token];
      if (c.meta.seq !== null) replica.seq = c.meta.seq;
      if (c.meta.version !== null) replica.version = c.meta.version;
      if (c.meta.support !== null) replica.support = cloneValue(c.meta.support);
    };
    const flushAndCompare = async () => {
      const before = batches.length;
      await save();
      if (batches.length > before) apply(batches[batches.length - 1]);
      const raw = cloneValue(getRawDb());
      for (const key of COLLECTION_KEYS) {
        expect((replica as unknown as Record<string, unknown>)[key]).toEqual((raw as unknown as Record<string, unknown>)[key]);
      }
      expect(replica.sessions).toEqual(raw.sessions);
      expect(replica.seq).toBe(raw.seq);
      expect(replica.version).toBe(raw.version);
      expect(replica.support).toEqual(raw.support);
    };

    // Direct field edits, nested array mutations, appended rows, meta seq and sessions.
    db.students.find((s) => s.id === 'stu_a1')!.name = 'Updated';
    db.guardians.find((g) => g.id === 'grd_a1')!.studentIds.push('stu_a1', 'stu_a2');
    db.invoices.find((i) => i.id === 'inv_a1')!.payments.push({
      id: 'pay_1', amount: 10, paidOn: todayISO(), method: 'Cash', receiptNo: 'R1', recordedBy: 'Admin',
    } as never);
    db.students.push({ id: 'stu_a3', schoolId: 'sch_a', name: 'New' } as never);
    db.seq = (db.seq ?? 0) + 1;
    db.sessions.tok_1 = { userId: 'usr_a1', createdAt: new Date().toISOString(), lastSeenAt: new Date().toISOString() };
    db.sessions.tok_2 = { userId: 'usr_b1', createdAt: new Date().toISOString(), lastSeenAt: new Date().toISOString() };
    await flushAndCompare();

    // Session updates/deletes, nested removal, structural splice with positions preserved.
    db.sessions.tok_1.lastSeenAt = new Date().toISOString();
    delete db.sessions.tok_2;
    db.guardians.find((g) => g.id === 'grd_a1')!.studentIds.splice(0, 1);
    db.students.splice(0, 1);
    await flushAndCompare();

    // Reordering and popping are handled by the structure scan.
    db.students.reverse();
    await flushAndCompare();
    db.students.pop();
    await flushAndCompare();

    // Whole-collection replacement via filter and support update.
    db.students = db.students.filter((s) => s.id !== 'stu_b1');
    db.support = { ...db.support, helpNote: 'Replica check' };
    await flushAndCompare();

    // seq-only change still reaches the replica.
    db.seq = (db.seq ?? 0) + 5;
    await flushAndCompare();
  });

  it('persists a row moved to another school as a global batch so both tenants see it', async () => {
    const batches: DatabaseChanges[] = [];
    resetDb(minimalDbWithSchools());
    setPersistence(async (c) => { batches.push(cloneValue(c)); });
    const db = getDb();
    db.students.find((s) => s.id === 'stu_a1')!.schoolId = 'sch_b';
    await save();
    expect(batches[0].scopeKey).toBe('global');
    expect(batches[0].collections.students?.upserts).toHaveLength(1);
    expect(batches[0].collections.students?.upserts[0].data).toMatchObject({ id: 'stu_a1', schoolId: 'sch_b' });
  });
});

describe('row-level SQL persistence', () => {
  it('applyChanges touches only changed rows, uses upserts, and never full-table deletes', async () => {
    const pool = new FakePool();
    const changes: DatabaseChanges = {
      collections: {
        students: {
          upserts: [
            { id: 'stu_1', schoolId: 'sch_a', position: 0, data: { id: 'stu_1', schoolId: 'sch_a', name: 'One' } },
            { id: 'stu_2', schoolId: 'sch_a', position: 1, data: { id: 'stu_2', schoolId: 'sch_a', name: 'Two' } },
          ],
          deletes: ['stu_old'],
        },
      },
      sessions: {
        upserts: [{ token: 't1', userId: 'u1', createdAt: new Date().toISOString(), lastSeenAt: new Date().toISOString() }],
        deletes: ['t0'],
      },
      meta: { seq: 1500, version: null, support: null },
      scopeKey: 'school:sch_a',
    };
    await applyChanges(pool as unknown as Pool, changes);
    const sqls = pool.queries.map((q) => q.sql);
    expect(sqls[0]).toBe('BEGIN');
    expect(sqls[sqls.length - 1]).toBe('COMMIT');
    expect(sqls.some((s) => /DELETE FROM students\s*$/i.test(s.trim()))).toBe(false);
    expect(sqls.some((s) => /DELETE FROM students WHERE id = ANY/i.test(s))).toBe(true);
    expect(sqls.some((s) => /INSERT INTO students .*ON CONFLICT \(id\) DO UPDATE/i.test(s.replace(/\s+/g, ' ')))).toBe(true);
    expect(sqls.some((s) => /DELETE FROM sessions WHERE token = ANY/i.test(s))).toBe(true);
    expect(sqls.some((s) => /INSERT INTO sessions .*ON CONFLICT \(token\) DO UPDATE/i.test(s.replace(/\s+/g, ' ')))).toBe(true);
    expect(sqls.some((s) => /GREATEST\(seq, \$1\)/.test(s))).toBe(true);
    // No other collection tables were referenced.
    const joined = sqls.join('\n');
    expect(joined).not.toMatch(/\bguardians\b/);
    expect(joined).not.toMatch(/\binvoices\b/);
    // Upsert omitted duplicate row count: one multi-row INSERT for 2 rows with valid $1..$N placeholders.
    const insertStudents = pool.queries.find((q) => /INSERT INTO students/.test(q.sql))!;
    expect(insertStudents.sql).toContain('($1, $2, $3, $4::jsonb), ($5, $6, $7, $8::jsonb)');
    expect(insertStudents.params).toContain('stu_1');
    expect(insertStudents.params).toContain('stu_2');
    const insertSessions = pool.queries.find((q) => /INSERT INTO sessions/.test(q.sql))!;
    expect(insertSessions.sql).toContain('($1, $2, $3::timestamptz, $4::timestamptz)');
  });

  it('rolls back a failed change batch and propagates the database error', async () => {
    const pool = new FakePool();
    pool.failOn = /DELETE FROM students/;
    const changes: DatabaseChanges = {
      collections: {
        students: {
          upserts: [{ id: 'stu_1', schoolId: 'sch_a', position: 0, data: { id: 'stu_1', schoolId: 'sch_a' } }],
          deletes: ['stu_old'],
        },
      },
      sessions: { upserts: [], deletes: [] },
      meta: { seq: null, version: null, support: null },
      scopeKey: 'school:sch_a',
    };
    await expect(applyChanges(pool as unknown as Pool, changes)).rejects.toThrow('simulated SQL failure');
    const sqls = pool.queries.map((q) => q.sql);
    expect(sqls[0]).toBe('BEGIN');
    expect(sqls).toContain('ROLLBACK');
    expect(sqls).not.toContain('COMMIT');
    // The upsert after the failed delete must not run.
    expect(sqls.some((s) => /INSERT INTO students/.test(s))).toBe(false);
  });

  it('writes a pre-migration JSON backup and restores it against a pool (rollback path)', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'kaksha-backup-'));
    try {
      const db = minimalDbWithSchools();
      db.version = 12;
      db.seq = 42;
      const file = await backupBeforeMigration(db, dir);
      expect(file.startsWith(dir)).toBe(true);
      const parsed = JSON.parse(await readFile(file, 'utf8')) as Database;
      expect(parsed.version).toBe(12);
      expect(parsed.seq).toBe(42);
      expect(parsed.students).toHaveLength(3);
      expect(parsed.guardians).toHaveLength(1);
      const pool = new FakePool();
      const restored = await restoreDatabaseBackup(pool as unknown as Pool, parsed);
      expect(restored.seq).toBe(42);
      const sqls = pool.queries.map((q) => q.sql);
      expect(sqls.some((s) => /INSERT INTO students .*ON CONFLICT \(id\) DO UPDATE/i.test(s.replace(/\s+/g, ' ')))).toBe(true);
      expect(sqls).toContain('COMMIT');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('saveDatabase syncs via row-level upserts and targeted deletes and restore validates backups', async () => {
    const db = createEmptyDatabase();
    db.schools.push({ id: 'sch_x', name: 'X' } as never);
    db.students.push({ id: 'stu_x', schoolId: 'sch_x', name: 'X' } as never);
    db.sessions['tok_x'] = { userId: 'u', createdAt: new Date().toISOString(), lastSeenAt: new Date().toISOString() };
    const pool = new FakePool({ schools: ['sch_x', 'sch_removed'], students: ['stu_removed'], sessions: ['tok_removed'] });
    await saveDatabase(pool as unknown as Pool, db);
    const sqls = pool.queries.map((q) => q.sql);
    expect(sqls.some((s) => /DELETE FROM schools WHERE id = ANY/i.test(s))).toBe(true);
    expect(sqls.some((s) => /DELETE FROM students WHERE id = ANY/i.test(s))).toBe(true);
    expect(sqls.some((s) => /DELETE FROM sessions WHERE token = ANY/i.test(s))).toBe(true);
    expect(sqls.some((s) => /INSERT INTO students .*ON CONFLICT \(id\) DO UPDATE/i.test(s.replace(/\s+/g, ' ')))).toBe(true);
    const removedSchoolDelete = pool.queries.find((q) => /DELETE FROM schools WHERE id = ANY/i.test(q.sql))!;
    expect(removedSchoolDelete.params[0]).toEqual(['sch_removed']);

    const pool2 = new FakePool();
    await restoreDatabaseBackup(pool2 as unknown as Pool, cloneValue(db));
    expect(pool2.queries[0].sql).toBe('BEGIN');
    await expect(restoreDatabaseBackup(pool2 as unknown as Pool, { version: 1 })).rejects.toThrow(/Backup/);
  });

  it('merges older failed changes with newer changes without regressing rows', () => {
    const row = (id: string, position: number, name: string) => ({
      id, schoolId: 'sch_a', position, data: { id, schoolId: 'sch_a', name },
    });
    const older: DatabaseChanges = {
      collections: { students: { upserts: [row('stu_1', 0, 'old')], deletes: ['stu_del'] } },
      sessions: { upserts: [], deletes: ['tok_old'] },
      meta: { seq: 10, version: null, support: null },
      scopeKey: 'school:sch_a',
    };
    const newer: DatabaseChanges = {
      collections: { students: { upserts: [row('stu_1', 0, 'new'), row('stu_2', 1, 'two')], deletes: [] } },
      sessions: { upserts: [{ token: 'tok_new', userId: 'u', createdAt: 'a', lastSeenAt: 'b' }], deletes: [] },
      meta: { seq: null, version: null, support: null },
      scopeKey: 'school:sch_a',
    };
    const merged = mergeDatabaseChanges(older, newer);
    expect(merged.meta.seq).toBe(10);
    expect(merged.collections.students?.upserts.find((r) => r.id === 'stu_1')?.data).toMatchObject({ name: 'new' });
    expect(merged.collections.students?.upserts.map((r) => r.id).sort()).toEqual(['stu_1', 'stu_2']);
    expect(merged.collections.students?.deletes).toEqual(['stu_del']);
    expect(merged.sessions.deletes).toEqual(['tok_old']);
  });
});

describe('concurrency and consistency', () => {
  afterEach(() => { setPersistence(null); });

  it('readers wait for an in-flight insensitive write and never observe partial state', async () => {
    resetDb(createEmptyDatabase());
    const gate = deferred();
    const write = run(async () => {
      const db = getDb();
      db.support = { ...db.support, helpNote: 'partial' };
      await gate.promise;
      db.support = { ...db.support, helpNote: 'final' };
    });
    await tick();
    const seen: string[] = [];
    const reader = read(() => {
      seen.push(getDb().support.helpNote);
      return getDb().support.helpNote;
    });
    await tick();
    expect(seen).toEqual([]);
    gate.resolve();
    await write;
    expect(await reader).toBe('final');
    expect(seen).toEqual(['final']);
  });

  it('persists session heartbeat touches and expired-session cleanup made on read-only calls', async () => {
    const batches: DatabaseChanges[] = [];
    resetDb(createTestDb());
    setPersistence(async (changes) => { batches.push(cloneValue(changes)); });
    const db = getDb();
    const admin = db.users.find((u) => u.role === 'admin' && !!u.schoolId)!;
    const login = await api.signIn(admin.loginId, testPasswordFor('admin'), 'admin');
    const key = sessionKey(login.token);
    batches.length = 0;

    const oldSeen = new Date(Date.now() - 2 * 60 * 1000).toISOString();
    getRawDb().sessions[key].lastSeenAt = oldSeen;
    expect(await api.me(login.token)).toBeTruthy();
    expect(batches).toHaveLength(1);
    expect(batches[0].scopeKey).toBe(`school:${admin.schoolId}`);
    expect(batches[0].sessions.upserts).toHaveLength(1);
    expect(batches[0].sessions.upserts[0].token).toBe(key);
    expect(Date.parse(batches[0].sessions.upserts[0].lastSeenAt)).toBeGreaterThan(Date.parse(oldSeen));

    batches.length = 0;
    getRawDb().sessions[key].lastSeenAt = new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString();
    await expect(api.me(login.token)).rejects.toMatchObject({ code: 'unauthenticated' });
    expect(batches).toHaveLength(1);
    expect(batches[0].sessions.deletes).toContain(key);
    expect(getRawDb().sessions[key]).toBeUndefined();
  });

  it('persists only the affected school rows in each batch and keeps concurrent API writes', async () => {
    const batches: DatabaseChanges[] = [];
    let active = 0;
    let maxActive = 0;
    resetDb(createTestDb());
    setPersistence(async (changes) => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      await new Promise((r) => setTimeout(r, 15));
      batches.push(cloneValue(changes));
      active -= 1;
    });
    const db = getDb();
    const gps = db.schools.find((s) => s.code === 'GPS')!;
    const rva = db.schools.find((s) => s.code === 'RVA')!;
    const gpsAdmin = db.users.find((u) => u.schoolId === gps.id && u.role === 'admin')!;
    const rvaAdmin = db.users.find((u) => u.schoolId === rva.id && u.role === 'admin')!;
    const gpsLogin = await api.signIn(gpsAdmin.loginId, testPasswordFor('admin'), 'admin');
    const rvaLogin = await api.signIn(rvaAdmin.loginId, testPasswordFor('admin'), 'admin');
    batches.length = 0;

    const gpsClass = db.classes.find((c) => c.schoolId === gps.id)!;
    const gpsStudents = db.students.filter((s) => s.schoolId === gps.id && s.classId === gpsClass.id);
    const gpsEntries = Object.fromEntries(gpsStudents.map((s) => [s.id, 'present' as const]));
    const rvaClass = db.classes.find((c) => c.schoolId === rva.id)!;
    const rvaStudents = db.students.filter((s) => s.schoolId === rva.id && s.classId === rvaClass.id);
    const rvaEntries = Object.fromEntries(rvaStudents.map((s) => [s.id, 'present' as const]));
    const gpsInvoice = db.invoices.find((i) => i.schoolId === gps.id)!;
    const date = todayISO();

    await Promise.all([
      api.saveAttendance(gpsLogin.token, gpsClass.id, date, gpsEntries),
      api.saveAttendance(rvaLogin.token, rvaClass.id, date, rvaEntries),
      api.recordPayment(gpsLogin.token, gpsInvoice.id, { amount: 100, paidOn: date, method: 'Cash' }),
    ]);

    // All writes committed to the in-memory copy exactly once.
    expect(db.attendance.filter((a) => a.schoolId === gps.id)).toHaveLength(1);
    expect(db.attendance.filter((a) => a.schoolId === rva.id)).toHaveLength(1);
    expect(db.invoices.find((i) => i.id === gpsInvoice.id)!.payments).toHaveLength(1);
    expect(db.attendance.filter((a) => a.schoolId === gps.id)[0].entries).toEqual(gpsEntries);

    // Each batch is scoped to one school's rows, and school writes can persist in parallel.
    const rowIdsByBatch = batches.map((b) => {
      const ids = new Set<string>();
      for (const c of Object.values(b.collections)) for (const r of c?.upserts ?? []) ids.add(r.id);
      return { ids, scopeKey: b.scopeKey };
    });
    expect(rowIdsByBatch.every((b) => b.scopeKey === `school:${gps.id}` || b.scopeKey === `school:${rva.id}`)).toBe(true);
    expect(maxActive).toBeGreaterThan(1);
    // No batch leaks a row or session belonging to the other school.
    for (const b of batches) {
      const scopeSchool = b.scopeKey.slice('school:'.length);
      for (const [key, batch] of Object.entries(b.collections)) {
        for (const row of batch?.upserts ?? []) {
          const data = row.data as { id: string; schoolId?: string | null };
          const rowSchool = key === 'schools' ? data.id : data.schoolId;
          expect(rowSchool).toBe(scopeSchool);
        }
      }
      for (const session of b.sessions.upserts) {
        expect(db.users.find((u) => u.id === session.userId)!.schoolId).toBe(scopeSchool);
      }
    }
    const gpsAttendanceId = db.attendance.find((a) => a.schoolId === gps.id)!.id;
    const rvaAttendanceId = db.attendance.find((a) => a.schoolId === rva.id)!.id;
    const allUpsertIds = rowIdsByBatch.flatMap((b) => [...b.ids]);
    expect(allUpsertIds.filter((id) => id === gpsAttendanceId)).toHaveLength(1);
    expect(allUpsertIds.filter((id) => id === rvaAttendanceId)).toHaveLength(1);
    const gpsPaymentBatch = batches.find((b) => b.collections.invoices);
    expect(gpsPaymentBatch!.scopeKey).toBe(`school:${gps.id}`);
  });

  it('PersistenceQueue runs schools in parallel, serialises one school, and keeps global exclusive in capture order', async () => {
    const events: string[] = [];
    const gates = new Map<string, () => void>();
    const queue = new PersistenceQueue(async (changes) => {
      const label = (changes.collections.students?.upserts[0]?.id) ?? '?';
      events.push(`start:${label}`);
      await new Promise<void>((resolve) => gates.set(label, resolve));
      events.push(`end:${label}`);
    });
    const makeChanges = (scopeKey: string, id: string): DatabaseChanges => ({
      collections: { students: { upserts: [{ id, schoolId: scopeKey.startsWith('school:') ? scopeKey.slice(7) : null, position: 0, data: { id } }], deletes: [] } },
      sessions: { upserts: [], deletes: [] },
      meta: { seq: null, version: null, support: null },
      scopeKey,
    });

    const a1 = queue.enqueue(makeChanges('school:A', 'A1'));
    const b1 = queue.enqueue(makeChanges('school:B', 'B1'));
    const a2 = queue.enqueue(makeChanges('school:A', 'A2'));
    const g = queue.enqueue(makeChanges('global', 'G'));
    await tick();
    expect(events).toContain('start:A1');
    expect(events).toContain('start:B1');
    expect(events).not.toContain('start:A2');
    expect(events).not.toContain('start:G');

    gates.get('A1')!();
    await a1;
    await tick();
    expect(events).toContain('start:A2');
    expect(events).not.toContain('start:G'); // B1 still active

    gates.get('B1')!();
    await b1;
    await tick();
    expect(events).not.toContain('start:G'); // A2 active
    gates.get('A2')!();
    await a2;
    await tick();
    expect(events).toContain('start:G');
    gates.get('G')!();
    await g;
    expect(events.slice(-1)).toEqual(['end:G']);
  });

  it('retries a failed school batch on the next job even when that job is for another school', async () => {
    let fail = true;
    const calls: DatabaseChanges[] = [];
    const queue = new PersistenceQueue(async (changes) => {
      calls.push(cloneValue(changes));
      if (fail) throw new Error('database unavailable');
    });
    const makeChanges = (scopeKey: string, id: string): DatabaseChanges => ({
      collections: { students: { upserts: [{ id, schoolId: scopeKey.startsWith('school:') ? scopeKey.slice(7) : null, position: 0, data: { id, schoolId: 'A' } }], deletes: [] } },
      sessions: { upserts: [], deletes: [] },
      meta: { seq: null, version: null, support: null },
      scopeKey,
    });
    await expect(queue.enqueue(makeChanges('school:A', 'A1'))).rejects.toThrow('database unavailable');
    fail = false;
    await queue.enqueue(makeChanges('school:B', 'B1'));
    expect(calls).toHaveLength(2);
    expect(calls[1].scopeKey).toBe('global');
    expect(calls[1].collections.students?.upserts.map((r) => r.id).sort()).toEqual(['A1', 'B1']);
  });

  it('AsyncRWLock allows concurrent readers, blocks new readers behind a waiting writer, and releases fairly', async () => {
    const lock = new AsyncRWLock();
    const r1 = await lock.acquireRead();
    const r2 = await lock.acquireRead();
    let writerGranted = false;
    let reader3Granted = false;
    let writerRelease: (() => void) | null = null;
    const writer = lock.acquireWrite().then((release) => { writerGranted = true; writerRelease = release; });
    const reader3 = lock.acquireRead().then((release) => { reader3Granted = true; return release; });
    await tick();
    expect(writerGranted).toBe(false);
    expect(reader3Granted).toBe(false);
    r1();
    await tick();
    expect(writerGranted).toBe(false);
    r2();
    await writer;
    expect(writerGranted).toBe(true);
    expect(reader3Granted).toBe(false);
    writerRelease!();
    const r3 = await reader3;
    expect(reader3Granted).toBe(true);
    r3();
    // A new writer can acquire after all readers release.
    const after = await lock.acquireWrite();
    after();
  });

  it('repeated attendance saves and fee payments update the same rows without duplicates or lost changes', async () => {
    const batches: DatabaseChanges[] = [];
    resetDb(createTestDb());
    setPersistence(async (c) => { batches.push(cloneValue(c)); });
    const db = getDb();
    const gps = db.schools.find((s) => s.code === 'GPS')!;
    const admin = db.users.find((u) => u.schoolId === gps.id && u.role === 'admin')!;
    const login = await api.signIn(admin.loginId, testPasswordFor('admin'), 'admin');
    batches.length = 0;
    const cls = db.classes.find((c) => c.schoolId === gps.id)!;
    const students = db.students.filter((s) => s.schoolId === gps.id && s.classId === cls.id);
    const date = todayISO();
    const present = Object.fromEntries(students.map((s) => [s.id, 'present' as const]));
    const late = Object.fromEntries(students.map((s) => [s.id, 'late' as const]));

    await api.saveAttendance(login.token, cls.id, date, present);
    await api.saveAttendance(login.token, cls.id, date, late);
    const attRows = db.attendance.filter((a) => a.schoolId === gps.id && a.classId === cls.id && a.date === date);
    expect(attRows).toHaveLength(1);
    expect(attRows[0].entries).toEqual(late);
    const attBatches = batches.filter((b) => b.collections.attendance?.upserts.some((r) => r.id === attRows[0].id));
    expect(attBatches).toHaveLength(2);
    expect(attBatches.every((b) => b.collections.attendance!.upserts.filter((r) => r.id === attRows[0].id).length === 1)).toBe(true);

    const invoice = db.invoices.find((i) => i.schoolId === gps.id)!;
    await api.recordPayment(login.token, invoice.id, { amount: 100, paidOn: date, method: 'Cash' });
    await api.recordPayment(login.token, invoice.id, { amount: 200, paidOn: date, method: 'UPI' });
    const savedInvoice = db.invoices.find((i) => i.id === invoice.id)!;
    expect(savedInvoice.payments.map((p) => p.amount)).toEqual([100, 200]);
    expect(savedInvoice.payments.map((p) => p.method)).toEqual(['Cash', 'UPI']);
    const lastInvoiceUpsert = batches
      .flatMap((b) => b.collections.invoices?.upserts ?? [])
      .filter((r) => r.id === invoice.id)
      .pop();
    expect((lastInvoiceUpsert!.data as Invoice).payments.map((p) => p.amount)).toEqual([100, 200]);
    // No invoice id appears twice in the same batch.
    for (const b of batches) {
      const ids = (b.collections.invoices?.upserts ?? []).map((r) => r.id);
      expect(new Set(ids).size).toBe(ids.length);
    }
  });

  it('concurrent sign-ins all persist distinct sessions', async () => {
    const batches: DatabaseChanges[] = [];
    resetDb(createTestDb());
    setPersistence(async (c) => { batches.push(cloneValue(c)); });
    const db = getDb();
    const gps = db.schools.find((s) => s.code === 'GPS')!;
    const users = db.users.filter((u) => u.schoolId === gps.id && (u.role === 'admin' || u.role === 'teacher')).slice(0, 4);
    const results = await Promise.all(users.map((u) => api.signIn(u.loginId, testPasswordFor(u.role), portalOfRole(u.role))));
    expect(new Set(results.map((r) => r.token)).size).toBe(users.length);
    const persistedTokens = new Set<string>();
    for (const b of batches) for (const s of b.sessions.upserts) persistedTokens.add(s.token);
    // Stored session keys are SHA-256 hashes of the raw bearer tokens.
    for (const r of results) expect(persistedTokens.has(sessionKey(r.token))).toBe(true);
    expect(Object.keys(db.sessions).sort()).toEqual(results.map((r) => sessionKey(r.token)).sort());
  });
});

describe('audit retention', () => {
  const prevMax = process.env.AUDIT_MAX_ENTRIES;
  const prevDays = process.env.AUDIT_RETENTION_DAYS;
  afterEach(() => {
    if (prevMax === undefined) delete process.env.AUDIT_MAX_ENTRIES; else process.env.AUDIT_MAX_ENTRIES = prevMax;
    if (prevDays === undefined) delete process.env.AUDIT_RETENTION_DAYS; else process.env.AUDIT_RETENTION_DAYS = prevDays;
    setPersistence(null);
  });

  it('caps audit size, drops old entries, and persists row deletes for removed entries', async () => {
    process.env.AUDIT_MAX_ENTRIES = '3';
    process.env.AUDIT_RETENTION_DAYS = '30';
    const base = createEmptyDatabase();
    const oldAt = new Date(Date.now() - 60 * 24 * 60 * 60 * 1000).toISOString();
    base.audit.push(
      { id: 'aud_old1', scope: 'school', schoolId: 'sch_a', at: oldAt, actor: 'A', actorRole: 'admin', action: 'Old1', detail: '' },
      { id: 'aud_old2', scope: 'school', schoolId: 'sch_a', at: oldAt, actor: 'A', actorRole: 'admin', action: 'Old2', detail: '' },
      { id: 'aud_recent1', scope: 'school', schoolId: 'sch_a', at: new Date().toISOString(), actor: 'A', actorRole: 'admin', action: 'Recent1', detail: '' },
    );
    const batches: DatabaseChanges[] = [];
    resetDb(base);
    setPersistence(async (c) => { batches.push(cloneValue(c)); });
    const user = { name: 'Admin', role: 'admin' } as User;
    const db = getDb();
    log(db, user, 'school', 'sch_a', 'New1', '');
    log(db, user, 'school', 'sch_a', 'New2', '');
    expect(db.audit.length).toBe(3);
    expect(db.audit.map((a) => a.action)).toEqual(['Recent1', 'New1', 'New2']);
    expect(trimAudit(db)).toBe(0);
    await save();
    const auditChange = batches[0].collections.audit!;
    expect(auditChange.deletes.sort()).toEqual(['aud_old1', 'aud_old2']);
    expect(auditChange.upserts.map((r) => r.id).sort()).toEqual(['aud_new1', 'aud_new2'].map((id) => db.audit.find((a) => a.action === (id === 'aud_new1' ? 'New1' : 'New2'))!.id).sort());
    // Unrelated record preserved.
    expect(db.audit.some((a) => a.id === 'aud_recent1')).toBe(true);
  });
});

describe('role/portal smoke coverage for persistence paths', () => {
  it('existing persisted fixture still exposes all four portal surfaces', async () => {
    resetDb(createTestDb());
    const db = getDb();
    const gps = db.schools.find((s) => s.code === 'GPS')!;
    const admin = db.users.find((u) => u.schoolId === gps.id && u.role === 'admin')!;
    const teacher = db.users.find((u) => u.schoolId === gps.id && u.role === 'teacher')!;
    const parent = db.users.find((u) => u.schoolId === gps.id && u.role === 'parent')!;
    const owner = db.users.find((u) => u.role === 'platform')!;
    const adminToken = (await api.signIn(admin.loginId, testPasswordFor('admin'), 'admin')).token;
    const teacherToken = (await api.signIn(teacher.loginId, testPasswordFor('teacher'), 'teacher')).token;
    const parentToken = (await api.signIn(parent.loginId, testPasswordFor('parent'), 'family')).token;
    const ownerToken = (await api.signIn(owner.loginId, testPasswordFor('platform'), 'platform')).token;
    expect((await api.listStudents(adminToken)).length).toBeGreaterThan(0);
    expect((await api.teacherDashboard(teacherToken))).toBeTruthy();
    expect((await api.familyOverview(parentToken, db.guardians.find((g) => g.schoolId === gps.id)!.studentIds[0]))).toBeTruthy();
    expect((await api.platformDashboard(ownerToken))).toBeTruthy();
    // The test fixture never touches disk; verify the suite has no unintended fixture import issues.
    expect(readFileSync('tests/fixtures.ts', 'utf8')).toContain('createTestDb');
  });

  it('PersistenceQueue.flush and flushPersistence wait for in-flight writes to complete', async () => {
    resetDb(createEmptyDatabase());
    let releasePersist!: () => void;
    let persisted = 0;
    setPersistence(
      () => new Promise<void>((resolve) => {
        releasePersist = () => {
          persisted += 1;
          resolve();
        };
      }),
    );
    const db = getDb();
    db.seq += 1;
    const writePromise = save();
    let flushed = false;
    const flushPromise = flushPersistence().then(() => { flushed = true; });
    await Promise.resolve();
    expect(flushed).toBe(false);
    releasePersist();
    await Promise.all([writePromise, flushPromise]);
    expect(persisted).toBe(1);
    expect(flushed).toBe(true);
    setPersistence(null);
  });

  it('parallel loadDatabase hydrates meta, all collections, and sessions accurately', async () => {
    const now = new Date('2026-12-21T06:00:00.000Z');
    const mockPool = {
      query: async (sql: string) => {
        if (sql.includes('FROM app_meta')) {
          return {
            rowCount: 1,
            rows: [{ version: 12, seq: 999, support: { email: 's@kaksha.test', phone: '+91 123', hours: '9-5', helpNote: 'Ok' } }],
          };
        }
        if (sql.includes('FROM sessions')) {
          return { rowCount: 1, rows: [{ token: 'hash_1', user_id: 'usr_1', created_at: now, last_seen_at: now }] };
        }
        if (sql.includes('FROM schools')) {
          return { rowCount: 1, rows: [{ data: { id: 'sch_1', name: 'Test School', code: 'TST' } }] };
        }
        return { rowCount: 0, rows: [] };
      },
    } as unknown as Pool;
    const loaded = await loadDatabase(mockPool);
    expect(loaded).not.toBeNull();
    expect(loaded!.version).toBe(12);
    expect(loaded!.seq).toBe(999);
    expect(loaded!.schools).toHaveLength(1);
    expect(loaded!.schools[0].name).toBe('Test School');
    expect(loaded!.sessions.hash_1.userId).toBe('usr_1');
  });
});
