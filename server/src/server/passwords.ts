/**
 * Password hashing for the API server. scrypt with a per-password random salt; the
 * encoded string carries the parameters so hashes stay verifiable if the cost changes:
 *
 *   scrypt$N$r$p$salt$hash
 */
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

const N = 16384;
const R = 8;
const P = 1;
const KEY_BYTES = 32;

export function hashPassword(password: string, salt = randomBytes(16).toString('hex')): string {
  const key = scryptSync(password, salt, KEY_BYTES, { N, r: R, p: P });
  return `scrypt$${N}$${R}$${P}$${salt}$${key.toString('hex')}`;
}

export function verifyPassword(password: string, stored: string | undefined): boolean {
  if (!stored) return false;
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [, n, r, p, salt, expected] = parts;
  const key = scryptSync(password, salt, KEY_BYTES, { N: Number(n), r: Number(r), p: Number(p) });
  const want = Buffer.from(expected, 'hex');
  return key.length === want.length && timingSafeEqual(key, want);
}

/** A readable temporary password for a newly created account, e.g. Kaksha-7f3a91. */
export function temporaryPassword(): string {
  return `Kaksha-${randomBytes(3).toString('hex')}`;
}
