/**
 * Node API server for Kaksha ERP.
 *
 * - Connects to Neon PostgreSQL (with automatic SSL/TLS) or local PostgreSQL.
 * - Verifies Firebase Auth ID tokens + manages Firebase Auth users & FCM push via firebase-admin.
 * - Serves POST /api/rpc (for Flutter Web & Android clients across the 4 portal origins)
 *   and /api/agent/* (for the school-side CCTV camera agent).
 */
import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import { loginIdFor } from './src/domain/accounts';
import { ApiError } from './src/server/authz';
import { agent } from './src/server/api.agent';
import { api as localApi } from './src/server/api.local';
import { hydrateDb, setPersistence } from './src/server/db';
import { hashPassword } from './src/server/passwords';
import { bootstrap, createPool, ensureDatabase, saveDatabase } from './database';
import { initFirebaseAdmin, isFirebaseReady, syncFirebaseUser } from './firebase';

const databaseUrl = process.env.DATABASE_URL ?? 'postgresql://postgres@127.0.0.1:5433/kaksha_erp';
const port = Number(process.env.API_PORT ?? process.env.PORT ?? 8787);

const positive = (value: string | undefined, fallback: number) => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

const TRUST_PROXY = Number(process.env.TRUST_PROXY ?? 0);
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean);

const RPC_PER_MINUTE = positive(process.env.RPC_PER_MINUTE, 600);
const LOGIN_MAX_FAILURES = positive(process.env.LOGIN_MAX_FAILURES, 5);
const LOGIN_MAX_IP_FAILURES = positive(process.env.LOGIN_MAX_IP_FAILURES, 50);
const LOGIN_WINDOW_MS = positive(process.env.LOGIN_WINDOW_MINUTES, 15) * 60 * 1000;
const HELP_PER_MINUTE = positive(process.env.HELP_PER_MINUTE, 60);
const AGENT_PER_MINUTE = positive(process.env.AGENT_PER_MINUTE, 600);
const AGENT_PAIR_PER_MINUTE = positive(process.env.AGENT_PAIR_PER_MINUTE, 20);

interface Bucket { count: number; resetAt: number; blockedUntil: number }
const buckets = new Map<string, Bucket>();

function withinLimit(key: string, limit: number, windowMs: number): boolean {
  const now = Date.now();
  const bucket = buckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs, blockedUntil: 0 });
    return true;
  }
  if (bucket.count >= limit) return false;
  bucket.count += 1;
  return true;
}

const loginFailures = new Map<string, Bucket>();
const ipFailures = new Map<string, Bucket>();

function bumpFailures(map: Map<string, Bucket>, key: string, max: number) {
  const now = Date.now();
  const bucket = map.get(key);
  if (!bucket || bucket.resetAt <= now) {
    map.set(key, { count: 1, resetAt: now + LOGIN_WINDOW_MS, blockedUntil: 0 });
    return;
  }
  bucket.count += 1;
  if (bucket.count >= max) bucket.blockedUntil = now + LOGIN_WINDOW_MS;
}

function blockUntil(ip: string, loginId: string): number {
  const now = Date.now();
  const forId = loginFailures.get(`${ip}|${loginId}`);
  const forIp = ipFailures.get(ip);
  return Math.max(forId && forId.blockedUntil > now ? forId.blockedUntil : 0, forIp && forIp.blockedUntil > now ? forIp.blockedUntil : 0);
}

function recordFailure(ip: string, loginId: string) {
  bumpFailures(loginFailures, `${ip}|${loginId}`, LOGIN_MAX_FAILURES);
  bumpFailures(ipFailures, ip, LOGIN_MAX_IP_FAILURES);
}

function clearFailures(ip: string, loginId: string) {
  loginFailures.delete(`${ip}|${loginId}`);
  ipFailures.delete(ip);
}

const sweeper = setInterval(() => {
  const now = Date.now();
  for (const [key, bucket] of buckets) if (bucket.resetAt <= now) buckets.delete(key);
  for (const map of [loginFailures, ipFailures]) {
    for (const [key, bucket] of map) if (bucket.resetAt <= now && bucket.blockedUntil <= now) map.delete(key);
  }
}, 60_000);
sweeper.unref();

function errorPayload(e: unknown) {
  if (e instanceof ApiError) {
    return { ok: false, error: { code: e.code, message: e.message, fields: e.fields } };
  }
  console.error('[api] unexpected error', e);
  return { ok: false, error: { code: 'invalid', message: 'The server could not complete the request.' } };
}

function isOriginAllowed(origin: string | undefined): boolean {
  if (!origin) return true;
  if (ALLOWED_ORIGINS.length) return ALLOWED_ORIGINS.includes(origin);
  return /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin);
}

async function main() {
  console.log(`[db] connecting to ${databaseUrl.replace(/:\/\/[^@]*@/, '://***@')}`);
  await ensureDatabase(databaseUrl);
  const pool = createPool(databaseUrl);
  const state = await bootstrap(pool);
  hydrateDb(state);
  setPersistence((next) => saveDatabase(pool, next));
  console.log(`[db] ready (${state.schools.length} schools, ${state.users.length} accounts)`);

  initFirebaseAdmin();
  const hasSuperAdmin = state.users.some((u) => u.role === 'platform' && u.active);
  if (!hasSuperAdmin) {
    const bootEmail = process.env.SUPER_ADMIN_EMAIL?.trim().toLowerCase();
    const bootPassword = process.env.SUPER_ADMIN_PASSWORD ?? '';
    const bootName = process.env.SUPER_ADMIN_NAME?.trim() || 'Platform Owner';
    if (bootEmail && bootPassword.length >= 6) {
      const id = `usr_${state.seq++}`;
      const user = {
        id,
        schoolId: null,
        role: 'platform' as const,
        name: bootName,
        email: bootEmail,
        active: true,
        loginId: loginIdFor(id, 'platform'),
        passwordHash: hashPassword(bootPassword),
        mustChangePassword: false,
      };
      state.users.push(user);
      await syncFirebaseUser(user, bootPassword);
      await saveDatabase(pool, state);
      console.log(`[setup] provisioned initial Super Admin: ${user.loginId} (${user.email})`);
    } else {
      console.log('[setup] no Super Admin exists yet. Run: npm run setup:superadmin');
    }
  }

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', TRUST_PROXY);
  app.use(express.json({ limit: '10mb' }));

  // ── Security & CORS headers (supports the 4 separate Flutter Web portal domains) ──
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    if (process.env.NODE_ENV === 'production') {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }

    const origin = req.get('origin');
    if (origin && isOriginAllowed(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    }
    if (req.method === 'OPTIONS') {
      if (origin && !isOriginAllowed(origin)) {
        res.status(403).json({ ok: false, error: { code: 'forbidden', message: 'This origin is not allowed to call the API.' } });
        return;
      }
      res.status(204).end();
      return;
    }
    next();
  });

  app.use('/api', (req, res, next) => {
    const origin = req.get('origin');
    if (req.method !== 'GET' && origin && ALLOWED_ORIGINS.length && !ALLOWED_ORIGINS.includes(origin)) {
      res.status(403).json({ ok: false, error: { code: 'forbidden', message: 'This origin is not allowed to call the API.' } });
      return;
    }
    next();
  });

  let queue: Promise<unknown> = Promise.resolve();
  const enqueue = <T,>(fn: () => Promise<T>): Promise<T> => {
    const job = queue.then(fn);
    queue = job.catch(() => undefined);
    return job;
  };
  const jsonError = (res: Response, status: number, code: string, message: string) => {
    res.status(status).json({ ok: false, error: { code, message } });
  };
  const agentStatus = (e: unknown) => {
    if (!(e instanceof ApiError)) return 500;
    if (e.code === 'unauthenticated') return 401;
    if (e.code === 'forbidden' || e.code === 'suspended' || e.code === 'module_disabled') return 403;
    if (e.code === 'not_found') return 404;
    return 400;
  };
  const agentError = (res: Response, e: unknown) => {
    if (e instanceof ApiError) {
      res.status(agentStatus(e)).json({ ok: false, error: { code: e.code, message: e.message, fields: e.fields } });
      return;
    }
    console.error('[agent] unexpected error', e);
    res.status(500).json({ ok: false, error: { code: 'invalid', message: 'The server could not complete the request.' } });
  };
  const bearer = (req: Request) => {
    const match = /^Bearer\s+(.+)$/i.exec(req.get('authorization') ?? '');
    return match ? match[1].trim() : null;
  };
  const clientIp = (req: Request) => req.ip ?? req.socket.remoteAddress ?? 'unknown';

  app.get('/api/health', async (_req, res) => {
    try {
      await pool.query('SELECT 1');
      res.json({
        ok: true,
        database: 'postgresql',
        firebase: isFirebaseReady(),
      });
    } catch (e) {
      res.status(503).json({ ok: false, error: errorPayload(e).error });
    }
  });

  app.post('/api/rpc', (req, res) => {
    const body = req.body as { method?: unknown; args?: unknown } | undefined;
    const method = typeof body?.method === 'string' ? body.method : '';
    const args = Array.isArray(body?.args) ? [...body.args] : [];
    const started = Date.now();
    const ip = clientIp(req);

    if (!withinLimit(`rpc:${ip}`, RPC_PER_MINUTE, 60_000)) {
      jsonError(res, 429, 'invalid', 'Too many requests. Please wait a moment and try again.');
      return;
    }

    let loginId = '';
    if (method === 'signIn' || method === 'resolveSignInEmail') {
      loginId = typeof args[0] === 'string' ? args[0].trim().toLowerCase() : '';
      const until = blockUntil(ip, loginId);
      if (until > Date.now()) {
        const minutes = Math.max(1, Math.ceil((until - Date.now()) / 60_000));
        jsonError(res, 429, 'invalid', `Too many failed sign-in attempts. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`);
        return;
      }
    }
    if ((method === 'passwordHelp' || method === 'resolveSignInEmail') && !withinLimit(`help:${ip}`, HELP_PER_MINUTE, 60_000)) {
      jsonError(res, 429, 'invalid', 'Too many lookups. Please wait a minute and try again.');
      return;
    }

    // Allow Authorization: Bearer <firebaseIdToken> to populate arg[0] when omitted by clients.
    const headerToken = bearer(req);
    const publicMethods = new Set(['signIn', 'firebaseSignIn', 'resolveSignInEmail', 'passwordHelp']);
    if (headerToken && !publicMethods.has(method) && (args.length === 0 || args[0] === null || args[0] === undefined)) {
      if (args.length === 0) args.push(headerToken);
      else args[0] = headerToken;
    }

    const invoke = async () => {
      const fn = (localApi as unknown as Record<string, unknown>)[method];
      if (!method || !Object.prototype.hasOwnProperty.call(localApi, method) || typeof fn !== 'function') {
        throw new ApiError('not_found', 'Unknown service method.');
      }
      return (fn as (...a: unknown[]) => unknown)(...args);
    };

    const isReadMethod = new Set([
      'me', 'reference', 'listEvents', 'adminDashboard', 'listStudents', 'getStudent',
      'listGuardians', 'listTeachers', 'listAdmissions', 'listUsers', 'passwordResetTargets', 'schoolAudit',
      'platformDashboard', 'platformSchools', 'platformSchool', 'platformUsers', 'platformAudit',
      'attendanceRegister', 'attendanceOverview', 'studentAttendance', 'timetable',
      'listExams', 'examDetail', 'marksSheet', 'examResults', 'reportCard',
      'listInvoices', 'studentInvoices', 'listAnnouncements', 'listThreads', 'listHomework',
      'teacherDashboard', 'classRoster', 'familyOverview', 'exportData',
      'staffAttendanceReport', 'listStaffRequests', 'resolveSignInEmail', 'passwordHelp',
    ]).has(method);

    const job = isReadMethod ? invoke() : enqueue(invoke);
    job.then(
      (result) => {
        if (method === 'signIn' || method === 'firebaseSignIn') clearFailures(ip, loginId);
        console.log(`[api] ${method} ok ${Date.now() - started}ms`);
        res.json({ ok: true, result });
      },
      (error) => {
        if (method === 'signIn' && error instanceof ApiError && error.code === 'unauthenticated') {
          recordFailure(ip, loginId);
          console.log(`[api] sign-in failure from ${ip} for ${loginId ? 'a supplied ID' : 'no ID'}`);
        }
        console.log(`[api] ${method} failed ${Date.now() - started}ms: ${error instanceof Error ? error.message : error}`);
        res.json(errorPayload(error));
      },
    );
  });

  app.post('/api/agent/pair', async (req, res) => {
    const ip = clientIp(req);
    if (!withinLimit(`agent-pair:${ip}`, AGENT_PAIR_PER_MINUTE, 60_000)) {
      jsonError(res, 429, 'invalid', 'Too many pairing attempts. Wait a minute and try again.');
      return;
    }
    const body = (req.body ?? {}) as { code?: unknown; agentVersion?: unknown };
    try {
      const result = await enqueue(() => agent.pair({
        code: typeof body.code === 'string' ? body.code : '',
        agentVersion: typeof body.agentVersion === 'string' ? body.agentVersion : '',
      }));
      res.json({ ok: true, result });
    } catch (e) {
      agentError(res, e);
    }
  });

  app.post('/api/agent/heartbeat', async (req, res) => {
    const ip = clientIp(req);
    if (!withinLimit(`agent:${ip}`, AGENT_PER_MINUTE, 60_000)) {
      jsonError(res, 429, 'invalid', 'Too many agent requests. Wait a moment and try again.');
      return;
    }
    const body = (req.body ?? {}) as { cameraStatus?: unknown; cameraDetail?: unknown; agentVersion?: unknown };
    try {
      const result = await enqueue(() => agent.heartbeat(bearer(req), {
        cameraStatus: typeof body.cameraStatus === 'string' ? body.cameraStatus : '',
        cameraDetail: typeof body.cameraDetail === 'string' ? body.cameraDetail : '',
        agentVersion: typeof body.agentVersion === 'string' ? body.agentVersion : '',
      }));
      res.json({ ok: true, result });
    } catch (e) {
      agentError(res, e);
    }
  });

  app.post('/api/agent/next-job', async (req, res) => {
    const ip = clientIp(req);
    if (!withinLimit(`agent:${ip}`, AGENT_PER_MINUTE, 60_000)) {
      jsonError(res, 429, 'invalid', 'Too many agent requests. Wait a moment and try again.');
      return;
    }
    try {
      const result = await enqueue(() => agent.nextJob(bearer(req)));
      res.json({ ok: true, result });
    } catch (e) {
      agentError(res, e);
    }
  });

  app.post('/api/agent/jobs/:id/result', async (req, res) => {
    const ip = clientIp(req);
    if (!withinLimit(`agent:${ip}`, AGENT_PER_MINUTE, 60_000)) {
      jsonError(res, 429, 'invalid', 'Too many agent requests. Wait a moment and try again.');
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    try {
      const result = await enqueue(() => agent.reportJob(bearer(req), String(req.params.id ?? ''), body));
      res.json({ ok: true, result });
    } catch (e) {
      agentError(res, e);
    }
  });

  app.use('/api', (_req, res) => {
    res.status(404).json({ ok: false, error: { code: 'not_found', message: 'Unknown API route.' } });
  });

  app.get('/', (_req, res) => {
    res.json({
      ok: true,
      service: 'kaksha-erp-api',
      database: 'postgresql',
      firebase: isFirebaseReady(),
      portals: ['platform', 'admin', 'faculty', 'family'],
    });
  });

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (res.headersSent) return;
    const type = (err as { type?: string } | null)?.type;
    if (type === 'entity.too.large') {
      res.status(413).json({ ok: false, error: { code: 'invalid', message: 'That upload is too large.' } });
      return;
    }
    console.error('[api] request error', err);
    res.status(400).json({ ok: false, error: { code: 'invalid', message: 'The request could not be read.' } });
  });

  app.listen(port, () => {
    console.log(`[api] listening on http://127.0.0.1:${port}`);
  });

  const close = async () => {
    clearInterval(sweeper);
    await pool.end();
    process.exit(0);
  };
  process.on('SIGINT', () => void close());
  process.on('SIGTERM', () => void close());
}

main().catch((e) => {
  console.error('[api] startup failed:', e instanceof Error ? e.message : e);
  process.exit(1);
});
