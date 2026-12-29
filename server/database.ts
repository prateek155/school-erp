/**
 * PostgreSQL persistence for Kaksha ERP (supports Neon serverless PostgreSQL with SSL/TLS
 * as well as local PostgreSQL clusters).
 *
 * Schema v12 adds `fcm_tokens` for Web & Android push notifications; v13 adds persistent
 * platform broadcasts and subject-wise attendance. Migrations backup to JSON first and can
 * be rolled back with `npm run db:restore`.
 */
import { Pool, type PoolClient, type PoolConfig } from 'pg';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Database } from './src/domain/types';
import type { DatabaseChanges, RowUpsert } from './src/server/changeTracker';
import { createEmptyDatabase, DB_VERSION } from './src/server/seed';
import { DB_CONNECT_TIMEOUT_MS } from './src/server/timeouts';

type CollectionKey =
  | 'schools' | 'users' | 'years' | 'classes' | 'subjects' | 'teaching' | 'teachers'
  | 'students' | 'guardians' | 'admissions' | 'attendance' | 'timetable' | 'exams'
  | 'marks' | 'invoices' | 'announcements' | 'threads' | 'homework' | 'events' | 'audit'
  | 'staffAttendance' | 'staffRequests' | 'faceTemplates' | 'kioskDevices' | 'faceJobs'
  | 'fcmTokens' | 'platformBroadcasts';

const COLLECTIONS: { table: string; key: CollectionKey }[] = [
  { table: 'schools', key: 'schools' },
  { table: 'users', key: 'users' },
  { table: 'years', key: 'years' },
  { table: 'classes', key: 'classes' },
  { table: 'subjects', key: 'subjects' },
  { table: 'teaching', key: 'teaching' },
  { table: 'teachers', key: 'teachers' },
  { table: 'students', key: 'students' },
  { table: 'guardians', key: 'guardians' },
  { table: 'admissions', key: 'admissions' },
  { table: 'attendance', key: 'attendance' },
  { table: 'timetable', key: 'timetable' },
  { table: 'exams', key: 'exams' },
  { table: 'marks', key: 'marks' },
  { table: 'invoices', key: 'invoices' },
  { table: 'announcements', key: 'announcements' },
  { table: 'threads', key: 'threads' },
  { table: 'homework', key: 'homework' },
  { table: 'events', key: 'events' },
  { table: 'audit', key: 'audit' },
  { table: 'staff_attendance', key: 'staffAttendance' },
  { table: 'staff_requests', key: 'staffRequests' },
  { table: 'face_templates', key: 'faceTemplates' },
  { table: 'kiosk_devices', key: 'kioskDevices' },
  { table: 'face_jobs', key: 'faceJobs' },
  { table: 'fcm_tokens', key: 'fcmTokens' },
  { table: 'platform_broadcasts', key: 'platformBroadcasts' },
];

const TABLE_DDL = COLLECTIONS.map(({ table }) => `
  CREATE TABLE IF NOT EXISTS ${table} (
    id text PRIMARY KEY,
    school_id text,
    position integer NOT NULL,
    data jsonb NOT NULL
  );
  CREATE INDEX IF NOT EXISTS ${table}_school_idx ON ${table} (school_id);
`).join('\n');

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS app_meta (
    id smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    version integer NOT NULL,
    seq integer NOT NULL,
    support jsonb NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token text PRIMARY KEY,
    user_id text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    last_seen_at timestamptz NOT NULL DEFAULT now()
  );
  ALTER TABLE sessions ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();
  ALTER TABLE sessions ADD COLUMN IF NOT EXISTS last_seen_at timestamptz NOT NULL DEFAULT now();
  ${TABLE_DDL}
`;

function needsSsl(connectionString: string): boolean {
  const lower = connectionString.toLowerCase();
  if (lower.includes('sslmode=disable')) return false;
  if (lower.includes('sslmode=require') || lower.includes('sslmode=verify')) return true;
  if (lower.includes('neon.tech')) return true;
  const envMode = (process.env.PGSSLMODE ?? '').trim().toLowerCase();
  return envMode === 'require' || envMode === 'verify-ca' || envMode === 'verify-full';
}

/**
 * Optional custom CA for managed PostgreSQL whose chain is not in Node's trust store.
 * `DATABASE_SSL_CA` accepts an inline PEM certificate or a file path; the standard
 * libpq variable `PGSSLROOTCERT` is accepted as a file path as well.
 */
function databaseSslCa(): string | undefined {
  const inline = process.env.DATABASE_SSL_CA?.trim();
  const certPath = process.env.PGSSLROOTCERT?.trim();
  const candidate = inline || certPath;
  if (!candidate) return undefined;
  const pem = candidate.replace(/\\n/g, '\n');
  if (pem.includes('-----BEGIN CERTIFICATE-----')) return pem;
  if (!existsSync(candidate)) {
    throw new Error('The configured database TLS CA file (DATABASE_SSL_CA / PGSSLROOTCERT) could not be read.');
  }
  return readFileSync(candidate, 'utf8');
}

export function poolConfig(connectionString: string, max = 10): PoolConfig {
  const ssl = needsSsl(connectionString);
  let cleanUrl = connectionString;
  if (ssl) {
    // Strip sslmode from URL so pg uses our explicit TLS config cleanly without verify-ca conflicts.
    const url = new URL(connectionString);
    url.searchParams.delete('sslmode');
    url.searchParams.delete('channel_binding');
    cleanUrl = url.toString();
  }
  const ca = ssl ? databaseSslCa() : undefined;
  return {
    connectionString: cleanUrl,
    max,
    idleTimeoutMillis: 20_000,
    connectionTimeoutMillis: DB_CONNECT_TIMEOUT_MS,
    keepAlive: true,
    keepAliveInitialDelayMillis: 10_000,
    // Always verify the PostgreSQL server certificate and hostname when TLS is enabled.
    ...(ssl ? { ssl: { rejectUnauthorized: true, ...(ca ? { ca } : {}) } } : {}),
  };
}

/** True when PostgreSQL reports that the target database itself does not exist yet. */
export function isMissingDatabaseError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { code?: unknown; message?: unknown };
  if (e.code === '3D000') return true;
  return typeof e.message === 'string' && /database\s+"?[^"]+"?\s+does not exist/i.test(e.message);
}

function isDuplicateDatabaseError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { code?: unknown; message?: unknown };
  if (e.code === '42P04') return true;
  return typeof e.message === 'string' && /database\s+"?[^"]+"?\s+already exists/i.test(e.message);
}

const DATABASE_CREATE_LOCK = 4_213_337;
const API_INSTANCE_LOCK = 4_213_338;

export interface InstanceLock {
  release: () => Promise<void>;
}

/**
 * Enforces one API process per database while tolerating serverless PostgreSQL (Neon)
 * idle connection resets without crashing Node on unhandled Client/Pool 'error' events.
 */
export async function acquireInstanceLock(pool: Pool, key = API_INSTANCE_LOCK): Promise<InstanceLock> {
  let activeClient: PoolClient | null = null;
  let activeHandler: ((err: Error) => void) | null = null;
  let released = false;
  let reconnecting = false;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;

  const detach = (destroy: boolean) => {
    const client = activeClient;
    const handler = activeHandler;
    activeClient = null;
    activeHandler = null;
    if (!client) return;
    if (handler && typeof client.off === 'function') client.off('error', handler);
    else if (handler && typeof client.removeListener === 'function') client.removeListener('error', handler);
    try {
      client.release(destroy);
    } catch {
      // Client already closed.
    }
  };

  const connectAndLock = async (throwIfBusy: boolean) => {
    const client = await pool.connect();
    let clientErrored = false;
    let held = false;
    const onError = (err: Error) => {
      clientErrored = true;
      console.warn(`[db] instance lock connection closed (${err.message}); reacquiring...`);
      if (!released && activeClient === client) {
        detach(true);
        scheduleReconnect(500);
      }
    };
    if (typeof client.on === 'function') client.on('error', onError);
    try {
      const result = await client.query<{ locked: boolean }>('SELECT pg_try_advisory_lock($1) AS locked', [key]);
      if (!result.rows[0]?.locked) {
        const msg = 'Another Kaksha ERP API instance is already running against this database. '
          + 'Run exactly one API process per database; see README.md (single-replica deployment).';
        if (throwIfBusy) throw new Error(msg);
        console.warn(`[db] ${msg}`);
        return;
      }
      held = true;
      activeClient = client;
      activeHandler = onError;
    } finally {
      if (!held) {
        if (typeof client.off === 'function') client.off('error', onError);
        else if (typeof client.removeListener === 'function') client.removeListener('error', onError);
        try {
          client.release(clientErrored);
        } catch {
          // Ignore release failure after socket close.
        }
      }
    }
  };

  const scheduleReconnect = (delayMs: number) => {
    if (released || reconnecting || retryTimer) return;
    retryTimer = setTimeout(async () => {
      retryTimer = null;
      if (released) return;
      reconnecting = true;
      try {
        await connectAndLock(false);
      } catch (err) {
        console.warn(`[db] instance lock reacquire retry: ${(err as Error)?.message ?? err}`);
        if (!released && !activeClient) scheduleReconnect(Math.min(delayMs * 2, 10_000));
      } finally {
        reconnecting = false;
      }
    }, delayMs);
    retryTimer.unref?.();
  };

  await connectAndLock(true);

  return {
    release: async () => {
      if (released) return;
      released = true;
      if (retryTimer) {
        clearTimeout(retryTimer);
        retryTimer = null;
      }
      const client = activeClient;
      if (!client) return;
      let unlockFailed = false;
      try {
        await client.query('SELECT pg_advisory_unlock($1)', [key]);
      } catch {
        unlockFailed = true;
      } finally {
        detach(unlockFailed);
      }
    },
  };
}

export interface EnsureDatabaseDeps {
  createPool?: (connectionString: string, max: number) => Pool;
  log?: (message: string) => void;
}

/**
 * Verifies the target database is reachable.
 * On Neon PostgreSQL, the database (`neondb`) already exists and roles normally do not have
 * CREATEDB on `/postgres`, so we test the target URL directly first and only attempt creation
 * when PostgreSQL reports 3D000 (database does not exist). Creation is serialised with a
 * session advisory lock so concurrent API/CLI starts cannot race each other.
 */
export async function ensureDatabase(connectionString: string, deps: EnsureDatabaseDeps = {}) {
  const url = new URL(connectionString);
  const database = decodeURIComponent(url.pathname.replace(/^\//, ''));
  if (!database) throw new Error('DATABASE_URL must include a database name.');
  const makePool = deps.createPool ?? ((target: string, max: number) => createPool(target, max));
  const log = deps.log ?? ((message: string) => console.log(message));

  const direct = makePool(connectionString, 1);
  try {
    await direct.query('SELECT 1');
    return;
  } catch (err) {
    if (!isMissingDatabaseError(err)) throw err;
  } finally {
    await direct.end().catch(() => undefined);
  }

  const maintenance = new URL(connectionString);
  maintenance.pathname = '/postgres';
  const admin = makePool(maintenance.toString(), 1);
  let client: PoolClient | null = null;
  try {
    client = await admin.connect();
    await client.query('SELECT pg_advisory_lock($1)', [DATABASE_CREATE_LOCK]);
    try {
      const found = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [database]);
      if (!found.rowCount) {
        try {
          const safe = database.replace(/"/g, '""');
          await client.query(`CREATE DATABASE "${safe}"`);
          log(`[db] created database ${database}`);
        } catch (err) {
          // Another process may have created it after our re-check; that is success.
          if (!isDuplicateDatabaseError(err)) throw err;
        }
      }
    } finally {
      await client.query('SELECT pg_advisory_unlock($1)', [DATABASE_CREATE_LOCK]).catch(() => undefined);
    }
  } finally {
    client?.release();
    await admin.end().catch(() => undefined);
  }
}

export function createPool(connectionString: string, max = 10) {
  const pool = new Pool(poolConfig(connectionString, max));
  // Never crash the process when Neon / idle connections drop while resting in the pool.
  pool.on('error', (err) => {
    console.warn(`[db] idle pool client closed (${err.message})`);
  });
  return pool;
}

export async function initSchema(pool: Pool) {
  await pool.query(SCHEMA);
}

/** Reads the whole saved state. Returns null for a fresh database. */
export async function loadDatabase(pool: Pool): Promise<Database | null> {
  const meta = await pool.query<{ version: number; seq: number; support: Database['support'] }>(
    'SELECT version, seq, support FROM app_meta WHERE id = 1',
  );
  if (!meta.rowCount) return null;
  const row = meta.rows[0];
  const db = { version: row.version, seq: row.seq, support: row.support, sessions: {} } as Database;
  const [collectionResults, sessions] = await Promise.all([
    Promise.all(
      COLLECTIONS.map(async ({ table, key }) => {
        const result = await pool.query<{ data: unknown }>(`SELECT data FROM ${table} ORDER BY position`);
        return [key, result.rows.map((r) => r.data)] as const;
      }),
    ),
    pool.query<{ token: string; user_id: string; created_at: Date; last_seen_at: Date }>(
      'SELECT token, user_id, created_at, last_seen_at FROM sessions ORDER BY token',
    ),
  ]);
  for (const [key, rows] of collectionResults) {
    (db as unknown as Record<string, unknown>)[key] = rows;
  }
  db.sessions = Object.fromEntries(sessions.rows.map((s) => [s.token, {
    userId: s.user_id,
    createdAt: new Date(s.created_at).toISOString(),
    lastSeenAt: new Date(s.last_seen_at).toISOString(),
  }]));
  return db;
}

async function upsertRows(
  client: PoolClient,
  table: string,
  rows: RowUpsert[],
) {
  const size = 100;
  for (let start = 0; start < rows.length; start += size) {
    const chunk = rows.slice(start, start + size);
    const params: unknown[] = [];
    const values = chunk.map((r, i) => {
      const base = i * 4;
      params.push(r.id, r.schoolId ?? null, r.position, JSON.stringify(r.data));
      return `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}::jsonb)`;
    });
    await client.query(
      `INSERT INTO ${table} (id, school_id, position, data) VALUES ${values.join(', ')}
       ON CONFLICT (id) DO UPDATE
       SET school_id = EXCLUDED.school_id, position = EXCLUDED.position, data = EXCLUDED.data`,
      params,
    );
  }
}

async function upsertSessions(client: PoolClient, rows: { token: string; userId: string; createdAt: string; lastSeenAt: string }[]) {
  const size = 100;
  for (let start = 0; start < rows.length; start += size) {
    const chunk = rows.slice(start, start + size);
    const params: string[] = [];
    const values = chunk.map((r, i) => {
      const base = i * 4;
      params.push(r.token, r.userId, r.createdAt, r.lastSeenAt);
      return `($${base + 1}, $${base + 2}, $${base + 3}::timestamptz, $${base + 4}::timestamptz)`;
    });
    await client.query(
      `INSERT INTO sessions (token, user_id, created_at, last_seen_at) VALUES ${values.join(', ')}
       ON CONFLICT (token) DO UPDATE
       SET user_id = EXCLUDED.user_id, created_at = EXCLUDED.created_at, last_seen_at = EXCLUDED.last_seen_at`,
      params,
    );
  }
}

async function upsertMeta(client: PoolClient, meta: { seq: number | null; version: number | null; support: unknown | null }, monotonicSeq: boolean) {
  const sets: string[] = [];
  const params: unknown[] = [];
  let n = 1;
  if (meta.version !== null) {
    sets.push(`version = $${n++}`);
    params.push(meta.version);
  }
  if (meta.support !== null) {
    sets.push(`support = $${n++}::jsonb`);
    params.push(JSON.stringify(meta.support));
  }
  if (meta.seq !== null) {
    sets.push(monotonicSeq ? `seq = GREATEST(seq, $${n++})` : `seq = $${n++}`);
    params.push(meta.seq);
  }
  if (!sets.length) return;
  await client.query(
    `UPDATE app_meta SET ${sets.join(', ')}, updated_at = now() WHERE id = 1`,
    params,
  );
}

function isConnectionDrop(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { code?: unknown; message?: unknown };
  if (e.code === 'ECONNRESET' || e.code === 'ETIMEDOUT' || e.code === 'EPIPE' || e.code === '57P01' || e.code === '57P02' || e.code === '57P03') {
    return true;
  }
  return typeof e.message === 'string' && /Connection terminated unexpectedly|connection timeout|socket hang up/i.test(e.message);
}

/**
 * Applies a captured row-level change set (runtime writes). Only changed rows are touched;
 * unrelated tables and rows are not rewritten.
 */
export async function applyChanges(pool: Pool, changes: DatabaseChanges) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const client = await pool.connect();
    let clientErrored = false;
    const onError = () => { clientErrored = true; };
    if (typeof client.on === 'function') client.on('error', onError);
    try {
      await client.query('BEGIN');
      for (const { table, key } of COLLECTIONS) {
        const batch = changes.collections[key];
        if (!batch) continue;
        if (batch.deletes.length) {
          await client.query(`DELETE FROM ${table} WHERE id = ANY($1::text[])`, [batch.deletes]);
        }
        if (batch.upserts.length) await upsertRows(client, table, batch.upserts);
      }
      if (changes.sessions.deletes.length) {
        await client.query('DELETE FROM sessions WHERE token = ANY($1::text[])', [changes.sessions.deletes]);
      }
      if (changes.sessions.upserts.length) await upsertSessions(client, changes.sessions.upserts);
      await upsertMeta(client, changes.meta, true);
      await client.query('COMMIT');
      return;
    } catch (e) {
      await client.query('ROLLBACK').catch(() => undefined);
      if (attempt === 0 && (clientErrored || isConnectionDrop(e))) {
        clientErrored = true;
        continue;
      }
      throw e;
    } finally {
      if (typeof client.off === 'function') client.off('error', onError);
      else if (typeof client.removeListener === 'function') client.removeListener('error', onError);
      client.release(clientErrored);
    }
  }
}

/**
 * Syncs a complete database object (startup bootstrap, migration, CLI restore) using
 * row-level upserts and targeted deletes. Never drops/recreates tables.
 */
export async function saveDatabase(pool: Pool, db: Database) {
  const client = await pool.connect();
  let clientErrored = false;
  const onError = () => { clientErrored = true; };
  if (typeof client.on === 'function') client.on('error', onError);
  try {
    await client.query('BEGIN');
    for (const { table, key } of COLLECTIONS) {
      const list = (db as unknown as Record<string, { id: string; schoolId?: string | null }[]>)[key] ?? [];
      const targetIds = new Set(list.map((r) => r.id));
      const existing = await client.query<{ id: string }>(`SELECT id FROM ${table}`);
      const remove = existing.rows.map((r) => r.id).filter((id) => !targetIds.has(id));
      if (remove.length) {
        for (let i = 0; i < remove.length; i += 500) {
          await client.query(`DELETE FROM ${table} WHERE id = ANY($1::text[])`, [remove.slice(i, i + 500)]);
        }
      }
      const rows: RowUpsert[] = list.map((data, position) => ({
        id: data.id,
        schoolId: data.schoolId ?? null,
        position,
        data,
      }));
      if (rows.length) await upsertRows(client, table, rows);
    }

    const targetTokens = new Set(Object.keys(db.sessions));
    const existingSessions = await client.query<{ token: string }>('SELECT token FROM sessions');
    const removeTokens = existingSessions.rows.map((r) => r.token).filter((t) => !targetTokens.has(t));
    if (removeTokens.length) {
      await client.query('DELETE FROM sessions WHERE token = ANY($1::text[])', [removeTokens]);
    }
    if (targetTokens.size) {
      await upsertSessions(client, Object.entries(db.sessions).map(([token, s]) => ({
        token, userId: s.userId, createdAt: s.createdAt, lastSeenAt: s.lastSeenAt,
      })));
    }

    await client.query(
      `INSERT INTO app_meta (id, version, seq, support, updated_at)
       VALUES (1, $1, $2, $3::jsonb, now())
       ON CONFLICT (id) DO UPDATE
       SET version = excluded.version, seq = excluded.seq, support = excluded.support, updated_at = now()`,
      [db.version, db.seq, JSON.stringify(db.support)],
    );
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK').catch(() => undefined);
    if (isConnectionDrop(e)) clientErrored = true;
    throw e;
  } finally {
    if (typeof client.off === 'function') client.off('error', onError);
    else if (typeof client.removeListener === 'function') client.removeListener('error', onError);
    client.release(clientErrored);
  }
}

/** Restores a JSON recovery backup created by backupBeforeMigration (rollback path). */
export async function restoreDatabaseBackup(pool: Pool, backup: unknown): Promise<Database> {
  if (!backup || typeof backup !== 'object') throw new Error('Invalid database backup.');
  const db = backup as Partial<Database>;
  if (typeof db.version !== 'number' || typeof db.seq !== 'number'
    || !db.support || typeof db.support !== 'object'
    || !Array.isArray(db.schools) || !Array.isArray(db.users) || !db.sessions || typeof db.sessions !== 'object') {
    throw new Error('Backup does not look like a Kaksha ERP database snapshot.');
  }
  for (const { key } of COLLECTIONS) {
    if (!Array.isArray((db as unknown as Record<string, unknown>)[key])) {
      throw new Error(`Backup is missing collection ${key}.`);
    }
  }
  await saveDatabase(pool, db as Database);
  return db as Database;
}

/**
 * Brings an older saved database up to the current schema without touching school data.
 */
export function migrate(db: Database): Database {
  if (db.version < 8) db.sessions = {};
  db.staffAttendance ??= [];
  db.staffRequests ??= [];
  db.faceTemplates ??= [];
  db.kioskDevices ??= [];
  db.faceJobs ??= [];
  if (db.version < 11) {
    const configured = new Set<string>();
    for (const device of db.kioskDevices) configured.add(device.schoolId);
    for (const template of db.faceTemplates) configured.add(template.schoolId);
    for (const school of db.schools) {
      school.modules ??= [];
      if (configured.has(school.id) && !school.modules.includes('face_attendance')) school.modules.push('face_attendance');
    }
  }
  // v12: FCM push tokens collection for Web & Android notifications.
  db.fcmTokens ??= [];
  // v13: Persistent platform announcements & subject-wise attendance.
  db.platformBroadcasts ??= [];
  const defaultSubByClass = new Map<string, string>();
  for (const t of db.teaching) {
    if (!defaultSubByClass.has(t.classId)) defaultSubByClass.set(t.classId, t.subjectId);
  }
  for (const a of db.attendance) {
    if (!a.subjectId) {
      const subId = defaultSubByClass.get(a.classId)
        ?? db.subjects.find((s) => s.schoolId === a.schoolId)?.id
        ?? 'legacy_general';
      a.subjectId = subId;
    }
  }
  // v14: Enable read-only fee ledger visibility for student accounts by default.
  if (db.version < 14) {
    for (const school of db.schools) {
      if (school.settings) school.settings.studentsCanSeeFees = true;
    }
  }
  db.version = DB_VERSION;
  return db;
}

/** Writes a JSON recovery copy before a migration runs. Returns the file path. */
export async function backupBeforeMigration(db: Database, dir = path.join(process.cwd(), 'backups')): Promise<string> {
  await mkdir(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const file = path.join(dir, `pre-migration-v${db.version}-${stamp}.json`);
  await writeFile(file, JSON.stringify(db, null, 2), 'utf8');
  return file;
}

export async function bootstrap(pool: Pool): Promise<Database> {
  await initSchema(pool);
  const saved = await loadDatabase(pool);
  if (!saved) {
    const fresh = createEmptyDatabase();
    await saveDatabase(pool, fresh);
    console.log(`[db] initialized clean production database (schema version ${DB_VERSION})`);
    return fresh;
  }
  if (saved.version === DB_VERSION) return saved;
  if (saved.version > DB_VERSION) {
    throw new Error(`The database is schema v${saved.version}, newer than this app (v${DB_VERSION}). Update the app or restore a backup.`);
  }
  const file = await backupBeforeMigration(saved);
  console.log(`[db] backup written to ${file}`);
  const from = saved.version;
  const upgraded = migrate(saved);
  await saveDatabase(pool, upgraded);
  console.log(`[db] upgraded schema ${from} → ${DB_VERSION} without reseeding`);
  return upgraded;
}
