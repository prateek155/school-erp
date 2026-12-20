/**
 * Phase 2 tests: asynchronous password hashing (H2) and request-scoped/global indexes (H3).
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { portalOfRole } from '../server/src/domain/accounts';
import { getDb, resetDb } from '../server/src/server/db';
import { hashPassword, verifyPassword } from '../server/src/server/passwords';
import { getGlobalIndex, getIndex } from '../server/src/server/queryIndex';
import { api } from '../server/src/server/api.local';
import { createTestDb, testPasswordFor } from './fixtures';

describe('async password hashing (H2)', () => {
  it('hashes with async scrypt, keeps the encoded format and verifies existing fixture hashes', async () => {
    const salt = '00112233445566778899aabbccddeeff';
    const hash = await hashPassword('CorrectHorse1!', salt);
    expect(hash).toMatch(/^scrypt\$16384\$8\$1\$00112233445566778899aabbccddeeff\$[0-9a-f]{64}$/);
    expect(await verifyPassword('CorrectHorse1!', hash)).toBe(true);
    expect(await verifyPassword('WrongHorse1!', hash)).toBe(false);

    // Same format produced by the test fixture's synchronous helper.
    resetDb(createTestDb());
    const admin = getDb().users.find((u) => u.schoolId && u.role === 'admin')!;
    expect(await verifyPassword(testPasswordFor('admin'), admin.passwordHash)).toBe(true);

    // Malformed or unsupported stored values are rejected without throwing.
    expect(await verifyPassword('x', undefined)).toBe(false);
    expect(await verifyPassword('x', 'plain-text')).toBe(false);
    expect(await verifyPassword('x', 'scrypt$0$8$1$aa$bb')).toBe(false);
    expect(await verifyPassword('x', 'scrypt$16384$8$1$aa$zz')).toBe(false);
    expect(await verifyPassword('x', 'scrypt$16384$8$1$aa$abc')).toBe(false);
  });

  it('derives hashes off the event loop and sign-in/password change work end to end', async () => {
    resetDb(createTestDb());
    const db = getDb();
    const teacher = db.users.find((u) => u.schoolId && u.role === 'teacher')!;

    // Async scrypt runs in the libuv pool, so timers continue while several hashes derive.
    let ticks = 0;
    const timer = setInterval(() => { ticks += 1; }, 1);
    try {
      await Promise.all([
        hashPassword('RoundTrip@1'),
        hashPassword('RoundTrip@2'),
        hashPassword('RoundTrip@3'),
        hashPassword('RoundTrip@4'),
      ]);
    } finally {
      clearInterval(timer);
    }
    expect(ticks).toBeGreaterThan(0);

    const login = await api.signIn(teacher.loginId, testPasswordFor('teacher'), 'teacher');
    expect(login.token).toBeTruthy();
    await api.changePassword(login.token, testPasswordFor('teacher'), 'BrandNew@2027');
    await expect(api.signIn(teacher.loginId, testPasswordFor('teacher'), 'teacher')).rejects.toMatchObject({ code: 'unauthenticated' });
    const again = await api.signIn(teacher.loginId, 'BrandNew@2027', 'teacher');
    expect(again.token).toBeTruthy();
  });
});

describe('request-scoped and global indexes (H3)', () => {
  beforeEach(() => resetDb(createTestDb()));

  it('caches per-context lookups, keeps schools isolated and rebuilds after mutations', () => {
    const db = getDb();
    const school = db.schools.find((s) => s.code === 'GPS')!;
    const user = db.users.find((u) => u.schoolId === school.id && u.role === 'admin')!;
    const ctx = { db, user, school };
    const idx = getIndex(ctx);
    expect(getIndex(ctx)).toBe(idx);

    const classes = idx.classes;
    expect(classes.every((c) => c.schoolId === school.id)).toBe(true);
    const cls = classes[0];
    expect(idx.classById(cls.id)).toBe(cls);
    expect(idx.studentsByClassId(cls.id)).toBe(idx.studentsByClassId(cls.id));
    expect(idx.studentsByClassId(cls.id)).toHaveLength(3);
    expect(idx.scopeClassIds(user).size).toBe(classes.length);

    // In-place updates invalidate the cached maps on the next lookup.
    cls.room = 'Room 999';
    const idx2 = getIndex(ctx);
    expect(idx2).not.toBe(idx);
    expect(idx2.classById(cls.id)?.room).toBe('Room 999');

    // Structural inserts similarly invalidate and stay scoped to the school.
    db.classes.push({ id: 'cls_new', schoolId: school.id, grade: 'Grade 9', section: 'A', room: 'Room 900', classTeacherId: null });
    const idx3 = getIndex(ctx);
    expect(idx3.classById('cls_new')?.grade).toBe('Grade 9');
    expect(idx3.scopeClassIds(user).size).toBe(classes.length + 1);

    const otherSchool = db.schools.find((s) => s.code === 'RVA')!;
    const otherIdx = getIndex({ db, user, school: otherSchool });
    expect(otherIdx.classes.every((c) => c.schoolId === otherSchool.id)).toBe(true);
    expect(otherIdx.classById('cls_new')).toBeUndefined();
  });

  it('indexes global sign-in, uniqueness and platform stats and rebuilds on account changes', () => {
    const db = getDb();
    const g = getGlobalIndex(db);
    expect(getGlobalIndex(db)).toBe(g);

    const gps = db.schools.find((s) => s.code === 'GPS')!;
    const admin = db.users.find((u) => u.schoolId === gps.id && u.role === 'admin')!;
    const oldEmail = admin.email;
    expect(g.schoolById(gps.id)).toBe(gps);
    expect(g.userById(admin.id)).toBe(admin);
    expect(g.userByIdentifier(admin.loginId.trim().toLowerCase())).toBe(admin);
    expect(g.userByIdentifier(admin.email.trim().toLowerCase())).toBe(admin);
    expect(g.emailTaken(oldEmail)).toBe(true);
    expect(g.emailTaken(oldEmail, admin.id)).toBe(false);
    expect(g.emailTaken('fresh@example.test')).toBe(false);
    expect(g.loginIdTaken(admin.loginId.trim().toLowerCase())).toBe(true);
    expect(g.loginIdTaken(admin.loginId.trim().toLowerCase(), admin.id)).toBe(false);

    const rawStats = {
      enrolledStudents: db.students.filter((s) => s.schoolId === gps.id && s.status === 'enrolled').length,
      activeTeachers: db.teachers.filter((t) => t.schoolId === gps.id && t.status === 'active').length,
      activeAccounts: db.users.filter((u) => u.schoolId === gps.id && u.active).length,
      activeStaff: db.users.filter((u) => u.schoolId === gps.id && u.active && (u.role === 'admin' || u.role === 'teacher')).length,
    };
    expect(g.schoolStats(gps.id)).toMatchObject(rawStats);
    expect(g.schoolStats(gps.id).admins).toHaveLength(1);

    // Mutation invalidates the global map and reflects the new account state.
    admin.email = 'changed.owner@greenfield.example';
    const g2 = getGlobalIndex(db);
    expect(g2).not.toBe(g);
    expect(g2.userByIdentifier('changed.owner@greenfield.example')).toBe(admin);
    expect(g2.emailTaken('changed.owner@greenfield.example')).toBe(true);
    expect(g2.emailTaken(oldEmail)).toBe(false);

    // Replacing the working copy (hydrate/reset) also invalidates, even though revisions restart.
    resetDb(createTestDb());
    expect(getGlobalIndex(getDb())).not.toBe(g2);
  });

  it('serves dashboards, lists, roles and family/reference views correctly from indexed lookups', async () => {
    const db = getDb();
    const gps = db.schools.find((s) => s.code === 'GPS')!;
    const admin = db.users.find((u) => u.schoolId === gps.id && u.role === 'admin')!;
    const login = await api.signIn(admin.loginId, testPasswordFor('admin'), 'admin');
    const gpsClasses = db.classes.filter((c) => c.schoolId === gps.id);
    const gpsStudents = db.students.filter((s) => s.schoolId === gps.id && s.status === 'enrolled');
    const expectedRegisters = gpsClasses.reduce((sum, c) => {
      const subjectIds = new Set(db.teaching.filter((t) => t.schoolId === gps.id && t.classId === c.id).map((t) => t.subjectId));
      return sum + subjectIds.size;
    }, 0);

    const dashboard = await api.adminDashboard(login.token);
    expect(dashboard.students).toBe(gpsStudents.length);
    expect(dashboard.teachers).toBe(db.teachers.filter((t) => t.schoolId === gps.id && t.status === 'active').length);
    expect(dashboard.classes).toBe(gpsClasses.length);
    expect(dashboard.attendance?.classes).toBe(expectedRegisters);
    expect(dashboard.attendance?.taken).toBe(0);
    const invoices = db.invoices.filter((i) => i.schoolId === gps.id && !i.void);
    expect(dashboard.fees).toMatchObject({
      billed: invoices.reduce((a, i) => a + i.amount, 0),
      outstanding: invoices.reduce((a, i) => a + i.amount, 0),
    });

    const students = await api.listStudents(login.token);
    expect(students).toHaveLength(gpsStudents.length);
    expect(students.every((s) => s.classLabel.startsWith('Grade') && s.email !== '')).toBe(true);
    const firstStudent = students.find((s) => s.admissionNo === 'GPS/2026/001')!;
    expect(firstStudent.guardians).toContain('GPS Multi Parent');

    const guardians = await api.listGuardians(login.token);
    expect(guardians.find((g) => g.name === 'GPS Multi Parent')?.children).toHaveLength(2);

    const users = await api.listUsers(login.token);
    const parentUser = users.find((u) => u.role === 'parent')!;
    expect(parentUser.linked).toContain('Student GPS');
    const teacherUser = users.find((u) => u.role === 'teacher')!;
    expect(teacherUser.linked).toContain('assigned classes');

    const reference = await api.reference(login.token);
    expect(reference.classes).toHaveLength(gpsClasses.length);
    expect(reference.teachers.length).toBe(4);
    expect(reference.subjects.length).toBe(4);

    // Teacher dashboard and class roster share the same indexed attendance/teaching lookups.
    const teacher = db.users.find((u) => u.schoolId === gps.id && u.role === 'teacher')!;
    const teacherLogin = await api.signIn(teacher.loginId, testPasswordFor('teacher'), 'teacher');
    const teacherDash = await api.teacherDashboard(teacherLogin.token);
    expect(teacherDash.classes.length).toBeGreaterThan(0);
    expect(teacherDash.classes.every((c) => c.subjects.length > 0)).toBe(true);
    const roster = await api.classRoster(teacherLogin.token, gpsClasses[0].id);
    expect(roster.students).toHaveLength(3);
    expect(roster.students.every((s) => s.guardianPhone !== null)).toBe(true);

    // Family overview for a linked guardian works through indexed scope/invoice/result lookups.
    const guardian = db.guardians.find((g) => g.schoolId === gps.id && g.studentIds.length > 1)!;
    const parent = db.users.find((u) => u.schoolId === gps.id && u.role === 'parent' && u.guardianId === guardian.id)!;
    const parentLogin = await api.signIn(parent.loginId, testPasswordFor('parent'), portalOfRole(parent.role));
    const family = await api.familyOverview(parentLogin.token, guardian.studentIds[0]);
    expect(family.student.name).toBeTruthy();
    expect(family.attendance).not.toBeNull();
    expect(family.notices).not.toBeNull();
  });

  it('serves platform directory and user listings from the global index', async () => {
    const db = getDb();
    const owner = db.users.find((u) => u.role === 'platform')!;
    const login = await api.signIn(owner.loginId, testPasswordFor('platform'), 'platform');

    const dashboard = await api.platformDashboard(login.token);
    expect(dashboard.schools.total).toBe(db.schools.length);
    expect(dashboard.schools.active).toBe(db.schools.filter((s) => s.status === 'active').length);
    expect(dashboard.schools.suspended).toBe(db.schools.filter((s) => s.status === 'suspended').length);
    expect(dashboard.enrolledStudents).toBe(db.students.filter((s) => s.status === 'enrolled').length);
    expect(dashboard.activeTeachers).toBe(db.teachers.filter((t) => t.status === 'active').length);
    expect(dashboard.users.suspended).toBe(db.users.filter((u) => !u.active && !!u.suspendedReason).length);

    const schools = await api.platformSchools(login.token);
    for (const row of schools) {
      expect(row.students).toBe(db.students.filter((s) => s.schoolId === row.id && s.status === 'enrolled').length);
      expect(row.staff).toBe(db.users.filter((u) => u.schoolId === row.id && u.active && (u.role === 'admin' || u.role === 'teacher')).length);
    }

    const gps = db.schools.find((s) => s.code === 'GPS')!;
    const detail = await api.platformSchool(login.token, gps.id);
    expect(detail.counts).toEqual({
      students: db.students.filter((s) => s.schoolId === gps.id && s.status === 'enrolled').length,
      teachers: db.teachers.filter((t) => t.schoolId === gps.id && t.status === 'active').length,
      accounts: db.users.filter((u) => u.schoolId === gps.id && u.active).length,
    });
    expect(detail.admins).toHaveLength(1);

    const users = await api.platformUsers(login.token);
    expect(users).toHaveLength(db.users.length);
    const studentRow = users.find((u) => u.role === 'student')!;
    expect(studentRow.linked).toContain('/');
    const teacherRow = users.find((u) => u.role === 'teacher')!;
    expect(teacherRow.linked).toMatch(/^Emp /);
    const parentRow = users.find((u) => u.role === 'parent')!;
    expect(parentRow.linked).toContain('linked student(s)');
  });
});
