/**
 * Outbound protocol for the school-side attendance camera agent.
 *
 * The agent runs on the school's mini PC, reads the existing IP/CCTV camera over RTSP and
 * calls these functions over HTTPS. It never accepts inbound connections from the cloud.
 *
 * Authentication:
 * - the one-time pairing code is exchanged for a random agent token (only its hash is kept)
 * - every later heartbeat, job poll and result uses that token as a bearer credential
 * - revoking or resetting the kiosk in the office portal invalidates the token immediately
 *
 * Privacy boundary:
 * - jobs contain only a random liveness action and the signed-in teacher's purpose; the
 *   agent never receives a face template
 * - the agent returns liveness flags + one averaged SFace embedding, never frames. Requests
 *   that include frames are refused and fail the job.
 */
import type { FaceJob, KioskCameraStatus, KioskDevice } from '../domain/types';
import { nowISO } from '../lib/dates';
import { ApiError, requireFaceAttendance, notFound } from './authz';
import { hashSecret, newAgentToken, type LiveFaceInput, secretMatches } from './face';
import {
  ACTIVE_JOB, agentJobView, applyFaceJobResult, CAMERA_STATUSES, EXPIRED_MESSAGE, failJob, sweepFaceJobs,
} from './api.staff';
import { getDb } from './db';
import { logEvent, safeError } from './logger';
import { run, runChanged, str } from './util';

type AgentResultInput = LiveFaceInput & { frames?: unknown };

function agentDevice(token: string | null | undefined): KioskDevice {
  const db = getDb();
  const raw = str(token);
  if (!raw) throw new ApiError('unauthenticated', 'The attendance kiosk agent is not paired. Enter the pairing code from the school office.');
  const device = db.kioskDevices.find((d) => d.status === 'active' && secretMatches(raw, d.agentTokenHash));
  if (!device) throw new ApiError('unauthenticated', 'This attendance kiosk is not paired or has been revoked. Ask the school office for new setup codes.');
  const school = db.schools.find((s) => s.id === device.schoolId);
  if (school?.status === 'suspended') throw new ApiError('forbidden', `${school.name} is suspended. Contact the platform owner.`);
  if (!school) throw notFound('School');
  // The platform owner can switch face attendance off for a school at any time. The agent
  // keeps its token and resumes automatically if the feature is switched back on.
  requireFaceAttendance(school);
  return device;
}

function resultView(job: FaceJob) {
  return {
    id: job.id,
    status: job.status,
    action: job.action,
    completedAt: job.completedAt,
    result: job.result,
    error: job.error,
  };
}

export const agent = {
  /**
   * Exchanges a one-time office pairing code for an agent token. The raw token is returned
   * once and only its SHA-256 hash is stored. The kiosk must be active and in its pairing window.
   */
  pair: (d: { code: string; agentVersion?: string }) => run(() => {
    const db = getDb();
    const code = str(d?.code);
    if (!code) throw new ApiError('invalid', 'Enter the kiosk pairing code from the school office.');
    const device = db.kioskDevices.find((x) => x.status === 'active' && !!x.pairingCodeHash && secretMatches(code, x.pairingCodeHash));
    if (!device) throw new ApiError('invalid', 'This pairing code is invalid or has already been used. Ask the school office to issue new kiosk setup codes.');
    const expires = Date.parse(device.pairingCodeExpiresAt);
    if (!Number.isFinite(expires) || expires <= Date.now()) {
      throw new ApiError('invalid', 'This pairing code has expired. Ask the school office to issue new kiosk setup codes.');
    }
    const school = db.schools.find((s) => s.id === device.schoolId);
    if (!school) throw notFound('School');
    if (school.status === 'suspended') throw new ApiError('suspended', `${school.name} is suspended. Contact the platform owner.`);
    requireFaceAttendance(school);

    const token = newAgentToken();
    device.agentTokenHash = hashSecret(token);
    device.pairingCodeHash = '';
    device.pairingCodeExpiresAt = '';
    device.pairedAt = nowISO();
    device.lastSeenAt = null;
    device.agentVersion = str(d?.agentVersion).slice(0, 60);
    device.cameraStatus = 'unknown';
    device.cameraDetail = '';
    return {
      deviceId: device.id,
      deviceName: device.name,
      schoolName: school.name,
      deviceToken: token,
      pollSeconds: 1,
      heartbeatSeconds: 15,
    };
  }),

  /** Periodic proof that the agent and camera are alive. Drives the online/offline badge and job gate. */
  heartbeat: (token: string | null, d: { cameraStatus?: string; cameraDetail?: string; agentVersion?: string }) => run(() => {
    const device = agentDevice(token);
    const status = str(d?.cameraStatus) as KioskCameraStatus;
    device.cameraStatus = CAMERA_STATUSES.includes(status) ? status : 'offline';
    device.cameraDetail = str(d?.cameraDetail).slice(0, 200);
    if (str(d?.agentVersion)) device.agentVersion = str(d.agentVersion).slice(0, 60);
    device.lastSeenAt = nowISO();
    return { ok: true as const, deviceId: device.id, name: device.name, serverTime: nowISO() };
  }),

  /**
   * Claims the oldest pending job for this kiosk. Idle polls do not rewrite the database.
   * Expired jobs are failed here so a late agent can never pick them up.
   */
  nextJob: (token: string | null) => runChanged(() => {
    const db = getDb();
    const device = agentDevice(token);
    const now = Date.now();
    let changed = sweepFaceJobs(db, device.schoolId, now);
    const job = db.faceJobs
      .filter((j) => j.schoolId === device.schoolId && j.deviceId === device.id && j.status === 'pending')
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))[0];
    if (!job) return { value: null, changed };
    job.status = 'processing';
    job.claimedAt = nowISO();
    changed = true;
    return { value: agentJobView(job), changed };
  }),

  /**
   * Receives a claimed job's result. It is idempotent for a finished job: an agent retrying
   * after a network drop gets the stored outcome and never records attendance twice.
   */
  reportJob: (token: string | null, jobId: string, d: AgentResultInput) => run(() => {
    const db = getDb();
    const device = agentDevice(token);
    const job = db.faceJobs.find((j) => j.id === str(jobId) && j.deviceId === device.id && j.schoolId === device.schoolId);
    if (!job) throw notFound('Face check');
    if (!ACTIVE_JOB.has(job.status)) return resultView(job);
    if (job.status === 'pending') throw new ApiError('invalid', 'This face check has not been claimed by the kiosk agent.');
    if (Date.parse(job.expiresAt) <= Date.now()) {
      failJob(job, EXPIRED_MESSAGE);
      return resultView(job);
    }
    if (d && typeof d === 'object' && Object.prototype.hasOwnProperty.call(d, 'frames')) {
      failJob(job, 'Camera frames must stay on the school kiosk device. Only the face code can be sent.');
      return resultView(job);
    }
    try {
      applyFaceJobResult(db, job, d ?? {});
    } catch (e) {
      if (e instanceof ApiError) {
        failJob(job, e.message);
      } else {
        logEvent('error', 'agent_apply_result_failed', { jobId: job.id, schoolId: job.schoolId, error: safeError(e, true) });
        failJob(job, 'The face check could not be completed. Try again or ask the school office to mark attendance manually.');
      }
    }
    return resultView(job);
  }),
};
