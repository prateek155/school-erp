/**
 * Password hashing for the API server. scrypt with a per-password random salt; the
 * encoded string carries the parameters so hashes stay verifiable if the cost changes:
 *
 *   scrypt$N$r$p$salt$hash
 *
 * Derivation is asynchronous (libuv thread pool), so sign-in and account changes never
 * block the Node.js event loop while hashing.
 */
import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

const N = 16384;
const R = 8;
const P = 1;
const KEY_BYTES = 32;

function derive(password: string, salt: string | Buffer, keylen: number, options: { N: number; r: number; p: number }): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, keylen, options, (err, key) => {
      if (err) reject(err);
      else resolve(key);
    });
  });
}

export async function hashPassword(password: string, salt = randomBytes(16).toString('hex')): Promise<string> {
  const key = await derive(password, salt, KEY_BYTES, { N, r: R, p: P });
  return `scrypt$${N}$${R}$${P}$${salt}$${key.toString('hex')}`;
}

export async function verifyPassword(password: string, stored: string | undefined): Promise<boolean> {
  if (!stored) return false;
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [, n, r, p, salt, expected] = parts;
  const params = { N: Number(n), r: Number(r), p: Number(p) };
  if (![params.N, params.r, params.p].every((v) => Number.isInteger(v) && v > 0)) return false;
  if (!salt || !/^[0-9a-f]+$/i.test(expected) || expected.length % 2 !== 0) return false;
  const want = Buffer.from(expected, 'hex');
  if (want.length === 0) return false;
  try {
    const key = await derive(password, salt, want.length, params);
    return key.length === want.length && timingSafeEqual(key, want);
  } catch {
    return false;
  }
}

/** A readable temporary password for a newly created account, e.g. Kaksha-7f3a91. */
export function temporaryPassword(): string {
  return `Kaksha-${randomBytes(3).toString('hex')}`;
}
