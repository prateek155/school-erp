/**
 * Shared face-attendance rules and kiosk secrets.
 *
 * The cloud ERP never receives camera frames and never talks to a camera. A paired school
 * attendance kiosk captures from the school's IP/CCTV camera, checks liveness and returns
 * one averaged SFace embedding for a single short-lived job. The ERP matches that embedding
 * with the signed-in teacher's template and records the outcome.
 *
 * Tests call the service layer directly; the Python agent is exercised through the agent
 * service functions with fake camera results.
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { ID, KioskDevice, LivenessAction } from '../domain/types';
import { ApiError } from './authz';

export type { FacePurpose, LivenessAction } from '../domain/types';

export const INSTRUCTIONS: Record<LivenessAction, string> = {
  blink_turn_left: 'Blink once, then slowly turn your head to your left.',
  blink_turn_right: 'Blink once, then slowly turn your head to your right.',
};

function positive(value: string | undefined, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

/** How long a kiosk job stays valid before the agent must finish it. */
export const faceJobTtlMs = () => positive(process.env.KIOSK_JOB_TTL_SECONDS, 90) * 1000;
/** How long an agent pairing code stays valid before the office must issue new setup codes. */
export const pairingTtlMs = () => positive(process.env.KIOSK_PAIRING_TTL_MINUTES, 30) * 60 * 1000;
/** An agent that has not sent a heartbeat for this long is shown as offline. */
export const kioskOfflineMs = () => positive(process.env.KIOSK_OFFLINE_SECONDS, 45) * 1000;

export const newPairingCode = () => randomBytes(18).toString('base64url');
export const newKioskKey = () => randomBytes(32).toString('base64url');
export const newAgentToken = () => randomBytes(32).toString('base64url');
export const newJobId = (): ID => `fjob_${randomBytes(12).toString('base64url')}`;
export const newDeviceId = (): ID => `kiosk_${randomBytes(8).toString('base64url')}`;

/** One-way hash used for pairing codes, agent tokens, kiosk keys and duplicate checks. */
export const hashSecret = (value: string) => createHash('sha256').update(value).digest('hex');

/** Constant-time check that a raw secret belongs to a stored hash. */
export function secretMatches(raw: unknown, storedHash: string): boolean {
  if (typeof raw !== 'string' || !raw || !storedHash) return false;
  const a = Buffer.from(hashSecret(raw), 'hex');
  const b = Buffer.from(storedHash, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}

export function randomLivenessAction(): LivenessAction {
  return randomBytes(1)[0] % 2 === 0 ? 'blink_turn_left' : 'blink_turn_right';
}

/**
 * Is a paired kiosk currently usable for face check-in? Both the agent heartbeat and its
 * camera must be healthy. The ERP stays online when this is false; only face check-in pauses.
 */
export function isKioskOnline(device: KioskDevice, now = Date.now()): boolean {
  if (device.status !== 'active' || !device.pairedAt || device.cameraStatus !== 'online' || !device.lastSeenAt) return false;
  const seen = Date.parse(device.lastSeenAt);
  return Number.isFinite(seen) && now - seen <= kioskOfflineMs();
}

export const KIOSK_OFFLINE_MESSAGE =
  'The school attendance camera is offline right now. Face check-in is paused; ask the school office to mark attendance manually, or try again when the camera is back.';

export function validEmbedding(value: unknown): value is number[] {
  return Array.isArray(value) && value.length >= 64 && value.length <= 512 && value.every((n) => typeof n === 'number' && Number.isFinite(n));
}

export function normalizeEmbedding(values: number[]): number[] {
  const norm = Math.sqrt(values.reduce((sum, v) => sum + v * v, 0));
  if (!Number.isFinite(norm) || norm <= 0) throw new ApiError('invalid', 'The face template could not be read. Enrol again at the school kiosk.');
  return values.map((v) => v / norm);
}

export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length !== b.length) return -1;
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
  const denom = Math.sqrt(na) * Math.sqrt(nb);
  return denom > 0 ? dot / denom : -1;
}

/**
 * Minimum acceptable SFace cosine similarity. 0.50 keeps unrelated faces out while still
 * tolerating normal lighting/angle variation; weaker values (0.40 and below) are rejected
 * even if configured through the environment.
 */
export const DEFAULT_FACE_MATCH_THRESHOLD = 0.5;

export const faceMatchThreshold = () => {
  const raw = process.env.FACE_MATCH_THRESHOLD;
  if (raw === undefined || raw.trim() === '') return DEFAULT_FACE_MATCH_THRESHOLD;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0.4 && n <= 0.99 ? n : DEFAULT_FACE_MATCH_THRESHOLD;
};

export interface LiveFaceInput {
  live?: unknown;
  blink?: unknown;
  turn?: unknown;
  faces?: unknown;
  quality?: unknown;
  samples?: unknown;
  embedding?: unknown;
  reason?: unknown;
}

export interface LiveFace {
  embedding: number[];
  samples: number;
  quality: number;
}

/**
 * Validates the agent's liveness result before anything is stored. Frames are not part of
 * this payload and are never accepted by the ERP.
 */
export function requireLiveEmbedding(input: LiveFaceInput): LiveFace {
  const why = typeof input?.reason === 'string' ? input.reason.trim().slice(0, 160) : '';
  if (input?.live !== true) {
    throw new ApiError('invalid', why
      ? `Liveness check failed: ${why}`
      : 'Liveness check failed. Blink and turn your head toward the school camera as asked; a photograph or a video replay will not pass.');
  }
  if (input.blink !== true || input.turn !== true) {
    throw new ApiError('invalid', 'Liveness check failed: both a blink and a head turn are required.');
  }
  if (input.faces !== 1) {
    throw new ApiError('invalid', 'Show exactly one face, clearly, to the school camera.');
  }
  if (!validEmbedding(input.embedding)) {
    throw new ApiError('invalid', 'A usable face could not be read. Try again in better light or move closer to the camera.');
  }
  const quality = typeof input.quality === 'number' && Number.isFinite(input.quality) ? input.quality : 0;
  if (quality < 0.2) {
    throw new ApiError('invalid', 'The capture was too blurry or too dark. Try again in better light or move closer to the camera.');
  }
  const samples = typeof input.samples === 'number' && Number.isFinite(input.samples) ? Math.max(1, Math.round(input.samples)) : 1;
  return { embedding: normalizeEmbedding(input.embedding), samples, quality };
}
