/** Staff attendance, half-day requests, kiosk devices, and FCM alerts. */
import type {
  Database, FaceJob, FaceJobResult, FacePurpose, FaceTemplate, ID, KioskCameraStatus, KioskDevice,
  StaffAttendance, StaffAttendanceStatus, StaffRequest, StaffSession,
} from '../domain/types';
import { addDays, afterSeconds, isValidDate, nowISO, todayISO } from '../lib/dates';
import { ApiError, authorize, hasFaceAttendance, notFound, requireModule, type Ctx } from './authz';
import {
  cosineSimilarity, faceJobTtlMs, faceMatchThreshold, hashSecret, INSTRUCTIONS, isKioskOnline,
  KIOSK_OFFLINE_MESSAGE, newDeviceId, newJobId, newKioskKey, newPairingCode, pairingTtlMs,
  randomLivenessAction, requireLiveEmbedding, secretMatches, type LiveFaceInput,
} from './face';
import { firebaseHooks } from './hooks';
import { check, inSchool, log, need, nid, read, run, runChanged, str } from './util';

const STATUSES: StaffAttendanceStatus[] = ['present', 'half_day', 'late', 'early_leave', 'leave', 'absent', 'holiday'];
const SESSIONS: StaffSession[] = ['full', 'morning', 'afternoon'];
const PURPOSES: FacePurpose[] = ['enroll', 'check_in', 'check_out', 'auto'];
const CAMERA_STATUSES: KioskCameraStatus[] = ['unknown', 'online', 'offline', 'error'];
const ACTIVE_JOB = new Set(['pending', 'processing']);
const JOB_RETENTION_MS = 24 * 60 * 60 * 1000;
const EXPIRED_MESSAGE = 'The face check timed out. Start again at the kiosk, or ask the school office to mark attendance manually.';

const fractionFor = (status: StaffAttendanceStatus) =>
  status === 'half_day' ? 0.5 : status === 'present' || status === 'late' || status === 'early_leave' ? 1 : 0;

const isCounted = (r: StaffAttendance) => r.status !== 'holiday';

function teacherOf(ctx: Ctx) {
  const id = ctx.user.teacherId;
  if (!id) throw new ApiError('forbidden', 'This account is not linked to a teacher record.');
  const teacher = ctx.db.teachers.find((t) => t.id === id && t.schoolId === ctx.school.id);
  if (!teacher) throw notFound('Teacher');
  return teacher;
}

function teacherInSchool(ctx: Ctx, id: ID) {
  const teacher = ctx.db.teachers.find((t) => t.id === id && t.schoolId === ctx.school.id);
  if (!teacher) throw notFound('Teacher');
  return teacher;
}

const recordFor = (ctx: Ctx, teacherId: ID, date: string) =>
  ctx.db.staffAttendance.find((r) => r.schoolId === ctx.school.id && r.teacherId === teacherId && r.date === date);

const templateFor = (ctx: Ctx, teacherId: ID) =>
  ctx.db.faceTemplates.find((f) => f.schoolId === ctx.school.id && f.teacherId === teacherId);

function view(ctx: Ctx, r: StaffAttendance) {
  const t = ctx.db.teachers.find((x) => x.id === r.teacherId);
  return { ...r, teacherName: t?.name ?? 'Teacher', employeeNo: t?.employeeNo ?? '' };
}

function requestView(ctx: Ctx, r: StaffRequest) {
  const t = ctx.db.teachers.find((x) => x.id === r.teacherId);
  return { ...r, teacherName: t?.name ?? 'Teacher', employeeNo: t?.employeeNo ?? '' };
}

function templateView(f: FaceTemplate | undefined) {
  return f
    ? { enrolled: true, samples: f.samples, quality: f.quality, consentAt: f.consentAt, updatedAt: f.updatedAt }
    : { enrolled: false, samples: 0, quality: 0, consentAt: '', updatedAt: '' };
}

function summaryFor(rows: StaffAttendance[]) {
  const counted = rows.filter(isCounted);
  const count = (status: StaffAttendanceStatus) => counted.filter((r) => r.status === status).length;
  const present = counted.filter((r) => r.status === 'present' || r.status === 'late' || r.status === 'early_leave').length;
  const halfDay = count('half_day');
  const leave = count('leave');
  const absent = count('absent');
  const late = count('late');
  const earlyLeave = count('early_leave');
  const fraction = counted.reduce((sum, r) => sum + r.fraction, 0);
  const percent = counted.length ? Math.round((fraction / counted.length) * 1000) / 10 : null;
  return { recorded: counted.length, present, halfDay, leave, absent, late, earlyLeave, fraction, percent };
}

function upsertDay(ctx: Ctx, teacherId: ID, date: string, status: StaffAttendanceStatus, session: StaffSession, note: string) {
  const { db, user, school } = ctx;
  const fraction = fractionFor(status);
  const stamp = nowISO();
  let r = recordFor(ctx, teacherId, date);
  if (!r) {
    r = {
      id: nid(db, 'sat'), schoolId: school.id, teacherId, date, status, fraction, session,
      checkInAt: null, checkOutAt: null, method: 'manual', liveness: false, faceScore: null,
      device: '', note, recordedBy: user.name, updatedAt: stamp,
    };
    db.staffAttendance.push(r);
    return r;
  }
  r.status = status;
  r.fraction = fraction;
  r.session = session;
  r.note = note;
  r.updatedAt = stamp;
  if (status === 'leave' || status === 'absent' || status === 'holiday') {
    r.checkInAt = null;
    r.checkOutAt = null;
    r.method = 'manual';
    r.liveness = false;
    r.faceScore = null;
  }
  r.recordedBy = user.name;
  return r;
}

function deviceView(d: KioskDevice) {
  const now = Date.now();
  return {
    id: d.id,
    name: d.name,
    location: d.location,
    status: d.status,
    online: isKioskOnline(d, now),
    paired: !!d.pairedAt,
    pairedAt: d.pairedAt,
    lastSeenAt: d.lastSeenAt,
    kioskLastSeenAt: d.kioskLastSeenAt,
    agentVersion: d.agentVersion,
    cameraStatus: d.cameraStatus,
    cameraDetail: d.cameraDetail,
    pairingPending: d.status === 'active' && !d.pairedAt && !!d.pairingCodeHash && Date.parse(d.pairingCodeExpiresAt) > now,
    pairingExpiresAt: d.pairingCodeExpiresAt,
    createdAt: d.createdAt,
    createdBy: d.createdBy,
    revokedAt: d.revokedAt,
    revokedBy: d.revokedBy,
  };
}

export type KioskDeviceView = ReturnType<typeof deviceView>;

function issueDeviceCodes(device: KioskDevice) {
  const pairingCode = newPairingCode();
  const kioskKey = newKioskKey();
  device.pairingCodeHash = hashSecret(pairingCode);
  device.pairingCodeExpiresAt = afterSeconds(pairingTtlMs() / 1000);
  device.kioskKeyHash = hashSecret(kioskKey);
  return { pairingCode, kioskKey, pairingExpiresAt: device.pairingCodeExpiresAt };
}

function activeKioskForKey(ctx: Ctx, kioskKey: unknown): KioskDevice | undefined {
  const raw = str(kioskKey);
  if (!raw) return undefined;
  return inSchool(ctx.db.kioskDevices, ctx.school).find((d) => d.status === 'active' && secretMatches(raw, d.kioskKeyHash));
}

function requireKiosk(ctx: Ctx, kioskKey: unknown): KioskDevice {
  if (!str(kioskKey)) {
    throw new ApiError('forbidden', 'Face attendance is only available on a paired school kiosk. This device cannot set up or check in with a face.');
  }
  const device = activeKioskForKey(ctx, kioskKey);
  if (!device) {
    throw new ApiError('forbidden', 'This browser is not linked to an active school attendance kiosk. Ask the school office for a new kiosk link.');
  }
  return device;
}

function kioskInfo(device: KioskDevice | undefined, faceEnabled: boolean) {
  if (!faceEnabled) {
    return {
      available: false, name: '', location: '', online: false,
      cameraStatus: 'unknown' as KioskCameraStatus,
      reason: 'Face attendance is turned off for this school. You can still see your attendance and request half-days.',
    };
  }
  if (!device) {
    return {
      available: false, name: '', location: '', online: false,
      cameraStatus: 'unknown' as KioskCameraStatus,
      reason: 'Face check-in works only on the school attendance kiosk. You can still see your attendance and request half-days on this device.',
    };
  }
  const online = isKioskOnline(device);
  return {
    available: true, name: device.name, location: device.location, online,
    cameraStatus: device.cameraStatus,
    reason: online ? '' : KIOSK_OFFLINE_MESSAGE,
  };
}

function failJob(job: FaceJob, message: string, status: 'failed' | 'cancelled' = 'failed') {
  job.status = status;
  job.error = message;
  job.completedAt = nowISO();
}

function sweepFaceJobs(db: Database, schoolId: ID, now = Date.now()): boolean {
  let changed = false;
  for (const job of db.faceJobs) {
    if (job.schoolId !== schoolId) continue;
    if (ACTIVE_JOB.has(job.status) && Date.parse(job.expiresAt) <= now) {
      failJob(job, EXPIRED_MESSAGE);
      changed = true;
    }
  }
  const before = db.faceJobs.length;
  db.faceJobs = db.faceJobs.filter((job) => !(
    job.schoolId === schoolId && !ACTIVE_JOB.has(job.status) && Date.parse(job.createdAt) < now - JOB_RETENTION_MS
  ));
  return changed || db.faceJobs.length !== before;
}

function cancelActiveJobs(db: Database, schoolId: ID, match: (job: FaceJob) => boolean, message: string): boolean {
  let changed = false;
  for (const job of db.faceJobs) {
    if (job.schoolId === schoolId && ACTIVE_JOB.has(job.status) && match(job)) {
      failJob(job, message, 'cancelled');
      changed = true;
    }
  }
  return changed;
}

export function cancelActiveSchoolFaceJobs(db: Database, schoolId: ID, message: string): boolean {
  return cancelActiveJobs(db, schoolId, () => true, message);
}

function jobView(db: Database, job: FaceJob) {
  const device = db.kioskDevices.find((d) => d.id === job.deviceId && d.schoolId === job.schoolId);
  const created = Date.parse(job.createdAt);
  const expires = Date.parse(job.expiresAt);
  return {
    id: job.id, status: job.status, purpose: job.purpose, action: job.action,
    instruction: INSTRUCTIONS[job.action],
    deviceName: device?.name ?? 'School kiosk',
    createdAt: job.createdAt, expiresAt: job.expiresAt,
    expiresInMs: Number.isFinite(expires) ? Math.max(0, expires - Date.now()) : 0,
    ttlSeconds: Number.isFinite(created) && Number.isFinite(expires) ? Math.max(1, Math.round((expires - created) / 1000)) : 0,
    result: job.result, error: job.error,
  };
}

export function agentJobView(job: FaceJob) {
  const expiresInMs = Math.max(0, Date.parse(job.expiresAt) - Date.now());
  return {
    id: job.id, action: job.action, instruction: INSTRUCTIONS[job.action],
    purpose: job.purpose, createdAt: job.createdAt, expiresAt: job.expiresAt, expiresInMs,
  };
}

export { ACTIVE_JOB, CAMERA_STATUSES, EXPIRED_MESSAGE, deviceView, failJob, issueDeviceCodes, jobView, sweepFaceJobs };

export function applyFaceJobResult(db: Database, job: FaceJob, input: LiveFaceInput): void {
  const school = db.schools.find((s) => s.id === job.schoolId);
  if (!school || !hasFaceAttendance(school)) {
    throw new ApiError('module_disabled', `Staff face attendance is not enabled for ${school?.name ?? 'this school'}.`);
  }
  const now = nowISO();
  const face = requireLiveEmbedding(input);
  const device = db.kioskDevices.find((d) => d.id === job.deviceId && d.schoolId === job.schoolId);
  const teacher = db.teachers.find((t) => t.id === job.teacherId && t.schoolId === job.schoolId);
  const user = db.users.find((u) => u.id === job.userId && u.schoolId === job.schoolId);
  if (!teacher || !user || !user.active) {
    throw new ApiError('invalid', 'The teacher account for this face check is no longer active. Ask the school office to mark attendance manually.');
  }

  if (job.purpose === 'enroll') {
    if (!job.consent) throw new ApiError('invalid', 'Consent is required before setting up face attendance.');
    const existing = db.faceTemplates.find((f) => f.schoolId === job.schoolId && f.teacherId === teacher.id);
    if (existing) {
      existing.embedding = face.embedding; existing.samples = Math.max(1, face.samples);
      existing.quality = face.quality; existing.consentAt = now; existing.updatedAt = now;
    } else {
      db.faceTemplates.push({
        id: nid(db, 'face'), schoolId: job.schoolId, teacherId: teacher.id, embedding: face.embedding,
        samples: Math.max(1, face.samples), quality: face.quality, consentAt: now, createdAt: now, updatedAt: now,
      });
    }
    const result: FaceJobResult = { kind: 'enrolled', at: now };
    job.status = 'completed'; job.result = result; job.error = ''; job.completedAt = now;
    log(db, user, 'school', job.schoolId, 'Set up face attendance',
      `${teacher.name} at ${device?.name ?? 'school kiosk'}: liveness passed, embedding saved (no photo stored)`);
    return;
  }

  const template = db.faceTemplates.find((f) => f.schoolId === job.schoolId && f.teacherId === teacher.id);
  if (!template) {
    throw new ApiError('invalid', 'Set up face attendance at the school kiosk first, then use it to check in.');
  }
  const threshold = faceMatchThreshold();
  const score = Math.round(cosineSimilarity(template.embedding, face.embedding) * 1000) / 1000;
  if (!(score >= threshold)) {
    throw new ApiError('forbidden', 'This face does not match the teacher signed in at the kiosk. Only that teacher can mark their own attendance. If this is you, try again in better light or ask the school office to mark attendance manually.');
  }

  const today = todayISO();
  const existing = db.staffAttendance.find((r) => r.schoolId === job.schoolId && r.teacherId === teacher.id && r.date === today);
  if (existing && (existing.status === 'leave' || existing.status === 'holiday')) {
    throw new ApiError('invalid', `Today is marked as ${existing.status.replace('_', ' ')}. Ask the school office to change it first.`);
  }
  let kind: 'in' | 'out';
  if (job.purpose === 'check_in') {
    if (existing?.checkInAt) throw new ApiError('invalid', `You already checked in at ${existing.checkInAt.slice(11, 16)}.`);
    kind = 'in';
  } else if (job.purpose === 'check_out') {
    if (!existing?.checkInAt) throw new ApiError('invalid', 'Check in first, then check out at the end of the day.');
    if (existing.checkOutAt) throw new ApiError('invalid', `You already checked out at ${existing.checkOutAt.slice(11, 16)}.`);
    kind = 'out';
  } else if (!existing?.checkInAt) {
    kind = 'in';
  } else if (!existing.checkOutAt) {
    kind = 'out';
  } else {
    throw new ApiError('invalid', 'Today is already complete. Ask the school office to correct it if needed.');
  }

  const deviceName = device ? (device.location ? `${device.name} (${device.location})` : device.name) : 'School kiosk';
  let record = existing;
  if (!record) {
    record = {
      id: nid(db, 'sat'), schoolId: job.schoolId, teacherId: teacher.id, date: today,
      status: 'present', fraction: 1, session: 'full', checkInAt: null, checkOutAt: null,
      method: 'face', liveness: true, faceScore: score, device: deviceName, note: '', recordedBy: user.name, updatedAt: now,
    };
    db.staffAttendance.push(record);
  }
  if (record.status !== 'half_day') { record.status = 'present'; record.fraction = 1; }
  if (kind === 'in') record.checkInAt = now; else record.checkOutAt = now;
  record.method = 'face'; record.liveness = true; record.faceScore = score;
  record.device = deviceName; record.recordedBy = user.name; record.updatedAt = now;

  job.status = 'completed';
  job.result = { kind: kind === 'in' ? 'checked_in' : 'checked_out', at: now, score, checkInAt: record.checkInAt, checkOutAt: record.checkOutAt };
  job.error = ''; job.completedAt = now;
  log(db, user, 'school', job.schoolId, kind === 'in' ? 'Checked in with face' : 'Checked out with face',
    `${teacher.name} at ${deviceName}: liveness passed, match ${Math.round(score * 100)}%`);
}

export const staff = {
  myStaffAttendance: (token: string | null, kioskKey?: string) => runChanged(async () => {
    const ctx = await authorize(token, ['teacher'], 'attendance');
    const teacher = teacherOf(ctx);
    const today = todayISO();
    const since = addDays(today, -90);
    const rows = inSchool(ctx.db.staffAttendance, ctx.school)
      .filter((r) => r.teacherId === teacher.id && r.date >= since)
      .sort((a, b) => b.date.localeCompare(a.date));
    const template = templateFor(ctx, teacher.id);
    const pending = inSchool(ctx.db.staffRequests, ctx.school)
      .filter((r) => r.teacherId === teacher.id && r.status === 'pending')
      .sort((a, b) => a.date.localeCompare(b.date));
    const faceEnabled = hasFaceAttendance(ctx.school);
    const device = faceEnabled ? activeKioskForKey(ctx, kioskKey) : undefined;
    let changed = false;
    if (device) { device.kioskLastSeenAt = nowISO(); changed = true; }
    return {
      changed,
      value: {
        teacher: { id: teacher.id, name: teacher.name, employeeNo: teacher.employeeNo },
        today: todayISO(),
        todayRecord: rows.find((r) => r.date === today) ?? null,
        records: rows.slice(0, 90).map((r) => view(ctx, r)),
        summary: summaryFor(rows),
        requests: pending.map((r) => requestView(ctx, r)),
        faceEnabled,
        face: templateView(template),
        kiosk: kioskInfo(device, faceEnabled),
      },
    };
  }),

  staffAttendanceReport: (token: string | null, d: { from: string; to: string }) => read(async () => {
    const ctx = await authorize(token, ['admin'], 'attendance');
    if (!isValidDate(d?.from) || !isValidDate(d?.to)) throw new ApiError('invalid', 'Choose a valid start and end date.');
    if (d.from > d.to) throw new ApiError('invalid', 'The start date cannot be after the end date.');
    if (d.to > addDays(d.from, 366)) throw new ApiError('invalid', 'Choose a range of up to one year.');
    const today = todayISO();
    const rows = inSchool(ctx.db.staffAttendance, ctx.school).filter((r) => r.date >= d.from && r.date <= d.to);
    const teachers = inSchool(ctx.db.teachers, ctx.school)
      .filter((t) => t.status === 'active')
      .sort((a, b) => a.name.localeCompare(b.name));
    const staffRows = teachers.map((t) => {
      const mine = rows.filter((r) => r.teacherId === t.id);
      const todayRecord = recordFor(ctx, t.id, today);
      return {
        teacherId: t.id, name: t.name, employeeNo: t.employeeNo, email: t.email,
        summary: summaryFor(mine),
        today: todayRecord ? view(ctx, todayRecord) : null,
        faceEnrolled: !!templateFor(ctx, t.id),
      };
    });
    const all = rows.filter(isCounted);
    return {
      from: d.from, to: d.to, today,
      faceEnabled: hasFaceAttendance(ctx.school),
      summary: summaryFor(all),
      rows: staffRows,
      pendingRequests: inSchool(ctx.db.staffRequests, ctx.school).filter((r) => r.status === 'pending').length,
    };
  }),

  markStaffAttendance: (token: string | null, d: { teacherId: ID; date: string; status: StaffAttendanceStatus; session?: StaffSession; note?: string }) => run(async () => {
    const ctx = await authorize(token, ['admin'], 'attendance');
    const teacher = teacherInSchool(ctx, d?.teacherId);
    const status = d?.status;
    const session: StaffSession = d?.session ?? 'full';
    check({
      date: !isValidDate(d?.date) ? 'Choose the date.' : d.date > todayISO() ? 'Attendance cannot be marked for a future date.' : false,
      status: STATUSES.includes(status) ? false : 'Choose a valid attendance status.',
      session: SESSIONS.includes(session) ? false : 'Choose a valid session.',
      halfDay: status === 'half_day' && session === 'full' ? 'Choose morning or afternoon for a half-day.' : false,
    });
    const note = str(d?.note).slice(0, 500);
    const r = upsertDay(ctx, teacher.id, d.date, status, status === 'half_day' ? session : 'full', note);
    log(ctx.db, ctx.user, 'school', ctx.school.id, 'Marked staff attendance', `${teacher.name}, ${d.date}: ${status.replace('_', ' ')}${note ? ` (${note})` : ''}`);
    return view(ctx, r);
  }),

  requestStaffHalfDay: (token: string | null, d: { date: string; session: StaffSession; reason: string }) => run(async () => {
    const ctx = await authorize(token, ['teacher'], 'attendance');
    const teacher = teacherOf(ctx);
    const session = d?.session;
    const today = todayISO();
    check({
      date: !isValidDate(d?.date) ? 'Choose the date.' : d.date < today ? 'The date cannot be in the past.' : d.date > addDays(today, 90) ? 'Choose a date within the next 90 days.' : false,
      session: session === 'morning' || session === 'afternoon' ? false : 'Choose morning or afternoon.',
      reason: need(d?.reason, 'a short reason'),
    });
    const clash = inSchool(ctx.db.staffRequests, ctx.school).find((r) => r.teacherId === teacher.id && r.date === d.date && r.session === session && (r.status === 'pending' || r.status === 'approved'));
    if (clash) throw new ApiError('invalid', `There is already a ${clash.status} ${session} half-day request for ${d.date}.`);
    const request: StaffRequest = {
      id: nid(ctx.db, 'srq'), schoolId: ctx.school.id, teacherId: teacher.id, kind: 'half_day', date: d.date,
      session, reason: str(d.reason).slice(0, 500), status: 'pending', requestedAt: nowISO(),
      decidedBy: '', decidedAt: '', decisionNote: '',
    };
    ctx.db.staffRequests.push(request);
    log(ctx.db, ctx.user, 'school', ctx.school.id, 'Requested half-day leave', `${d.date}, ${session}: ${request.reason}`);

    const adminIds = ctx.db.users.filter((u) => u.schoolId === ctx.school.id && u.active && u.role === 'admin').map((u) => u.id);
    firebaseHooks.push({
      userIds: adminIds,
      title: `Half-day request: ${teacher.name}`,
      body: `${d.date} (${session}) · ${request.reason.slice(0, 100)}`,
      data: { type: 'staff_request', route: '/admin/staff-attendance', requestId: request.id },
    });
    return requestView(ctx, request);
  }),

  listStaffRequests: (token: string | null) => read(async () => {
    const ctx = await authorize(token, ['admin', 'teacher'], 'attendance');
    const teacherId = ctx.user.role === 'teacher' ? teacherOf(ctx).id : null;
    return inSchool(ctx.db.staffRequests, ctx.school)
      .filter((r) => !teacherId || r.teacherId === teacherId)
      .sort((a, b) => Number(b.status === 'pending') - Number(a.status === 'pending') || b.date.localeCompare(a.date))
      .map((r) => requestView(ctx, r));
  }),

  decideStaffRequest: (token: string | null, id: ID, decision: 'approved' | 'rejected', note = '') => run(async () => {
    const ctx = await authorize(token, ['admin'], 'attendance');
    const request = inSchool(ctx.db.staffRequests, ctx.school).find((r) => r.id === id);
    if (!request) throw notFound('Request');
    if (request.status !== 'pending') throw new ApiError('invalid', 'This request has already been decided.');
    const teacher = teacherInSchool(ctx, request.teacherId);
    request.status = decision;
    request.decidedBy = ctx.user.name;
    request.decidedAt = nowISO();
    request.decisionNote = str(note).slice(0, 500);
    if (decision === 'approved') {
      if (request.kind === 'half_day') upsertDay(ctx, teacher.id, request.date, 'half_day', request.session, request.reason);
      else upsertDay(ctx, teacher.id, request.date, 'leave', 'full', request.reason);
    }
    log(ctx.db, ctx.user, 'school', ctx.school.id, decision === 'approved' ? 'Approved staff leave' : 'Refused staff leave',
      `${teacher.name}, ${request.date}${request.kind === 'half_day' ? `, ${request.session}` : ''}${request.decisionNote ? ` (${request.decisionNote})` : ''}`);

    const teacherUsers = ctx.db.users.filter((u) => u.schoolId === ctx.school.id && u.active && u.teacherId === teacher.id).map((u) => u.id);
    firebaseHooks.push({
      userIds: teacherUsers,
      title: `Half-day request ${decision}`,
      body: `${request.date} (${request.session}) was ${decision} by ${ctx.user.name}.`,
      data: { type: 'staff_request_decision', route: '/teacher/my-attendance', requestId: request.id },
    });
    return requestView(ctx, request);
  }),

  listKioskDevices: (token: string | null) => runChanged(async () => {
    const ctx = await authorize(token, ['admin'], 'attendance');
    requireModule(ctx.school, 'face_attendance');
    const changed = sweepFaceJobs(ctx.db, ctx.school.id);
    const value = inSchool(ctx.db.kioskDevices, ctx.school)
      .slice()
      .sort((a, b) => Number(a.status === 'active' ? 0 : 1) - Number(b.status === 'active' ? 0 : 1) || b.createdAt.localeCompare(a.createdAt))
      .map(deviceView);
    return { value, changed };
  }),

  createKioskDevice: (token: string | null, d: { name: string; location?: string }) => run(async () => {
    const ctx = await authorize(token, ['admin'], 'attendance');
    requireModule(ctx.school, 'face_attendance');
    const name = str(d?.name);
    const location = str(d?.location);
    check({
      name: need(name, 'a name for this kiosk') || (name.length > 80 ? 'Keep the kiosk name under 80 characters.' : false),
      location: location.length > 120 ? 'Keep the location under 120 characters.' : false,
    });
    const now = nowISO();
    const device: KioskDevice = {
      id: newDeviceId(), schoolId: ctx.school.id, name, location, status: 'active',
      pairingCodeHash: '', pairingCodeExpiresAt: '', agentTokenHash: '', kioskKeyHash: '',
      pairedAt: null, kioskLastSeenAt: null, lastSeenAt: null, agentVersion: '',
      cameraStatus: 'unknown', cameraDetail: '', createdAt: now, createdBy: ctx.user.name, revokedAt: '', revokedBy: '',
    };
    const codes = issueDeviceCodes(device);
    ctx.db.kioskDevices.push(device);
    log(ctx.db, ctx.user, 'school', ctx.school.id, 'Created attendance kiosk', `${name}${location ? ` (${location})` : ''}: setup codes issued`);
    return { device: deviceView(device), ...codes };
  }),

  rotateKioskDeviceCodes: (token: string | null, id: ID) => run(async () => {
    const ctx = await authorize(token, ['admin'], 'attendance');
    requireModule(ctx.school, 'face_attendance');
    const device = inSchool(ctx.db.kioskDevices, ctx.school).find((d) => d.id === id);
    if (!device) throw notFound('Kiosk');
    if (device.status !== 'active') throw new ApiError('invalid', 'A revoked kiosk cannot be reused. Pair a new kiosk instead.');
    cancelActiveJobs(ctx.db, ctx.school.id, (j) => j.deviceId === device.id, 'The school office reset this kiosk. Start again with a new check.');
    device.pairingCodeHash = ''; device.pairingCodeExpiresAt = ''; device.agentTokenHash = ''; device.kioskKeyHash = '';
    device.pairedAt = null; device.lastSeenAt = null; device.kioskLastSeenAt = null;
    device.agentVersion = ''; device.cameraStatus = 'unknown'; device.cameraDetail = '';
    const codes = issueDeviceCodes(device);
    log(ctx.db, ctx.user, 'school', ctx.school.id, 'Reissued kiosk setup codes', `${device.name}: previous agent token and kiosk link invalidated`);
    return { device: deviceView(device), ...codes };
  }),

  revokeKioskDevice: (token: string | null, id: ID) => run(async () => {
    const ctx = await authorize(token, ['admin'], 'attendance');
    requireModule(ctx.school, 'face_attendance');
    const device = inSchool(ctx.db.kioskDevices, ctx.school).find((d) => d.id === id);
    if (!device) throw notFound('Kiosk');
    if (device.status === 'revoked') return deviceView(device);
    cancelActiveJobs(ctx.db, ctx.school.id, (j) => j.deviceId === device.id, 'This kiosk was revoked by the school office. Ask the office to mark attendance manually.');
    device.status = 'revoked';
    device.pairingCodeHash = ''; device.pairingCodeExpiresAt = ''; device.agentTokenHash = ''; device.kioskKeyHash = '';
    device.revokedAt = nowISO(); device.revokedBy = ctx.user.name;
    log(ctx.db, ctx.user, 'school', ctx.school.id, 'Revoked attendance kiosk', `${device.name}: agent token, kiosk link and pending face checks stopped`);
    return deviceView(device);
  }),

  staffFaceRequest: (token: string | null, d: { kioskKey: string; purpose: FacePurpose; consent?: boolean }) => run(async () => {
    const ctx = await authorize(token, ['teacher'], 'attendance');
    requireModule(ctx.school, 'face_attendance');
    const teacher = teacherOf(ctx);
    const device = requireKiosk(ctx, d?.kioskKey);
    const purpose = d?.purpose;
    if (!PURPOSES.includes(purpose)) throw new ApiError('invalid', 'Choose what the face check is for.');
    if (purpose === 'enroll') {
      if (d?.consent !== true) throw new ApiError('invalid', 'Consent is required before setting up face attendance.');
    } else if (!templateFor(ctx, teacher.id)) {
      throw new ApiError('invalid', 'Set up face attendance at the school kiosk first, then use it to check in.');
    }
    if (!isKioskOnline(device)) throw new ApiError('invalid', KIOSK_OFFLINE_MESSAGE);

    if (purpose !== 'enroll') {
      const existing = recordFor(ctx, teacher.id, todayISO());
      if (existing && (existing.status === 'leave' || existing.status === 'holiday')) {
        throw new ApiError('invalid', `Today is marked as ${existing.status.replace('_', ' ')}. Ask the school office to change it first.`);
      }
      if (purpose === 'check_in' && existing?.checkInAt) throw new ApiError('invalid', `You already checked in at ${existing.checkInAt.slice(11, 16)}.`);
      if (purpose === 'check_out' && !existing?.checkInAt) throw new ApiError('invalid', 'Check in first, then check out at the end of the day.');
      if (purpose === 'check_out' && existing?.checkOutAt) throw new ApiError('invalid', `You already checked out at ${existing.checkOutAt.slice(11, 16)}.`);
      if (purpose === 'auto' && existing?.checkInAt && existing.checkOutAt) {
        throw new ApiError('invalid', 'Today is already complete. Ask the school office to correct it if needed.');
      }
    }

    const now = nowISO();
    cancelActiveJobs(ctx.db, ctx.school.id, (j) => j.userId === ctx.user.id, 'Replaced by a newer face check at the kiosk.');
    sweepFaceJobs(ctx.db, ctx.school.id);
    const job: FaceJob = {
      id: newJobId(), schoolId: ctx.school.id, deviceId: device.id, teacherId: teacher.id, userId: ctx.user.id,
      purpose, action: randomLivenessAction(), status: 'pending', consent: purpose === 'enroll' && d?.consent === true,
      createdAt: now, expiresAt: afterSeconds(faceJobTtlMs() / 1000), claimedAt: '', completedAt: '', error: '', result: null,
    };
    ctx.db.faceJobs.push(job);
    device.kioskLastSeenAt = now;
    return jobView(ctx.db, job);
  }),

  staffFaceJob: (token: string | null, jobId: ID, kioskKey?: string) => runChanged(async () => {
    const ctx = await authorize(token, ['teacher'], 'attendance');
    requireModule(ctx.school, 'face_attendance');
    const teacher = teacherOf(ctx);
    const job = inSchool(ctx.db.faceJobs, ctx.school).find((j) => j.id === jobId);
    if (!job || job.userId !== ctx.user.id || job.teacherId !== teacher.id) {
      throw new ApiError('invalid', 'This face check was not found for your sign-in. Start again at the kiosk.');
    }
    if (ACTIVE_JOB.has(job.status)) {
      const device = inSchool(ctx.db.kioskDevices, ctx.school).find((d) => d.id === job.deviceId);
      if (!device || device.status !== 'active' || !secretMatches(str(kioskKey), device.kioskKeyHash)) {
        throw new ApiError('forbidden', 'This browser is not linked to the school kiosk that started this face check.');
      }
    }
    const changed = sweepFaceJobs(ctx.db, ctx.school.id);
    return { value: jobView(ctx.db, job), changed };
  }),

  staffFaceCancel: (token: string | null, jobId: ID, kioskKey?: string) => run(async () => {
    const ctx = await authorize(token, ['teacher'], 'attendance');
    requireModule(ctx.school, 'face_attendance');
    const teacher = teacherOf(ctx);
    const job = inSchool(ctx.db.faceJobs, ctx.school).find((j) => j.id === jobId);
    if (!job || job.userId !== ctx.user.id || job.teacherId !== teacher.id) {
      throw new ApiError('invalid', 'This face check was not found for your sign-in.');
    }
    if (!ACTIVE_JOB.has(job.status)) return jobView(ctx.db, job);
    const device = inSchool(ctx.db.kioskDevices, ctx.school).find((d) => d.id === job.deviceId);
    if (!device || device.status !== 'active' || !secretMatches(str(kioskKey), device.kioskKeyHash)) {
      throw new ApiError('forbidden', 'This browser is not linked to the school kiosk that started this face check.');
    }
    failJob(job, 'Cancelled at the kiosk.', 'cancelled');
    return jobView(ctx.db, job);
  }),

  staffFaceDelete: (token: string | null) => run(async () => {
    const ctx = await authorize(token, ['teacher'], 'attendance');
    const teacher = teacherOf(ctx);
    const existing = templateFor(ctx, teacher.id);
    cancelActiveJobs(ctx.db, ctx.school.id, (j) => j.userId === ctx.user.id, 'Face data was removed. Start again after setting up face attendance.');
    ctx.db.faceTemplates = ctx.db.faceTemplates.filter((f) => !(f.schoolId === ctx.school.id && f.teacherId === teacher.id));
    if (existing) log(ctx.db, ctx.user, 'school', ctx.school.id, 'Deleted face attendance data', `${teacher.name}: face template removed`);
    return { enrolled: false };
  }),
};
