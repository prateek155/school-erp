/**
 * Phase 3 security tests: verified PostgreSQL TLS, safer face threshold, origin policy,
 * structured logging/request IDs, database creation race handling and timeout ordering.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Pool, PoolClient } from 'pg';
import { acquireInstanceLock, ensureDatabase, isMissingDatabaseError, poolConfig } from '../server/database';
import { faceMatchThreshold, DEFAULT_FACE_MATCH_THRESHOLD } from '../server/src/server/face';
import {
  isOriginAllowed, isLoopbackOrigin, normalizeOrigin, parseAllowedOrigins, requestIdFromHeader,
} from '../server/src/server/httpSecurity';
import { logEvent, redactLogText, safeError } from '../server/src/server/logger';
import { WindowLimiter } from '../server/src/server/rateLimit';
import {
  BROWSER_CLIENT_TIMEOUT_MS, DB_CONNECT_TIMEOUT_MS, DEFAULT_API_REQUEST_TIMEOUT_MS,
} from '../server/src/server/timeouts';

const ENV_KEYS = [
  'DATABASE_SSL_CA', 'PGSSLROOTCERT', 'PGSSLMODE', 'FACE_MATCH_THRESHOLD',
] as const;

let savedEnv: Record<string, string | undefined>;
let tempDir = '';

beforeEach(async () => {
  savedEnv = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
  for (const key of ENV_KEYS) delete process.env[key];
  tempDir = await mkdtemp(path.join(tmpdir(), 'kaksha-security-'));
});

afterEach(async () => {
  for (const key of ENV_KEYS) {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  }
  if (tempDir) await rm(tempDir, { recursive: true, force: true });
});

const sslOf = (config: ReturnType<typeof poolConfig>) => config.ssl as { rejectUnauthorized?: boolean; ca?: string } | undefined;

describe('PostgreSQL TLS verification (H1)', () => {
  it('verifies certificates for sslmode=require, verify modes and managed Neon URLs', () => {
    for (const url of [
      'postgresql://user:pass@db.example/app?sslmode=require',
      'postgresql://user:pass@db.example/app?sslmode=verify-full',
      'postgresql://user:pass@ep-example.neon.tech/app',
    ]) {
      const config = poolConfig(url);
      expect(sslOf(config)?.rejectUnauthorized).toBe(true);
      expect(String(config.connectionString)).not.toContain('sslmode=');
    }
    process.env.PGSSLMODE = 'verify-ca';
    expect(sslOf(poolConfig('postgresql://user:pass@db.example/app'))?.rejectUnauthorized).toBe(true);
  });

  it('keeps sslmode=disable unencrypted and honours a custom CA from env or a file', async () => {
    expect(poolConfig('postgresql://user:pass@db.example/app?sslmode=disable').ssl).toBeUndefined();

    const pem = '-----BEGIN CERTIFICATE-----\\nMIIBfake\\n-----END CERTIFICATE-----';
    process.env.DATABASE_SSL_CA = pem;
    expect(sslOf(poolConfig('postgresql://user:pass@db.example/app?sslmode=require'))?.ca).toBe(pem.replace(/\\n/g, '\n'));

    delete process.env.DATABASE_SSL_CA;
    const caPath = path.join(tempDir, 'provider-ca.pem');
    await writeFile(caPath, '-----BEGIN CERTIFICATE-----\nMIIBfile\n-----END CERTIFICATE-----\n');
    process.env.PGSSLROOTCERT = caPath;
    expect(sslOf(poolConfig('postgresql://user:pass@db.example/app?sslmode=require'))?.ca).toContain('MIIBfile');

    process.env.PGSSLROOTCERT = path.join(tempDir, 'missing.pem');
    expect(() => poolConfig('postgresql://user:pass@db.example/app?sslmode=require')).toThrow(/TLS CA file/);
  });
});

describe('face match threshold (H4)', () => {
  it('defaults to 0.50 and ignores unsafe or malformed values', () => {
    expect(DEFAULT_FACE_MATCH_THRESHOLD).toBe(0.5);
    expect(faceMatchThreshold()).toBe(0.5);
    process.env.FACE_MATCH_THRESHOLD = '0.4';
    expect(faceMatchThreshold()).toBe(0.5);
    process.env.FACE_MATCH_THRESHOLD = '0.55';
    expect(faceMatchThreshold()).toBe(0.55);
    process.env.FACE_MATCH_THRESHOLD = '0.99';
    expect(faceMatchThreshold()).toBe(0.99);
    for (const bad of ['0', '-1', '1', '1.2', 'abc', '']) {
      process.env.FACE_MATCH_THRESHOLD = bad;
      expect(faceMatchThreshold()).toBe(0.5);
    }
  });
});

describe('browser origin policy (H5)', () => {
  it('normalises allow-list entries and rejects malformed origins', () => {
    const allowed = parseAllowedOrigins('https://ERP.Example/, http://localhost:5173, not-a-url, javascript:alert(1)');
    expect([...allowed].sort()).toEqual(['http://localhost:5173', 'https://erp.example']);
    expect(normalizeOrigin('https://erp.example/path?q=1')).toBe('https://erp.example');
    expect(normalizeOrigin('not-a-url')).toBeNull();
  });

  it('allows same-origin and configured origins but denies unknown cross-origin POSTs', () => {
    const requestOrigin = 'https://erp.example';
    const production = { allowedOrigins: new Set<string>(), allowLoopbackDev: false };
    expect(isOriginAllowed(undefined, requestOrigin, production)).toBe(true);
    expect(isOriginAllowed('https://erp.example', requestOrigin, production)).toBe(true);
    expect(isOriginAllowed('https://evil.example', requestOrigin, production)).toBe(false);
    expect(isOriginAllowed('https://localhost:5173', requestOrigin, production)).toBe(false);

    const dev = { allowedOrigins: new Set<string>(), allowLoopbackDev: true };
    expect(isOriginAllowed('http://localhost:5173', 'http://localhost:8787', dev)).toBe(true);
    expect(isOriginAllowed('http://127.0.0.1:5173', 'http://localhost:8787', dev)).toBe(true);
    expect(isOriginAllowed('https://evil.example', 'http://localhost:8787', dev)).toBe(false);
    expect(isLoopbackOrigin('http://[::1]:5173')).toBe(true);

    const configured = { allowedOrigins: parseAllowedOrigins('https://family.example'), allowLoopbackDev: false };
    expect(isOriginAllowed('https://family.example', requestOrigin, configured)).toBe(true);
    expect(isOriginAllowed('https://family.example.evil.test', requestOrigin, configured)).toBe(false);
    expect(isOriginAllowed('https://erp.example', requestOrigin, configured)).toBe(true);
  });
});

describe('structured diagnostics and request IDs (M3)', () => {
  it('accepts safe request IDs, replaces hostile ones and redacts secrets from logs', () => {
    expect(requestIdFromHeader('req_abc-123.4', () => 'generated')).toBe('req_abc-123.4');
    for (const bad of ['short', 'bad value', 'x'.repeat(65), 'line\nbreak']) {
      expect(requestIdFromHeader(bad, () => 'generated')).toBe('generated');
    }
    expect(requestIdFromHeader(undefined, () => 'generated')).toBe('generated');

    const redacted = redactLogText('connect postgresql://user:secret@db.example/app with Bearer abc.def.ghi');
    expect(redacted).not.toContain('secret');
    expect(redacted).not.toContain('abc.def.ghi');
    expect(redacted).toContain('postgresql://***@db.example');
    expect(redacted).toContain('Bearer ***');

    const error = safeError(Object.assign(new Error('failed at postgresql://user:secret@db.example'), { password: 'leak' }));
    expect(error).toEqual({ name: 'Error', message: 'failed at postgresql://***@db.example' });
    expect(safeError('plain failure')).toEqual({ name: 'Error', message: 'plain failure' });
    expect(safeError({ secret: 'value' })).toEqual({ name: 'Error', message: 'Non-error value thrown' });
  });

  it('writes JSON log lines without arbitrary error properties', () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    try {
      logEvent('info', 'test_event', { requestId: 'req_12345678', method: 'signIn' });
      expect(log).toHaveBeenCalledTimes(1);
      const line = String(log.mock.calls[0][0]);
      const parsed = JSON.parse(line) as Record<string, unknown>;
      expect(parsed).toMatchObject({ level: 'info', event: 'test_event', requestId: 'req_12345678', method: 'signIn' });
      expect(parsed.ts).toEqual(expect.any(String));
    } finally {
      log.mockRestore();
    }
  });
});

describe('database creation detection and races (M5)', () => {
  it('recognises missing-database errors by code or message', () => {
    expect(isMissingDatabaseError({ code: '3D000' })).toBe(true);
    expect(isMissingDatabaseError(new Error('database "kaksha" does not exist'))).toBe(true);
    expect(isMissingDatabaseError({ code: '28P01', message: 'password authentication failed' })).toBe(false);
    expect(isMissingDatabaseError(null)).toBe(false);
  });

  const fakeClient = (queries: (sql: string, params?: unknown[]) => Promise<{ rowCount: number }>) => {
    const release = vi.fn();
    const client = {
      query: vi.fn(queries),
      release,
    } as unknown as PoolClient;
    return { client, release };
  };

  it('returns after a successful direct connection without opening a maintenance pool', async () => {
    const end = vi.fn(async () => undefined);
    const createPool = vi.fn(() => ({ query: vi.fn(async () => ({ rowCount: 1 })), end } as unknown as Pool));
    await ensureDatabase('postgresql://user:pass@db.example/app', { createPool, log: () => undefined });
    expect(createPool).toHaveBeenCalledTimes(1);
    expect(end).toHaveBeenCalledTimes(1);
  });

  it('rethrows unrelated connection failures without attempting creation', async () => {
    const createPool = vi.fn(() => ({
      query: vi.fn(async () => { throw Object.assign(new Error('bad password'), { code: '28P01' }); }),
      end: vi.fn(async () => undefined),
    } as unknown as Pool));
    await expect(ensureDatabase('postgresql://user:pass@db.example/app', { createPool, log: () => undefined }))
      .rejects.toThrow('bad password');
    expect(createPool).toHaveBeenCalledTimes(1);
  });

  it('creates a missing database under an advisory lock and tolerates a concurrent creator', async () => {
    let created = false;
    const queries: string[] = [];
    const { client, release } = fakeClient(async (sql) => {
      queries.push(sql);
      if (sql.startsWith('SELECT 1 FROM pg_database')) return { rowCount: 0 };
      if (sql.startsWith('CREATE DATABASE')) {
        if (created) throw Object.assign(new Error('database "kaksha" already exists'), { code: '42P04' });
        created = true;
      }
      return { rowCount: 1 };
    });
    const end = vi.fn(async () => undefined);
    const createPool = vi.fn((target: string) => {
      if (target.includes('/app')) {
        return {
          query: vi.fn(async () => { throw Object.assign(new Error('database "app" does not exist'), { code: '3D000' }); }),
          end: vi.fn(async () => undefined),
        } as unknown as Pool;
      }
      return { connect: vi.fn(async () => client), end } as unknown as Pool;
    });
    const log = vi.fn();
    await ensureDatabase('postgresql://user:pass@db.example/app', { createPool, log });
    expect(createPool).toHaveBeenCalledTimes(2);
    expect(queries.some((q) => q.startsWith('SELECT pg_advisory_lock'))).toBe(true);
    expect(queries.some((q) => q.startsWith('CREATE DATABASE'))).toBe(true);
    expect(queries.some((q) => q.startsWith('SELECT pg_advisory_unlock'))).toBe(true);
    expect(release).toHaveBeenCalledTimes(1);
    expect(end).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith('[db] created database app');

    // A second attempt sees the database already present and does not issue CREATE again.
    created = true;
    queries.length = 0;
    const existingClient = fakeClient(async (sql) => {
      queries.push(sql);
      return { rowCount: sql.startsWith('SELECT 1 FROM pg_database') ? 1 : 1 };
    });
    const createPool2 = vi.fn((target: string) => target.includes('/app')
      ? {
        query: vi.fn(async () => { throw Object.assign(new Error('missing'), { code: '3D000' }); }),
        end: vi.fn(async () => undefined),
      } as unknown as Pool
      : { connect: vi.fn(async () => existingClient.client), end: vi.fn(async () => undefined) } as unknown as Pool);
    await ensureDatabase('postgresql://user:pass@db.example/app', { createPool: createPool2, log });
    expect(queries.some((q) => q.startsWith('CREATE DATABASE'))).toBe(false);
  });
});

describe('timeout hierarchy (M7)', () => {
  it('keeps database connect < API request < browser client, and the Dart client matches', () => {
    expect(DB_CONNECT_TIMEOUT_MS).toBeLessThan(DEFAULT_API_REQUEST_TIMEOUT_MS);
    expect(DEFAULT_API_REQUEST_TIMEOUT_MS).toBeLessThan(BROWSER_CLIENT_TIMEOUT_MS);
    const dart = readFileSync(path.resolve('lib/data/services/api_client.dart'), 'utf8');
    expect(dart).toContain('.timeout(const Duration(seconds: 25))');
  });
});

describe('bounded in-memory rate limits and single replica (M2/M4)', () => {
  it('enforces request windows, failure blocks, expiry sweeps and a key cap', () => {
    let now = 1_000_000;
    const limiter = new WindowLimiter(3, () => now);
    expect(limiter.allow('ip-a', 2, 1_000)).toBe(true);
    expect(limiter.allow('ip-a', 2, 1_000)).toBe(true);
    expect(limiter.allow('ip-a', 2, 1_000)).toBe(false);
    now += 1_001;
    expect(limiter.allow('ip-a', 2, 1_000)).toBe(true);

    const failures = new WindowLimiter(3, () => now);
    failures.fail('login', 2, 1_000);
    expect(failures.blockedUntil('login')).toBe(0);
    failures.fail('login', 2, 1_000);
    expect(failures.blockedUntil('login')).toBe(now + 1_000);
    failures.clear('login');
    expect(failures.blockedUntil('login')).toBe(0);

    const bounded = new WindowLimiter(2, () => now);
    bounded.allow('a', 10, 60_000);
    bounded.allow('b', 10, 60_000);
    bounded.allow('c', 10, 60_000);
    expect(bounded.size).toBe(2);

    const sweep = new WindowLimiter(10, () => now);
    sweep.allow('expired', 10, 100);
    now += 101;
    sweep.sweep();
    expect(sweep.size).toBe(0);
  });

  it('refuses a second API instance and releases the advisory lock once', async () => {
    const unlock = vi.fn(async () => ({ rowCount: 1 }));
    const release = vi.fn();
    const lockedClient = {
      query: vi.fn(async (sql: string) => sql.startsWith('SELECT pg_try_advisory_lock')
        ? { rows: [{ locked: true }] }
        : unlock()),
      release,
    } as unknown as PoolClient;
    const pool = { connect: vi.fn(async () => lockedClient) } as unknown as Pool;
    const lock = await acquireInstanceLock(pool);
    await lock.release();
    await lock.release();
    expect(unlock).toHaveBeenCalledTimes(1);
    expect(release).toHaveBeenCalledTimes(1);

    const busyRelease = vi.fn();
    const busyPool = {
      connect: vi.fn(async () => ({
        query: vi.fn(async () => ({ rows: [{ locked: false }] })),
        release: busyRelease,
      })),
    } as unknown as Pool;
    await expect(acquireInstanceLock(busyPool)).rejects.toThrow(/exactly one API process/);
    expect(busyRelease).toHaveBeenCalledTimes(1);
  });

  it('handles unexpected Neon/Postgres idle client termination on the instance lock without crashing', async () => {
    const firstClient = new EventEmitter() as EventEmitter & { query: ReturnType<typeof vi.fn>; release: ReturnType<typeof vi.fn> };
    firstClient.query = vi.fn(async () => ({ rows: [{ locked: true }] }));
    firstClient.release = vi.fn();
    const secondClient = new EventEmitter() as EventEmitter & { query: ReturnType<typeof vi.fn>; release: ReturnType<typeof vi.fn> };
    secondClient.query = vi.fn(async () => ({ rows: [{ locked: true }] }));
    secondClient.release = vi.fn();

    let n = 0;
    const pool = {
      connect: vi.fn(async () => (n++ === 0 ? firstClient : secondClient)),
    } as unknown as Pool;

    const lock = await acquireInstanceLock(pool);
    expect(() => firstClient.emit('error', new Error('Connection terminated unexpectedly'))).not.toThrow();
    expect(firstClient.release).toHaveBeenCalledWith(true);
    await lock.release();
  });
});

describe('verified face model downloads (M6)', () => {
  it('pins model SHA-256 digests and verifies downloads before replacing files', () => {
    const source = readFileSync(path.resolve('face-service/face_engine.py'), 'utf8');
    expect(source).toContain('YUNET_SHA256 = "8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4"');
    expect(source).toContain('SFACE_SHA256 = "0ba9fbfa01b5270c96627c4ef784da859931e02f04419c829e83484087c34e79"');
    expect(source).toContain('hashlib.sha256');
    expect(source).toContain('_download_verified');
    expect(source).toContain('SHA-256 mismatch');
    expect(source).not.toContain('urlretrieve');
  });
});

describe('portal URL names and per-portal web icons', () => {
  it('configures dedicated Render service names and icon assets for student, faculty, school-admin, and super-admin', () => {
    const renderYaml = readFileSync(path.resolve('render.yaml'), 'utf8');
    for (const slug of ['super-admin', 'school-admin', 'faculty', 'student']) {
      expect(renderYaml).toContain(`name: ${slug}`);
      expect(renderYaml).toContain(`configure_portal_web.mjs ${slug}`);
      expect(readFileSync(path.resolve('web', 'portal-icons', slug, 'favicon.png')).length).toBeGreaterThan(100);
      expect(readFileSync(path.resolve('web', 'portal-icons', slug, 'Icon-192.png')).length).toBeGreaterThan(500);
      expect(readFileSync(path.resolve('web', 'portal-icons', slug, 'Icon-512.png')).length).toBeGreaterThan(1000);
      expect(readFileSync(path.resolve('assets', 'icons', `${slug}.png`)).length).toBeGreaterThan(1000);
    }
  });
});
