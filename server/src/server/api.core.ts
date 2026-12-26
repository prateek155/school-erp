/** Sign-in, Firebase Auth/FCM bridges, platform-owner controls and core school records. */
import { MODULES } from '../domain/modules';
import { INITIAL_PASSWORD, loginIdFor, loginIdForNumber, PASSWORD_CHANGE_COOLDOWN_HOURS, passwordProblem, portalInfo, portalOfRole, schoolDomain } from '../domain/accounts';
import type { Admission, CalendarEvent, CalendarKind, Database, FcmTokenRecord, ID, ModuleKey, PlatformBroadcast, Portal, Role, School, SchoolSettings, Student, Subscription, Support, Teacher, User } from '../domain/types';
import { addDays, isValidDate, nowISO, todayISO, weekday } from '../lib/dates';
import { ANY, ApiError, assertStudent, authenticate, authorize, authorizePlatform, canResetPasswords, type Ctx, editsCalendar, editsTimetable, hasClassTeacherAccess, hasModule, notFound, STAFF, visibleCalendars } from './authz';
import { getDb } from './db';
import { firebaseHooks } from './hooks';
import { hashPassword, verifyPassword } from './passwords';
import { getGlobalIndex, getIndex } from './queryIndex';
import { cancelActiveSchoolFaceJobs } from './api.staff';
import { closeSession, closeUserSessions, openSession } from './sessions';
import { applySchoolLogo, cleanSchoolLogo, schoolLogoProblem } from './schoolLogo';
import { defaultSettings } from './seed';
import { check, classGradeRule, countMarks, inSchool, invoiceView, label, log, need, nid, phoneRule, read, run, str, subjectCodeRule, emailRule } from './util';

const slug = (s: string) => {
  const clean = s.toLowerCase().replace(/[^a-z0-9]+/g, '.').replace(/^\.+|\.+$/g, '');
  return clean || 'user';
};

/** The account as the browser/app may see it: never the password hash. */
const publicUser = ({ passwordHash: _hash, ...u }: User) => u;

function throwIfSuspended(user: User) {
  if (!user.active && user.suspendedReason) {
    throw new ApiError('suspended', `Your account has been suspended by the platform administrator.\nReason: ${user.suspendedReason}`);
  }
}

function emailTakenGlobally(db: Database, email: string, excludeUserId?: ID): boolean {
  return getGlobalIndex(db).emailTaken(email, excludeUserId);
}

export function broadcastVisibleTo(b: PlatformBroadcast, user: User): boolean {
  if (b.schoolId && b.schoolId !== user.schoolId) return false;
  if (b.audience === 'all') return true;
  if (b.audience === 'admins') return user.role === 'admin';
  if (b.audience === 'staff') return user.role === 'admin' || user.role === 'teacher';
  if (b.audience === 'families') return user.role === 'student' || user.role === 'parent';
  return false;
}

type AccountFields = Pick<User, 'name' | 'email'>
  & Partial<Pick<User, 'active'>>
  & Partial<Omit<User, 'id' | 'schoolId' | 'role' | 'name' | 'email' | 'active' | 'loginId' | 'passwordHash' | 'mustChangePassword'>>;

async function createAccount(db: Database, schoolId: ID | null, role: Role, fields: AccountFields, loginId?: string): Promise<User> {
  const id = nid(db, 'usr');
  const user: User = {
    ...fields, id, schoolId, role, active: fields.active ?? true,
    loginId: loginId ?? loginIdFor(id, role),
    passwordHash: await hashPassword(INITIAL_PASSWORD),
    mustChangePassword: true,
  };
  db.users.push(user);
  return user;
}

function signOutUser(db: Database, userId: ID, keep?: string | null) {
  closeUserSessions(db, userId, keep);
}

async function applyPassword(db: Database, user: User, next: string, keepToken?: string | null) {
  user.passwordHash = await hashPassword(next);
  user.passwordChangedAt = nowISO();
  user.mustChangePassword = false;
  signOutUser(db, user.id, keepToken);
}

async function issueInitialPassword(db: Database, user: User) {
  user.passwordHash = await hashPassword(INITIAL_PASSWORD);
  delete user.passwordChangedAt;
  user.mustChangePassword = true;
  signOutUser(db, user.id);
}

function syncLoginId(db: Database, user: User, number: string, school: School) {
  const next = loginIdForNumber(number, schoolDomain(school));
  if (user.loginId === next) return;
  user.loginId = next;
  signOutUser(db, user.id);
}

function passwordContact(db: Database, user: User) {
  const g = getGlobalIndex(db);
  const school = g.schoolById(user.schoolId);
  if (!school) {
    return { where: 'the platform owner workspace', contactName: 'the platform owner team', contactRole: 'platform support', contactEmail: db.support.email };
  }
  if (user.role === 'admin') {
    return { where: 'the platform owner workspace', contactName: 'the platform owner team', contactRole: 'platform support', contactEmail: db.support.email };
  }
  if (user.role === 'teacher' || user.role === 'student') {
    const editor = g.teacherById(school.calendarEditors?.teacher ?? null);
    const editorUser = editor ? g.usersForTeacher(editor.id).find((u) => u.active) : undefined;
    if (editor && editorUser && editorUser.id !== user.id) {
      return { where: school.name, contactName: editor.name, contactRole: 'calendar and timetable faculty', contactEmail: editorUser.email };
    }
  }
  return { where: school.name, contactName: 'the school office', contactRole: 'school office', contactEmail: school.email };
}

export interface StudentInput {
  name: string; dob: string; gender: 'F' | 'M' | 'X'; classId: ID; address: string; admissionNo?: string; email?: string;
  guardianName?: string; guardianRelation?: string; guardianPhone?: string; guardianEmail?: string;
}

function loginIdTaken(ctx: Ctx, number: string, excludeUserId?: ID): boolean {
  const { db, school } = ctx;
  if (!number) return false;
  const next = loginIdForNumber(number, schoolDomain(school)).toLowerCase();
  return getGlobalIndex(db).loginIdTaken(next, excludeUserId);
}

function studentRules(ctx: Ctx, d: StudentInput, id?: ID) {
  const idx = getIndex(ctx);
  const admissionNo = str(d.admissionNo);
  const accountId = id ? idx.userForStudent(id)?.id : undefined;
  return {
    name: need(d.name, 'the student’s full name'),
    dob: !isValidDate(d.dob) ? 'Enter the date of birth.' : d.dob >= todayISO() ? 'Date of birth must be in the past.' : false,
    classId: idx.classById(d.classId) ? false : 'Choose a class.',
    email: emailRule(d.email) || (str(d.email) && emailTakenGlobally(ctx.db, str(d.email), accountId) ? 'Another account already uses this email address.' : false),
    admissionNo: admissionNo && /[@\s]/.test(admissionNo)
      ? 'The admission number cannot contain spaces or @.'
      : admissionNo && idx.admissionNoTaken(admissionNo, id) ? 'Another student already has this admission number.'
        : loginIdTaken(ctx, admissionNo, accountId) ? 'Another account already uses this admission number as its sign-in ID.' : false,
  };
}

function nextAdmissionNo(ctx: Ctx): string {
  const { school } = ctx;
  const idx = getIndex(ctx);
  const year = todayISO().slice(0, 4);
  const used = new Set(idx.students.map((s) => s.admissionNo));
  let n = idx.students.length + 1;
  let candidate = '';
  do {
    candidate = `${school.code}/${year}/${String(n).padStart(3, '0')}`;
    n++;
  } while (used.has(candidate) || loginIdTaken(ctx, candidate));
  return candidate;
}

export const MAX_PARENTS_PER_STUDENT = 3;

function assertParentLimit(ctx: Ctx, studentId: ID, excludeGuardianId?: ID) {
  const idx = getIndex(ctx);
  const st = assertStudent(ctx, studentId);
  const count = idx.guardiansForStudent(studentId).filter((g) => g.id !== excludeGuardianId).length;
  if (count >= MAX_PARENTS_PER_STUDENT) {
    throw new ApiError(
      'invalid',
      `${st.name} already has ${MAX_PARENTS_PER_STUDENT} paired parents/guardians. Unpair an existing one before adding another.`,
      { studentIds: `Maximum ${MAX_PARENTS_PER_STUDENT} parents/guardians allowed per student.` },
    );
  }
}

async function createStudent(ctx: Ctx, d: StudentInput): Promise<Student> {
  const { db, school, user } = ctx;
  const idx = getIndex(ctx);
  const inClass = idx.studentsByClassId(d.classId);
  const studentEmail = str(d.email).toLowerCase();
  const st: Student = {
    id: nid(db, 'stu'), schoolId: school.id, name: str(d.name), dob: d.dob, gender: d.gender || 'X', classId: d.classId,
    admissionNo: str(d.admissionNo) || nextAdmissionNo(ctx),
    rollNo: Math.max(0, ...inClass.map((s) => s.rollNo)) + 1, status: 'enrolled', address: str(d.address), joinedOn: todayISO(),
    email: studentEmail,
  };
  db.students.push(st);
  const studentUser = await createAccount(db, school.id, 'student', {
    name: st.name,
    email: studentEmail,
    studentId: st.id,
  }, loginIdForNumber(st.admissionNo, schoolDomain(school)));
  await firebaseHooks.syncUser(studentUser, INITIAL_PASSWORD);

  if (str(d.guardianName)) {
    const gPhone = str(d.guardianPhone);
    const gEmail = str(d.guardianEmail).toLowerCase();
    // Reuse an existing guardian in the same school if email or phone matches (siblings share a parent account).
    const existingGuardian = getIndex(ctx).guardianByContact(gEmail, gPhone);
    if (existingGuardian) {
      if (!existingGuardian.studentIds.includes(st.id)) {
        assertParentLimit(ctx, st.id, existingGuardian.id);
        existingGuardian.studentIds.push(st.id);
      }
    } else {
      const g = {
        id: nid(db, 'grd'),
        schoolId: school.id,
        name: str(d.guardianName),
        relation: str(d.guardianRelation) || 'Guardian',
        phone: gPhone,
        email: gEmail || `${slug(str(d.guardianName))}.${db.seq}@${schoolDomain(school)}`,
        studentIds: [st.id],
      };
      db.guardians.push(g);
      const parentUser = await createAccount(db, school.id, 'parent', { name: g.name, email: g.email, guardianId: g.id });
      await firebaseHooks.syncUser(parentUser, INITIAL_PASSWORD);
    }
  }
  log(db, user, 'school', school.id, 'Enrolled student', `${st.name} (${st.admissionNo})`);
  return st;
}

type TeacherValues = { name: string; email: string; phone: string; employeeNo: string; joinedOn: string; status: 'active' | 'left' };

async function addTeacher(ctx: Ctx, vals: TeacherValues): Promise<Teacher> {
  const { db, school } = ctx;
  const t: Teacher = { id: nid(db, 'tch'), schoolId: school.id, ...vals, email: str(vals.email).toLowerCase() };
  db.teachers.push(t);
  const teacherUser = await createAccount(db, school.id, 'teacher', {
    name: t.name, email: t.email, teacherId: t.id, active: t.status !== 'left',
  }, loginIdForNumber(t.employeeNo, schoolDomain(school)));
  await firebaseHooks.syncUser(teacherUser, INITIAL_PASSWORD);
  return t;
}

export interface StudentImportRow {
  row: number; name: string; dob: string; gender?: string; class: string;
  admissionNo?: string; email?: string; address?: string; guardianName?: string; guardianRelation?: string; guardianPhone?: string; guardianEmail?: string;
}
export interface TeacherImportRow {
  row: number; name: string; email: string; phone?: string; employeeNo: string; joinedOn?: string; status?: string;
}
export interface ImportIssue { row: number; message: string }
export interface ImportedAccount { row: number; name: string; loginId: string; email: string; role: 'student' | 'parent' | 'teacher' }
export interface ImportResult {
  created: number; failed: number; errors: ImportIssue[];
  accounts: ImportedAccount[];
  initialPassword: string;
  domain: string;
}

function importMessage(e: unknown): string {
  if (e instanceof ApiError) {
    const fields = e.fields ? Object.values(e.fields).filter(Boolean) : [];
    return fields.length ? fields.join(' ') : e.message;
  }
  return e instanceof Error ? e.message : 'This row could not be imported.';
}

function matchClass(ctx: Ctx, value: string) {
  const norm = (s: string) => s.toLowerCase().replace(/grade/g, '').replace(/[^a-z0-9]/g, '');
  const want = norm(str(value));
  if (!want) return null;
  return getIndex(ctx).classes.find((c) => norm(label(c)) === want || norm(`${c.grade}${c.section}`) === want) ?? null;
}

function normalGender(value: string | undefined): 'F' | 'M' | 'X' {
  const g = str(value).toLowerCase();
  if (['f', 'female', 'girl', 'woman'].includes(g)) return 'F';
  if (['m', 'male', 'boy', 'man'].includes(g)) return 'M';
  return 'X';
}

function normalDate(value: string | undefined): string {
  const s = str(value);
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
  if (!m) return s;
  return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
}

export const core = {
  /**
   * Resolves a user ID (e.g. ADM-1003 or DPS-T01@yourschool.edu) or email to the
   * Firebase Auth email for a given portal, without leaking user names/IDs to unauthenticated callers.
   */
  resolveSignInEmail: (identifier: string, portal: Portal) => read(() => {
    const db = getDb();
    const g = getGlobalIndex(db);
    const q = str(identifier).trim().toLowerCase();
    if (!q || q.length > 254) throw new ApiError('invalid', 'Enter a valid User ID or email address.');
    const user = g.userByIdentifier(q);
    const genericDenied = 'Sign-in failed. Check your User ID or email and password, or contact your school office.';
    if (!user) {
      throw new ApiError('unauthenticated', genericDenied);
    }
    throwIfSuspended(user);
    if (!user.active) {
      throw new ApiError('unauthenticated', genericDenied);
    }
    if (portalOfRole(user.role) !== portal) {
      const info = portalInfo(portalOfRole(user.role));
      throw new ApiError('forbidden', `That account opens the ${info.label.toLowerCase()}. Use the dedicated ${info.short} portal URL.`);
    }
    const school = g.schoolById(user.schoolId);
    if (school?.status === 'suspended') {
      throw new ApiError('suspended', `${school.name} is suspended, so its accounts cannot sign in. Contact ${db.support.email}.`);
    }
    return { email: user.email, hasEmail: user.email.trim().length > 0 };
  }),

  /** Verifies a Firebase ID token against the user's portal and school workspace status. */
  firebaseSignIn: (idToken: string, portal: Portal) => run(async () => {
    const db = getDb();
    const user = await authenticate(idToken);
    throwIfSuspended(user);
    if (portalOfRole(user.role) !== portal) {
      const info = portalInfo(portalOfRole(user.role));
      throw new ApiError('forbidden', `That account belongs to the ${info.label.toLowerCase()}. Open its dedicated URL to sign in.`);
    }
    const school = getGlobalIndex(db).schoolById(user.schoolId) ?? null;
    if (school?.status === 'suspended') {
      throw new ApiError('suspended', `${school.name} is suspended, so its accounts cannot sign in. Contact ${db.support.email}.`);
    }
    if (user.role === 'platform' || user.role === 'admin' || user.role === 'teacher') {
      log(db, user, user.schoolId ? 'school' : 'platform', user.schoolId, 'Signed in', `${user.name} (${user.loginId})`);
    }
    return { user: publicUser(user), school, support: db.support };
  }),

  signIn: (loginId: string, password: string, portal: Portal) => run(async () => {
    const db = getDb();
    const g = getGlobalIndex(db);
    const id = str(loginId).trim().toLowerCase();
    const mismatch = () => new ApiError('unauthenticated', 'That ID and password do not match an account.');
    const user = g.userByIdentifier(id);
    if (!user) throw mismatch();
    throwIfSuspended(user);
    if (!user.active || !(await verifyPassword(password, user.passwordHash))) throw mismatch();
    if (portalOfRole(user.role) !== portal) {
      const info = portalInfo(portalOfRole(user.role));
      throw new ApiError('forbidden', `That ID opens the ${info.label.toLowerCase()}. Choose it on the sign-in page.`);
    }
    const school = g.schoolById(user.schoolId);
    if (school?.status === 'suspended') throw new ApiError('suspended', `${school.name} is suspended, so its accounts cannot sign in. Contact ${db.support.email}.`);
    const token = openSession(db, user.id);
    if (user.role === 'platform' || user.role === 'admin' || user.role === 'teacher') {
      log(db, user, user.schoolId ? 'school' : 'platform', user.schoolId, 'Signed in', `${user.name} (${user.loginId})`);
    }
    return { token };
  }),

  passwordHelp: (loginId: string) => read(() => {
    const db = getDb();
    const q = str(loginId).trim().toLowerCase();
    const user = getGlobalIndex(db).userByIdentifier(q);
    if (!user) throw new ApiError('not_found', 'No account uses that ID. User IDs are not recovered here — ask your school office.');
    throwIfSuspended(user);
    if (!user.active) throw new ApiError('invalid', 'This account is deactivated. Contact your school office.');
    return {
      loginId: user.loginId, email: user.email, name: user.name, portal: portalOfRole(user.role),
      ...passwordContact(db, user),
    };
  }),

  /** Lets a student add or update their own recovery/sign-in email from their portal. */
  updateMyEmail: (token: string | null, email: string, currentPassword?: string) => run(async () => {
    const ctx = await authorize(token, ['student']);
    const { db, user, school } = ctx;
    const nextEmail = str(email).toLowerCase();
    const prevEmail = str(user.email);
    const pw = str(currentPassword);
    const currentMismatch = !!pw && !(await verifyPassword(pw, user.passwordHash));
    check({
      email: emailRule(nextEmail, true)
        || (emailTakenGlobally(db, nextEmail, user.id) ? 'Another account already uses this email address.' : false),
      ...(currentMismatch ? { currentPassword: 'That is not your current password.' } : {}),
    });
    const st = getIndex(ctx).studentById(user.studentId);
    user.email = nextEmail;
    if (st) st.email = nextEmail;
    await firebaseHooks.syncUser(user, pw || (!prevEmail ? INITIAL_PASSWORD : undefined));
    log(db, user, 'school', school.id, 'Updated student email', `${user.name} (${user.loginId}): ${prevEmail || '(blank)'} → ${nextEmail}`);
    return publicUser(user);
  }),

  /** Records that a Firebase-authenticated user changed their password (e.g., on first sign-in). */
  markPasswordChanged: (token: string | null) => run(async () => {
    const db = getDb();
    const user = await authenticate(token);
    user.passwordChangedAt = nowISO();
    user.mustChangePassword = false;
    log(db, user, user.schoolId ? 'school' : 'platform', user.schoolId, 'Changed password', `${user.name} (${user.loginId})`);
    return { ok: true };
  }),

  changePassword: (token: string | null, current: string, next: string) => run(async () => {
    const db = getDb();
    const user = await authenticate(token);
    if (!(await verifyPassword(current, user.passwordHash))) {
      throw new ApiError('invalid', 'That is not your current password.', { current: 'This is not your current password.' });
    }
    const staffManaged = user.role === 'teacher' || user.role === 'student';
    const onceOnly = staffManaged;
    const lastChanged = user.passwordChangedAt ? new Date(user.passwordChangedAt).getTime() : 0;
    if (onceOnly && !user.mustChangePassword && lastChanged) {
      throw new ApiError('invalid', 'You have already set your own password. Ask the school office, or the appointed calendar and timetable faculty, to reset it.');
    }
    const cooldownMs = PASSWORD_CHANGE_COOLDOWN_HOURS * 60 * 60 * 1000;
    if (!onceOnly && !user.mustChangePassword && lastChanged && Date.now() < lastChanged + cooldownMs) {
      const after = new Date(lastChanged + cooldownMs).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });
      throw new ApiError('invalid', `You can change your password once every ${PASSWORD_CHANGE_COOLDOWN_HOURS} hours. Try again after ${after}.`);
    }
    const problem = passwordProblem(next);
    if (problem) throw new ApiError('invalid', problem, { next: problem });
    if (await verifyPassword(next, user.passwordHash)) {
      throw new ApiError('invalid', 'Choose a password you have not used here.', { next: 'This is your current password. Choose a different one.' });
    }
    await applyPassword(db, user, next, token);
    await firebaseHooks.resetPassword(user, next);
    log(db, user, user.schoolId ? 'school' : 'platform', user.schoolId, 'Changed password', `${user.name} (${user.loginId})`);
    return { ok: true };
  }),

  logout: (token: string | null) => run(() => { closeSession(getDb(), token); }),

  me: (token: string | null) => read(async () => {
    const db = getDb();
    const user = await authenticate(token);
    const s = getGlobalIndex(db).schoolById(user.schoolId) ?? null;
    const school = s && { ...s, subscription: user.role === 'admin' ? s.subscription : null };
    return { user: publicUser(user), school, support: db.support };
  }),

  /** Registers a Web or Android FCM token for the signed-in user. */
  registerFcmToken: (token: string | null, fcmToken: string, platform: FcmTokenRecord['platform'] = 'web') => run(async () => {
    const db = getDb();
    const user = await authenticate(token);
    const clean = str(fcmToken);
    if (!clean) throw new ApiError('invalid', 'FCM token is required.');
    const existing = db.fcmTokens.find((t) => t.token === clean);
    if (existing) {
      existing.userId = user.id;
      existing.schoolId = user.schoolId;
      existing.platform = platform;
      existing.updatedAt = nowISO();
    } else {
      db.fcmTokens.push({
        id: nid(db, 'fcm'),
        schoolId: user.schoolId,
        userId: user.id,
        token: clean,
        platform,
        updatedAt: nowISO(),
      });
    }
    return { ok: true };
  }),

  unregisterFcmToken: (token: string | null, fcmToken: string) => run(async () => {
    const db = getDb();
    await authenticate(token);
    const clean = str(fcmToken);
    if (clean) db.fcmTokens = db.fcmTokens.filter((t) => t.token !== clean);
    return { ok: true };
  }),

  // ── Platform-owner controls ──
  platformSchools: (token: string | null) => read(async () => {
    const { db } = await authorizePlatform(token);
    const g = getGlobalIndex(db);
    return db.schools.map((s) => {
      const stats = g.schoolStats(s.id);
      // The directory powers pickers and tables; omit the full logo payload to keep it small.
      // The per-school detail endpoint returns the complete school including its logo.
      const { logo: _logo, ...summary } = s;
      return {
        ...summary,
        students: stats.enrolledStudents,
        staff: stats.activeStaff,
      };
    });
  }),

  platformSchool: (token: string | null, id: ID) => read(async () => {
    const { db } = await authorizePlatform(token);
    const g = getGlobalIndex(db);
    const s = g.schoolById(id);
    if (!s) throw notFound('School');
    const stats = g.schoolStats(id);
    return {
      school: s,
      counts: {
        students: stats.enrolledStudents,
        teachers: stats.activeTeachers,
        accounts: stats.activeAccounts,
      },
      admins: stats.admins.map((u) => ({ id: u.id, name: u.name, email: u.email, loginId: u.loginId, active: u.active })),
      audit: db.audit.filter((a) => a.scope === 'platform' && a.schoolId === id).sort((a, b) => b.at.localeCompare(a.at)),
    };
  }),

  platformCreateAdmin: (token: string | null, schoolId: ID, d: { name: string; email: string }) => run(async () => {
    const { db, user } = await authorizePlatform(token);
    const school = getGlobalIndex(db).schoolById(schoolId);
    if (!school) throw notFound('School');
    const cleanEmail = str(d.email).toLowerCase();
    check({
      name: need(d.name, 'the administrator’s name'),
      email: emailRule(cleanEmail, true) || (emailTakenGlobally(db, cleanEmail) ? 'Another account already uses this email address.' : false),
    });
    const u = await createAccount(db, school.id, 'admin', { name: str(d.name), email: cleanEmail });
    await firebaseHooks.syncUser(u, INITIAL_PASSWORD);
    log(db, user, 'platform', school.id, 'Imported an administrator', `${u.name} (${u.loginId})`);
    log(db, user, 'school', school.id, 'Administrator added by platform owner', `${u.name} (${u.loginId})`);
    return { id: u.id, name: u.name, email: u.email, loginId: u.loginId, temporaryPassword: INITIAL_PASSWORD };
  }),

  platformResetAdminPassword: (token: string | null, userId: ID) => run(async () => {
    const { db, user } = await authorizePlatform(token);
    const target = getGlobalIndex(db).userById(userId);
    if (!target || target.role !== 'admin' || !target.schoolId) throw notFound('Administrator account');
    if (!target.active) throw new ApiError('invalid', 'This account is deactivated. Reactivate it before resetting the password.');
    await issueInitialPassword(db, target);
    await firebaseHooks.resetPassword(target, INITIAL_PASSWORD);
    log(db, user, 'platform', target.schoolId, 'Reset an administrator password', `${target.name} (${target.loginId})`);
    log(db, user, 'school', target.schoolId, 'Administrator password reset by platform owner', `${target.name} (${target.loginId})`);
    return { id: target.id, name: target.name, loginId: target.loginId, temporaryPassword: INITIAL_PASSWORD };
  }),

  createSchool: (token: string | null, d: { name: string; code: string; city: string; email: string; adminName: string; adminEmail: string; plan: string; status: Subscription['status']; renewsOn: string; logo?: string; modules?: ModuleKey[] }) => run(async () => {
    const { db, user } = await authorizePlatform(token);
    const code = str(d.code).toUpperCase();
    const domain = (str(d.email).split('@')[1] ?? '').trim().toLowerCase();
    const adminEmail = str(d.adminEmail).toLowerCase();
    check({
      name: need(d.name, 'the school name'),
      logo: schoolLogoProblem(d.logo),
      code: !/^[A-Z0-9]{2,6}$/.test(code) ? 'Use 2 to 6 letters or digits, such as GPS.' : db.schools.some((s) => s.code === code) ? 'Another school already uses this code.' : false,
      city: need(d.city, 'the city'),
      email: emailRule(d.email, true)
        || (!domain ? 'Enter the school’s office email so its sign-in domain can be set.' : db.schools.some((s) => schoolDomain(s) === domain) ? 'Another school already uses this email domain. Use the school’s own domain.' : false),
      adminName: need(d.adminName, 'the first administrator’s name'),
      adminEmail: emailRule(adminEmail, true)
        || (emailTakenGlobally(db, adminEmail) ? 'Another account already uses this administrator email.' : false),
      plan: need(d.plan, 'a plan name'),
      renewsOn: isValidDate(d.renewsOn) ? false : 'Enter the renewal date.',
    });
    const availableKeys = new Set(MODULES.filter((m) => m.availability === 'available').map((m) => m.key));
    const defaultModules: ModuleKey[] = ['core', 'attendance', 'timetable', 'exams', 'fees', 'homework', 'communication'];
    let selectedModules: ModuleKey[] = Array.isArray(d.modules)
      ? [...new Set<ModuleKey>(['core', ...d.modules.filter((m): m is ModuleKey => availableKeys.has(m))])]
      : defaultModules;
    if (selectedModules.includes('face_attendance') && !selectedModules.includes('attendance')) {
      selectedModules = [...new Set<ModuleKey>([...selectedModules, 'attendance'])];
    }
    const logo = cleanSchoolLogo(d.logo);
    const school: School = {
      id: nid(db, 'sch'), name: str(d.name), code, city: str(d.city), address: '', phone: '', email: str(d.email), domain, principal: str(d.adminName),
      ...(logo ? { logo } : {}),
      status: 'active', modules: selectedModules,
      subscription: { plan: str(d.plan), status: d.status || 'trial', renewsOn: d.renewsOn, billingContact: str(d.email), notes: '' },
      settings: defaultSettings(), calendarEditors: { teacher: null, student: null }, createdAt: todayISO(),
    };
    db.schools.push(school);
    const y = Number(todayISO().slice(0, 4)) - (Number(todayISO().slice(5, 7)) < 4 ? 1 : 0);
    db.years.push({ id: nid(db, 'yr'), schoolId: school.id, name: `${y}–${String(y + 1).slice(2)}`, start: `${y}-04-01`, end: `${y + 1}-03-31`, current: true });
    const adminUser = await createAccount(db, school.id, 'admin', { name: str(d.adminName), email: adminEmail });
    await firebaseHooks.syncUser(adminUser, INITIAL_PASSWORD);
    log(db, user, 'platform', school.id, 'Created school workspace', school.name);
    return { ...school, adminLoginId: adminUser.loginId, adminEmail: adminUser.email, temporaryPassword: INITIAL_PASSWORD };
  }),

  updateSchoolByPlatform: (token: string | null, id: ID, d: { name: string; city: string; email: string; phone: string; logo?: string }) => run(async () => {
    const { db, user } = await authorizePlatform(token);
    const s = getGlobalIndex(db).schoolById(id);
    if (!s) throw notFound('School');
    check({ name: need(d.name, 'the school name'), city: need(d.city, 'the city'), email: emailRule(d.email, true), logo: schoolLogoProblem(d.logo) });
    Object.assign(s, { name: str(d.name), city: str(d.city), email: str(d.email), phone: str(d.phone) });
    applySchoolLogo(s, d.logo);
    log(db, user, 'platform', id, 'Updated school details', s.name);
  }),

  setSchoolStatus: (token: string | null, id: ID, status: School['status']) => run(async () => {
    const { db, user } = await authorizePlatform(token);
    const s = getGlobalIndex(db).schoolById(id);
    if (!s) throw notFound('School');
    s.status = status;
    log(db, user, 'platform', id, status === 'suspended' ? 'Suspended school workspace' : 'Reactivated school workspace', s.name);
  }),

  updateSubscription: (token: string | null, id: ID, d: Subscription) => run(async () => {
    const { db, user } = await authorizePlatform(token);
    const s = getGlobalIndex(db).schoolById(id);
    if (!s) throw notFound('School');
    check({ plan: need(d.plan, 'a plan name'), renewsOn: isValidDate(d.renewsOn) ? false : 'Enter the renewal date.', billingContact: emailRule(d.billingContact) });
    const before = `${s.subscription.plan}, ${s.subscription.status}`;
    s.subscription = { plan: str(d.plan), status: d.status, renewsOn: d.renewsOn, billingContact: str(d.billingContact), notes: str(d.notes) };
    log(db, user, 'platform', id, 'Changed subscription', `${s.name}: ${before} → ${s.subscription.plan}, ${s.subscription.status}; renews ${d.renewsOn}`);
    log(db, user, 'school', id, 'Subscription updated by platform owner', `${s.subscription.plan}, ${s.subscription.status}`);
  }),

  setSchoolModule: (token: string | null, id: ID, key: ModuleKey, enabled: boolean) => run(async () => {
    const { db, user } = await authorizePlatform(token);
    const s = getGlobalIndex(db).schoolById(id);
    const info = MODULES.find((m) => m.key === key);
    if (!s || !info) throw notFound('School or module');
    if (info.required) throw new ApiError('invalid', `${info.name} is part of every workspace and cannot be switched off.`);
    if (info.availability !== 'available') throw new ApiError('invalid', `${info.name} is planned and cannot be enabled yet.`);
    if (enabled && key === 'face_attendance' && !hasModule(s, 'attendance')) {
      throw new ApiError('invalid', 'Enable Attendance before Staff face attendance.');
    }
    s.modules = enabled ? [...new Set([...s.modules, key])] : s.modules.filter((m) => m !== key);
    if (!enabled && (key === 'face_attendance' || key === 'attendance')) {
      cancelActiveSchoolFaceJobs(db, s.id, 'Face attendance was turned off for this school. Ask the school office to mark attendance manually.');
    }
    log(db, user, 'platform', id, enabled ? 'Enabled module' : 'Disabled module', `${info.name} for ${s.name}`);
    log(db, user, 'school', id, enabled ? 'Module enabled by platform owner' : 'Module disabled by platform owner', info.name);
  }),

  updateSupport: (token: string | null, d: Support) => run(async () => {
    const { db, user } = await authorizePlatform(token);
    check({ email: emailRule(d.email, true), phone: need(d.phone, 'a phone number'), hours: need(d.hours, 'support hours') });
    db.support = { email: str(d.email), phone: str(d.phone), hours: str(d.hours), helpNote: str(d.helpNote) };
    log(db, user, 'platform', null, 'Updated support details', db.support.email);
  }),

  platformAudit: (token: string | null, filters?: { scope?: 'all' | 'platform' | 'school'; schoolId?: ID; query?: string }) => read(async () => {
    const { db } = await authorizePlatform(token);
    const g = getGlobalIndex(db);
    const scopeFilter = filters?.scope ?? 'all';
    const schoolFilter = str(filters?.schoolId);
    const q = str(filters?.query).toLowerCase();
    return db.audit
      .filter((a) => scopeFilter === 'all' || a.scope === scopeFilter)
      .filter((a) => !schoolFilter || a.schoolId === schoolFilter)
      .reverse()
      .map((a) => {
        const s = a.schoolId ? g.schoolById(a.schoolId) : undefined;
        return {
          ...a,
          actorName: a.actor,
          schoolName: s?.name ?? 'Platform',
          schoolCode: s?.code ?? 'PLT',
        };
      })
      .filter((a) => !q || `${a.actor} ${a.action} ${a.detail} ${a.schoolName} ${a.actorRole}`.toLowerCase().includes(q))
      .sort((a, b) => b.at.localeCompare(a.at));
  }),

  platformDashboard: (token: string | null) => read(async () => {
    const { db } = await authorizePlatform(token);
    const g = getGlobalIndex(db);
    const activeSchools = db.schools.filter((s) => s.status === 'active').length;
    const suspendedSchools = db.schools.filter((s) => s.status === 'suspended').length;
    const byRole = g.roleCounts();
    const suspendedUsers = g.suspendedUserCount();
    const fcmDevices = db.fcmTokens.length;
    const { enrolledStudents, activeTeachers } = g.globalCounts();
    const moduleUsage = MODULES.filter((m) => m.availability === 'available').map((m) => ({
      key: m.key,
      name: m.name,
      enabledSchools: db.schools.filter((s) => m.required || s.modules.includes(m.key)).length,
    }));
    const pastDueOrTrial = db.schools
      .filter((s) => s.subscription.status === 'past_due' || s.subscription.status === 'trial')
      .map((s) => ({ id: s.id, name: s.name, code: s.code, plan: s.subscription.plan, status: s.subscription.status, renewsOn: s.subscription.renewsOn }));
    const recentLogs = db.audit
      .slice()
      .reverse()
      .sort((a, b) => b.at.localeCompare(a.at))
      .slice(0, 12)
      .map((a) => ({
        ...a,
        actorName: a.actor,
        schoolName: a.schoolId ? (g.schoolById(a.schoolId)?.name ?? 'School') : 'Platform',
      }));
    return {
      schools: { total: db.schools.length, active: activeSchools, suspended: suspendedSchools },
      users: { total: db.users.length, suspended: suspendedUsers, byRole },
      enrolledStudents,
      activeTeachers,
      fcmDevices,
      totalAuditLogs: db.audit.length,
      moduleUsage,
      attentionSchools: pastDueOrTrial,
      recentLogs,
      support: db.support,
    };
  }),

  platformUsers: (token: string | null) => read(async () => {
    const { db } = await authorizePlatform(token);
    const g = getGlobalIndex(db);
    const order = ['platform', 'admin', 'teacher', 'parent', 'student'];
    return db.users
      .map((u) => {
        const s = u.schoolId ? g.schoolById(u.schoolId) : undefined;
        let linked = 'Platform Owner';
        if (u.role === 'admin') linked = s ? `${s.name} Office` : 'School Office';
        else if (u.role === 'teacher') {
          const t = g.teacherById(u.teacherId);
          linked = t ? `Emp ${t.employeeNo}` : 'Teacher';
        } else if (u.role === 'student') {
          const st = g.studentById(u.studentId);
          const cls = st ? g.classById(st.classId) : undefined;
          linked = st ? `${st.admissionNo}${cls ? ` · ${label(cls)}` : ''}` : 'Student';
        } else if (u.role === 'parent') {
          const gu = g.guardianById(u.guardianId);
          linked = gu ? `${gu.studentIds.length} linked student(s)` : 'Guardian';
        }
        return {
          ...publicUser(u),
          schoolName: s?.name ?? 'Platform',
          schoolCode: s?.code ?? 'PLT',
          schoolStatus: s?.status ?? 'active',
          linked,
          firebaseSynced: !!u.firebaseUid,
        };
      })
      .sort((a, b) => Number(!!a.suspendedReason && !a.active) - Number(!!b.suspendedReason && !b.active)
        || order.indexOf(a.role) - order.indexOf(b.role)
        || a.name.localeCompare(b.name));
  }),

  platformSetUserSuspension: (token: string | null, userId: ID, suspended: boolean, reason = '') => run(async () => {
    const { db, user } = await authorizePlatform(token);
    const target = getGlobalIndex(db).userById(userId);
    if (!target) throw notFound('User account');
    if (target.id === user.id) throw new ApiError('invalid', 'You cannot suspend your own platform owner account.');

    const cleanReason = str(reason).slice(0, 500);
    if (suspended) {
      if (!cleanReason) throw new ApiError('invalid', 'Enter a reason for suspending this account.', { reason: 'Enter a clear suspension reason.' });
      target.active = false;
      target.suspendedReason = cleanReason;
      target.suspendedAt = nowISO();
      target.suspendedBy = user.name;
      closeUserSessions(db, target.id);
      await firebaseHooks.setDisabled(target, true);
      log(db, user, 'platform', target.schoolId, 'Suspended user account', `${target.name} (${target.loginId}): ${cleanReason}`);
      if (target.schoolId) log(db, user, 'school', target.schoolId, 'Account suspended by platform owner', `${target.name} (${target.loginId}): ${cleanReason}`);
    } else {
      target.active = true;
      delete target.suspendedReason;
      delete target.suspendedAt;
      delete target.suspendedBy;
      await firebaseHooks.setDisabled(target, false);
      log(db, user, 'platform', target.schoolId, 'Resumed user account', `${target.name} (${target.loginId})`);
      if (target.schoolId) log(db, user, 'school', target.schoolId, 'Account resumed by platform owner', `${target.name} (${target.loginId})`);
    }
    return publicUser(target);
  }),

  platformBroadcastFcm: (token: string | null, d: { title: string; body: string; audience: 'all' | 'admins' | 'staff' | 'families'; schoolId?: ID | '' }) => run(async () => {
    const { db, user } = await authorizePlatform(token);
    check({ title: need(d.title, 'notification title'), body: need(d.body, 'notification message') });
    const schoolFilter = str(d.schoolId);
    const audience = (['all', 'admins', 'staff', 'families'].includes(d.audience) ? d.audience : 'admins') as PlatformBroadcast['audience'];
    const recipients = db.users.filter((u) => {
      if (!u.active) return false;
      if (schoolFilter && u.schoolId !== schoolFilter) return false;
      if (audience === 'admins') return u.role === 'admin';
      if (audience === 'staff') return u.role === 'admin' || u.role === 'teacher';
      if (audience === 'families') return u.role === 'student' || u.role === 'parent';
      return u.role !== 'platform';
    });
    const broadcast: PlatformBroadcast = {
      id: nid(db, 'pbc'),
      schoolId: schoolFilter || null,
      audience,
      title: str(d.title),
      body: str(d.body),
      createdAt: nowISO(),
      createdBy: user.name,
    };
    db.platformBroadcasts.unshift(broadcast);
    const userIds = recipients.map((u) => u.id);
    const userSet = new Set(userIds);
    const activeDevices = db.fcmTokens.filter((t) => userSet.has(t.userId)).length;
    firebaseHooks.push({
      userIds,
      title: broadcast.title,
      body: broadcast.body.slice(0, 180),
      data: { type: 'platform_broadcast', broadcastId: broadcast.id },
    });
    log(db, user, 'platform', schoolFilter || null, 'Sent platform notification broadcast', `${broadcast.title} → ${audience} (${userIds.length} accounts, ${activeDevices} push devices)`);
    return { targetedUsers: userIds.length, activeDevices, broadcast };
  }),

  platformBroadcasts: (token: string | null) => read(async () => {
    const { db } = await authorizePlatform(token);
    return db.platformBroadcasts
      .map((b) => ({
        ...b,
        schoolName: b.schoolId ? (db.schools.find((s) => s.id === b.schoolId)?.name ?? 'School') : 'All schools',
      }))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }),

  listPlatformNotices: (token: string | null) => read(async () => {
    const { db, user } = await authorize(token, ANY);
    return db.platformBroadcasts
      .filter((b) => broadcastVisibleTo(b, user))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, 25);
  }),

  // ── Reference data ──
  reference: (token: string | null) => read(async () => {
    const ctx = await authorize(token, ANY);
    const { user, school } = ctx;
    const idx = getIndex(ctx);
    const clsIds = idx.scopeClassIds(user);
    const classView = (c: Ctx['db']['classes'][number]) => ({
      ...c,
      label: label(c),
      classTeacher: idx.teacherById(c.classTeacherId)?.name ?? '',
      students: idx.studentsByClassId(c.id).filter((s) => s.status === 'enrolled').length,
    });
    const byLabel = (a: { label: string }, b: { label: string }) => a.label.localeCompare(b.label, undefined, { numeric: true });
    const classes = idx.classes.filter((c) => clsIds.has(c.id)).map(classView).sort(byLabel);
    const timetableIds = editsTimetable(user, school) ? new Set(idx.classes.map((c) => c.id)) : clsIds;
    const timetableClasses = idx.classes.filter((c) => timetableIds.has(c.id)).map(classView).sort(byLabel);
    const kids = idx.scopeStudentIds(user);
    const visibleTeacherIds = user.role === 'student' || user.role === 'parent'
      ? new Set([
          ...idx.teaching.filter((t) => clsIds.has(t.classId)).map((t) => t.teacherId),
          ...classes.map((c) => c.classTeacherId).filter((id): id is string => !!id),
        ])
      : null;
    return {
      classes,
      subjects: idx.subjects,
      teachers: idx.teachers
        .filter((t) => t.status === 'active' && (!visibleTeacherIds || visibleTeacherIds.has(t.id)))
        .map((t) => ({ id: t.id, name: t.name })),
      teaching: idx.teaching.filter((t) => clsIds.has(t.classId)),
      timetableClasses,
      timetableTeaching: idx.teaching.filter((t) => timetableIds.has(t.classId)),
      years: idx.years,
      myTeacherId: user.teacherId ?? null,
      myAttendanceClasses: user.role === 'teacher'
        ? classes
            .filter((c) => hasClassTeacherAccess(ctx, c.id))
            .map((c) => ({
              classId: c.id,
              classLabel: c.label,
              classTeacher: c.classTeacher,
              students: c.students,
            }))
        : user.role === 'admin'
          ? classes.map((c) => ({
              classId: c.id,
              classLabel: c.label,
              classTeacher: c.classTeacher,
              students: c.students,
            }))
          : [],
      children: user.role === 'student' || user.role === 'parent'
        ? idx.students.filter((s) => kids.has(s.id)).map((s) => ({
            id: s.id, name: s.name, classId: s.classId,
            classLabel: label(idx.classById(s.classId)), rollNo: s.rollNo, admissionNo: s.admissionNo,
          }))
        : [],
    };
  }),

  listEvents: (token: string | null, calendar?: CalendarKind) => read(async () => {
    const ctx = await authorize(token, ANY);
    const { user, school } = ctx;
    const idx = getIndex(ctx);
    const visible = visibleCalendars(user, school);
    return idx.events
      .filter((e) => visible.has(e.calendar) && (!calendar || e.calendar === calendar))
      .filter((e) => e.type !== 'exam' || hasModule(school, 'exams'))
      .sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title));
  }),

  // ── Admin dashboard ──
  adminDashboard: (token: string | null) => read(async () => {
    const ctx = await authorize(token, ['admin']);
    const { db, user, school } = ctx;
    const idx = getIndex(ctx);
    const today = todayISO();
    const classes = idx.classes;
    const recs = idx.attendanceForDate(today);
    const totals = recs.reduce((acc, r) => { const c = countMarks(r.entries); acc.present += c.present + c.late; acc.absent += c.absent; acc.leave += c.leave; acc.total += c.total; return acc; }, { present: 0, absent: 0, leave: 0, total: 0 });
    const expectedRegisters = classes.map((c) => {
      const rec = idx.attendanceForClassDay(c.id, today);
      return {
        classId: c.id,
        label: label(c),
        classLabel: label(c),
        classTeacher: idx.teacherById(c.classTeacherId)?.name || 'Unassigned',
        taken: !!rec,
      };
    });
    const takenRegisters = expectedRegisters.filter((r) => r.taken).length;
    const invoices = idx.invoices.map(invoiceView).filter((i) => !i.void);
    const seen = new Set<string>();
    const upcoming = idx.events.filter((e) => e.type !== 'exam' || hasModule(school, 'exams'))
      .filter((e) => e.date >= today && e.date <= addDays(today, 30)).sort((a, b) => a.date.localeCompare(b.date))
      .filter((e) => { const key = `${e.date}|${e.title}|${e.type}`; if (seen.has(key)) return false; seen.add(key); return true; });
    return {
      students: idx.students.filter((s) => s.status === 'enrolled').length,
      teachers: idx.teachers.filter((t) => t.status === 'active').length,
      classes: classes.length,
      admissionsWaiting: idx.admissions.filter((a) => a.status === 'applied').length,
      attendance: hasModule(school, 'attendance') ? {
        workingDay: school.settings.workingDays.includes(weekday(today)),
        taken: takenRegisters, classes: expectedRegisters.length, ...totals,
        waiting: expectedRegisters.filter((r) => !r.taken).slice(0, 12),
      } : null,
      fees: hasModule(school, 'fees') ? {
        billed: invoices.reduce((a, i) => a + i.amount, 0), collected: invoices.reduce((a, i) => a + i.paid, 0),
        outstanding: invoices.reduce((a, i) => a + i.balance, 0), overdue: invoices.filter((i) => i.status === 'overdue').length,
      } : null,
      upcoming: upcoming.slice(0, 6),
      notices: hasModule(school, 'communication') ? idx.announcements.slice().sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 3) : null,
      platformNotices: db.platformBroadcasts.filter((b) => broadcastVisibleTo(b, user)).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 5),
      recent: idx.schoolAudit.slice(0, 5),
    };
  }),

  // ── Students and guardians ──
  listStudents: (token: string | null) => read(async () => {
    const ctx = await authorize(token, STAFF);
    const idx = getIndex(ctx);
    const ids = idx.scopeStudentIds(ctx.user);
    return idx.students.filter((s) => ids.has(s.id)).map((s) => {
      const acct = idx.userForStudent(s.id);
      return {
        ...s,
        email: acct?.email ?? s.email ?? '',
        classLabel: label(idx.classById(s.classId)),
        guardians: idx.guardiansForStudent(s.id).map((g) => g.name).join(', '),
      };
    }).sort((a, b) => a.classLabel.localeCompare(b.classLabel, undefined, { numeric: true }) || a.rollNo - b.rollNo);
  }),

  getStudent: (token: string | null, id: ID) => read(async () => {
    const ctx = await authorize(token, STAFF);
    const { user } = ctx;
    const idx = getIndex(ctx);
    const s = assertStudent(ctx, id);
    const acct = idx.userForStudent(id);
    const cls = idx.classById(s.classId);
    const email = acct?.email ?? s.email ?? '';
    return {
      student: { ...s, email },
      classLabel: label(cls),
      classTeacher: idx.teacherById(cls?.classTeacherId)?.name ?? '',
      guardians: idx.guardiansForStudent(id).map((g) => ({
        ...g,
        otherChildren: user.role === 'admin'
          ? g.studentIds.filter((x) => x !== id).map((x) => idx.studentById(x)?.name).filter((n): n is string => !!n)
          : [],
      })),
    };
  }),

  createStudent: (token: string | null, d: StudentInput) => run(async () => {
    const ctx = await authorize(token, ['admin']);
    const gEmail = str(d.guardianEmail).toLowerCase();
    const gPhone = str(d.guardianPhone);
    const matchedGuardian = getIndex(ctx).guardianByContact(gEmail, gPhone);
    const matchedUserId = matchedGuardian ? getIndex(ctx).userForGuardian(matchedGuardian.id)?.id : undefined;
    check({
      ...studentRules(ctx, d),
      guardianName: need(d.guardianName, 'a parent or guardian’s name'),
      guardianPhone: phoneRule(d.guardianPhone, true),
      guardianEmail: emailRule(gEmail)
        || (gEmail && emailTakenGlobally(ctx.db, gEmail, matchedUserId) ? 'Another account already uses this guardian email address.' : false),
    });
    return createStudent(ctx, d);
  }),

  importStudents: (token: string | null, rows: StudentImportRow[]) => run(async (): Promise<ImportResult> => {
    const ctx = await authorize(token, ['admin']);
    const { db, user, school } = ctx;
    const errors: ImportIssue[] = [];
    const accounts: ImportedAccount[] = [];
    let created = 0;
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const rowNo = Number(row.row) || i + 2;
      try {
        const cls = matchClass(ctx, row.class);
        if (!cls) {
          const available = inSchool(db.classes, school).map(label).join(', ') || 'none yet';
          throw new ApiError('invalid', `Class “${str(row.class) || 'blank'}” was not found. Use a label such as ${available}.`);
        }
        const d: StudentInput = {
          name: row.name, dob: normalDate(row.dob), gender: normalGender(row.gender), classId: cls.id,
          admissionNo: str(row.admissionNo), email: str(row.email), address: str(row.address),
          guardianName: str(row.guardianName), guardianRelation: str(row.guardianRelation),
          guardianPhone: str(row.guardianPhone), guardianEmail: str(row.guardianEmail),
        };
        const gEmail = str(d.guardianEmail).toLowerCase();
        const gPhone = str(d.guardianPhone);
        const matchedGuardian = d.guardianName ? getIndex(ctx).guardianByContact(gEmail, gPhone) : undefined;
        const matchedUserId = matchedGuardian ? getIndex(ctx).userForGuardian(matchedGuardian.id)?.id : undefined;
        check({
          ...studentRules(ctx, d),
          guardianPhone: d.guardianName && !gPhone ? 'Enter a contact phone number for the guardian.' : false,
          guardianEmail: emailRule(gEmail)
            || (gEmail && emailTakenGlobally(db, gEmail, matchedUserId) ? 'Another account already uses this guardian email address.' : false),
        });
        const guardianCount = db.guardians.length;
        const st = await createStudent(ctx, d);
        created++;
        const studentUser = getGlobalIndex(db).userForStudent(st.id);
        if (studentUser) accounts.push({ row: rowNo, name: st.name, loginId: studentUser.loginId, email: studentUser.email, role: 'student' });
        if (db.guardians.length > guardianCount) {
          const guardian = db.guardians[guardianCount];
          const guardianUser = guardian && getGlobalIndex(db).userForGuardian(guardian.id);
          if (guardian && guardianUser) accounts.push({ row: rowNo, name: guardianUser.name, loginId: guardianUser.loginId, email: guardianUser.email, role: 'parent' });
        }
      } catch (e) {
        errors.push({ row: rowNo, message: importMessage(e) });
      }
    }
    if (created) log(db, user, 'school', school.id, 'Imported students', `${created} student${created === 1 ? '' : 's'} from a spreadsheet`);
    return { created, failed: errors.length, errors, accounts, initialPassword: INITIAL_PASSWORD, domain: schoolDomain(school) };
  }),

  updateStudent: (token: string | null, id: ID, d: StudentInput) => run(async () => {
    const ctx = await authorize(token, ['admin']);
    const { db, user, school } = ctx;
    const idx = getIndex(ctx);
    const s = assertStudent(ctx, id);
    const rules = studentRules(ctx, d, id);
    check({ ...rules, admissionNo: need(d.admissionNo, 'the admission number') || rules.admissionNo });
    const moved = s.classId !== d.classId;
    if (moved) s.rollNo = Math.max(0, ...idx.studentsByClassId(d.classId).map((x) => x.rollNo)) + 1;
    const nextEmail = str(d.email).toLowerCase();
    Object.assign(s, {
      name: str(d.name), dob: d.dob, gender: d.gender, classId: d.classId, address: str(d.address), admissionNo: str(d.admissionNo),
      ...(d.email !== undefined ? { email: nextEmail } : {}),
    });
    const acct = idx.userForStudent(id);
    if (acct) {
      acct.name = s.name;
      if (d.email !== undefined) acct.email = nextEmail;
      syncLoginId(db, acct, s.admissionNo, school);
      await firebaseHooks.syncUser(acct, !acct.firebaseUid && acct.mustChangePassword && acct.email ? INITIAL_PASSWORD : undefined);
    }
    log(db, user, 'school', school.id, moved ? 'Moved student to another class' : 'Updated student record', `${s.name} (${s.admissionNo})`);
  }),

  setStudentStatus: (token: string | null, id: ID, status: Student['status']) => run(async () => {
    const ctx = await authorize(token, ['admin']);
    const s = assertStudent(ctx, id);
    s.status = status;
    const acct = getIndex(ctx).userForStudent(id);
    if (acct) {
      if (status === 'enrolled' && acct.suspendedReason) {
        throw new ApiError('forbidden', `This account is suspended by the platform administrator (${acct.suspendedReason}). Only the platform owner can resume it.`);
      }
      acct.active = status === 'enrolled';
      if (!acct.active) closeUserSessions(ctx.db, acct.id);
      await firebaseHooks.setDisabled(acct, !acct.active);
    }
    log(ctx.db, ctx.user, 'school', ctx.school.id, status === 'withdrawn' ? 'Withdrew student' : 'Re-enrolled student', `${s.name} (${s.admissionNo})`);
  }),

  listGuardians: (token: string | null) => read(async () => {
    const ctx = await authorize(token, ['admin']);
    const idx = getIndex(ctx);
    return idx.guardians.map((g) => ({
      ...g,
      children: g.studentIds.map((sid) => idx.studentById(sid)).filter((s): s is Student => !!s).map((s) => ({
        id: s.id, name: s.name, classLabel: label(idx.classById(s.classId)),
      })),
    })).sort((a, b) => a.name.localeCompare(b.name));
  }),

  saveGuardian: (token: string | null, d: { name: string; relation: string; phone: string; email: string; studentId?: ID; studentIds?: ID[] }, id?: ID) => run(async () => {
    const ctx = await authorize(token, ['admin']);
    const { db, user, school } = ctx;
    const idx = getIndex(ctx);
    const rawIds = Array.isArray(d.studentIds) ? d.studentIds : (d.studentId ? [d.studentId] : undefined);
    const linkedIds = rawIds
      ? [...new Set(rawIds.map((sid) => str(sid)).filter(Boolean))].map((sid) => assertStudent(ctx, sid).id)
      : undefined;
    const accountId = id ? idx.userForGuardian(id)?.id : undefined;
    const cleanEmail = str(d.email).toLowerCase();
    check({
      name: need(d.name, 'the guardian’s name'),
      phone: phoneRule(d.phone, true),
      email: emailRule(cleanEmail) || (cleanEmail && emailTakenGlobally(db, cleanEmail, accountId) ? 'Another account already uses this email address.' : false),
      relation: need(d.relation, 'the relationship, such as Mother'),
    });
    if (linkedIds) {
      for (const sid of linkedIds) assertParentLimit(ctx, sid, id);
    }
    if (id) {
      const g = idx.guardianById(id);
      if (!g) throw notFound('Guardian');
      Object.assign(g, { name: str(d.name), relation: str(d.relation), phone: str(d.phone), email: cleanEmail || g.email });
      if (linkedIds !== undefined) g.studentIds = linkedIds;
      const acct = idx.userForGuardian(id);
      if (acct) { acct.name = g.name; acct.email = g.email; await firebaseHooks.syncUser(acct); }
      log(db, user, 'school', school.id, 'Updated guardian', `${g.name}${linkedIds !== undefined ? ` (${linkedIds.length} paired student${linkedIds.length === 1 ? '' : 's'})` : ''}`);
      return g;
    }
    const finalIds = linkedIds ?? [];
    const g = { id: nid(db, 'grd'), schoolId: school.id, name: str(d.name), relation: str(d.relation), phone: str(d.phone), email: cleanEmail || `${slug(str(d.name))}.${db.seq}@${schoolDomain(school)}`, studentIds: finalIds };
    db.guardians.push(g);
    const parentUser = await createAccount(db, school.id, 'parent', { name: g.name, email: g.email, guardianId: g.id });
    await firebaseHooks.syncUser(parentUser, INITIAL_PASSWORD);
    const linkedNames = finalIds.map((sid) => idx.studentById(sid)?.name ?? '').filter(Boolean);
    log(db, user, 'school', school.id, 'Added guardian', `${g.name}${linkedNames.length ? `, paired with ${linkedNames.join(', ')}` : ''}`);
    return g;
  }),

  linkGuardian: (token: string | null, guardianId: ID, studentId: ID, linked: boolean) => run(async () => {
    const ctx = await authorize(token, ['admin']);
    const { db, user, school } = ctx;
    const g = getIndex(ctx).guardianById(guardianId);
    if (!g) throw notFound('Guardian');
    const st = assertStudent(ctx, studentId);
    if (linked && !g.studentIds.includes(studentId)) {
      assertParentLimit(ctx, studentId, guardianId);
    }
    g.studentIds = linked ? [...new Set([...g.studentIds, studentId])] : g.studentIds.filter((x) => x !== studentId);
    log(db, user, 'school', school.id, linked ? 'Linked guardian to student' : 'Unpaired guardian from student', `${g.name} ↔ ${st.name}`);
  }),

  // ── Teachers, classes, subjects, academic years ──
  listTeachers: (token: string | null) => read(async () => {
    const ctx = await authorize(token, ['admin']);
    const idx = getIndex(ctx);
    return idx.teachers.map((t) => ({
      ...t,
      classTeacherOf: idx.classesWithClassTeacher(t.id).map((c) => label(c)).join(', '),
      teaches: [...new Set(idx.teachingForTeacher(t.id).map((x) => idx.subjectById(x.subjectId)?.name ?? ''))].join(', '),
      classCount: new Set(idx.teachingForTeacher(t.id).map((x) => x.classId)).size,
    })).sort((a, b) => a.name.localeCompare(b.name));
  }),

  saveTeacher: (token: string | null, d: { name: string; email: string; phone: string; employeeNo: string; joinedOn: string; status: 'active' | 'left' }, id?: ID) => run(async () => {
    const ctx = await authorize(token, ['admin']);
    const { db, user, school } = ctx;
    const idx = getIndex(ctx);
    const accountId = id ? idx.userForTeacher(id)?.id : undefined;
    const cleanEmail = str(d.email).toLowerCase();
    const maxJoinDate = addDays(todayISO(), 90);
    check({
      name: need(d.name, 'the teacher’s full name'),
      email: emailRule(cleanEmail, true) || (emailTakenGlobally(db, cleanEmail, accountId) ? 'Another account already uses this email address.' : false),
      phone: phoneRule(d.phone, false),
      joinedOn: !isValidDate(d.joinedOn)
        ? 'Enter the joining date.'
        : d.joinedOn > maxJoinDate
          ? 'Joining date cannot be more than 90 days in the future.'
          : false,
      employeeNo: need(d.employeeNo, 'an employee number') || (/[@\s]/.test(str(d.employeeNo)) ? 'The employee number cannot contain spaces or @.' : idx.teachers.some((t) => t.employeeNo === str(d.employeeNo) && t.id !== id) ? 'Another teacher already has this employee number.' : loginIdTaken(ctx, str(d.employeeNo), accountId) ? 'Another account already uses this employee number as its sign-in ID.' : false),
    });
    const vals = { name: str(d.name), email: cleanEmail, phone: str(d.phone), employeeNo: str(d.employeeNo), joinedOn: d.joinedOn, status: d.status || 'active' };
    if (id) {
      const t = idx.teacherById(id);
      if (!t) throw notFound('Teacher');
      Object.assign(t, vals);
      const acct = idx.userForTeacher(id);
      if (acct) {
        if (t.status !== 'left' && acct.suspendedReason) {
          throw new ApiError('forbidden', `This staff account is suspended by the platform administrator (${acct.suspendedReason}). Only the platform owner can resume it.`);
        }
        acct.name = t.name;
        acct.email = t.email;
        acct.active = t.status !== 'left';
        if (!acct.active) closeUserSessions(db, acct.id);
        syncLoginId(db, acct, t.employeeNo, school);
        await firebaseHooks.syncUser(acct);
      }
      if (t.status === 'left') {
        if (school.calendarEditors.teacher === t.id) school.calendarEditors.teacher = null;
        if (school.calendarEditors.student === t.id) school.calendarEditors.student = null;
      }
      log(db, user, 'school', school.id, t.status === 'left' ? 'Marked teacher as left; account deactivated' : 'Updated teacher record', t.name);
      return t;
    }
    const t = await addTeacher(ctx, vals);
    log(db, user, 'school', school.id, 'Added teacher and created staff account', t.name);
    return t;
  }),

  importTeachers: (token: string | null, rows: TeacherImportRow[]) => run(async (): Promise<ImportResult> => {
    const ctx = await authorize(token, ['admin']);
    const { db, user, school } = ctx;
    const errors: ImportIssue[] = [];
    const accounts: ImportedAccount[] = [];
    let created = 0;
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const rowNo = Number(row.row) || i + 2;
      try {
        const email = str(row.email).toLowerCase();
        const employeeNo = str(row.employeeNo);
        const joinedOn = normalDate(row.joinedOn || todayISO());
        const status = ['left', 'inactive', 'not active', 'no'].includes(str(row.status).toLowerCase()) ? 'left' : 'active';
        const duplicate = getIndex(ctx).teachers.some((t) => t.employeeNo.toLowerCase() === employeeNo.toLowerCase());
        const emailTaken = emailTakenGlobally(db, email);
        check({
          name: need(row.name, 'the teacher’s full name'),
          email: emailRule(row.email, true) || (emailTaken ? 'Another account already uses this email address.' : false),
          employeeNo: need(employeeNo, 'an employee number') || (duplicate ? 'Another teacher already has this employee number.' : loginIdTaken(ctx, employeeNo) ? 'Another account already uses this employee number as its sign-in ID.' : false),
          joinedOn: isValidDate(joinedOn) ? false : 'Enter the joining date as YYYY-MM-DD.',
        });
        const t = await addTeacher(ctx, {
          name: str(row.name), email: str(row.email), phone: str(row.phone), employeeNo,
          joinedOn, status,
        });
        created++;
        const teacherUser = getGlobalIndex(db).userForTeacher(t.id);
        if (teacherUser) accounts.push({ row: rowNo, name: t.name, loginId: teacherUser.loginId, email: teacherUser.email, role: 'teacher' });
      } catch (e) {
        errors.push({ row: rowNo, message: importMessage(e) });
      }
    }
    if (created) log(db, user, 'school', school.id, 'Imported teachers', `${created} teacher${created === 1 ? '' : 's'} and staff account${created === 1 ? '' : 's'} from a spreadsheet`);
    return { created, failed: errors.length, errors, accounts, initialPassword: INITIAL_PASSWORD, domain: schoolDomain(school) };
  }),

  saveClass: (token: string | null, d: { grade: string; section: string; room: string; classTeacherId: ID | '' }, id?: ID) => run(async () => {
    const ctx = await authorize(token, ['admin']);
    const { db, user, school } = ctx;
    const idx = getIndex(ctx);
    const dup = idx.classes.some((c) => c.id !== id && c.grade.toLowerCase() === str(d.grade).toLowerCase() && c.section.toLowerCase() === str(d.section).toLowerCase());
    check({
      grade: classGradeRule(d.grade),
      section: need(d.section, 'a section, such as A')
        || (str(d.section).length > 8 ? 'Keep the section short (up to 8 characters).' : false)
        || (dup ? 'This class and section already exist.' : false),
      classTeacherId: d.classTeacherId && !idx.teacherById(d.classTeacherId) ? 'Choose a teacher from this school.' : false,
    });
    const vals = { grade: str(d.grade), section: str(d.section).toUpperCase(), room: str(d.room), classTeacherId: d.classTeacherId || null };
    if (id) {
      const c = idx.classById(id);
      if (!c) throw notFound('Class');
      Object.assign(c, vals);
      log(db, user, 'school', school.id, 'Updated class', label(c));
      return c;
    }
    const c = { id: nid(db, 'cls'), schoolId: school.id, ...vals };
    db.classes.push(c);
    log(db, user, 'school', school.id, 'Added class', label(c));
    return c;
  }),

  setClassTeacher: (token: string | null, classId: ID, teacherId: ID | '') => run(async () => {
    const ctx = await authorize(token, ['admin']);
    const { db, user, school } = ctx;
    const idx = getIndex(ctx);
    const c = idx.classById(classId);
    if (!c) throw notFound('Class');
    const t = teacherId ? idx.teacherById(teacherId) : null;
    if (teacherId && (!t || t.status !== 'active')) {
      throw new ApiError('invalid', 'Choose an active faculty member from this school.');
    }
    c.classTeacherId = t ? t.id : null;
    log(db, user, 'school', school.id, 'Assigned class teacher', `${label(c)}: ${t ? t.name : 'unassigned'}`);
    return { classId: c.id, classLabel: label(c), classTeacherId: c.classTeacherId, classTeacher: t?.name ?? '' };
  }),

  deleteClass: (token: string | null, id: ID) => run(async () => {
    const ctx = await authorize(token, ['admin']);
    const { db, user, school } = ctx;
    const idx = getIndex(ctx);
    const c = idx.classById(id);
    if (!c) throw notFound('Class');
    if (idx.students.some((s) => s.classId === id)) throw new ApiError('invalid', `${label(c)} still has student records. Move the students to another class first.`);
    if (idx.attendance.some((a) => a.classId === id)) throw new ApiError('invalid', `${label(c)} has attendance history and cannot be deleted.`);
    db.classes = db.classes.filter((x) => x.id !== id);
    db.teaching = db.teaching.filter((x) => x.classId !== id);
    db.timetable = db.timetable.filter((x) => x.classId !== id);
    log(db, user, 'school', school.id, 'Deleted class', label(c));
  }),

  saveSubject: (token: string | null, d: { name: string; code: string }) => run(async () => {
    const ctx = await authorize(token, ['admin']);
    const { db, user, school } = ctx;
    const code = str(d.code).toUpperCase();
    check({ name: need(d.name, 'the subject name'), code: subjectCodeRule(code) || (getIndex(ctx).subjects.some((s) => s.code === code) ? 'Another subject already uses this code.' : false) });
    const s = { id: nid(db, 'sub'), schoolId: school.id, name: str(d.name), code };
    db.subjects.push(s);
    log(db, user, 'school', school.id, 'Added subject', s.name);
    return s;
  }),

  deleteSubject: (token: string | null, id: ID) => run(async () => {
    const ctx = await authorize(token, ['admin']);
    const { db, user, school } = ctx;
    const idx = getIndex(ctx);
    const s = idx.subjectById(id);
    if (!s) throw notFound('Subject');
    if (idx.marks.some((m) => m.subjectId === id) || idx.homework.some((h) => h.subjectId === id) || idx.attendance.some((a) => a.subjectId === id)) {
      throw new ApiError('invalid', `${s.name} has marks, homework, or attendance recorded against it and cannot be deleted.`);
    }
    db.subjects = db.subjects.filter((x) => x.id !== id);
    db.teaching = db.teaching.filter((x) => x.subjectId !== id);
    db.timetable = db.timetable.filter((x) => x.subjectId !== id);
    log(db, user, 'school', school.id, 'Deleted subject', s.name);
  }),

  setTeaching: (token: string | null, classId: ID, subjectId: ID, teacherId: ID | '') => run(async () => {
    const ctx = await authorize(token, ['admin']);
    const { db, user, school } = ctx;
    const idx = getIndex(ctx);
    const c = idx.classById(classId);
    const s = idx.subjectById(subjectId);
    const t = teacherId ? idx.teacherById(teacherId) : null;
    if (!c || !s || (teacherId && !t)) throw notFound('Class, subject or teacher');
    const matchingSlots = idx.timetableForClassSubject(classId, subjectId);
    if (t) {
      for (const slot of matchingSlots) {
        const clash = idx.timetable.find((other) => other.id !== slot.id && other.day === slot.day && other.period === slot.period && other.teacherId === t.id && other.classId !== classId);
        if (clash) {
          throw new ApiError('invalid', `${t.name} is already scheduled in ${label(idx.classById(clash.classId))} on day ${slot.day}, period ${slot.period}. Update the timetable slot first.`);
        }
      }
      for (const slot of matchingSlots) slot.teacherId = t.id;
    } else {
      db.timetable = db.timetable.filter((slot) => !(slot.schoolId === school.id && slot.classId === classId && slot.subjectId === subjectId));
    }
    db.teaching = db.teaching.filter((x) => !(x.classId === classId && x.subjectId === subjectId));
    if (t) db.teaching.push({ id: nid(db, 'tg'), schoolId: school.id, classId, subjectId, teacherId: t.id });
    log(db, user, 'school', school.id, 'Changed class assignment', `${label(c)} ${s.name}: ${t ? t.name : 'unassigned'}`);
  }),

  saveYear: (token: string | null, d: { name: string; start: string; end: string }) => run(async () => {
    const ctx = await authorize(token, ['admin']);
    const { db, user, school } = ctx;
    const overlapping = isValidDate(d.start) && isValidDate(d.end) && getIndex(ctx).years.some((y) => d.start <= y.end && d.end >= y.start);
    check({
      name: need(d.name, 'a name, such as 2027–28'),
      start: isValidDate(d.start) ? false : 'Enter the first day.',
      end: !isValidDate(d.end) ? 'Enter the last day.' : d.end <= d.start ? 'The last day must be after the first day.' : overlapping ? 'These dates overlap an existing academic year.' : false,
    });
    db.years.push({ id: nid(db, 'yr'), schoolId: school.id, name: str(d.name), start: d.start, end: d.end, current: false });
    log(db, user, 'school', school.id, 'Added academic year', str(d.name));
  }),

  setCurrentYear: (token: string | null, id: ID) => run(async () => {
    const ctx = await authorize(token, ['admin']);
    const { db, user, school } = ctx;
    const idx = getIndex(ctx);
    const y = idx.years.find((x) => x.id === id);
    if (!y) throw notFound('Academic year');
    idx.years.forEach((x) => { x.current = x.id === id; });
    log(db, user, 'school', school.id, 'Changed current academic year', y.name);
  }),

  // ── Admissions ──
  listAdmissions: (token: string | null) => read(async () => {
    const ctx = await authorize(token, ['admin']);
    const idx = getIndex(ctx);
    return idx.admissions.map((a) => ({ ...a, classLabel: label(idx.classById(a.classId)) })).sort((a, b) => b.appliedOn.localeCompare(a.appliedOn));
  }),

  createAdmission: (token: string | null, d: Pick<Admission, 'applicantName' | 'dob' | 'gender' | 'classId' | 'guardianName' | 'guardianRelation' | 'guardianPhone' | 'guardianEmail' | 'note'>) => run(async () => {
    const ctx = await authorize(token, ['admin']);
    const { db, user, school } = ctx;
    check({
      applicantName: need(d.applicantName, 'the applicant’s full name'),
      dob: isValidDate(d.dob) && d.dob < todayISO() ? false : 'Enter a date of birth in the past.',
      classId: getIndex(ctx).classById(d.classId) ? false : 'Choose the class applied for.',
      guardianName: need(d.guardianName, 'a parent or guardian’s name'),
      guardianPhone: phoneRule(d.guardianPhone, true),
      guardianEmail: emailRule(d.guardianEmail),
    });
    const a: Admission = { id: nid(db, 'adm'), schoolId: school.id, applicantName: str(d.applicantName), dob: d.dob, gender: d.gender || 'X', classId: d.classId, guardianName: str(d.guardianName), guardianRelation: str(d.guardianRelation) || 'Guardian', guardianPhone: str(d.guardianPhone), guardianEmail: str(d.guardianEmail), status: 'applied', appliedOn: todayISO(), note: str(d.note) };
    db.admissions.push(a);
    log(db, user, 'school', school.id, 'Recorded admission application', a.applicantName);
    return a;
  }),

  setAdmissionStatus: (token: string | null, id: ID, status: 'applied' | 'accepted' | 'rejected', note?: string) => run(async () => {
    const ctx = await authorize(token, ['admin']);
    const { db, user, school } = ctx;
    const a = getIndex(ctx).admissionById(id);
    if (!a) throw notFound('Application');
    if (a.status === 'enrolled') throw new ApiError('invalid', 'This applicant is already enrolled.');
    a.status = status;
    const cleanNote = str(note);
    if (cleanNote) a.note = cleanNote;
    log(db, user, 'school', school.id, `Marked application as ${status}`, `${a.applicantName}${cleanNote ? ` (${cleanNote})` : ''}`);
  }),

  enrollAdmission: (token: string | null, id: ID) => run(async () => {
    const ctx = await authorize(token, ['admin']);
    const a = getIndex(ctx).admissionById(id);
    if (!a) throw notFound('Application');
    if (a.status !== 'accepted') throw new ApiError('invalid', 'Accept the application before enrolling the student.');
    const st = await createStudent(ctx, { name: a.applicantName, dob: a.dob, gender: a.gender, classId: a.classId, address: '', guardianName: a.guardianName, guardianRelation: a.guardianRelation, guardianPhone: a.guardianPhone, guardianEmail: a.guardianEmail });
    a.status = 'enrolled'; a.studentId = st.id;
    return st;
  }),

  // ── Accounts and permissions ──
  listUsers: (token: string | null) => read(async () => {
    const ctx = await authorize(token, ['admin']);
    const idx = getIndex(ctx);
    const order = ['admin', 'teacher', 'parent', 'student'];
    return idx.users.map((u) => {
      const st = idx.studentById(u.studentId);
      const g = idx.guardianById(u.guardianId);
      const linked = u.role === 'student' ? label(idx.classById(st?.classId))
        : u.role === 'parent' ? (g?.studentIds.map((sid) => idx.studentById(sid)?.name).filter(Boolean).join(', ') || 'No linked children')
        : u.role === 'teacher' ? `${new Set(idx.teachingForTeacher(u.teacherId ?? '').map((t) => t.classId)).size} assigned classes` : 'Whole school';
      return { ...publicUser(u), linked, extraClassIds: (u.extraClassIds ?? []).filter((id) => !!idx.classById(id)) };
    }).sort((a, b) => order.indexOf(a.role) - order.indexOf(b.role) || a.name.localeCompare(b.name));
  }),

  setUserActive: (token: string | null, id: ID, active: boolean) => run(async () => {
    const ctx = await authorize(token, ['admin']);
    const { db, user, school } = ctx;
    const u = getIndex(ctx).userById(id);
    if (!u) throw notFound('Account');
    if (u.id === user.id) throw new ApiError('invalid', 'You cannot deactivate your own account.');
    if (active && u.suspendedReason) {
      throw new ApiError('forbidden', `This account was suspended by the platform administrator (${u.suspendedReason}). Only the platform owner can resume it.`);
    }
    u.active = active;
    if (!active) closeUserSessions(db, id);
    await firebaseHooks.setDisabled(u, !active);
    log(db, user, 'school', school.id, active ? 'Reactivated account' : 'Deactivated account', `${u.name} (${u.role})`);
  }),

  setExtraAccess: (token: string | null, userId: ID, classIds: ID[]) => run(async () => {
    const ctx = await authorize(token, ['admin']);
    const { db, user, school } = ctx;
    const idx = getIndex(ctx);
    const u = idx.userById(userId);
    if (!u || u.role !== 'teacher') throw notFound('Teacher account');
    const valid = classIds.filter((id) => !!idx.classById(id));
    u.extraClassIds = valid;
    log(db, user, 'school', school.id, 'Changed additional class access', `${u.name}: ${valid.map((id) => label(idx.classById(id))).join(', ') || 'none'}`);
  }),

  passwordResetTargets: (token: string | null) => read(async () => {
    const ctx = await authorize(token, ['admin', 'teacher']);
    const { user, school } = ctx;
    if (!canResetPasswords(user, school)) {
      throw new ApiError('forbidden', 'Only the school office or the calendar and timetable faculty can reset passwords.');
    }
    const idx = getIndex(ctx);
    return idx.users
      .filter((u) => u.active && u.id !== user.id && (u.role === 'teacher' || u.role === 'student'))
      .map((u) => ({
        id: u.id, name: u.name, role: u.role, loginId: u.loginId, email: u.email,
        classLabel: u.role === 'student'
          ? label(idx.classById(idx.studentById(u.studentId)?.classId))
          : '',
      }))
      .sort((a, b) => a.role.localeCompare(b.role) || a.name.localeCompare(b.name));
  }),

  resetUserPassword: (token: string | null, userId: ID) => run(async () => {
    const ctx = await authorize(token, ['admin', 'teacher']);
    const { db, user, school } = ctx;
    if (!canResetPasswords(user, school)) {
      throw new ApiError('forbidden', 'Only the school office or the calendar and timetable faculty can reset passwords.');
    }
    const target = getIndex(ctx).userById(userId);
    if (!target) throw notFound('Account');
    if (target.id === user.id) throw new ApiError('invalid', 'Use Change password for your own account.');
    if (target.role !== 'teacher' && target.role !== 'student') {
      throw new ApiError('forbidden', 'Only the passwords of teachers and students are reset here. Other accounts use their own portal.');
    }
    if (!target.active) throw new ApiError('invalid', 'This account is deactivated. Reactivate it before resetting the password.');
    await issueInitialPassword(db, target);
    await firebaseHooks.resetPassword(target, INITIAL_PASSWORD);
    log(db, user, 'school', school.id, 'Reset a forgotten password', `${target.name} (${target.loginId})`);
    return { id: target.id, name: target.name, loginId: target.loginId, temporaryPassword: INITIAL_PASSWORD };
  }),

  // ── School profile, settings, calendar, audit ──
  updateSchoolProfile: (token: string | null, d: { name: string; address: string; city: string; phone: string; email: string; principal: string; logo?: string }) => run(async () => {
    const { db, user, school } = await authorize(token, ['admin']);
    check({ name: need(d.name, 'the school name'), city: need(d.city, 'the city'), email: emailRule(d.email, true), logo: schoolLogoProblem(d.logo), principal: need(d.principal, 'the principal’s name') });
    Object.assign(school, { name: str(d.name), address: str(d.address), city: str(d.city), phone: str(d.phone), email: str(d.email), principal: str(d.principal) });
    applySchoolLogo(school, d.logo);
    log(db, user, 'school', school.id, 'Updated school profile', school.name);
  }),

  updateSettings: (token: string | null, d: SchoolSettings) => run(async () => {
    const { db, user, school } = await authorize(token, ['admin']);
    const bands = d.grading.map((b) => ({ grade: str(b.grade), min: Number(b.min) }));
    check({
      passPercent: d.passPercent >= 0 && d.passPercent <= 100 ? false : 'Enter a pass mark between 0 and 100.',
      grading: bands.length === 0 || bands.some((b) => !b.grade || !(b.min >= 0 && b.min <= 100)) ? 'Each grade needs a name and a minimum percentage between 0 and 100.' : !bands.some((b) => b.min === 0) ? 'Include a lowest grade that starts at 0%.' : false,
      periods: d.periods.length === 0 || d.periods.some((p) => !/^\d\d:\d\d$/.test(p.start) || !/^\d\d:\d\d$/.test(p.end) || p.end <= p.start) ? 'Each period needs a start time and a later end time.' : false,
      workingDays: d.workingDays.length ? false : 'Choose at least one working day.',
    });
    school.settings = { locale: d.locale, currency: d.currency, studentsCanSeeFees: !!d.studentsCanSeeFees, passPercent: Number(d.passPercent), grading: bands.sort((a, b) => b.min - a.min), periods: d.periods.map((p, i) => ({ n: i + 1, start: p.start, end: p.end })), workingDays: [...d.workingDays].sort() };
    log(db, user, 'school', school.id, 'Updated school settings', 'Academic and display settings');
  }),

  setCalendarEditor: (token: string | null, calendar: CalendarKind, teacherId: ID | '') => run(async () => {
    const ctx = await authorize(token, ['admin']);
    const { db, user, school } = ctx;
    if (calendar !== 'teacher' && calendar !== 'student') throw new ApiError('invalid', 'Choose the teacher or student calendar.');
    const t = teacherId ? getIndex(ctx).teacherById(teacherId) : undefined;
    if (teacherId && (!t || t.status !== 'active')) throw notFound('Teacher');
    school.calendarEditors[calendar] = t?.id ?? null;
    log(db, user, 'school', school.id, t ? 'Assigned calendar editor' : 'Removed calendar editor',
      `${calendar === 'teacher' ? 'Teacher' : 'Student'} calendar: ${t ? t.name : 'no editor'}`);
    return { calendar, teacherId: t?.id ?? null };
  }),

  saveEvent: (token: string | null, d: Pick<CalendarEvent, 'title' | 'date' | 'type' | 'calendar'> & { details?: string }, id?: ID) => run(async () => {
    const ctx = await authorize(token, ['teacher']);
    const { db, user, school } = ctx;
    check({ title: need(d.title, 'a title'), date: isValidDate(d.date) ? false : 'Enter the date.' });
    if (d.calendar !== 'teacher' && d.calendar !== 'student') throw new ApiError('invalid', 'Choose a calendar.');
    if (!editsCalendar(user, school, d.calendar)) {
      throw new ApiError('forbidden', `Only the teacher assigned to the ${d.calendar === 'teacher' ? 'teacher' : 'student'} calendar can change it.`);
    }
    if (id) {
      const e = getIndex(ctx).eventById(id);
      if (!e) throw notFound('Calendar entry');
      if (!editsCalendar(user, school, e.calendar)) throw new ApiError('forbidden', 'Only the teacher assigned to this calendar can change it.');
      Object.assign(e, { title: str(d.title), date: d.date, type: d.type || 'event', calendar: d.calendar, details: str(d.details), createdBy: user.name });
      log(db, user, 'school', school.id, 'Updated calendar entry', `${e.title} (${e.date})`);
      return e;
    }
    const e: CalendarEvent = {
      id: nid(db, 'evt'), schoolId: school.id, title: str(d.title), date: d.date,
      type: d.type || 'event', calendar: d.calendar, details: str(d.details), createdBy: user.name,
    };
    db.events.push(e);
    log(db, user, 'school', school.id, 'Added calendar entry', `${e.title} (${e.date})`);
    return e;
  }),

  deleteEvent: (token: string | null, id: ID) => run(async () => {
    const ctx = await authorize(token, ['teacher']);
    const { db, user, school } = ctx;
    const e = getIndex(ctx).eventById(id);
    if (!e) throw notFound('Calendar entry');
    if (!editsCalendar(user, school, e.calendar)) throw new ApiError('forbidden', 'Only the teacher assigned to this calendar can remove entries.');
    db.events = db.events.filter((x) => x.id !== id);
    log(db, user, 'school', school.id, 'Removed calendar entry', e.title);
  }),

  schoolAudit: (token: string | null) => read(async () => {
    const ctx = await authorize(token, ['admin']);
    return getIndex(ctx).schoolAudit.map((a) => ({ ...a, actorName: a.actor }));
  }),
};
