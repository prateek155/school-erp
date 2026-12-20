/**
 * Optional school logo tests: validation, create/update flows, tenant isolation and
 * report-card payloads (including logo deduplication in class result listings).
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { portalOfRole } from '../server/src/domain/accounts';
import type { Role, User } from '../server/src/domain/types';
import { todayISO } from '../server/src/lib/dates';
import { api } from '../server/src/server/api.local';
import { getDb, resetDb } from '../server/src/server/db';
import {
  cleanSchoolLogo,
  SCHOOL_LOGO_MAX_BYTES,
  schoolLogoProblem,
} from '../server/src/server/schoolLogo';
import { createTestDb, testPasswordFor } from './fixtures';

const db = () => getDb();
const school = (code: string) => db().schools.find((s) => s.code === code)!;
const userOf = (code: string, role: Role, pred: (u: User) => boolean = () => true) =>
  db().users.find((u) => u.schoolId === school(code).id && u.role === role && pred(u))!;

const PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4nGNgAAIAAAUAAXpeqz8AAAAASUVORK5CYII=';
const PNG_DATA_URL = `data:image/png;base64,${PNG_BASE64}`;
const JPEG_DATA_URL = `data:image/jpeg;base64,${Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]).toString('base64')}`;
const WEBP_DATA_URL = `data:image/webp;base64,${Buffer.concat([
  Buffer.from('RIFF'), Buffer.from([0x10, 0, 0, 0]), Buffer.from('WEBPVP8 '), Buffer.from([0, 0, 0, 0]),
]).toString('base64')}`;

const CANONICAL_PNG = cleanSchoolLogo(PNG_DATA_URL)!;
const CANONICAL_WEBP = cleanSchoolLogo(WEBP_DATA_URL)!;

async function login(userId: string) {
  const user = db().users.find((u) => u.id === userId)!;
  const { token } = await api.signIn(user.loginId, testPasswordFor(user.role), portalOfRole(user.role));
  return token;
}

type CreateSchoolInput = Parameters<typeof api.createSchool>[1];
function schoolFields(tag: string, extra: Partial<CreateSchoolInput> = {}): CreateSchoolInput {
  const slug = tag.toLowerCase();
  return {
    name: `${tag} Academy`,
    code: tag.toUpperCase(),
    city: 'Jaipur',
    email: `office@${slug}.example`,
    adminName: 'First Principal',
    adminEmail: `principal@${slug}.example`,
    plan: 'Starter',
    status: 'trial',
    renewsOn: todayISO(),
    ...extra,
  };
}

beforeEach(() => resetDb(createTestDb()));

describe('school logo validation', () => {
  it('accepts PNG, JPEG and WebP data URLs and rejects malformed or oversized input', () => {
    expect(schoolLogoProblem(undefined)).toBe(false);
    expect(schoolLogoProblem(null)).toBe(false);
    expect(schoolLogoProblem('')).toBe(false);
    expect(schoolLogoProblem('   ')).toBe(false);
    expect(schoolLogoProblem(PNG_DATA_URL)).toBe(false);
    expect(schoolLogoProblem(JPEG_DATA_URL)).toBe(false);
    expect(schoolLogoProblem(WEBP_DATA_URL)).toBe(false);

    expect(cleanSchoolLogo(`  ${PNG_DATA_URL}  `)).toBe(CANONICAL_PNG);
    expect(cleanSchoolLogo('')).toBeUndefined();
    expect(cleanSchoolLogo('not-an-image')).toBeUndefined();

    expect(schoolLogoProblem(`data:image/jpeg;base64,${PNG_BASE64}`)).toMatch(/does not look like/);
    expect(schoolLogoProblem('data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=')).toMatch(/Choose a PNG/);
    expect(schoolLogoProblem('data:image/png;base64,')).toMatch(/Choose a PNG/);
    expect(schoolLogoProblem(`data:image/png;base64,${Buffer.alloc(SCHOOL_LOGO_MAX_BYTES + 1).toString('base64')}`))
      .toBe('Choose a school logo under 1 MB.');
    expect(schoolLogoProblem(`data:image/png;base64,${'A'.repeat(1_400_001)}`))
      .toBe('Choose a school logo under 1 MB.');
  });
});

describe('school logo lifecycle', () => {
  it('creates a school without a logo, adds one later, keeps it when omitted and removes it on request', async () => {
    const owner = await login('usr_platform_1');
    const created = await api.createSchool(owner, schoolFields('NWS'));
    expect(created.logo).toBeUndefined();
    expect('logo' in db().schools.find((s) => s.id === created.id)!).toBe(false);

    let detail = await api.platformSchool(owner, created.id);
    expect(detail.school.logo).toBeUndefined();

    const base = { name: created.name, city: 'Udaipur', email: created.email, phone: '+91 12345 67890' };
    await api.updateSchoolByPlatform(owner, created.id, { ...base, logo: PNG_DATA_URL });
    detail = await api.platformSchool(owner, created.id);
    expect(detail.school.logo).toBe(CANONICAL_PNG);
    expect(detail.school.city).toBe('Udaipur');

    // The directory stays lightweight; the per-school detail endpoint carries the logo.
    const directoryRow = (await api.platformSchools(owner)).find((r) => r.id === created.id)!;
    expect('logo' in directoryRow).toBe(false);

    // Older clients that do not send the optional field must not erase an existing logo.
    await api.updateSchoolByPlatform(owner, created.id, { ...base, phone: '+91 00000 00000' });
    expect((await api.platformSchool(owner, created.id)).school.logo).toBe(CANONICAL_PNG);

    // Invalid replacement is rejected as a field error and leaves the stored logo untouched.
    const invalid = await api.updateSchoolByPlatform(owner, created.id, {
      ...base,
      logo: `data:image/jpeg;base64,${PNG_BASE64}`,
    }).catch((e) => e);
    expect(invalid.code).toBe('invalid');
    expect(invalid.fields.logo).toBeTruthy();
    expect((await api.platformSchool(owner, created.id)).school.logo).toBe(CANONICAL_PNG);

    // Explicit empty value removes the logo.
    await api.updateSchoolByPlatform(owner, created.id, { ...base, logo: '' });
    const cleared = await api.platformSchool(owner, created.id);
    expect(cleared.school.logo).toBeUndefined();
    expect(JSON.stringify(cleared.school)).not.toContain('"logo"');
  });

  it('accepts an optional logo during creation and rejects invalid logos without creating a school', async () => {
    const owner = await login('usr_platform_1');
    const created = await api.createSchool(owner, schoolFields('LG1', { logo: PNG_DATA_URL }));
    expect(created.logo).toBe(CANONICAL_PNG);
    expect((await api.platformSchool(owner, created.id)).school.logo).toBe(CANONICAL_PNG);

    const count = db().schools.length;
    const invalid = await api.createSchool(owner, schoolFields('BAD', {
      logo: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=',
    })).catch((e) => e);
    expect(invalid.code).toBe('invalid');
    expect(invalid.fields.logo).toBeTruthy();
    expect(db().schools).toHaveLength(count);
    expect(db().schools.some((s) => s.code === 'BAD')).toBe(false);
  });
});

describe('school logo in profiles and report cards', () => {
  it('lets a school admin manage its own logo, renders it on report cards and isolates schools', async () => {
    const owner = await login('usr_platform_1');
    const gps = school('GPS');
    const rva = school('RVA');
    const gpsAdmin = await login(userOf('GPS', 'admin').id);
    const rvaAdmin = await login(userOf('RVA', 'admin').id);
    const studentUser = userOf('GPS', 'student');
    const studentToken = await login(studentUser.id);
    const student = db().students.find((s) => s.id === studentUser.studentId)!;
    const published = db().exams.find((e) => e.schoolId === gps.id && e.status === 'published')!;
    const gpsProfile = {
      name: gps.name, address: gps.address, city: gps.city, phone: gps.phone,
      email: gps.email, principal: gps.principal,
    };

    // No logo yet: report cards still carry the school name and an empty logo string.
    let card = await api.reportCard(studentToken, published.id, student.id);
    expect(card.school.name).toBe(gps.name);
    expect(card.school.logo).toBe('');

    // School administrators cannot use the platform-only update path.
    const forbidden = await api.updateSchoolByPlatform(gpsAdmin, gps.id, {
      name: gps.name, city: gps.city, email: gps.email, phone: gps.phone, logo: PNG_DATA_URL,
    }).catch((e) => e);
    expect(forbidden.code).toBe('forbidden');

    await api.updateSchoolProfile(gpsAdmin, { ...gpsProfile, logo: PNG_DATA_URL });
    expect(gps.logo).toBe(CANONICAL_PNG);
    expect((await api.me(gpsAdmin)).school?.logo).toBe(CANONICAL_PNG);
    expect((await api.me(studentToken)).school?.logo).toBe(CANONICAL_PNG);

    card = await api.reportCard(studentToken, published.id, student.id);
    expect(card.school.name).toBe(gps.name);
    expect(card.school.logo).toBe(CANONICAL_PNG);

    const parentUser = userOf('GPS', 'parent');
    const parentToken = await login(parentUser.id);
    const linkedStudentId = db().guardians.find((g) => g.id === parentUser.guardianId)!.studentIds[0];
    expect((await api.reportCard(parentToken, published.id, linkedStudentId)).school.logo).toBe(CANONICAL_PNG);
    expect((await api.reportCard(gpsAdmin, published.id, student.id)).school.logo).toBe(CANONICAL_PNG);

    // Class result listings return the logo once, not duplicated inside every student row.
    const results = await api.examResults(gpsAdmin, published.id, student.classId);
    expect(results.school.logo).toBe(CANONICAL_PNG);
    expect(results.school.name).toBe(gps.name);
    expect(results.rows.length).toBeGreaterThan(0);
    expect(results.rows.every((r) => r.school.logo === '')).toBe(true);

    // Omitting the field on profile updates preserves the existing logo for older clients.
    await api.updateSchoolProfile(gpsAdmin, { ...gpsProfile, address: 'Updated address' });
    expect(gps.logo).toBe(CANONICAL_PNG);

    // A different school manages its own logo independently and gets it on its own report cards.
    const rvaProfile = {
      name: rva.name, address: rva.address, city: rva.city, phone: rva.phone,
      email: rva.email, principal: rva.principal,
    };
    await api.updateSchoolProfile(rvaAdmin, { ...rvaProfile, logo: WEBP_DATA_URL });
    expect(rva.logo).toBe(CANONICAL_WEBP);
    expect(gps.logo).toBe(CANONICAL_PNG);
    expect((await api.platformSchool(owner, gps.id)).school.logo).toBe(CANONICAL_PNG);
    expect((await api.platformSchool(owner, rva.id)).school.logo).toBe(CANONICAL_WEBP);

    await api.setSchoolModule(owner, rva.id, 'exams', true);
    const rvaStudentUser = userOf('RVA', 'student');
    const rvaStudent = db().students.find((s) => s.id === rvaStudentUser.studentId)!;
    db().exams.push({
      id: 'exm_rva_logo_check',
      schoolId: rva.id,
      name: 'Logo Check',
      classIds: [rvaStudent.classId],
      start: todayISO(),
      end: todayISO(),
      maxMarks: 100,
      status: 'published',
    });
    const rvaCard = await api.reportCard(await login(rvaStudentUser.id), 'exm_rva_logo_check', rvaStudent.id);
    expect(rvaCard.school.name).toBe(rva.name);
    expect(rvaCard.school.logo).toBe(CANONICAL_WEBP);

    // Removing the logo clears it from profiles and report cards without touching other schools.
    await api.updateSchoolProfile(gpsAdmin, { ...gpsProfile, logo: '' });
    expect(gps.logo).toBeUndefined();
    expect((await api.reportCard(studentToken, published.id, student.id)).school.logo).toBe('');
    expect(rva.logo).toBe(CANONICAL_WEBP);
  });
});
