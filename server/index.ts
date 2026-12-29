/**
 * Node API server for Kaksha ERP.
 *
 * - Connects to Neon PostgreSQL (with automatic SSL/TLS) or local PostgreSQL.
 * - Verifies Firebase Auth ID tokens + manages Firebase Auth users & FCM push via firebase-admin.
 * - Serves POST /api/rpc (for Flutter Web & Android clients across the 4 portal origins)
 *   and /api/agent/* (for the school-side CCTV camera agent).
 */
import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import express, { type NextFunction, type Request, type Response } from 'express';
import { loginIdFor } from './src/domain/accounts';
import { agent } from './src/server/api.agent';
import { api as localApi } from './src/server/api.local';
import { ApiError } from './src/server/authz';
import { flushPersistence, getDb, hydrateDb, save, setPersistence } from './src/server/db';
import {
  isOriginAllowed, normalizeOrigin, parseAllowedOrigins, requestIdFromHeader, requestOrigin,
} from './src/server/httpSecurity';
import { logEvent, safeError } from './src/server/logger';
import { hashPassword } from './src/server/passwords';
import { WindowLimiter } from './src/server/rateLimit';
import { DEFAULT_API_REQUEST_TIMEOUT_MS } from './src/server/timeouts';
import { applyChanges, acquireInstanceLock, bootstrap, createPool, ensureDatabase } from './database';
import { initFirebaseAdmin, isFirebaseReady, syncFirebaseUser } from './firebase';

const databaseUrl = process.env.DATABASE_URL ?? 'postgresql://postgres@127.0.0.1:5433/kaksha_erp';
const port = Number(process.env.API_PORT ?? process.env.PORT ?? 8787);

const positive = (value: string | undefined, fallback: number) => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

const TRUST_PROXY = Number(process.env.TRUST_PROXY ?? 0);
const ALLOWED_ORIGINS = parseAllowedOrigins(process.env.ALLOWED_ORIGINS);
const ALLOW_LOOPBACK_ORIGINS = process.env.NODE_ENV !== 'production';
const ORIGIN_POLICY = { allowedOrigins: ALLOWED_ORIGINS, allowLoopbackDev: ALLOW_LOOPBACK_ORIGINS };
const API_REQUEST_TIMEOUT_MS = positive(process.env.API_REQUEST_TIMEOUT_MS, DEFAULT_API_REQUEST_TIMEOUT_MS);

const RPC_PER_MINUTE = positive(process.env.RPC_PER_MINUTE, 600);
const LOGIN_MAX_FAILURES = positive(process.env.LOGIN_MAX_FAILURES, 5);
const LOGIN_MAX_IP_FAILURES = positive(process.env.LOGIN_MAX_IP_FAILURES, 50);
const LOGIN_WINDOW_MS = positive(process.env.LOGIN_WINDOW_MINUTES, 15) * 60 * 1000;
const LOOKUP_PER_MINUTE = positive(process.env.LOOKUP_PER_MINUTE, 8);
const LOOKUP_PER_ID_MINUTE = positive(process.env.LOOKUP_PER_ID_MINUTE, 5);
const HELP_PER_MINUTE = positive(process.env.HELP_PER_MINUTE, 60);
const AGENT_PER_MINUTE = positive(process.env.AGENT_PER_MINUTE, 600);
const AGENT_PAIR_PER_MINUTE = positive(process.env.AGENT_PAIR_PER_MINUTE, 20);

const RATE_LIMIT_MAX_KEYS = Math.floor(positive(process.env.RATE_LIMIT_MAX_KEYS, 50_000));
const requestLimiter = new WindowLimiter(RATE_LIMIT_MAX_KEYS);
const loginFailureLimiter = new WindowLimiter(RATE_LIMIT_MAX_KEYS);
const ipFailureLimiter = new WindowLimiter(RATE_LIMIT_MAX_KEYS);

const withinLimit = (key: string, limit: number, windowMs: number): boolean =>
  requestLimiter.allow(key, limit, windowMs);

function blockUntil(ip: string, loginId: string): number {
  return Math.max(
    loginFailureLimiter.blockedUntil(`${ip}|${loginId}`),
    ipFailureLimiter.blockedUntil(ip),
  );
}

function recordFailure(ip: string, loginId: string) {
  loginFailureLimiter.fail(`${ip}|${loginId}`, LOGIN_MAX_FAILURES, LOGIN_WINDOW_MS);
  ipFailureLimiter.fail(ip, LOGIN_MAX_IP_FAILURES, LOGIN_WINDOW_MS);
}

function clearFailures(ip: string, loginId: string) {
  loginFailureLimiter.clear(`${ip}|${loginId}`);
  ipFailureLimiter.clear(ip);
}

const sweeper = setInterval(() => {
  requestLimiter.sweep();
  loginFailureLimiter.sweep();
  ipFailureLimiter.sweep();
}, 60_000);
sweeper.unref();

interface RequestWithId extends Request { requestId?: string }

const requestIdOf = (req: Request | Response): string => {
  const stored = (req as RequestWithId).requestId;
  if (stored) return stored;
  const header = (req as Response).getHeader?.('X-Request-Id');
  return typeof header === 'string' ? header : '';
};

function errorPayload(e: unknown, requestId?: string, context: Record<string, unknown> = {}) {
  const idField = requestId ? { requestId } : {};
  if (e instanceof ApiError) {
    return { ok: false, error: { code: e.code, message: e.message, fields: e.fields, ...idField } };
  }
  logEvent('error', 'api_unexpected_error', { requestId, ...context, error: safeError(e, true) });
  return { ok: false, error: { code: 'invalid', message: 'The server could not complete the request.', ...idField } };
}

async function main() {
  console.log(`[db] connecting to ${databaseUrl.replace(/:\/\/[^@]*@/, '://***@')}`);
  await ensureDatabase(databaseUrl);
  const pool = createPool(databaseUrl);
  const instanceLock = await acquireInstanceLock(pool);
  const state = await bootstrap(pool);
  hydrateDb(state);
  setPersistence((changes) => applyChanges(pool, changes));
  console.log(`[db] ready (${state.schools.length} schools, ${state.users.length} accounts)`);

  initFirebaseAdmin();
  const hasSuperAdmin = state.users.some((u) => u.role === 'platform' && u.active);
  if (!hasSuperAdmin) {
    const bootEmail = process.env.SUPER_ADMIN_EMAIL?.trim().toLowerCase();
    const bootPassword = process.env.SUPER_ADMIN_PASSWORD ?? '';
    const bootName = process.env.SUPER_ADMIN_NAME?.trim() || 'Platform Owner';
    if (bootEmail && bootPassword.length >= 6) {
      const db = getDb();
      const id = `usr_${db.seq++}`;
      const user = {
        id,
        schoolId: null,
        role: 'platform' as const,
        name: bootName,
        email: bootEmail,
        active: true,
        loginId: loginIdFor(id, 'platform'),
        passwordHash: await hashPassword(bootPassword),
        mustChangePassword: false,
      };
      db.users.push(user);
      await syncFirebaseUser(user, bootPassword);
      await save();
      console.log(`[setup] provisioned initial Super Admin: ${user.loginId} (${user.email})`);
    } else {
      console.log('[setup] no Super Admin exists yet. Run: npm run setup:superadmin');
    }
  }

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', TRUST_PROXY);
  app.use((req, res, next) => {
    const id = requestIdFromHeader(req.get('x-request-id'), () => randomUUID());
    (req as RequestWithId).requestId = id;
    res.setHeader('X-Request-Id', id);
    next();
  });
  app.use(express.json({ limit: '10mb' }));

  // ── Security & CORS headers (supports the 4 separate Flutter Web portal domains) ──
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    if (process.env.NODE_ENV === 'production') {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }

    const origin = req.get('origin');
    const reqOrigin = requestOrigin(req.protocol, req.get('host'));
    const allowed = isOriginAllowed(origin, reqOrigin, ORIGIN_POLICY);
    if (origin && allowed) {
      res.setHeader('Access-Control-Allow-Origin', normalizeOrigin(origin) ?? origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Request-Id');
      res.setHeader('Access-Control-Expose-Headers', 'X-Request-Id');
    } else if (origin) {
      res.setHeader('Vary', 'Origin');
    }
    if (req.method === 'OPTIONS') {
      if (!allowed) {
        res.status(403).json({
          ok: false,
          error: { code: 'forbidden', message: 'This origin is not allowed to call the API.', requestId: requestIdOf(req) },
        });
        return;
      }
      res.status(204).end();
      return;
    }
    next();
  });

  // Every /api request from a disallowed browser origin is rejected, not only preflights.
  app.use('/api', (req, res, next) => {
    const origin = req.get('origin');
    const reqOrigin = requestOrigin(req.protocol, req.get('host'));
    if (origin && !isOriginAllowed(origin, reqOrigin, ORIGIN_POLICY)) {
      logEvent('warn', 'api_origin_rejected', {
        requestId: requestIdOf(req),
        origin: normalizeOrigin(origin) ?? 'invalid',
        method: req.method,
        path: req.path,
      });
      res.status(403).json({
        ok: false,
        error: { code: 'forbidden', message: 'This origin is not allowed to call the API.', requestId: requestIdOf(req) },
      });
      return;
    }
    next();
  });

  const jsonError = (res: Response, status: number, code: string, message: string) => {
    const requestId = requestIdOf(res);
    res.status(status).json({ ok: false, error: { code, message, ...(requestId ? { requestId } : {}) } });
  };
  const rateLimited = (res: Response, message: string, retryAfterSeconds = 60) => {
    res.setHeader('Retry-After', String(Math.max(1, Math.ceil(retryAfterSeconds))));
    jsonError(res, 429, 'invalid', message);
  };
  const agentStatus = (e: unknown) => {
    if (!(e instanceof ApiError)) return 500;
    if (e.code === 'unauthenticated') return 401;
    if (e.code === 'forbidden' || e.code === 'suspended' || e.code === 'module_disabled') return 403;
    if (e.code === 'not_found') return 404;
    return 400;
  };
  const agentError = (res: Response, e: unknown) => {
    const requestId = requestIdOf(res);
    const idField = requestId ? { requestId } : {};
    if (e instanceof ApiError) {
      res.status(agentStatus(e)).json({ ok: false, error: { code: e.code, message: e.message, fields: e.fields, ...idField } });
      return;
    }
    logEvent('error', 'agent_unexpected_error', { requestId, error: safeError(e, true) });
    res.status(500).json({ ok: false, error: { code: 'invalid', message: 'The server could not complete the request.', ...idField } });
  };
  const bearer = (req: Request) => {
    const match = /^Bearer\s+(.+)$/i.exec(req.get('authorization') ?? '');
    return match ? match[1].trim() : null;
  };
  const clientIp = (req: Request) => req.ip ?? req.socket.remoteAddress ?? 'unknown';

  app.get('/api/health', async (req, res) => {
    try {
      await pool.query('SELECT 1');
      res.json({
        ok: true,
        database: 'postgresql',
        firebase: isFirebaseReady(),
      });
    } catch (e) {
      res.status(503).json(errorPayload(e, requestIdOf(req), { route: '/api/health' }));
    }
  });

  app.post('/api/rpc', (req, res) => {
    const body = req.body as { method?: unknown; args?: unknown } | undefined;
    const method = typeof body?.method === 'string' ? body.method : '';
    const args = Array.isArray(body?.args) ? [...body.args] : [];
    const started = Date.now();
    const ip = clientIp(req);

    if (!withinLimit(`rpc:${ip}`, RPC_PER_MINUTE, 60_000)) {
      logEvent('warn', 'rpc_rate_limited', { requestId: requestIdOf(req), ip, method });
      rateLimited(res, 'Too many requests. Please wait a moment and try again.');
      return;
    }

    let loginId = '';
    if (method === 'signIn' || method === 'resolveSignInEmail') {
      loginId = typeof args[0] === 'string' ? args[0].trim().toLowerCase() : '';
      const until = blockUntil(ip, loginId);
      if (until > Date.now()) {
        const minutes = Math.max(1, Math.ceil((until - Date.now()) / 60_000));
        rateLimited(res, `Too many failed sign-in attempts. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`, (until - Date.now()) / 1000);
        return;
      }
    }
    if (method === 'resolveSignInEmail' && !withinLimit(`lookup:${ip}`, LOOKUP_PER_MINUTE, 60_000)) {
      logEvent('warn', 'lookup_rate_limited', { requestId: requestIdOf(req), ip, method });
      rateLimited(res, 'Too many lookup requests. Please wait a minute and try again.');
      return;
    }
    if (method === 'resolveSignInEmail' && loginId && !withinLimit(`lookupId:${ip}|${loginId}`, LOOKUP_PER_ID_MINUTE, 60_000)) {
      logEvent('warn', 'lookup_id_rate_limited', { requestId: requestIdOf(req), ip });
      rateLimited(res, 'Too many sign-in checks for that account. Wait a minute and try again.');
      return;
    }
    if (method === 'resolveSignInEmail' && !withinLimit(`help:${ip}`, HELP_PER_MINUTE, 60_000)) {
      rateLimited(res, 'Too many lookups. Please wait a minute and try again.');
      return;
    }

    // Allow Authorization: Bearer <firebaseIdToken> to populate arg[0] when omitted by clients.
    const headerToken = bearer(req);
    const publicMethods = new Set(['signIn', 'firebaseSignIn', 'resolveSignInEmail']);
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

    const job = invoke();
    job.then(
      (result) => {
        if (method === 'signIn' || method === 'firebaseSignIn') clearFailures(ip, loginId);
        logEvent('info', 'rpc_ok', { requestId: requestIdOf(req), method, durationMs: Date.now() - started });
        res.json({ ok: true, result });
      },
      (error) => {
        const durationMs = Date.now() - started;
        const requestId = requestIdOf(req);
        if (method === 'signIn' && error instanceof ApiError && error.code === 'unauthenticated') {
          recordFailure(ip, loginId);
          logEvent('warn', 'sign_in_failed', { requestId, ip, hasLoginId: !!loginId, durationMs });
        }
        if (error instanceof ApiError) {
          logEvent('warn', 'rpc_failed', {
            requestId, method, durationMs, code: error.code,
          });
        }
        res.json(errorPayload(error, requestId, { method, durationMs }));
      },
    );
  });

  app.post('/api/agent/pair', async (req, res) => {
    const ip = clientIp(req);
    if (!withinLimit(`agent-pair:${ip}`, AGENT_PAIR_PER_MINUTE, 60_000)) {
      rateLimited(res, 'Too many pairing attempts. Wait a minute and try again.');
      return;
    }
    const body = (req.body ?? {}) as { code?: unknown; agentVersion?: unknown };
    try {
      const result = await agent.pair({
        code: typeof body.code === 'string' ? body.code : '',
        agentVersion: typeof body.agentVersion === 'string' ? body.agentVersion : '',
      });
      res.json({ ok: true, result });
    } catch (e) {
      agentError(res, e);
    }
  });

  app.post('/api/agent/heartbeat', async (req, res) => {
    const ip = clientIp(req);
    if (!withinLimit(`agent:${ip}`, AGENT_PER_MINUTE, 60_000)) {
      rateLimited(res, 'Too many agent requests. Wait a moment and try again.');
      return;
    }
    const body = (req.body ?? {}) as { cameraStatus?: unknown; cameraDetail?: unknown; agentVersion?: unknown };
    try {
      const result = await agent.heartbeat(bearer(req), {
        cameraStatus: typeof body.cameraStatus === 'string' ? body.cameraStatus : '',
        cameraDetail: typeof body.cameraDetail === 'string' ? body.cameraDetail : '',
        agentVersion: typeof body.agentVersion === 'string' ? body.agentVersion : '',
      });
      res.json({ ok: true, result });
    } catch (e) {
      agentError(res, e);
    }
  });

  app.post('/api/agent/next-job', async (req, res) => {
    const ip = clientIp(req);
    if (!withinLimit(`agent:${ip}`, AGENT_PER_MINUTE, 60_000)) {
      rateLimited(res, 'Too many agent requests. Wait a moment and try again.');
      return;
    }
    try {
      const result = await agent.nextJob(bearer(req));
      res.json({ ok: true, result });
    } catch (e) {
      agentError(res, e);
    }
  });

  app.post('/api/agent/jobs/:id/result', async (req, res) => {
    const ip = clientIp(req);
    if (!withinLimit(`agent:${ip}`, AGENT_PER_MINUTE, 60_000)) {
      rateLimited(res, 'Too many agent requests. Wait a moment and try again.');
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    try {
      const result = await agent.reportJob(bearer(req), String(req.params.id ?? ''), body);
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
      portals: ['super-admin', 'school-admin', 'faculty', 'student'],
    });
  });

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (res.headersSent) return;
    const type = (err as { type?: string } | null)?.type;
    if (type === 'entity.too.large') {
      res.status(413).json({
        ok: false,
        error: { code: 'invalid', message: 'That upload is too large.', requestId: requestIdOf(res) },
      });
      return;
    }
    logEvent('error', 'api_request_error', { requestId: requestIdOf(res), error: safeError(err, true) });
    res.status(400).json({
      ok: false,
      error: { code: 'invalid', message: 'The request could not be read.', requestId: requestIdOf(res) },
    });
  });

  const server = app.listen(port, () => {
    console.log(`[api] listening on http://127.0.0.1:${port}`);
  });
  // Keep the timeout chain ordered: PostgreSQL connect 15s < API request 20s < browser client 25s.
  server.requestTimeout = API_REQUEST_TIMEOUT_MS;
  server.headersTimeout = Math.min(15_000, API_REQUEST_TIMEOUT_MS);

  let closing = false;
  const close = async () => {
    if (closing) return;
    closing = true;
    clearInterval(sweeper);
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await flushPersistence().catch(() => undefined);
    await instanceLock.release().catch(() => undefined);
    await pool.end();
    process.exit(0);
  };
  process.on('SIGINT', () => void close());
  process.on('SIGTERM', () => void close());
}

main().catch((e) => {
  logEvent('error', 'api_startup_failed', { error: safeError(e, true) });
  process.exit(1);
});
