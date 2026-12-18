/**
 * PostgreSQL persistence for Kaksha ERP (supports Neon serverless PostgreSQL with SSL/TLS
 * as well as local PostgreSQL clusters).
 *
 * Schema v12 adds `fcm_tokens` for Web & Android push notifications.
 */
import { Pool, type PoolClient, type PoolConfig } from 'pg';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Database } from './src/domain/types';
import { createEmptyDatabase, DB_VERSION } from './src/server/seed';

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
  return process.env.PGSSLMODE === 'require';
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
  return {
    connectionString: cleanUrl,
    max,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 15_000,
    ...(ssl ? { ssl: { rejectUnauthorized: false } } : {}),
  };
}

/**
 * Verifies the target database is reachable.
 * On Neon PostgreSQL, the database (`neondb`) already exists and roles normally do not have
 * CREATEDB on `/postgres`, so we test the target URL directly first and only attempt creation
 * when PostgreSQL reports 3D000 (database does not exist).
 */
export async function ensureDatabase(connectionString: string) {
  const url = new URL(connectionString);
  const database = decodeURIComponent(url.pathname.replace(/^\//, ''));
  if (!database) throw new Error('DATABASE_URL must include a database name.');

  const direct = new Pool(poolConfig(connectionString, 1));
  try {
    await direct.query('SELECT 1');
    return;
  } catch (err) {
    const pgCode = (err as { code?: string } | null)?.code;
    if (pgCode !== '3D000') throw err;
  } finally {
    await direct.end().catch(() => undefined);
  }

  const maintenance = new URL(connectionString);
  maintenance.pathname = '/postgres';
  const admin = new Pool(poolConfig(maintenance.toString(), 1));
  try {
    const found = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [database]);
    if (!found.rowCount) {
      const safe = database.replace(/"/g, '""');
      await admin.query(`CREATE DATABASE "${safe}"`);
      console.log(`[db] created database ${database}`);
    }
  } finally {
    await admin.end();
  }
}

export function createPool(connectionString: string) {
  return new Pool(poolConfig(connectionString, 10));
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
  for (const { table, key } of COLLECTIONS) {
    const result = await pool.query<{ data: unknown }>(`SELECT data FROM ${table} ORDER BY position`);
    (db as unknown as Record<string, unknown>)[key] = result.rows.map((r) => r.data);
  }
  const sessions = await pool.query<{ token: string; user_id: string; created_at: Date; last_seen_at: Date }>(
    'SELECT token, user_id, created_at, last_seen_at FROM sessions ORDER BY token',
  );
  db.sessions = Object.fromEntries(sessions.rows.map((s) => [s.token, {
    userId: s.user_id,
    createdAt: new Date(s.created_at).toISOString(),
    lastSeenAt: new Date(s.last_seen_at).toISOString(),
  }]));
  return db;
}

async function insertChunk(
  client: PoolClient,
  table: string,
  rows: { id: string; schoolId?: string | null; position: number; data: unknown }[],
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
    await client.query(`INSERT INTO ${table} (id, school_id, position, data) VALUES ${values.join(', ')}`, params);
  }
}

/** Replaces the saved state in one transaction. */
export async function saveDatabase(pool: Pool, db: Database) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    for (const { table, key } of COLLECTIONS) {
      const list = (db as unknown as Record<string, { id: string; schoolId?: string | null }[]>)[key] ?? [];
      await client.query(`DELETE FROM ${table}`);
      await insertChunk(client, table, list.map((data, position) => ({ id: data.id, schoolId: data.schoolId, position, data })));
    }
    await client.query('DELETE FROM sessions');
    const tokens = Object.entries(db.sessions);
    if (tokens.length) {
      const params: string[] = [];
      const values = tokens.map(([token, session], i) => {
        const base = i * 4;
        params.push(token, session.userId, session.createdAt, session.lastSeenAt);
        return `($${base + 1}, $${base + 2}, $${base + 3}::timestamptz, $${base + 4}::timestamptz)`;
      });
      await client.query(
        `INSERT INTO sessions (token, user_id, created_at, last_seen_at) VALUES ${values.join(', ')}`,
        params,
      );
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
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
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
  db.version = DB_VERSION;
  return db;
}

/** Writes a JSON recovery copy before a migration runs. Returns the file path. */
export async function backupBeforeMigration(db: Database): Promise<string> {
  const dir = path.join(process.cwd(), 'backups');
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
