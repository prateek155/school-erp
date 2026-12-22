/**
 * Access-control tests for the service layer. These protect the rules that matter most:
 * tenant separation, role scope, parent–child links and per-school modules.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { INITIAL_PASSWORD, portalOfRole } from '../server/src/domain/accounts';
import type { User } from '../server/src/domain/types';
import { addDays, todayISO } from '../server/src/lib/dates';
import { api } from '../server/src/server/api.local';
import { getDb, resetDb } from '../server/src/server/db';
import { createEmptyDatabase } from '../server/src/server/seed';
import { createTestDb, testPasswordFor } from './fixtures';

const db = () => getDb();
const school = (code: string) => db().schools.find((s) => s.code === code)!;
const userOf = (code: string, role: string, pred: (u: User) => boolean = () => true) => db().users.find((u) => u.schoolId === school(code).id && u.role === role && pred(u))!;
const code = (p: Promise<unknown>) => p.then(() => 'ok', (e) => e.code as string);
/** Signs in the way the UI does: portal, then user ID, then password. */
const login = async (id: string) => {
  const user = db().users.find((u) => u.id === id)!;
  const { token } = await api.signIn(user.loginId, testPasswordFor(user.role), portalOfRole(user.role));
  return token;
};

beforeEach(() => resetDb(createTestDb()));

describe('tenant separation', () => {
  it('an administrator only sees their own school', async () => {
    const t = await login(userOf('GPS', 'admin').id);
    const students = await api.listStudents(t);
    expect(students.length).toBeGreaterThan(0);
    expect(students.every((s) => s.schoolId === school('GPS').id)).toBe(true);
    const other = db().students.find((s) => s.schoolId === school('RVA').id)!;
    const rvaSub = db().subjects.find((s) => s.schoolId === school('RVA').id)!;
    expect(await code(api.getStudent(t, other.id))).toBe('not_found');
    expect(await code(api.updateStudent(t, other.id, { ...other, guardianName: '' }))).toBe('not_found');
    expect(await code(api.attendanceRegister(t, other.classId, todayISO(), rvaSub.id))).toBe('not_found');
  });

  it('school users cannot use platform controls, and platform staff cannot open school data', async () => {
    const admin = await login(userOf('GPS', 'admin').id);
    expect(await code(api.platformSchools(admin))).toBe('forbidden');
    expect(await code(api.setSchoolModule(admin, school('GPS').id, 'fees', true))).toBe('forbidden');
    expect(await code(api.setSchoolStatus(admin, school('RVA').id, 'suspended'))).toBe('forbidden');
    const owner = await login('usr_platform_1');
    expect(await code(api.listStudents(owner))).toBe('forbidden');
    expect(await code(api.platformSchools(null))).toBe('unauthenticated');
  });

  it('suspended schools cannot sign in and existing sessions stop working', async () => {
    const hms = userOf('HMS', 'admin');
    expect(await code(api.signIn(hms.loginId, testPasswordFor('admin'), 'admin'))).toBe('suspended');
    const admin = await login(userOf('GPS', 'admin').id);
    const owner = await login('usr_platform_1');
    await api.setSchoolStatus(owner, school('GPS').id, 'suspended');
    expect(await code(api.listStudents(admin))).toBe('suspended');
  });
});

describe('role scope', () => {
  it('a teacher is limited to assigned classes until an administrator grants more', async () => {
    const S = school('GPS');
    const teacherUser = userOf('GPS', 'teacher', (u) => u.name === 'Anita Deshmukh');
    const t = await login(teacherUser.id);
    const ref = await api.reference(t);
    const mine = new Set(ref.classes.map((c) => c.id));
    const outside = db().classes.find((c) => c.schoolId === S.id && !mine.has(c.id))!;
    const gpsSub = db().subjects.find((s) => s.schoolId === S.id)!;
    expect(outside).toBeTruthy();
    expect(await code(api.classRoster(t, outside.id))).toBe('forbidden');
    expect(await code(api.saveAttendance(t, outside.id, todayISO(), {}, gpsSub.id))).toBe('forbidden');
    const stu = db().students.find((s) => s.classId === outside.id)!;
    expect(await code(api.getStudent(t, stu.id))).toBe('forbidden');
    expect(await code(api.createStudent(t, { name: 'X', dob: '2015-01-01', gender: 'X', classId: outside.id, address: '' }))).toBe('forbidden');

    const admin = await login(userOf('GPS', 'admin').id);
    await api.setExtraAccess(admin, teacherUser.id, [outside.id]);
    expect(await code(api.classRoster(t, outside.id))).toBe('ok');
    expect(db().audit.some((a) => a.action === 'Changed additional class access')).toBe(true);
  });

  it('a teacher can only enter marks for a subject they teach in that class', async () => {
    const S = school('GPS');
    const exam = db().exams.find((e) => e.schoolId === S.id && e.status === 'marks_entry')!;
    const tg = db().teaching.find((x) => x.schoolId === S.id)!;
    const otherTg = db().teaching.find((x) => x.classId === tg.classId && x.teacherId !== tg.teacherId)!;
    const t = await login(db().users.find((u) => u.teacherId === tg.teacherId)!.id);
    expect(await code(api.marksSheet(t, exam.id, tg.classId, tg.subjectId))).toBe('ok');
    expect(await code(api.saveMarks(t, exam.id, tg.classId, otherTg.subjectId, {}))).toBe('forbidden');
  });

  it('a parent sees only linked children; a student only themself', async () => {
    const S = school('GPS');
    const g = db().guardians.find((x) => x.schoolId === S.id && x.studentIds.length === 2)!;
    const p = await login(db().users.find((u) => u.guardianId === g.id)!.id);
    const ref = await api.reference(p);
    expect(ref.children.map((c) => c.id).sort()).toEqual([...g.studentIds].sort());
    expect(new Set(ref.children.map((c) => c.classId)).size).toBe(2);
    const stranger = db().students.find((s) => s.schoolId === S.id && !g.studentIds.includes(s.id))!;
    for (const call of [api.familyOverview(p, stranger.id), api.studentAttendance(p, stranger.id), api.studentInvoices(p, stranger.id), api.listHomework(p, stranger.id), api.listExams(p, stranger.id)]) expect(await code(call)).toBe('forbidden');
    expect(await code(api.familyOverview(p, g.studentIds[0]))).toBe('ok');
    expect(await code(api.listStudents(p))).toBe('forbidden');

    const su = userOf('GPS', 'student');
    const s = await login(su.id);
    const otherStudentId = stranger.id === su.studentId ? g.studentIds[1] : stranger.id;
    expect(await code(api.familyOverview(s, su.studentId!))).toBe('ok');
    expect(await code(api.familyOverview(s, otherStudentId))).toBe('forbidden');
    // Greenfield lets students see their own fee status; another student's stays private.
    expect(await code(api.studentInvoices(s, su.studentId!))).toBe('ok');
    expect(await code(api.studentInvoices(s, otherStudentId))).toBe('forbidden');
    // Students can send/view/track requests only for their own student record (never another student's).
    const ownThread = await api.createThread(s, {
      studentId: su.studentId!,
      subject: 'Bonafide certificate request',
      category: 'documents',
      to: 'office',
      body: 'Need bonafide certificate.',
    });
    expect(await code(api.createThread(s, {
      studentId: otherStudentId,
      subject: 'Unauthorized',
      category: 'general',
      to: 'office',
      body: 'Should fail.',
    }))).toBe('forbidden');
    const adminTok = await login(userOf('GPS', 'admin').id);
    await api.replyThread(adminTok, ownThread.id, 'Ready for pickup tomorrow.');
    await api.setThreadStatus(adminTok, ownThread.id, 'closed');
    const sThreads = await api.listThreads(s);
    const synced = sThreads.find((t) => t.id === ownThread.id);
    expect(synced?.status).toBe('closed');
    expect(synced?.messages.some((m) => m.body === 'Ready for pickup tomorrow.')).toBe(true);
    expect(sThreads.every((t) => t.studentId === su.studentId)).toBe(true);
  });

  it('families cannot read unpublished results', async () => {
    const S = school('GPS');
    const su = userOf('GPS', 'student');
    const s = await login(su.id);
    const draft = db().exams.find((e) => e.schoolId === S.id && e.status === 'marks_entry')!;
    const done = db().exams.find((e) => e.schoolId === S.id && e.status === 'published')!;
    expect(await code(api.reportCard(s, draft.id, su.studentId!))).toBe('forbidden');
    expect(await code(api.reportCard(s, done.id, su.studentId!))).toBe('ok');
  });
});

describe('calendars', () => {
  it('only the teacher assigned by the administrator can change a calendar', async () => {
    const S = school('GPS');
    const admin = await login(userOf('GPS', 'admin').id);
    const editorUser = userOf('GPS', 'teacher', (u) => u.teacherId === S.calendarEditors.teacher);
    const otherUser = userOf('GPS', 'teacher', (u) => u.teacherId !== S.calendarEditors.teacher);
    const editor = await login(editorUser.id);
    const other = await login(otherUser.id);
    const entry = { title: 'Staff briefing', date: todayISO(), type: 'event' as const };

    expect(await code(api.saveEvent(editor, { ...entry, calendar: 'teacher' }))).toBe('ok');
    expect(await code(api.saveEvent(other, { ...entry, calendar: 'teacher' }))).toBe('forbidden');
    expect(await code(api.saveEvent(admin, { ...entry, calendar: 'teacher' }))).toBe('forbidden');
    // The student calendar has no editor until the office assigns one.
    expect(await code(api.saveEvent(editor, { ...entry, calendar: 'student' }))).toBe('forbidden');

    await api.setCalendarEditor(admin, 'student', otherUser.teacherId!);
    expect(await code(api.saveEvent(other, { ...entry, calendar: 'student' }))).toBe('ok');
    expect((await api.listEvents(editor)).every((e) => e.calendar === 'teacher')).toBe(true);
    expect((await api.listEvents(other)).some((e) => e.calendar === 'student')).toBe(true);

    const parent = await login(userOf('GPS', 'parent').id);
    expect((await api.listEvents(parent)).every((e) => e.calendar === 'student')).toBe(true);
    expect((await api.listEvents(parent)).some((e) => e.calendar === 'teacher')).toBe(false);
    expect(await code(api.setCalendarEditor(other, 'student', otherUser.teacherId!))).toBe('forbidden');
  });

  it('the teacher calendar editor can also change the timetable', async () => {
    const S = school('GPS');
    const admin = await login(userOf('GPS', 'admin').id);
    const editorUser = userOf('GPS', 'teacher', (u) => u.teacherId === S.calendarEditors.teacher);
    const otherUser = userOf('GPS', 'teacher', (u) => u.teacherId !== S.calendarEditors.teacher);
    const editor = await login(editorUser.id);
    const other = await login(otherUser.id);
    const cls = db().classes.find((c) => c.schoolId === S.id)!;
    const otherClass = db().classes.find((c) => c.schoolId === S.id && c.id !== cls.id)!;
    const subject = db().subjects.find((s) => s.schoolId === S.id)!;
    const slot = S.settings.workingDays
      .flatMap((day) => S.settings.periods.map((p) => ({ day, period: p.n })))
      .find(({ day, period }) => !db().timetable.some((s) => s.schoolId === S.id && s.day === day && s.period === period && s.teacherId === editorUser.teacherId))!;

    // The editor can open and change any class, and set any teacher's week.
    expect(await code(api.timetable(editor, { classId: otherClass.id }))).toBe('ok');
    expect((await api.reference(editor)).timetableClasses.length).toBe(db().classes.filter((c) => c.schoolId === S.id).length);
    const otherWeek = await api.timetable(editor, { teacherId: otherUser.teacherId! });
    expect(otherWeek.slots.every((s) => s.teacherId === otherUser.teacherId)).toBe(true);
    expect(await code(api.timetable(other, { teacherId: editorUser.teacherId! }))).toBe('forbidden');
    expect(await code(api.timetable(other, { teacherId: otherUser.teacherId! }))).toBe('ok');
    expect(await code(api.setTimetableSlot(editor, { classId: cls.id, ...slot, subjectId: subject.id, teacherId: editorUser.teacherId! }))).toBe('ok');
    expect(await code(api.setTimetableSlot(other, { classId: cls.id, ...slot, subjectId: '', teacherId: '' }))).toBe('forbidden');
    expect(await code(api.setTimetableSlot(admin, { classId: cls.id, ...slot, subjectId: '', teacherId: '' }))).toBe('ok');
    expect(db().timetable.some((s) => s.classId === cls.id && s.day === slot.day && s.period === slot.period)).toBe(false);
  });

  it('a teacher who has left loses their calendar assignment', async () => {
    const S = school('GPS');
    const admin = await login(userOf('GPS', 'admin').id);
    const teacher = db().teachers.find((t) => t.id === S.calendarEditors.teacher)!;
    await api.saveTeacher(admin, { ...teacher, status: 'left' }, teacher.id);
    expect(S.calendarEditors.teacher).toBeNull();
  });
});

describe('modules', () => {
  it('module settings are per school and block data operations when off', async () => {
    const gps = await login(userOf('GPS', 'admin').id);
    const rva = await login(userOf('RVA', 'admin').id);
    expect(await code(api.listInvoices(gps))).toBe('ok');
    expect(await code(api.listInvoices(rva))).toBe('module_disabled');
    expect(await code(api.listExams(rva))).toBe('module_disabled');
    expect(await code(api.exportData(rva, 'invoices'))).toBe('module_disabled');
    const owner = await login('usr_platform_1');
    await api.setSchoolModule(owner, school('RVA').id, 'fees', true);
    expect(await code(api.listInvoices(rva))).toBe('ok');
    expect(school('GPS').modules).toContain('fees');
  });

  it('disabling a module keeps its records and re-enabling restores access', async () => {
    const S = school('GPS');
    const admin = await login(userOf('GPS', 'admin').id);
    const owner = await login('usr_platform_1');
    const before = db().invoices.filter((i) => i.schoolId === S.id).length;
    await api.setSchoolModule(owner, S.id, 'fees', false);
    expect(await code(api.listInvoices(admin))).toBe('module_disabled');
    expect(await code(api.recordPayment(admin, db().invoices[0].id, { amount: 1, paidOn: todayISO(), method: 'Cash' }))).toBe('module_disabled');
    expect((await api.adminDashboard(admin)).fees).toBeNull();
    expect(db().invoices.filter((i) => i.schoolId === S.id).length).toBe(before);
    expect(school('RVA').modules).not.toContain('fees');
    await api.setSchoolModule(owner, S.id, 'fees', true);
    expect((await api.listInvoices(admin)).length).toBe(before);
    expect(db().audit.filter((a) => a.scope === 'platform' && /module/i.test(a.action)).length).toBe(2);
  });

  it('planned and required modules cannot be toggled', async () => {
    const owner = await login('usr_platform_1');
    expect(await code(api.setSchoolModule(owner, school('GPS').id, 'transport', true))).toBe('invalid');
    expect(await code(api.setSchoolModule(owner, school('GPS').id, 'core', false))).toBe('invalid');
  });
});

describe('validation and audit', () => {
  it('rejects incomplete forms with field messages', async () => {
    const admin = await login(userOf('GPS', 'admin').id);
    const err = await api.createStudent(admin, { name: '', dob: '', gender: 'X', classId: '', address: '' }).catch((e) => e);
    expect(err.code).toBe('invalid');
    expect(Object.keys(err.fields)).toEqual(expect.arrayContaining(['name', 'dob', 'classId', 'guardianName']));
  });

  it('imports many students and teachers, keeping good rows and reporting bad ones', async () => {
    const admin = await login(userOf('GPS', 'admin').id);
    const cls = db().classes.find((c) => c.schoolId === school('GPS').id)!;
    const students = await api.importStudents(admin, [
      { row: 2, name: 'Import One', dob: '2014-01-02', gender: 'F', class: `${cls.grade}-${cls.section}` },
      { row: 3, name: 'Import Two', dob: '03/04/2013', gender: 'M', class: 'Grade 99' },
    ]);
    expect(students.created).toBe(1);
    expect(students.failed).toBe(1);
    const imported = db().students.find((s) => s.name === 'Import One')!;
    expect(db().users.some((u) => u.role === 'student' && u.studentId === imported.id)).toBe(true);
    // Imported students sign in with their admission number at the school's own domain,
    // and every new account starts with the same initial password.
    expect(students.accounts.map((a) => a.loginId)).toEqual([`${imported.admissionNo}@greenfield.example`]);
    expect(students.accounts[0].loginId).toMatch(/@greenfield\.example$/);
    expect(students.initialPassword).toBe('123456');
    expect(students.domain).toBe('greenfield.example');
    const importedUser = db().users.find((u) => u.studentId === imported.id)!;
    expect(importedUser.mustChangePassword).toBe(true);
    expect(importedUser.passwordHash).not.toContain('123456');
    expect(await code(api.signIn(importedUser.loginId, '123456', 'family'))).toBe('ok');

    const teachers = await api.importTeachers(admin, [
      { row: 2, name: 'New Teacher', email: 'new.teacher@greenfield.example', employeeNo: 'GPS-X1' },
      { row: 3, name: 'No Number', email: 'no.number@greenfield.example', employeeNo: '' },
    ]);
    expect(teachers.created).toBe(1);
    expect(teachers.failed).toBe(1);
    expect(db().users.some((u) => u.role === 'teacher' && u.email === 'new.teacher@greenfield.example')).toBe(true);
    expect(teachers.accounts.map((a) => a.loginId)).toEqual(['GPS-X1@greenfield.example']);
    expect(teachers.initialPassword).toBe('123456');
    expect(teachers.domain).toBe('greenfield.example');
    // The ID follows the employee number even when a teacher changes it later.
    const newTeacher = db().teachers.find((t) => t.employeeNo === 'GPS-X1')!;
    await api.saveTeacher(admin, { ...newTeacher, employeeNo: 'GPS-X2' }, newTeacher.id);
    expect(db().users.find((u) => u.teacherId === newTeacher.id)!.loginId).toBe('GPS-X2@greenfield.example');

    const parent = await login(userOf('GPS', 'parent').id);
    expect(await code(api.importStudents(parent, []))).toBe('forbidden');
    expect(await code(api.importTeachers(parent, []))).toBe('forbidden');
  });

  it('records payments with a receipt and an audit entry, and refuses overpayment', async () => {
    const admin = await login(userOf('GPS', 'admin').id);
    const inv = (await api.listInvoices(admin)).find((i) => i.balance > 0)!;
    expect(await code(api.recordPayment(admin, inv.id, { amount: inv.balance + 1, paidOn: todayISO(), method: 'Cash' }))).toBe('invalid');
    const p = await api.recordPayment(admin, inv.id, { amount: inv.balance, paidOn: todayISO(), method: 'Cash' });
    expect(p.receiptNo).toMatch(/GPS-RC-/);
    expect((await api.listInvoices(admin)).find((i) => i.id === inv.id)!.status).toBe('paid');
    expect((await api.schoolAudit(admin))[0].action).toBe('Recorded fee payment');
  });
});

describe('sign-in and password recovery', () => {
  it('opens only the portal the account belongs to', async () => {
    const admin = userOf('GPS', 'admin');
    expect(await code(api.signIn(admin.loginId, testPasswordFor('admin'), 'admin'))).toBe('ok');
    expect(await code(api.signIn(admin.loginId, testPasswordFor('admin'), 'teacher'))).toBe('forbidden');
    expect(await code(api.signIn(admin.loginId, testPasswordFor('admin'), 'family'))).toBe('forbidden');
    // A password typed for the wrong portal is rejected as a plain mismatch.
    const teacher = userOf('GPS', 'teacher');
    expect(await code(api.signIn(teacher.loginId, 'not-a-password', 'admin'))).toBe('unauthenticated');
    expect(await code(api.signIn(teacher.loginId, testPasswordFor('teacher'), 'teacher'))).toBe('ok');
  });

  it('rejects wrong passwords and unknown IDs without confirming which is wrong', async () => {
    const admin = userOf('GPS', 'admin');
    expect(await code(api.signIn(admin.loginId, 'wrong-password', 'admin'))).toBe('unauthenticated');
    expect(await code(api.signIn('TCH-9999', testPasswordFor('teacher'), 'teacher'))).toBe('unauthenticated');
    const err = await api.signIn(admin.loginId, 'wrong-password', 'admin').catch((e) => e);
    expect(err.message).toContain('do not match');
  });

  it('puts the school domain in teacher and student IDs, so they cannot open another school', async () => {
    const S = school('GPS');
    const student = db().students.find((s) => s.id === userOf('GPS', 'student').studentId)!;
    const studentUser = db().users.find((u) => u.studentId === student.id)!;
    expect(studentUser.loginId).toBe(`${student.admissionNo}@greenfield.example`);
    const teacherUser = userOf('GPS', 'teacher');
    const teacher = db().teachers.find((t) => t.id === teacherUser.teacherId)!;
    expect(teacherUser.loginId).toBe(`${teacher.employeeNo}@greenfield.example`);

    // The same number at another school's domain does not reach this account.
    expect(await code(api.signIn(`${student.admissionNo}@riverside.example`, testPasswordFor('student'), 'family'))).toBe('unauthenticated');
    const signed = await api.signIn(studentUser.loginId, testPasswordFor('student'), 'family');
    expect((await api.me(signed.token)).user.schoolId).toBe(S.id);
  });

  it('points a forgotten password at the calendar and timetable faculty, and never resets it', async () => {
    const S = school('GPS');
    const student = userOf('GPS', 'student');
    const help = await api.passwordHelp(student.loginId);
    expect(help).toMatchObject({ loginId: student.loginId, name: student.name, portal: 'family', where: S.name });
    const editor = db().teachers.find((t) => t.id === S.calendarEditors.teacher)!;
    expect(help.contactName).toBe(editor.name);
    expect(help.contactRole).toContain('calendar and timetable');
    // Administrators are pointed at the platform owner; parents at the school office.
    const adminHelp = await api.passwordHelp(userOf('GPS', 'admin').loginId);
    expect(adminHelp.contactName).toBe('the platform owner team');
    const parentHelp = await api.passwordHelp(userOf('GPS', 'parent').loginId);
    expect(parentHelp.contactName).toBe('the school office');
    // The lookup only ever echoes the ID the caller already typed.
    expect(await code(api.passwordHelp('STU-9999'))).toBe('not_found');
    const unknown = await api.passwordHelp('STU-9999').catch((e) => e);
    expect(unknown.message).toContain('ask your school office');
  });

  it('lets the calendar and timetable faculty reset any teacher or student, but nobody else', async () => {
    const S = school('GPS');
    const admin = await login(userOf('GPS', 'admin').id);
    const editorUser = userOf('GPS', 'teacher', (u) => u.teacherId === S.calendarEditors.teacher);
    const otherUser = userOf('GPS', 'teacher', (u) => u.teacherId !== S.calendarEditors.teacher);
    const editor = await login(editorUser.id);
    const other = await login(otherUser.id);
    const student = userOf('GPS', 'student');

    // The editor sees every teacher and student in their own school, and no one else.
    const targets = await api.passwordResetTargets(editor);
    expect(targets.map((t) => t.id)).toEqual(expect.arrayContaining([student.id, otherUser.id]));
    expect(targets.every((t) => t.role === 'teacher' || t.role === 'student')).toBe(true);
    expect(await code(api.passwordResetTargets(other))).toBe('forbidden');
    // An ordinary teacher cannot reset anyone, and neither can a parent.
    expect(await code(api.resetUserPassword(other, student.id))).toBe('forbidden');
    const parent = userOf('GPS', 'parent');
    expect(await code(api.resetUserPassword(admin, parent.id))).toBe('forbidden');

    // They can reset both a student and another teacher to the initial password.
    const resetStudent = await api.resetUserPassword(editor, student.id);
    expect(resetStudent.temporaryPassword).toBe('123456');
    expect(await code(api.signIn(student.loginId, '123456', 'family'))).toBe('ok');
    expect(db().users.find((u) => u.id === student.id)!.mustChangePassword).toBe(true);
    const resetTeacher = await api.resetUserPassword(editor, otherUser.id);
    expect(resetTeacher.temporaryPassword).toBe('123456');
    expect(await code(api.signIn(otherUser.loginId, '123456', 'teacher'))).toBe('ok');

    expect(await code(api.resetUserPassword(editor, editorUser.id))).toBe('invalid');

    // The office can reset teachers and students too, but never another school's accounts.
    expect(await code(api.resetUserPassword(admin, otherUser.id))).toBe('ok');
    const rvaAdmin = await login(userOf('RVA', 'admin').id);
    expect(await code(api.resetUserPassword(rvaAdmin, student.id))).toBe('not_found');
    const rvaEditor = userOf('RVA', 'teacher', (u) => u.teacherId === school('RVA').calendarEditors.teacher);
    const rvaEditorToken = await login(rvaEditor.id);
    expect(await code(api.resetUserPassword(rvaEditorToken, student.id))).toBe('not_found');

    expect(db().audit.some((a) => a.action === 'Reset a forgotten password')).toBe(true);
  });

  it('lets a teacher choose their own password once; after that only a staff reset reopens it', async () => {
    const teacher = userOf('GPS', 'teacher');
    const a = await login(teacher.id);
    expect(await code(api.changePassword(a, testPasswordFor('teacher'), 'BrandNew123'))).toBe('ok');
    const changed = db().users.find((u) => u.id === teacher.id)!;
    expect(changed.passwordChangedAt).toBeTruthy();
    expect(changed.mustChangePassword).toBe(false);

    // A second self-service change is refused, even long after the old 24-hour window.
    changed.passwordChangedAt = new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString();
    const locked = await api.changePassword(a, 'BrandNew123', 'AnotherNew456').catch((e) => e);
    expect(locked.code).toBe('invalid');
    expect(locked.message).toContain('reset');
    expect(await code(api.signIn(teacher.loginId, 'BrandNew123', 'teacher'))).toBe('ok');

    // A staff reset clears the mark and allows exactly one more self-service change.
    const admin = await login(userOf('GPS', 'admin').id);
    await api.resetUserPassword(admin, teacher.id);
    const afterReset = db().users.find((u) => u.id === teacher.id)!;
    expect(afterReset.mustChangePassword).toBe(true);
    expect(afterReset.passwordChangedAt).toBeUndefined();
    const fresh = await api.signIn(teacher.loginId, '123456', 'teacher');
    expect(await code(api.changePassword(fresh.token, '123456', 'StarterPass78'))).toBe('ok');
    expect(await code(api.changePassword(fresh.token, 'StarterPass78', 'YetAnother99'))).toBe('invalid');
  });

  it('lets only the platform owner import administrators and reset their passwords', async () => {
    const GPS = school('GPS');
    const owner = await login('usr_platform_1');
    const admin = userOf('GPS', 'admin');
    const adminToken = await login(admin.id);

    // A school administrator cannot import another administrator.
    expect(await code(api.platformCreateAdmin(adminToken, GPS.id, { name: 'New Admin', email: 'new.admin@greenfield.example' }))).toBe('forbidden');
    // The platform owner can, and the account starts on the initial password.
    const created = await api.platformCreateAdmin(owner, GPS.id, { name: 'New Admin', email: 'new.admin@greenfield.example' });
    expect(created.temporaryPassword).toBe('123456');
    const newUser = db().users.find((u) => u.id === created.id)!;
    expect(newUser.role).toBe('admin');
    expect(newUser.mustChangePassword).toBe(true);

    // The new administrator chooses their own password and rotates after the 24h cooldown (SEC-02).
    const fresh = await api.signIn(created.loginId, '123456', 'admin');
    expect(await code(api.changePassword(fresh.token, '123456', 'AdminOwnPass1'))).toBe('ok');
    const cooling = await api.changePassword(fresh.token, 'AdminOwnPass1', 'AdminOwnPass2').catch((e) => e);
    expect(cooling.code).toBe('invalid');
    expect(cooling.message).toContain('24 hours');
    // After 24h cooldown expires, the admin can rotate their password directly.
    newUser.passwordChangedAt = new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString();
    expect(await code(api.changePassword(fresh.token, 'AdminOwnPass1', 'AdminOwnPass2'))).toBe('ok');

    // The school office and the administrator cannot reset an administrator, but the owner can.
    expect(await code(api.resetUserPassword(adminToken, newUser.id))).toBe('forbidden');
    expect(await code(api.platformResetAdminPassword(adminToken, newUser.id))).toBe('forbidden');
    const reset = await api.platformResetAdminPassword(owner, newUser.id);
    expect(reset.temporaryPassword).toBe('123456');
    expect(newUser.mustChangePassword).toBe(true);
    expect(newUser.passwordChangedAt).toBeUndefined();

    // A reset clears the cooldown and lets the admin set a new password right away.
    const afterReset = await api.signIn(newUser.loginId, '123456', 'admin');
    expect(await code(api.changePassword(afterReset.token, '123456', 'AdminOwnPass3'))).toBe('ok');
    expect(await code(api.changePassword(afterReset.token, 'AdminOwnPass3', 'AdminOwnPass4'))).toBe('invalid');
  });

  it('requires the current password to change your own, and signs other sessions out', async () => {
    const teacher = userOf('GPS', 'teacher');
    const a = await login(teacher.id);
    const b = await login(teacher.id);
    expect(await code(api.changePassword(a, 'not-current', 'BrandNew123'))).toBe('invalid');
    expect(await code(api.changePassword(a, testPasswordFor('teacher'), 'BrandNew123'))).toBe('ok');
    expect(await code(api.me(a))).toBe('ok');
    expect(await code(api.me(b))).toBe('unauthenticated');
    expect(await code(api.signIn(teacher.loginId, 'BrandNew123', 'teacher'))).toBe('ok');
  });

  it('deactivated accounts cannot sign in or have their password reset', async () => {
    const admin = await login(userOf('GPS', 'admin').id);
    const teacherUser = userOf('GPS', 'teacher');
    const teacher = db().teachers.find((t) => t.id === teacherUser.teacherId)!;
    await api.saveTeacher(admin, {
      name: teacher.name, email: teacher.email, phone: teacher.phone,
      employeeNo: teacher.employeeNo, joinedOn: teacher.joinedOn, status: 'left',
    }, teacher.id);
    expect(await code(api.signIn(teacherUser.loginId, testPasswordFor('teacher'), 'teacher'))).toBe('unauthenticated');
    expect(await code(api.passwordHelp(teacherUser.loginId))).toBe('invalid');
    expect(await code(api.resetUserPassword(admin, teacherUser.id))).toBe('invalid');
  });
});

describe('session security', () => {
  it('never stores the bearer token itself, only a hash', async () => {
    const teacher = userOf('GPS', 'teacher');
    const { token } = await api.signIn(teacher.loginId, testPasswordFor('teacher'), 'teacher');
    expect(token.length).toBeGreaterThan(30);
    expect(Object.keys(db().sessions)).not.toContain(token);
    expect(JSON.stringify(db().sessions)).not.toContain(token);
    expect(await code(api.me(token))).toBe('ok');
  });

  it('ends a session after the idle timeout or the overall lifetime', async () => {
    const teacher = userOf('GPS', 'teacher');
    const { token } = await api.signIn(teacher.loginId, testPasswordFor('teacher'), 'teacher');
    const session = Object.values(db().sessions).find((s) => s.userId === teacher.id)!;
    // Idle for longer than the 2-hour default.
    session.lastSeenAt = new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString();
    expect(await code(api.me(token))).toBe('unauthenticated');

    const again = await api.signIn(teacher.loginId, testPasswordFor('teacher'), 'teacher');
    const older = Object.values(db().sessions).find((s) => s.userId === teacher.id)!;
    // Alive recently, but created longer ago than the 12-hour default.
    older.createdAt = new Date(Date.now() - 13 * 60 * 60 * 1000).toISOString();
    older.lastSeenAt = new Date().toISOString();
    expect(await code(api.me(again.token))).toBe('unauthenticated');
  });

  it('signs out on demand and when an account is deactivated', async () => {
    const teacher = userOf('GPS', 'teacher');
    const { token } = await api.signIn(teacher.loginId, testPasswordFor('teacher'), 'teacher');
    await api.logout(token);
    expect(await code(api.me(token))).toBe('unauthenticated');

    const second = await api.signIn(teacher.loginId, testPasswordFor('teacher'), 'teacher');
    const admin = await login(userOf('GPS', 'admin').id);
    await api.setUserActive(admin, teacher.id, false);
    expect(await code(api.me(second.token))).toBe('unauthenticated');
  });

  it('deactivates withdrawn student accounts and reactivates returning teachers', async () => {
    const admin = await login(userOf('GPS', 'admin').id);
    const stuUser = userOf('GPS', 'student');
    const stuToken = await login(stuUser.id);
    await api.setStudentStatus(admin, stuUser.studentId!, 'withdrawn');
    expect(await code(api.me(stuToken))).toBe('unauthenticated');
    expect(await code(api.signIn(stuUser.loginId, testPasswordFor('student'), 'family'))).toBe('unauthenticated');

    await api.setStudentStatus(admin, stuUser.studentId!, 'enrolled');
    expect(await code(api.signIn(stuUser.loginId, testPasswordFor('student'), 'family'))).toBe('ok');

    const tUser = userOf('GPS', 'teacher');
    const tRec = db().teachers.find((t) => t.id === tUser.teacherId)!;
    await api.saveTeacher(admin, { ...tRec, status: 'left' }, tRec.id);
    expect(await code(api.signIn(tUser.loginId, testPasswordFor('teacher'), 'teacher'))).toBe('unauthenticated');
    await api.saveTeacher(admin, { ...tRec, status: 'active' }, tRec.id);
    expect(await code(api.signIn(tUser.loginId, testPasswordFor('teacher'), 'teacher'))).toBe('ok');
  });

  it('resolves login IDs to Firebase emails per portal and registers FCM tokens', async () => {
    const adminUser = userOf('GPS', 'admin');
    const resolved = await api.resolveSignInEmail(adminUser.loginId, 'admin');
    expect(resolved.email).toBe(adminUser.email);
    expect(await code(api.resolveSignInEmail(adminUser.loginId, 'teacher'))).toBe('forbidden');

    const token = await login(adminUser.id);
    await api.registerFcmToken(token, 'test-fcm-token-123', 'android');
    expect(db().fcmTokens.some((f) => f.userId === adminUser.id && f.token === 'test-fcm-token-123' && f.platform === 'android')).toBe(true);
    await api.unregisterFcmToken(token, 'test-fcm-token-123');
    expect(db().fcmTokens.some((f) => f.token === 'test-fcm-token-123')).toBe(false);
  });

  it('prevents creating Super Admin accounts from the runtime API or UI', async () => {
    expect((api as Record<string, unknown>).platformCreateOwner).toBeUndefined();
    const clean = createEmptyDatabase();
    expect(clean.schools).toEqual([]);
    expect(clean.users).toEqual([]);
    expect(clean.fcmTokens).toEqual([]);
    expect(clean.platformBroadcasts).toEqual([]);
    expect(clean.version).toBe(14);
  });

  it('suspends any user with a mandatory reason, shows that reason on login, blocks school admin override, and resumes cleanly', async () => {
    const owner = await login('usr_platform_1');
    const admin = await login(userOf('GPS', 'admin').id);
    const teacher = userOf('GPS', 'teacher');
    const tToken = await login(teacher.id);

    // Suspending without a reason is rejected.
    expect(await code(api.platformSetUserSuspension(owner, teacher.id, true, '   '))).toBe('invalid');

    // Non-platform users cannot suspend accounts.
    expect(await code(api.platformSetUserSuspension(admin, teacher.id, true, 'Test'))).toBe('forbidden');

    // Super Admin suspends teacher with explicit reason.
    const reason = 'Pending document verification by district office';
    await api.platformSetUserSuspension(owner, teacher.id, true, reason);

    // Existing session is immediately closed, and next sign-in / Firebase check shows the exact suspension reason.
    expect(await code(api.me(tToken))).toBe('unauthenticated');

    // Sign-in and resolveSignInEmail both reject with suspended + exact reason.
    const signInErr = await api.signIn(teacher.loginId, testPasswordFor('teacher'), 'teacher').catch((e) => e);
    expect(signInErr.code).toBe('suspended');
    expect(signInErr.message).toContain(reason);

    const resolveErr = await api.resolveSignInEmail(teacher.loginId, 'teacher').catch((e) => e);
    expect(resolveErr.code).toBe('suspended');
    expect(resolveErr.message).toContain(reason);

    // School Admin cannot bypass or undo a Super Admin suspension.
    expect(await code(api.setUserActive(admin, teacher.id, true))).toBe('forbidden');

    // Global users list + global audit logs reflect the suspension and school logs.
    const allUsers = await api.platformUsers(owner);
    const suspendedRow = allUsers.find((u) => u.id === teacher.id)!;
    expect(suspendedRow.active).toBe(false);
    expect(suspendedRow.suspendedReason).toBe(reason);

    const globalAudit = await api.platformAudit(owner, { scope: 'all' });
    expect(globalAudit.some((a) => a.scope === 'platform' && a.action === 'Suspended user account')).toBe(true);
    expect(globalAudit.some((a) => a.scope === 'school')).toBe(true);

    // Super Admin resumes account; reason clears and login works again.
    await api.platformSetUserSuspension(owner, teacher.id, false);
    expect(await code(api.signIn(teacher.loginId, testPasswordFor('teacher'), 'teacher'))).toBe('ok');
  });

  it('scopes family reference teachers strictly to their own class and restricts class_teacher threads', async () => {
    const su = userOf('GPS', 'student');
    const sToken = await login(su.id);
    const ref = await api.reference(sToken);
    const st = db().students.find((x) => x.id === su.studentId)!;
    const cls = db().classes.find((c) => c.id === st.classId)!;
    const allowedTids = new Set([
      ...db().teaching.filter((t) => t.classId === cls.id).map((t) => t.teacherId),
      ...(cls.classTeacherId ? [cls.classTeacherId] : []),
    ]);
    expect(ref.teachers.every((t) => allowedTids.has(t.id))).toBe(true);

    // A parent sends a message to class_teacher for a student in cls[0] (class teacher: teachers[0]).
    // A subject teacher who only teaches cls[0] (not class teacher, not extraClassIds) must not read it.
    const parent = userOf('GPS', 'parent');
    const pToken = await login(parent.id);
    const created = await api.createThread(pToken, {
      studentId: st.id,
      subject: 'Private medical note',
      category: 'leave',
      to: 'class_teacher',
      body: 'Private details for class teacher only.',
    });
    const classTeacherUser = db().users.find((u) => u.teacherId === cls.classTeacherId)!;
    const otherSubjectTid = db().teaching.find((t) => t.classId === cls.id && t.teacherId !== cls.classTeacherId)!.teacherId;
    const otherTeacherUser = db().users.find((u) => u.teacherId === otherSubjectTid)!;

    expect((await api.listThreads(await login(classTeacherUser.id))).some((t) => t.id === created.id)).toBe(true);
    expect((await api.listThreads(await login(otherTeacherUser.id))).some((t) => t.id === created.id)).toBe(false);
  });

  it('pairs parents only with selected same-school children and syncs split fee installments read-only', async () => {
    const admin = await login(userOf('GPS', 'admin').id);
    const gpsStudents = db().students.filter((s) => s.schoolId === school('GPS').id && s.status === 'enrolled');
    const st1 = gpsStudents[0]!;
    const st2 = gpsStudents[1]!;
    const st3 = gpsStudents[2]!;
    const rvaStudent = db().students.find((s) => s.schoolId === school('RVA').id)!;

    // Cross-school student pairing must be rejected
    expect(await code(api.saveGuardian(admin, {
      name: 'Cross School Parent',
      relation: 'Mother',
      phone: '+91 90000 11111',
      email: 'crossparent@greenfield.test',
      studentIds: [st1.id, rvaStudent.id],
    }))).toBe('not_found');

    // Create parent paired with st1 & st2 (but not st3)
    const guardian = await api.saveGuardian(admin, {
      name: 'Meera Kapoor',
      relation: 'Mother',
      phone: '+91 90000 22222',
      email: 'meera.kapoor@greenfield.test',
      studentIds: [st1.id, st2.id],
    });
    expect(guardian.studentIds).toEqual([st1.id, st2.id]);

    const parentUser = db().users.find((u) => u.guardianId === guardian.id)!;
    const pToken = (await api.signIn(parentUser.loginId, INITIAL_PASSWORD, 'family')).token;
    expect(await code(api.studentInvoices(pToken, st1.id))).toBe('ok');
    expect(await code(api.studentInvoices(pToken, st2.id))).toBe('ok');
    expect(await code(api.studentInvoices(pToken, st3.id))).toBe('forbidden');

    // Raise a per-student invoice and record two split installments on different dates
    await api.createInvoices(admin, {
      target: 'student',
      studentId: st1.id,
      title: 'Annual Tuition Installment Plan',
      amount: 10000,
      dueOn: addDays(todayISO(), 15),
    });
    const inv = db().invoices.find((i) => i.studentId === st1.id && i.title === 'Annual Tuition Installment Plan')!;

    await api.recordPayment(admin, inv.id, {
      amount: 4000,
      paidOn: addDays(todayISO(), -5),
      method: 'UPI',
      note: '1st installment slip',
    });
    await api.recordPayment(admin, inv.id, {
      amount: 6000,
      paidOn: todayISO(),
      method: 'Cash',
      note: 'Balance cleared',
    });

    // Both linked parent and student read identical installment slip history & remain strictly read-only
    const parentFeeRes = await api.studentInvoices(pToken, st1.id);
    const parentInv = parentFeeRes.invoices.find((x) => x.id === inv.id)!;
    expect(parentInv.paid).toBe(10000);
    expect(parentInv.balance).toBe(0);
    expect(parentInv.status).toBe('paid');
    expect(parentInv.payments.map((p) => ({ amount: p.amount, note: p.note }))).toEqual([
      { amount: 4000, note: '1st installment slip' },
      { amount: 6000, note: 'Balance cleared' },
    ]);

    const st1User = db().users.find((u) => u.studentId === st1.id)!;
    const s1Token = await login(st1User.id);
    expect((await api.studentInvoices(s1Token, st1.id)).invoices.find((x) => x.id === inv.id)?.payments.length).toBe(2);

    // Student and parent cannot create invoices, record payments, or void invoices
    expect(await code(api.createInvoices(pToken, { target: 'student', studentId: st1.id, title: 'X', amount: 100, dueOn: todayISO() }))).toBe('forbidden');
    expect(await code(api.recordPayment(s1Token, inv.id, { amount: 1, paidOn: todayISO(), method: 'Cash' }))).toBe('forbidden');
    expect(await code(api.voidInvoice(pToken, inv.id))).toBe('forbidden');
  });

  it('enforces compulsory timetable faculty, subject-wise attendance, faculty transfer preservation, and class teacher override', async () => {
    const S = school('GPS');
    const admin = await login(userOf('GPS', 'admin').id);
    const cls1 = db().classes.filter((c) => c.schoolId === S.id)[1]!; // Grade 7 A (classTeacherId = teachers[2], NOT teachers[0])
    const sub = db().subjects.find((s) => s.schoolId === S.id)!;
    const otherSub = db().subjects.find((s) => s.schoolId === S.id && s.id !== sub.id)!;
    const teachers = db().teachers.filter((t) => t.schoolId === S.id && t.status === 'active');
    const facultyA = teachers[0]!;
    const facultyB = teachers[1]!;
    const classTeacher = db().teachers.find((t) => t.id === cls1.classTeacherId)!;
    expect(classTeacher.id).not.toBe(facultyA.id);
    expect(classTeacher.id).not.toBe(facultyB.id);

    const fAToken = await login(db().users.find((u) => u.teacherId === facultyA.id)!.id);
    const fBToken = await login(db().users.find((u) => u.teacherId === facultyB.id)!.id);
    const ctToken = await login(db().users.find((u) => u.teacherId === classTeacher.id)!.id);

    // Timetable slot requires active faculty when subject is set
    const day = S.settings.workingDays[0]!;
    const period = S.settings.periods[0]!.n;
    expect(await code(api.setTimetableSlot(admin, { classId: cls1.id, day, period, subjectId: sub.id, teacherId: '' }))).toBe('invalid');

    // Assign facultyA to (cls1, sub) via timetable
    await api.setTimetableSlot(admin, { classId: cls1.id, day, period, subjectId: sub.id, teacherId: facultyA.id });

    // Remove any pre-existing teaching entry for facultyB on (cls1, sub) via setTeaching check
    await api.setTeaching(admin, cls1.id, sub.id, facultyA.id);

    const students = db().students.filter((s) => s.classId === cls1.id && s.status === 'enrolled');
    const entries = Object.fromEntries(students.map((s, idx) => [s.id, idx === 0 ? 'absent' : 'present'])) as Record<string, 'present' | 'absent'>;

    // FacultyA can mark sub in cls1; FacultyB (not assigned to sub) cannot!
    expect(await code(api.attendanceRegister(fAToken, cls1.id, todayISO(), sub.id))).toBe('ok');
    expect(await code(api.attendanceRegister(fBToken, cls1.id, todayISO(), sub.id))).toBe('forbidden');
    await api.saveAttendance(fAToken, cls1.id, todayISO(), entries, sub.id);

    // Class teacher CAN read & update attendance for any subject of their class (including sub taught by facultyA)
    expect(await code(api.attendanceRegister(ctToken, cls1.id, todayISO(), sub.id))).toBe('ok');
    expect(await code(api.attendanceRegister(ctToken, cls1.id, todayISO(), otherSub.id))).toBe('ok');
    const updatedEntries = { ...entries, [students[0]!.id]: 'present' as const };
    await api.saveAttendance(ctToken, cls1.id, todayISO(), updatedEntries, sub.id);

    // Admin reassigns (cls1, sub) from facultyA -> facultyB:
    // Attendance data stays intact, old facultyA loses access, and new facultyB sees & manages the preserved data!
    await api.setTimetableSlot(admin, { classId: cls1.id, day, period, subjectId: sub.id, teacherId: facultyB.id });
    expect(await code(api.attendanceRegister(fAToken, cls1.id, todayISO(), sub.id))).toBe('forbidden');
    const regB = await api.attendanceRegister(fBToken, cls1.id, todayISO(), sub.id);
    expect(regB.record?.entries[students[0]!.id]).toBe('present');

    // Student portal reflects subject-wise attendance cleanly
    const stuAtt = await api.studentAttendance(admin, students[0]!.id);
    expect(stuAtt.bySubject.some((b) => b.subjectId === sub.id && b.present === 1)).toBe(true);
  });

  it('persists platform broadcasts in-app for matching school admins while respecting scope', async () => {
    const owner = await login('usr_platform_1');
    const gpsAdmin = await login(userOf('GPS', 'admin').id);
    const rvaAdmin = await login(userOf('RVA', 'admin').id);
    const gpsParent = await login(userOf('GPS', 'parent').id);

    await api.platformBroadcastFcm(owner, {
      title: 'GPS Admin Alert',
      body: 'Verify your term fees setup.',
      audience: 'admins',
      schoolId: school('GPS').id,
    });

    const gpsDash = await api.adminDashboard(gpsAdmin);
    expect(gpsDash.platformNotices.some((n) => n.title === 'GPS Admin Alert')).toBe(true);
    expect((await api.listPlatformNotices(rvaAdmin)).some((n) => n.title === 'GPS Admin Alert')).toBe(false);
    expect((await api.listPlatformNotices(gpsParent)).some((n) => n.title === 'GPS Admin Alert')).toBe(false);
    expect((await api.platformBroadcasts(owner)).some((b) => b.title === 'GPS Admin Alert')).toBe(true);
  });

  it('keeps student email blank when omitted, signs in by User ID, and lets students add a real email later', async () => {
    const admin = await login(userOf('GPS', 'admin').id);
    const cls = db().classes.find((c) => c.schoolId === school('GPS').id)!;

    // 1. Create student WITH a real email
    const sReal = await api.createStudent(admin, {
      name: 'Rohan Mehta',
      dob: '2014-04-10',
      gender: 'M',
      classId: cls.id,
      email: 'rohan.real@gmail.com',
      address: '10 Park Lane',
      guardianName: 'Rajesh Mehta',
      guardianRelation: 'Father',
      guardianPhone: '+91 98000 11223',
      guardianEmail: 'rajesh.mehta@gmail.com',
    });
    const sRealUser = db().users.find((u) => u.studentId === sReal.id)!;
    expect(sRealUser.email).toBe('rohan.real@gmail.com');
    expect((await api.resolveSignInEmail(sRealUser.loginId, 'family')).email).toBe('rohan.real@gmail.com');

    // 2. Create student WITHOUT email -> stays completely blank (no auto-generated email)
    const sBlank = await api.createStudent(admin, {
      name: 'Asha Verma',
      dob: '2014-06-15',
      gender: 'F',
      classId: cls.id,
      address: '12 Lake View',
      guardianName: 'Sunita Verma',
      guardianRelation: 'Mother',
      guardianPhone: '+91 98000 44556',
      guardianEmail: 'sunita.verma@gmail.com',
    });
    const sBlankUser = db().users.find((u) => u.studentId === sBlank.id)!;
    expect(sBlankUser.email).toBe('');
    const resolvedBlank = await api.resolveSignInEmail(sBlankUser.loginId, 'family');
    expect(resolvedBlank.email).toBe('');
    expect(resolvedBlank.hasEmail).toBe(false);

    // Student signs in using User ID + initial password, then adds their real email (must reject duplicates!)
    const sBlankToken = (await api.signIn(sBlankUser.loginId, INITIAL_PASSWORD, 'family')).token;
    expect(await code(api.updateMyEmail(sBlankToken, 'rohan.real@gmail.com', INITIAL_PASSWORD))).toBe('invalid');
    const updatedUser = await api.updateMyEmail(sBlankToken, 'asha.real@gmail.com', INITIAL_PASSWORD);
    expect(updatedUser.email).toBe('asha.real@gmail.com');
    expect((await api.resolveSignInEmail(sBlankUser.loginId, 'family')).email).toBe('asha.real@gmail.com');
    expect((await api.getStudent(admin, sBlank.id)).student.email).toBe('asha.real@gmail.com');
  });

  it('enforces max 3 parents per student, allows unpairing, and supports custom module selection on school creation', async () => {
    const owner = await login('usr_platform_1');
    const customSchool = await api.createSchool(owner, {
      name: 'Apex Public School',
      code: 'APX',
      city: 'Jaipur',
      email: 'office@apexschool.example',
      adminName: 'Apex Principal',
      adminEmail: 'principal@apexschool.example',
      plan: 'Starter',
      status: 'active',
      renewsOn: addDays(todayISO(), 90),
      modules: ['attendance', 'fees'],
    });
    expect(customSchool.modules.sort()).toEqual(['attendance', 'core', 'fees']);

    const admin = await login(userOf('GPS', 'admin').id);
    const cls = db().classes.find((c) => c.schoolId === school('GPS').id)!;
    const stu = await api.createStudent(admin, {
      name: 'Kabir Malhotra',
      dob: '2014-08-20',
      gender: 'M',
      classId: cls.id,
      address: '45 Civil Lines',
      guardianName: 'Parent One',
      guardianRelation: 'Mother',
      guardianPhone: '+91 90001 10001',
      guardianEmail: 'p1.kabir@greenfield.test',
    });

    // Pair 2nd and 3rd parents cleanly.
    const g2 = await api.saveGuardian(admin, {
      name: 'Parent Two',
      relation: 'Father',
      phone: '+91 90001 10002',
      email: 'p2.kabir@greenfield.test',
      studentIds: [stu.id],
    });
    const g3 = await api.saveGuardian(admin, {
      name: 'Parent Three',
      relation: 'Guardian',
      phone: '+91 90001 10003',
      email: 'p3.kabir@greenfield.test',
      studentIds: [stu.id],
    });
    expect(db().guardians.filter((g) => g.studentIds.includes(stu.id))).toHaveLength(3);

    // 4th parent must be rejected via both saveGuardian and linkGuardian.
    expect(await code(api.saveGuardian(admin, {
      name: 'Parent Four',
      relation: 'Uncle',
      phone: '+91 90001 10004',
      email: 'p4.kabir@greenfield.test',
      studentIds: [stu.id],
    }))).toBe('invalid');
    const g4 = await api.saveGuardian(admin, {
      name: 'Parent Four Standalone',
      relation: 'Uncle',
      phone: '+91 90001 10005',
      email: 'p4b.kabir@greenfield.test',
      studentIds: [],
    });
    expect(await code(api.linkGuardian(admin, g4.id, stu.id, true))).toBe('invalid');

    // Editing an existing paired parent (g2) must still succeed.
    await api.saveGuardian(admin, {
      name: 'Parent Two Updated',
      relation: 'Father',
      phone: '+91 90001 10002',
      email: 'p2.kabir@greenfield.test',
      studentIds: [stu.id],
    }, g2.id);

    // Unpair g3 -> now only 2 parents paired -> g4 can be paired cleanly.
    await api.linkGuardian(admin, g3.id, stu.id, false);
    expect(db().guardians.filter((g) => g.studentIds.includes(stu.id))).toHaveLength(2);
    await api.linkGuardian(admin, g4.id, stu.id, true);
    expect(db().guardians.filter((g) => g.studentIds.includes(stu.id))).toHaveLength(3);

    // Account creation email uniqueness & lowercase normalization checks across roles
    expect(await code(api.createSchool(owner, {
      name: 'Duplicate Admin Email School',
      code: 'DUP',
      city: 'Delhi',
      email: 'office@dupschool.example',
      adminName: 'Dup Admin',
      adminEmail: 'principal@apexschool.example',
      plan: 'Starter',
      status: 'active',
      renewsOn: addDays(todayISO(), 90),
    }))).toBe('invalid');

    const teacherCreated = await api.saveTeacher(admin, {
      name: 'Kiran Joshi',
      email: 'Kiran.Joshi@Greenfield.Test',
      phone: '+91 90002 10001',
      employeeNo: 'T-NEW1',
      joinedOn: todayISO(),
      status: 'active',
    });
    expect(teacherCreated.email).toBe('kiran.joshi@greenfield.test');

    // Reusing teacher's email on another teacher or guardian must be rejected
    expect(await code(api.saveTeacher(admin, {
      name: 'Duplicate Email Teacher',
      email: 'kiran.joshi@greenfield.test',
      phone: '+91 90002 10002',
      employeeNo: 'T-NEW2',
      joinedOn: todayISO(),
      status: 'active',
    }))).toBe('invalid');

    expect(await code(api.createStudent(admin, {
      name: 'Guardian Email Conflict Student',
      dob: '2014-05-05',
      gender: 'F',
      classId: cls.id,
      address: '10 Main Road',
      guardianName: 'Conflict Guardian',
      guardianRelation: 'Mother',
      guardianPhone: '+91 90002 10003',
      guardianEmail: 'kiran.joshi@greenfield.test',
    }))).toBe('invalid');
  });

  it('enforces phone, grade, subject code, year overlap, admission reopen, notice edit/expiry, and minimal resolveSignInEmail output', async () => {
    const adminUser = userOf('GPS', 'admin');
    const admin = await login(adminUser.id);
    const resolved = await api.resolveSignInEmail(adminUser.loginId, 'admin') as Record<string, unknown>;
    expect(resolved.email).toBe(adminUser.email);
    expect(resolved.name).toBeUndefined();
    expect(resolved.loginId).toBeUndefined();

    // Invalid phone numbers and absurd future joining dates are rejected.
    expect(await code(api.saveGuardian(admin, {
      name: 'Invalid Phone Parent', relation: 'Father', phone: 'abc', email: 'bad.phone@greenfield.test', studentIds: [],
    }))).toBe('invalid');
    expect(await code(api.saveTeacher(admin, {
      name: 'Future Teacher', email: 'future.teacher@greenfield.test', phone: '+91 9876543210', employeeNo: 'T-FUT1',
      joinedOn: '2099-01-01', status: 'active',
    }))).toBe('invalid');

    // Negative class grades and invalid subject codes are rejected.
    expect(await code(api.saveClass(admin, { grade: '-1', section: 'A', room: '101', classTeacherId: '' }))).toBe('invalid');
    expect(await code(api.saveSubject(admin, { name: 'Robotics', code: 'VERYLONGSUBJECTCODE99' }))).toBe('invalid');
    expect(await code(api.saveSubject(admin, { name: 'Robotics', code: 'ROB01' }))).toBe('ok');

    // Overlapping academic years are rejected, non-overlapping future years succeed.
    expect(await code(api.saveYear(admin, { name: 'Overlap', start: '2026-06-01', end: '2027-01-01' }))).toBe('invalid');
    expect(await code(api.saveYear(admin, { name: '2029–30', start: '2029-04-01', end: '2030-03-31' }))).toBe('ok');

    // Admissions can record a rejection note and be reopened cleanly.
    const cls = school('GPS').id;
    const gpsClasses = db().classes.filter((c) => c.schoolId === cls);
    const adm = await api.createAdmission(admin, {
      applicantName: 'Riya Verma', dob: '2015-03-10', gender: 'F', classId: gpsClasses[0].id,
      guardianName: 'Suman Verma', guardianRelation: 'Mother', guardianPhone: '+91 98765 00112', guardianEmail: 'suman.verma@greenfield.test', note: '',
    });
    await api.setAdmissionStatus(admin, adm.id, 'rejected', 'Missing transfer certificate');
    expect(db().admissions.find((a) => a.id === adm.id)?.status).toBe('rejected');
    await api.setAdmissionStatus(admin, adm.id, 'applied', 'Document submitted');
    expect(db().admissions.find((a) => a.id === adm.id)?.status).toBe('applied');

    // Notices support editing & optional expiry filtering for students/families while remaining visible to admin.
    const notice = await api.saveAnnouncement(admin, {
      title: 'Holiday Notice', body: 'School closed tomorrow.', audience: 'everyone', classId: '', expiresOn: addDays(todayISO(), -2),
    });
    const stuToken = await login(userOf('GPS', 'student').id);
    expect((await api.listAnnouncements(stuToken)).some((n) => n.id === notice.id)).toBe(false);
    expect((await api.listAnnouncements(admin)).some((n) => n.id === notice.id)).toBe(true);
    await api.saveAnnouncement(admin, {
      title: 'Holiday Notice Updated', body: 'Extended break.', audience: 'everyone', classId: '', expiresOn: addDays(todayISO(), 5),
    }, notice.id);
    expect((await api.listAnnouncements(stuToken)).some((n) => n.id === notice.id && n.title === 'Holiday Notice Updated')).toBe(true);

    // School audit includes actorName for UI table & audit logging on signIn + exportData.
    await api.exportData(admin, 'students');
    const audit = await api.schoolAudit(admin);
    expect(audit.some((a) => a.action === 'Exported CSV report' && a.actorName === adminUser.name)).toBe(true);
  });
});
