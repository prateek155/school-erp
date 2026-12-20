/**
 * Browser origin policy shared by the Express server and tests.
 *
 * Same-origin requests are always allowed. When ALLOWED_ORIGINS is configured, it is the
 * complete cross-origin allow-list. When it is unset, only same-origin requests are allowed
 * in production; loopback development servers (Flutter Web dev server/Vite) remain usable
 * outside production. Missing Origin headers (native apps, curl, the camera agent) are not
 * browser cross-origin requests and are allowed.
 */

/** Parses an origin or URL into its canonical scheme://host[:port] form. */
export function normalizeOrigin(value: string | undefined | null): string | null {
  const raw = (value ?? '').trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    return url.origin.toLowerCase();
  } catch {
    return null;
  }
}

/** Parses a comma-separated ALLOWED_ORIGINS value into canonical origins. */
export function parseAllowedOrigins(value: string | undefined | null): Set<string> {
  const out = new Set<string>();
  for (const part of (value ?? '').split(',')) {
    const origin = normalizeOrigin(part);
    if (origin) out.add(origin);
  }
  return out;
}

export function isLoopbackOrigin(origin: string): boolean {
  try {
    const host = new URL(origin).hostname.toLowerCase();
    return host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]';
  } catch {
    return false;
  }
}

/** Canonical origin of the API request itself, honouring Express `trust proxy` settings. */
export function requestOrigin(protocol: string | undefined, host: string | undefined): string | null {
  if (!host) return null;
  return normalizeOrigin(`${protocol || 'http'}://${host}`);
}

export interface OriginPolicy {
  allowedOrigins: ReadonlySet<string>;
  allowLoopbackDev: boolean;
}

export function isOriginAllowed(
  originHeader: string | undefined | null,
  requestOriginValue: string | null,
  policy: OriginPolicy,
): boolean {
  if (!originHeader) return true;
  const origin = normalizeOrigin(originHeader);
  if (!origin) return false;
  if (requestOriginValue && origin === requestOriginValue) return true;
  if (policy.allowedOrigins.has(origin)) return true;
  if (policy.allowedOrigins.size === 0 && policy.allowLoopbackDev && isLoopbackOrigin(origin)) return true;
  return false;
}

/** Validates an incoming X-Request-Id or creates a new unpredictable one. */
export function requestIdFromHeader(incoming: string | undefined | null, generate: () => string): string {
  const raw = (incoming ?? '').trim();
  if (/^[A-Za-z0-9._-]{8,64}$/.test(raw)) return raw;
  return generate();
}
