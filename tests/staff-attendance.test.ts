/**
 * Staff attendance and school-kiosk-only face check-in.
 *
 * The school camera agent is exercised through the agent service functions with fake
 * camera results (the Python RTSP agent is only syntax/config checked here). These tests
 * protect the rules that matter for a real school trial:
 * - face enrolment and check-in work only on a paired, online school kiosk; personal
 *   phones and laptops can still read history and request half-days
 * - the camera agent authenticates with a one-time pairing code, then a hashed token
 * - jobs are one-time, short-lived, bound to one teacher and one kiosk, and cannot be
 *   replayed, claimed by another kiosk or used after revocation/expiry
 * - liveness is mandatory, and the returned face code must match the signed-in teacher
 * - frames are refused by the ERP and never stored; only the averaged embedding is kept
 * - an offline camera pauses face check-in only; office manual marking keeps working
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { portalOfRole } from '../server/src/domain/accounts';
import type { Database, FaceTemplate, KioskDevice, User } from '../server/src/domain/types';
import { addDays, afterSeconds, todayISO } from '../server/src/lib/dates';
import { agent } from '../server/src/server/api.agent';
import { api } from '../server/src/server/api.local';
import { getDb, resetDb } from '../server/src/server/db';
import { migrate } from '../server/database';
import { createTestDb, testPasswordFor } from './fixtures';

const db = () => getDb();
const school = (code: string) => db().schools.find((s) => s.code === code)!;
const userOf = (code: string, role: string, pred: (u: User) => boolean = () => true) => db().users.find((u) => u.schoolId === school(code).id && u.role === role && pred(u))!;
const code = (p: Promise<unknown>) => p.then(() => 'ok', (e) => e.code as string);
const message = (p: Promise<unknown>) => p.then(() => '', (e) => e.message as string);
const login = async (id: string) => {
  const user = db().users.find((u) => u.id === id)!;
  return (await api.signIn(user.loginId, testPasswordFor(user.role), portalOfRole(user.role))).token;
};

const anita = () => userOf('GPS', 'teacher', (u) => u.name === 'Anita Deshmukh');
const rajesh = () => userOf('GPS', 'teacher', (u) => u.name === 'Rajesh Menon');
const admin = () => userOf('GPS', 'admin', (u) => u.name === 'Meenakshi Rathore');

/** Distinct unit-length embeddings: same seed = same face, different seed = different face. */
const vec = (seed = 0) => Array.from({ length: 128 }, (_, i) => (i === seed ? 1 : 0));
const liveResult = (overrides: Record<string, unknown> = {}) => ({
  live: true, blink: true, turn: true, faces: 1, quality: 0.9, samples: 8, embedding: vec(0), ...overrides,
});

interface Setup {
  office: string;
  teacher: string;
  deviceId: string;
  kioskKey: string;
  agentToken: string;
}

/** Office creates a kiosk, the school agent pairs with the one-time code and reports an online camera. */
async function setupKiosk(teacherToken?: string): Promise<Setup> {
  const office = await login(admin().id);
  const created = await api.createKioskDevice(office, { name: 'Main gate kiosk', location: 'Beside CCTV camera' });
  const paired = await agent.pair({ code: created.pairingCode, agentVersion: 'test-1.0' });
  await agent.heartbeat(paired.deviceToken, { cameraStatus: 'online', cameraDetail: 'RTSP ok', agentVersion: 'test-1.0' });
  return {
    office,
    teacher: teacherToken ?? await login(anita().id),
    deviceId: created.device.id,
    kioskKey: created.kioskKey,
    agentToken: paired.deviceToken,
  };
}

async function enrolFace(s: Setup, embedding = vec(0)) {
  const job = await api.staffFaceRequest(s.teacher, { kioskKey: s.kioskKey, purpose: 'enroll', consent: true });
  const claimed = await agent.nextJob(s.agentToken);
  expect(claimed?.id).toBe(job.id);
  const result = await agent.reportJob(s.agentToken, job.id, liveResult({ embedding }));
  expect(result.status).toBe('completed');
  return result;
}

beforeEach(() => {
  resetDb(createTestDb());
});

describe('staff attendance', () => {
  it('lets a teacher see only their own record and keeps the report for the office', async () => {
    const t = await login(anita().id);
    const mine = await api.myStaffAttendance(t);
    expect(mine.records.length).toBeGreaterThan(0);
    expect(mine.records.every((r) => r.teacherId === anita().teacherId)).toBe(true);
    expect(mine.summary.percent).toBeGreaterThan(0);

    expect(await code(api.staffAttendanceReport(t, { from: addDays(todayISO(), -30), to: todayISO() }))).toBe('forbidden');

    const office = await login(admin().id);
    const report = await api.staffAttendanceReport(office, { from: addDays(todayISO(), -30), to: todayISO() });
    expect(report.rows.length).toBeGreaterThan(0);
    expect(report.rows.every((r) => r.employeeNo.startsWith('GPS-'))).toBe(true);
  });

  it('uses the office fallback for manual marking, keeps it audited, and stays inside the school', async () => {
    const t = await login(anita().id);
    expect(await code(api.markStaffAttendance(t, { teacherId: anita().teacherId!, date: todayISO(), status: 'late' }))).toBe('forbidden');

    const office = await login(admin().id);
    await api.markStaffAttendance(office, { teacherId: anita().teacherId!, date: todayISO(), status: 'late', note: 'Arrived late' });
    const record = db().staffAttendance.find((r) => r.teacherId === anita().teacherId && r.date === todayISO())!;
    expect(record.status).toBe('late');
    expect(record.method).toBe('manual');
    expect(record.note).toBe('Arrived late');
    expect(db().audit.some((a) => a.action === 'Marked staff attendance')).toBe(true);

    const other = db().teachers.find((x) => x.schoolId === school('RVA').id)!;
    expect(await code(api.markStaffAttendance(office, { teacherId: other.id, date: todayISO(), status: 'present' }))).toBe('not_found');
  });

  it('turns an approved half-day request into half-day attendance, but not before approval', async () => {
    const t = await login(anita().id);
    const office = await login(admin().id);
    const date = addDays(todayISO(), 8);
    const request = await api.requestStaffHalfDay(t, { date, session: 'morning', reason: 'Medical appointment' });
    expect(request.status).toBe('pending');
    expect(db().staffRequests.find((r) => r.id === request.id)?.status).toBe('pending');
    expect(db().staffAttendance.some((r) => r.teacherId === anita().teacherId && r.date === date)).toBe(false);

    expect(await code(api.decideStaffRequest(t, request.id, 'approved'))).toBe('forbidden');
    await api.decideStaffRequest(office, request.id, 'approved', 'Approved by the principal');
    const record = db().staffAttendance.find((r) => r.teacherId === anita().teacherId && r.date === date)!;
    expect(record.status).toBe('half_day');
    expect(record.fraction).toBe(0.5);
    expect(record.session).toBe('morning');

    const requests = await api.listStaffRequests(t);
    expect(requests.find((r) => r.id === request.id)?.status).toBe('approved');
  });

  it('rejects duplicate half-day requests for the same date and session', async () => {
    const t = await login(anita().id);
    const date = addDays(todayISO(), 9);
    await api.requestStaffHalfDay(t, { date, session: 'afternoon', reason: 'Family function' });
    expect(await code(api.requestStaffHalfDay(t, { date, session: 'afternoon', reason: 'Again' }))).toBe('invalid');
  });
});

describe('school kiosk pairing and office control', () => {
  it('lets only the office manage kiosks and stores hashes rather than setup secrets', async () => {
    const teacher = await login(anita().id);
    expect(await code(api.createKioskDevice(teacher, { name: 'Mine' }))).toBe('forbidden');
    expect(await code(api.listKioskDevices(teacher))).toBe('forbidden');

    const office = await login(admin().id);
    const created = await api.createKioskDevice(office, { name: 'Main gate kiosk', location: 'Beside CCTV camera' });
    expect(created.device.name).toBe('Main gate kiosk');
    expect(created.device.paired).toBe(false);
    expect(created.device.pairingPending).toBe(true);
    expect(created.pairingCode.length).toBeGreaterThan(20);
    expect(created.kioskKey.length).toBeGreaterThan(30);

    const stored = db().kioskDevices.find((d) => d.id === created.device.id)!;
    expect(stored.pairingCodeHash).toMatch(/^[0-9a-f]{64}$/);
    expect(stored.kioskKeyHash).toMatch(/^[0-9a-f]{64}$/);
    const storedText = JSON.stringify(stored);
    expect(storedText).not.toContain(created.pairingCode);
    expect(storedText).not.toContain(created.kioskKey);

    const listed = await api.listKioskDevices(office);
    const listedText = JSON.stringify(listed);
    expect(listedText).not.toContain(created.pairingCode);
    expect(listedText).not.toContain(created.kioskKey);
    expect(listedText).not.toContain(stored.pairingCodeHash);
    expect(listedText).not.toContain(stored.kioskKeyHash);

    // Another school's office cannot see or revoke this kiosk.
    const owner = await login('usr_platform_1');
    const otherAdmin = await login(userOf('RVA', 'admin').id);
    // Riverside has not enabled the optional face attendance module yet.
    expect(await code(api.listKioskDevices(otherAdmin))).toBe('module_disabled');
    await api.setSchoolModule(owner, school('RVA').id, 'face_attendance', true);
    expect((await api.listKioskDevices(otherAdmin)).some((d) => d.id === created.device.id)).toBe(false);
    expect(await code(api.revokeKioskDevice(otherAdmin, created.device.id))).toBe('not_found');
  });

  it('exchanges a single-use, expiring pairing code for a hashed agent token', async () => {
    const office = await login(admin().id);
    const created = await api.createKioskDevice(office, { name: 'Gate kiosk' });

    expect(await code(agent.pair({ code: 'not-the-code' }))).toBe('invalid');
    const paired = await agent.pair({ code: created.pairingCode, agentVersion: 'agent-test' });
    expect(paired.deviceToken.length).toBeGreaterThan(30);
    expect(paired.schoolName).toBe('Greenfield Public School');

    const device = db().kioskDevices.find((d) => d.id === created.device.id)!;
    expect(device.agentTokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(device.pairingCodeHash).toBe('');
    expect(JSON.stringify(device)).not.toContain(paired.deviceToken);
    expect(device.pairedAt).toBeTruthy();

    // The pairing code cannot be used a second time.
    expect(await code(agent.pair({ code: created.pairingCode }))).toBe('invalid');

    // An expired pairing code is refused too.
    const second = await api.createKioskDevice(office, { name: 'Second kiosk' });
    db().kioskDevices.find((d) => d.id === second.device.id)!.pairingCodeExpiresAt = afterSeconds(-1);
    expect(await code(agent.pair({ code: second.pairingCode }))).toBe('invalid');

    expect(await code(agent.heartbeat('wrong-token', { cameraStatus: 'online' }))).toBe('unauthenticated');
  });

  it('rotating secret codes or revoking a kiosk stops its browser and agent immediately', async () => {
    const s = await setupKiosk();
    const pending = await api.staffFaceRequest(s.teacher, { kioskKey: s.kioskKey, purpose: 'enroll', consent: true });

    const rotated = await api.rotateKioskDeviceCodes(s.office, s.deviceId);
    expect(rotated.kioskKey).not.toBe(s.kioskKey);
    expect(rotated.pairingCode.length).toBeGreaterThan(20);
    // The old kiosk key and old agent token no longer work; the pending check was cancelled.
    expect(await code(api.staffFaceRequest(s.teacher, { kioskKey: s.kioskKey, purpose: 'enroll', consent: true }))).toBe('forbidden');
    expect(await code(agent.heartbeat(s.agentToken, { cameraStatus: 'online' }))).toBe('unauthenticated');
    expect((await api.staffFaceJob(s.teacher, pending.id, s.kioskKey)).status).toBe('cancelled');

    // The new codes work.
    const repaired = await agent.pair({ code: rotated.pairingCode, agentVersion: 'test-1.0' });
    await agent.heartbeat(repaired.deviceToken, { cameraStatus: 'online' });
    const job = await api.staffFaceRequest(s.teacher, { kioskKey: rotated.kioskKey, purpose: 'enroll', consent: true });
    expect(job.status).toBe('pending');
    const claimed = await agent.nextJob(repaired.deviceToken);
    expect(claimed?.id).toBe(job.id);

    const revoked = await api.revokeKioskDevice(s.office, s.deviceId);
    expect(revoked.status).toBe('revoked');
    expect(await code(agent.heartbeat(repaired.deviceToken, { cameraStatus: 'online' }))).toBe('unauthenticated');
    expect(await code(api.staffFaceRequest(s.teacher, { kioskKey: rotated.kioskKey, purpose: 'enroll', consent: true }))).toBe('forbidden');
    // The job that was already claimed is cancelled when the kiosk is revoked; the agent's
    // token no longer works, so a late result cannot reach the job.
    expect((await api.staffFaceJob(s.teacher, job.id, rotated.kioskKey)).status).toBe('cancelled');
    expect(await code(agent.reportJob(repaired.deviceToken, job.id, liveResult()))).toBe('unauthenticated');
    expect(db().faceTemplates.some((f) => f.teacherId === anita().teacherId)).toBe(false);
    // A revoked kiosk cannot be reissued; the office adds a new one.
    expect(await code(api.rotateKioskDeviceCodes(s.office, s.deviceId))).toBe('invalid');
  });
});

describe('personal devices versus the school kiosk', () => {
  it('refuses face setup and check-in without a valid active kiosk key', async () => {
    const s = await setupKiosk();
    expect(await code(api.staffFaceRequest(s.teacher, { purpose: 'enroll', consent: true } as never))).toBe('forbidden');
    expect(await code(api.staffFaceRequest(s.teacher, { kioskKey: 'made-up-key', purpose: 'enroll', consent: true }))).toBe('forbidden');

    // A key from another school's kiosk does not work either. Riverside must have the
    // optional face attendance module switched on for its office to create a kiosk.
    const owner = await login('usr_platform_1');
    const otherOffice = await login(userOf('RVA', 'admin').id);
    expect(await code(api.createKioskDevice(otherOffice, { name: 'Riverside kiosk' }))).toBe('module_disabled');
    await api.setSchoolModule(owner, school('RVA').id, 'face_attendance', true);
    const otherKiosk = await api.createKioskDevice(otherOffice, { name: 'Riverside kiosk' });
    expect(await code(api.staffFaceRequest(s.teacher, { kioskKey: otherKiosk.kioskKey, purpose: 'enroll', consent: true }))).toBe('forbidden');

    // A personal device still sees its own history and half-days, clearly marked not a kiosk.
    const mine = await api.myStaffAttendance(s.teacher);
    expect(mine.kiosk.available).toBe(false);
    expect(mine.records.length).toBeGreaterThan(0);
    const request = await api.requestStaffHalfDay(s.teacher, { date: addDays(todayISO(), 5), session: 'morning', reason: 'Personal errand' });
    expect(request.status).toBe('pending');

    // At the kiosk the same account sees the kiosk as available and online.
    const kiosk = await api.myStaffAttendance(s.teacher, s.kioskKey);
    expect(kiosk.kiosk.available).toBe(true);
    expect(kiosk.kiosk.online).toBe(true);
    expect(kiosk.kiosk.name).toBe('Main gate kiosk');
  });

  it('does not expose camera-frame methods or the agent protocol on the browser RPC surface', () => {
    const surface = api as unknown as Record<string, unknown>;
    expect(surface.staffFaceChallenge).toBeUndefined();
    expect(surface.staffFaceEnroll).toBeUndefined();
    expect(surface.staffFaceCheck).toBeUndefined();
    expect(surface.pair).toBeUndefined();
    expect(surface.heartbeat).toBeUndefined();
    expect(surface.nextJob).toBeUndefined();
    expect(surface.reportJob).toBeUndefined();
  });

  it('pauses only face check-in when the school camera is offline; office manual marking still works', async () => {
    const s = await setupKiosk();
    await enrolFace(s);

    // Agent reports the RTSP camera dropped.
    await agent.heartbeat(s.agentToken, { cameraStatus: 'offline', cameraDetail: 'RTSP timeout' });
    const offline = await api.myStaffAttendance(s.teacher, s.kioskKey);
    expect(offline.kiosk.available).toBe(true);
    expect(offline.kiosk.online).toBe(false);
    expect(await code(api.staffFaceRequest(s.teacher, { kioskKey: s.kioskKey, purpose: 'check_in' }))).toBe('invalid');
    expect(await message(api.staffFaceRequest(s.teacher, { kioskKey: s.kioskKey, purpose: 'check_in' }))).toContain('camera is offline');

    // Office manual fallback is unaffected.
    await api.markStaffAttendance(s.office, { teacherId: anita().teacherId!, date: todayISO(), status: 'present', note: 'Camera offline' });
    expect(db().staffAttendance.find((r) => r.teacherId === anita().teacherId && r.date === todayISO())?.method).toBe('manual');

    // A stale heartbeat (agent silently died) is also treated as offline.
    resetDb(createTestDb());
    const t2 = await setupKiosk();
    await enrolFace(t2);
    db().kioskDevices.find((d) => d.id === t2.deviceId)!.lastSeenAt = afterSeconds(-120);
    expect(await code(api.staffFaceRequest(t2.teacher, { kioskKey: t2.kioskKey, purpose: 'check_in' }))).toBe('invalid');
    // The office report and half-day flows keep working while the camera is offline.
    expect(await code(api.staffAttendanceReport(t2.office, { from: addDays(todayISO(), -7), to: todayISO() }))).toBe('ok');
  });
});

describe('kiosk face jobs', () => {
  it('requires explicit consent and liveness, stores only an averaged embedding, and keeps frames out of the ERP', async () => {
    const s = await setupKiosk();
    expect(await code(api.staffFaceRequest(s.teacher, { kioskKey: s.kioskKey, purpose: 'enroll', consent: false }))).toBe('invalid');
    expect(await code(api.staffFaceRequest(s.teacher, { kioskKey: s.kioskKey, purpose: 'enroll' }))).toBe('invalid');

    // Frames posted to the agent result are refused and fail the job.
    const withFrames = await api.staffFaceRequest(s.teacher, { kioskKey: s.kioskKey, purpose: 'enroll', consent: true });
    await agent.nextJob(s.agentToken);
    const refused = await agent.reportJob(s.agentToken, withFrames.id, { ...liveResult(), frames: ['data:image/jpeg;base64,AAAA'] });
    expect(refused.status).toBe('failed');
    expect(refused.error).toContain('Camera frames must stay on the school kiosk device');
    expect(db().faceTemplates.some((f) => f.teacherId === anita().teacherId)).toBe(false);

    // A photo (no liveness) is refused.
    const photo = await api.staffFaceRequest(s.teacher, { kioskKey: s.kioskKey, purpose: 'enroll', consent: true });
    await agent.nextJob(s.agentToken);
    const noBlink = await agent.reportJob(s.agentToken, photo.id, liveResult({ live: false, blink: false, turn: false, reason: 'No blink detected' }));
    expect(noBlink.status).toBe('failed');
    expect(noBlink.error).toContain('No blink detected');

    // Liveness flags must both be true even if the agent claims live.
    const halfLive = await api.staffFaceRequest(s.teacher, { kioskKey: s.kioskKey, purpose: 'enroll', consent: true });
    await agent.nextJob(s.agentToken);
    expect((await agent.reportJob(s.agentToken, halfLive.id, liveResult({ blink: false }))).status).toBe('failed');

    // A valid live scan enrols the teacher.
    const ok = await enrolFace(s);
    expect(ok.result).toMatchObject({ kind: 'enrolled' });
    const template = db().faceTemplates.find((f) => f.teacherId === anita().teacherId)!;
    expect(template.embedding).toHaveLength(128);
    expect(template.consentAt).toBeTruthy();
    expect(JSON.stringify(db().faceJobs)).not.toContain('data:image');
    const jobText = JSON.stringify(db().faceJobs);
    expect(jobText).not.toContain('embedding');
    expect(db().audit.some((a) => a.action === 'Set up face attendance')).toBe(true);
  });

  it('checks the signed-in teacher in and out once, and a finished job cannot be replayed', async () => {
    const s = await setupKiosk();
    await enrolFace(s);

    const checkIn = await api.staffFaceRequest(s.teacher, { kioskKey: s.kioskKey, purpose: 'check_in' });
    const claimed = await agent.nextJob(s.agentToken);
    expect(claimed).toMatchObject({ id: checkIn.id, purpose: 'check_in' });
    expect(['blink_turn_left', 'blink_turn_right']).toContain(claimed?.action);
    expect(claimed?.instruction.length).toBeGreaterThan(10);
    // The agent never receives the teacher's template.
    expect(JSON.stringify(claimed)).not.toContain('embedding');

    const done = await agent.reportJob(s.agentToken, checkIn.id, liveResult());
    expect(done.status).toBe('completed');
    expect(done.result).toMatchObject({ kind: 'checked_in' });
    expect(done.result!.score).toBeGreaterThan(0.99);
    const record = db().staffAttendance.find((r) => r.teacherId === anita().teacherId && r.date === todayISO())!;
    expect(record.status).toBe('present');
    expect(record.method).toBe('face');
    expect(record.liveness).toBe(true);
    expect(record.checkInAt).toBeTruthy();
    expect(record.device).toContain('Main gate kiosk');

    // Replaying the same result is idempotent and does not rewrite attendance or clock a second check-in.
    const clockBefore = record.checkInAt;
    const replay = await agent.reportJob(s.agentToken, checkIn.id, liveResult());
    expect(replay.status).toBe('completed');
    expect(replay.result).toEqual(done.result);
    expect(db().staffAttendance.filter((r) => r.teacherId === anita().teacherId && r.date === todayISO())).toHaveLength(1);
    expect(db().staffAttendance.find((r) => r.teacherId === anita().teacherId && r.date === todayISO())?.checkInAt).toBe(clockBefore);

    // Starting a second check-in is refused before the camera scan.
    expect(await code(api.staffFaceRequest(s.teacher, { kioskKey: s.kioskKey, purpose: 'check_in' }))).toBe('invalid');

    // Auto picks check-out after check-in.
    const auto = await api.staffFaceRequest(s.teacher, { kioskKey: s.kioskKey, purpose: 'auto' });
    expect((await agent.nextJob(s.agentToken))?.id).toBe(auto.id);
    const out = await agent.reportJob(s.agentToken, auto.id, liveResult());
    expect(out.result).toMatchObject({ kind: 'checked_out' });
    const record2 = db().staffAttendance.find((r) => r.teacherId === anita().teacherId && r.date === todayISO())!;
    expect(record2.checkOutAt).toBeTruthy();

    // Today is complete now.
    expect(await code(api.staffFaceRequest(s.teacher, { kioskKey: s.kioskKey, purpose: 'auto' }))).toBe('invalid');
  });

  it('rejects a photo of a colleague or any other face that does not match the signed-in teacher', async () => {
    const s = await setupKiosk();
    await enrolFace(s, vec(0));

    // Rajesh has his own consent and job, but the camera sees Anita's face (vec 0, enrolled for Anita).
    const rajeshToken = await login(rajesh().id);
    await enrolFace({ ...s, teacher: rajeshToken }, vec(1));

    const rajeshJob = await api.staffFaceRequest(rajeshToken, { kioskKey: s.kioskKey, purpose: 'check_in' });
    const claimed = await agent.nextJob(s.agentToken);
    expect(claimed?.id).toBe(rajeshJob.id);
    const wrong = await agent.reportJob(s.agentToken, rajeshJob.id, liveResult({ embedding: vec(0) }));
    expect(wrong.status).toBe('failed');
    expect(wrong.error).toContain('does not match the teacher signed in');
    expect(db().staffAttendance.some((r) => r.teacherId === rajesh().teacherId && r.date === todayISO())).toBe(false);

    // Someone with no face template cannot check in at all.
    const other = await login(userOf('GPS', 'teacher', (u) => u.name === 'Sunita Rao').id);
    expect(await code(api.staffFaceRequest(other, { kioskKey: s.kioskKey, purpose: 'check_in' }))).toBe('invalid');

    // A malformed or non-live embedding is rejected.
    const bad = await api.staffFaceRequest(s.teacher, { kioskKey: s.kioskKey, purpose: 'check_in' });
    await agent.nextJob(s.agentToken);
    const noFace = await agent.reportJob(s.agentToken, bad.id, liveResult({ embedding: 'not-an-array' }));
    expect(noFace.status).toBe('failed');
    expect(db().staffAttendance.some((r) => r.teacherId === anita().teacherId && r.date === todayISO())).toBe(false);
  });

  it('keeps jobs bound to one teacher, one kiosk and a short expiry', async () => {
    const s = await setupKiosk();
    await enrolFace(s);
    const job = await api.staffFaceRequest(s.teacher, { kioskKey: s.kioskKey, purpose: 'check_in' });

    // Another teacher cannot poll or cancel this job, and the owner needs the kiosk key while it runs.
    const rajeshToken = await login(rajesh().id);
    expect(await code(api.staffFaceJob(rajeshToken, job.id, s.kioskKey))).toBe('invalid');
    expect(await code(api.staffFaceCancel(rajeshToken, job.id, s.kioskKey))).toBe('invalid');
    expect(await code(api.staffFaceJob(s.teacher, job.id, ''))).toBe('forbidden');
    const polled = await api.staffFaceJob(s.teacher, job.id, s.kioskKey);
    expect(polled).toMatchObject({ id: job.id, status: 'pending' });
    expect(polled.instruction.length).toBeGreaterThan(10);

    // A different kiosk's agent can neither claim nor report this kiosk's job.
    const second = await setupKiosk();
    expect(await agent.nextJob(second.agentToken)).toBeNull();
    expect(await code(agent.reportJob(second.agentToken, job.id, liveResult()))).toBe('not_found');

    // The owning agent can claim it, but only once.
    expect((await agent.nextJob(s.agentToken))?.id).toBe(job.id);
    expect(await agent.nextJob(s.agentToken)).toBeNull();

    // An unclaimed job cannot be reported directly.
    const unclaimed = await api.staffFaceRequest(s.teacher, { kioskKey: s.kioskKey, purpose: 'check_in' });
    expect(await code(agent.reportJob(s.agentToken, unclaimed.id, liveResult()))).toBe('invalid');

    // Cancelling at the kiosk stops the job; a late agent result is refused.
    expect((await api.staffFaceCancel(s.teacher, job.id, s.kioskKey)).status).toBe('cancelled');
    const late = await agent.reportJob(s.agentToken, job.id, liveResult());
    expect(late.status).toBe('cancelled');
    expect(db().staffAttendance.some((r) => r.teacherId === anita().teacherId && r.date === todayISO())).toBe(false);

    // An expired job is failed by the poll, never claimed later.
    const expiring = await api.staffFaceRequest(s.teacher, { kioskKey: s.kioskKey, purpose: 'check_in' });
    db().faceJobs.find((j) => j.id === expiring.id)!.expiresAt = afterSeconds(-1);
    expect(await agent.nextJob(s.agentToken)).toBeNull();
    expect((await api.staffFaceJob(s.teacher, expiring.id, s.kioskKey)).status).toBe('failed');

    // A new request replaces an unfinished older one for the same teacher.
    const first = await api.staffFaceRequest(s.teacher, { kioskKey: s.kioskKey, purpose: 'check_in' });
    const newer = await api.staffFaceRequest(s.teacher, { kioskKey: s.kioskKey, purpose: 'check_in' });
    expect((await api.staffFaceJob(s.teacher, first.id, s.kioskKey)).status).toBe('cancelled');
    expect((await api.staffFaceJob(s.teacher, newer.id, s.kioskKey)).status).toBe('pending');
  });

  it('lets a teacher delete their face data without touching attendance history', async () => {
    const s = await setupKiosk();
    await enrolFace(s);
    const job = await api.staffFaceRequest(s.teacher, { kioskKey: s.kioskKey, purpose: 'check_in' });
    expect(db().faceTemplates.some((f) => f.teacherId === anita().teacherId)).toBe(true);

    await api.staffFaceDelete(s.teacher);
    expect(db().faceTemplates.some((f) => f.teacherId === anita().teacherId)).toBe(false);
    expect(db().staffAttendance.some((r) => r.teacherId === anita().teacherId)).toBe(true);
    expect((await api.staffFaceJob(s.teacher, job.id, s.kioskKey)).status).toBe('cancelled');
    expect(await code(api.staffFaceRequest(s.teacher, { kioskKey: s.kioskKey, purpose: 'check_in' }))).toBe('invalid');
  });
});

describe('optional face attendance per school', () => {
  it('is off for a school that has not enabled it, while manual attendance and half-days still work', async () => {
    const rvaAdmin = await login(userOf('RVA', 'admin').id);
    const rvaTeacherUser = userOf('RVA', 'teacher');
    const rvaTeacher = await login(rvaTeacherUser.id);
    const range = { from: addDays(todayISO(), -30), to: todayISO() };

    expect(school('RVA').modules).toContain('attendance');
    expect(school('RVA').modules).not.toContain('face_attendance');
    expect(school('GPS').modules).toContain('face_attendance');

    const report = await api.staffAttendanceReport(rvaAdmin, range);
    expect(report.faceEnabled).toBe(false);
    expect(report.rows.length).toBeGreaterThan(0);
    const mine = await api.myStaffAttendance(rvaTeacher);
    expect(mine.faceEnabled).toBe(false);
    expect(mine.kiosk.available).toBe(false);
    expect(mine.kiosk.reason).toContain('turned off');
    expect(mine.records.length).toBeGreaterThan(0);

    // Face/kiosk actions are refused with a clear module error.
    expect(await code(api.listKioskDevices(rvaAdmin))).toBe('module_disabled');
    expect(await code(api.createKioskDevice(rvaAdmin, { name: 'Hidden kiosk' }))).toBe('module_disabled');
    expect(await code(api.staffFaceRequest(rvaTeacher, { kioskKey: 'any-key', purpose: 'enroll', consent: true }))).toBe('module_disabled');
    expect(await code(api.staffFaceDelete(rvaTeacher))).toBe('ok');

    // Staff attendance, manual marking and half-days stay available under Attendance.
    await api.markStaffAttendance(rvaAdmin, { teacherId: rvaTeacherUser.teacherId!, date: todayISO(), status: 'present', note: 'Manual marking without face' });
    expect(db().staffAttendance.find((r) => r.teacherId === rvaTeacherUser.teacherId && r.date === todayISO())?.method).toBe('manual');
    const halfDay = await api.requestStaffHalfDay(rvaTeacher, { date: addDays(todayISO(), 4), session: 'afternoon', reason: 'Personal work' });
    expect(halfDay.status).toBe('pending');
    expect((await api.listStaffRequests(rvaAdmin)).some((r) => r.id === halfDay.id)).toBe(true);
  });

  it('lets only the platform owner switch face attendance for a school, and requires Attendance to be on', async () => {
    const gps = school('GPS');
    const rva = school('RVA');
    const officeAdmin = await login(admin().id);
    const teacher = await login(anita().id);
    const owner = await login('usr_platform_1');

    expect(await code(api.setSchoolModule(officeAdmin, gps.id, 'face_attendance', false))).toBe('forbidden');
    expect(await code(api.setSchoolModule(teacher, gps.id, 'face_attendance', false))).toBe('forbidden');

    await api.setSchoolModule(owner, gps.id, 'face_attendance', false);
    expect(gps.modules).not.toContain('face_attendance');
    expect(rva.modules).not.toContain('face_attendance');
    expect(db().audit.some((a) => a.scope === 'platform' && a.action === 'Disabled module' && a.detail.includes('Staff face attendance'))).toBe(true);
    expect((await api.myStaffAttendance(await login(anita().id))).faceEnabled).toBe(false);

    // Face attendance depends on Attendance; it cannot be enabled while Attendance is off.
    await api.setSchoolModule(owner, rva.id, 'attendance', false);
    expect(await code(api.setSchoolModule(owner, rva.id, 'face_attendance', true))).toBe('invalid');
    await api.setSchoolModule(owner, rva.id, 'attendance', true);
    await api.setSchoolModule(owner, rva.id, 'face_attendance', true);
    expect(rva.modules).toContain('face_attendance');
    expect(gps.modules).not.toContain('face_attendance');
    const rvaAdmin = await login(userOf('RVA', 'admin').id);
    expect((await api.staffAttendanceReport(rvaAdmin, { from: addDays(todayISO(), -7), to: todayISO() })).faceEnabled).toBe(true);
  });

  it('switching face attendance off stops kiosks and jobs at once and keeps data for re-enabling', async () => {
    const owner = await login('usr_platform_1');
    const s = await setupKiosk();
    await enrolFace(s);
    const extra = await api.createKioskDevice(s.office, { name: 'Spare kiosk' });
    const activeJob = await api.staffFaceRequest(s.teacher, { kioskKey: s.kioskKey, purpose: 'check_in' });
    const beforeRecords = db().staffAttendance.filter((r) => r.teacherId === anita().teacherId).length;
    const beforeTemplates = db().faceTemplates.filter((f) => f.teacherId === anita().teacherId).length;

    await api.setSchoolModule(owner, school('GPS').id, 'face_attendance', false);

    // Unfinished face checks are cancelled; kiosk browser, kiosk office actions and agent pause.
    const cancelled = db().faceJobs.find((j) => j.id === activeJob.id)!;
    expect(cancelled.status).toBe('cancelled');
    expect(cancelled.error).toContain('turned off');
    expect(await code(api.staffFaceJob(s.teacher, activeJob.id, s.kioskKey))).toBe('module_disabled');
    expect(await code(api.staffFaceCancel(s.teacher, activeJob.id, s.kioskKey))).toBe('module_disabled');
    expect(await code(api.staffFaceRequest(s.teacher, { kioskKey: s.kioskKey, purpose: 'check_in' }))).toBe('module_disabled');
    expect(await code(api.listKioskDevices(s.office))).toBe('module_disabled');
    expect(await code(api.rotateKioskDeviceCodes(s.office, s.deviceId))).toBe('module_disabled');
    expect(await code(api.revokeKioskDevice(s.office, s.deviceId))).toBe('module_disabled');
    expect(await code(api.createKioskDevice(s.office, { name: 'Another' }))).toBe('module_disabled');
    expect(await code(agent.heartbeat(s.agentToken, { cameraStatus: 'online' }))).toBe('module_disabled');
    expect(await code(agent.nextJob(s.agentToken))).toBe('module_disabled');
    expect(await code(agent.reportJob(s.agentToken, activeJob.id, liveResult()))).toBe('module_disabled');
    expect(await code(agent.pair({ code: extra.pairingCode, agentVersion: 'test-1.0' }))).toBe('module_disabled');

    const mine = await api.myStaffAttendance(s.teacher, s.kioskKey);
    expect(mine.faceEnabled).toBe(false);
    expect(mine.kiosk.available).toBe(false);
    expect(mine.kiosk.online).toBe(false);
    expect(mine.face.enrolled).toBe(true);
    const report = await api.staffAttendanceReport(s.office, { from: addDays(todayISO(), -7), to: todayISO() });
    expect(report.faceEnabled).toBe(false);
    expect(db().staffAttendance.filter((r) => r.teacherId === anita().teacherId)).toHaveLength(beforeRecords);
    expect(db().faceTemplates.filter((f) => f.teacherId === anita().teacherId)).toHaveLength(beforeTemplates);

    // Manual staff attendance and half-day approvals keep working while face is off.
    await api.markStaffAttendance(s.office, { teacherId: anita().teacherId!, date: todayISO(), status: 'late', note: 'Marked while face is off' });
    expect(db().staffAttendance.find((r) => r.teacherId === anita().teacherId && r.date === todayISO())?.status).toBe('late');

    // Turning it back on restores the same kiosk, agent token and face template.
    await api.setSchoolModule(owner, school('GPS').id, 'face_attendance', true);
    expect(await code(agent.heartbeat(s.agentToken, { cameraStatus: 'online' }))).toBe('ok');
    const resumed = await api.myStaffAttendance(s.teacher, s.kioskKey);
    expect(resumed.faceEnabled).toBe(true);
    expect(resumed.kiosk.available).toBe(true);
    expect(resumed.kiosk.online).toBe(true);
    expect(resumed.face.enrolled).toBe(true);
    expect((await api.listKioskDevices(s.office)).filter((k) => k.status === 'active')).toHaveLength(2);
  });

  it('lets a teacher remove face data even when the school has switched face attendance off', async () => {
    const owner = await login('usr_platform_1');
    const s = await setupKiosk();
    await enrolFace(s);
    await api.setSchoolModule(owner, school('GPS').id, 'face_attendance', false);
    expect((await api.myStaffAttendance(s.teacher)).face.enrolled).toBe(true);
    await api.staffFaceDelete(s.teacher);
    expect((await api.myStaffAttendance(s.teacher)).face.enrolled).toBe(false);
    expect(db().faceTemplates.some((f) => f.teacherId === anita().teacherId)).toBe(false);
  });
});

describe('schema migrations', () => {
  it('adds kiosk and job collections in place without touching existing attendance or faces', () => {
    const old = createTestDb() as Database;
    const legacy = old as unknown as Record<string, unknown>;
    old.version = 9;
    delete legacy.kioskDevices;
    delete legacy.faceJobs;
    for (const s of old.schools) s.modules = s.modules.filter((m) => m !== 'face_attendance');
    const before = old.staffAttendance.length;
    const marker = { ...old.faceTemplates[0] };
    const upgraded = migrate(old);
    expect(upgraded.version).toBe(13);
    expect(upgraded.kioskDevices).toEqual([]);
    expect(upgraded.faceJobs).toEqual([]);
    expect(upgraded.fcmTokens).toEqual([]);
    expect(upgraded.staffAttendance).toHaveLength(before);
    expect(upgraded.staffRequests).toHaveLength(old.staffRequests.length);
    expect(upgraded.faceTemplates).toHaveLength(old.faceTemplates.length);
    if (old.faceTemplates.length) expect(upgraded.faceTemplates[0]).toEqual(marker);
    expect(upgraded.users).toBe(old.users);
    // No school had face data yet, so the new optional module stays off everywhere.
    expect(upgraded.schools.every((s) => !s.modules.includes('face_attendance'))).toBe(true);
  });

  it('keeps face attendance on for schools already using a kiosk or face template, and off for others', () => {
    const old = createTestDb() as Database;
    old.version = 10;
    for (const s of old.schools) s.modules = s.modules.filter((m) => m !== 'face_attendance');
    const gps = old.schools.find((s) => s.code === 'GPS')!;
    const rva = old.schools.find((s) => s.code === 'RVA')!;
    const hms = old.schools.find((s) => s.code === 'HMS')!;
    const kiosk = { id: 'kiosk_legacy', schoolId: gps.id } as KioskDevice;
    const template = { id: 'face_legacy', schoolId: rva.id } as FaceTemplate;
    old.kioskDevices.push(kiosk);
    old.faceTemplates.push(template);

    const upgraded = migrate(old);
    expect(upgraded.version).toBe(13);
    expect(gps.modules).toContain('face_attendance');
    expect(rva.modules).toContain('face_attendance');
    expect(hms.modules).not.toContain('face_attendance');
    expect(upgraded.kioskDevices).toEqual([kiosk]);
    expect(upgraded.faceTemplates).toEqual([template]);
  });
});
