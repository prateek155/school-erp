/**
 * Optional school logo handling.
 *
 * Logos are stored as small PNG/JPEG/WebP data URLs directly on the school row so they
 * follow the existing JSON persistence and reach every portal without a separate file
 * service. Inputs are size-limited and checked by magic bytes before being stored.
 */
import type { School } from '../domain/types';
import { ApiError } from './authz';

export const SCHOOL_LOGO_MAX_BYTES = 1_000_000;
/** 1 MB of bytes becomes about 1.34 MB of base64 text; allow a little room for headers. */
const SCHOOL_LOGO_MAX_DATA_URL_CHARS = 1_400_000;

type LogoMime = 'image/png' | 'image/jpeg' | 'image/webp';

const LOGO_DATA_URL = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=\s]+)$/;

function sniffLogo(bytes: Buffer): LogoMime | null {
  if (
    bytes.length >= 8
    && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47
    && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a
  ) return 'image/png';
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (
    bytes.length >= 12
    && bytes.toString('ascii', 0, 4) === 'RIFF'
    && bytes.toString('ascii', 8, 12) === 'WEBP'
  ) return 'image/webp';
  return null;
}

function parseLogo(value: unknown): { mime: LogoMime; bytes: Buffer } | null {
  if (typeof value !== 'string') return null;
  const raw = value.trim();
  if (!raw || raw.length > SCHOOL_LOGO_MAX_DATA_URL_CHARS) return null;
  const match = LOGO_DATA_URL.exec(raw);
  if (!match) return null;
  const compact = match[2].replace(/\s+/g, '');
  // Reject malformed base64 instead of silently decoding a truncated prefix.
  if (!compact || compact.length % 4 === 1) return null;
  const bytes = Buffer.from(compact, 'base64');
  return { mime: match[1] as LogoMime, bytes };
}

/** Returns a field-level validation message, or false when the logo is acceptable. */
export function schoolLogoProblem(value: unknown): string | false {
  if (value === undefined || value === null) return false;
  if (typeof value !== 'string') return 'Choose a PNG, JPEG or WebP logo image.';
  const raw = value.trim();
  if (!raw) return false;
  if (raw.length > SCHOOL_LOGO_MAX_DATA_URL_CHARS) return 'Choose a school logo under 1 MB.';
  const parsed = parseLogo(raw);
  if (!parsed) return 'Choose a PNG, JPEG or WebP logo image.';
  if (!parsed.bytes.length) return 'The selected logo file is empty.';
  if (parsed.bytes.length > SCHOOL_LOGO_MAX_BYTES) return 'Choose a school logo under 1 MB.';
  const sniffed = sniffLogo(parsed.bytes);
  if (!sniffed || sniffed !== parsed.mime) return 'The file does not look like a valid PNG, JPEG or WebP image.';
  return false;
}

/** Canonical stored form, or undefined when the value is empty/invalid. */
export function cleanSchoolLogo(value: unknown): string | undefined {
  const parsed = parseLogo(value);
  if (!parsed || !parsed.bytes.length || parsed.bytes.length > SCHOOL_LOGO_MAX_BYTES) return undefined;
  const mime = sniffLogo(parsed.bytes);
  if (!mime || mime !== parsed.mime) return undefined;
  return `data:${mime};base64,${parsed.bytes.toString('base64')}`;
}

/**
 * Applies a logo update while preserving existing logos for older clients that do not send
 * the field at all. An explicit empty string or null removes the logo.
 */
export function applySchoolLogo(school: Pick<School, 'logo'>, value: unknown): void {
  if (value === undefined) return;
  if (value === null || (typeof value === 'string' && !value.trim())) {
    delete school.logo;
    return;
  }
  const logo = cleanSchoolLogo(value);
  if (!logo) throw new ApiError('invalid', 'Some details need attention. Check the highlighted fields.', { logo: 'Choose a valid PNG, JPEG or WebP logo under 1 MB.' });
  school.logo = logo;
}
