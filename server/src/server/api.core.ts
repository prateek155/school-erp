/** Sign-in, Firebase Auth/FCM bridges, platform-owner controls and core school records. */
import { MODULES } from '../domain/modules';
import { INITIAL_PASSWORD, loginIdFor, loginIdForNumber, PASSWORD_CHANGE_COOLDOWN_HOURS, passwordProblem, portalInfo, portalOfRole, schoolDomain } from '../domain/accounts';
import type { Admission, CalendarEvent, CalendarKind, Database, FcmTokenRecord, ID, ModuleKey, PlatformBroadcast, Portal, Role, School, SchoolSettings, Student, Subscription, Support, Teacher, User } from '../domain/types';
import { addDays, isValidDate, nowISO, todayISO, weekday } from '../lib/dates';
import { ANY, ApiError, assertStudent, authenticate, authorize, authorizePlatform, canResetPasswords, classActiveSubjects, type Ctx, editsCalendar, editsTimetable, hasClassTeacherAccess, hasModule, notFound, scopeClassIds, scopeStudentIds, STAFF, teacherAllowedSubjectsInClass, visibleCalendars } from './authz';
import { getDb } from './db';
import { firebaseHooks } from './hooks';
import { hashPassword, verifyPassword } from './passwords';
import { cancelActiveSchoolFaceJobs } from './api.staff';
import { closeSession, closeUserSessions, openSession } from './sessions';
import { defaultSettings } from './seed';
import { check, countMarks, emailRule, inSchool, invoiceView, label, log, need, nid, read, run, str } from './util';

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
  const target = str(email).toLowerCase();
  if (!target) return false;
  return db.users.some((u) => u.id !== excludeUserId && u.email.trim().toLowerCase() === target);
}

function broadcastVisibleTo(b: PlatformBroadcast, user: User): boolean {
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

function createAccount(db: Database, schoolId: ID | null, role: Role, fields: AccountFields, loginId?: string): User {
  const id = nid(db, 'usr');
  const user: User = {
    ...fields, id, schoolId, role, active: fields.active ?? true,
    loginId: loginId ?? loginIdFor(id, role),
    passwordHash: hashPassword(INITIAL_PASSWORD),
    mustChangePassword: true,
  };
  db.users.push(user);
  return user;
}

function signOutUser(db: Database, userId: ID, keep?: string | null) {
  closeUserSessions(db, userId, keep);
}

function applyPassword(db: Database, user: User, next: string, keepToken?: string | null) {
  user.passwordHash = hashPassword(next);
  user.passwordChangedAt = nowISO();
  user.mustChangePassword = false;
  signOutUser(db, user.id, keepToken);
}

function issueInitialPassword(db: Database, user: User) {
  user.passwordHash = hashPassword(INITIAL_PASSWORD);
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
  const school = user.schoolId ? db.schools.find((s) => s.id === user.schoolId) : undefined;
  if (!school) {
    return { where: 'the platform owner workspace', contactName: 'the platform owner team', contactRole: 'platform support', contactEmail: db.support.email };
  }
  if (user.role === 'admin') {
    return { where: 'the platform owner workspace', contactName: 'the platform owner team', contactRole: 'platform support', contactEmail: db.support.email };
  }
  if (user.role === 'teacher' || user.role === 'student') {
    const editor = db.teachers.find((t) => t.id === school.calendarEditors?.teacher);
    const editorUser = editor && db.users.find((u) => u.teacherId === editor.id && u.active);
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
  return db.users.some((u) => u.id !== excludeUserId && u.loginId.toLowerCase() === next);
}

function studentRules(ctx: Ctx, d: StudentInput, id?: ID) {
  const { db, school } = ctx;
  const admissionNo = str(d.admissionNo);
  const accountId = id ? db.users.find((u) => u.studentId === id)?.id : undefined;
  return {
    name: need(d.name, 'the student’s full name'),
    dob: !isValidDate(d.dob) ? 'Enter the date of birth.' : d.dob >= todayISO() ? 'Date of birth must be in the past.' : false,
    classId: db.classes.some((c) => c.id === d.classId && c.schoolId === school.id) ? false : 'Choose a class.',
    email: emailRule(d.email) || (str(d.email) && emailTakenGlobally(db, str(d.email), accountId) ? 'Another account already uses this email address.' : false),
    admissionNo: admissionNo && /[@\s]/.test(admissionNo)
      ? 'The admission number cannot contain spaces or @.'
      : admissionNo && inSchool(db.students, school).some((s) => s.admissionNo === admissionNo && s.id !== id) ? 'Another student already has this admission number.'
        : loginIdTaken(ctx, admissionNo, accountId) ? 'Another account already uses this admission number as its sign-in ID.' : false,
  };
}

function nextAdmissionNo(ctx: Ctx): string {
  const { db, school } = ctx;
  const year = todayISO().slice(0, 4);
  const used = new Set(inSchool(db.students, school).map((s) => s.admissionNo));
  let n = inSchool(db.students, school).length + 1;
  let candidate = '';
  do {
    candidate = `${school.code}/${year}/${String(n).padStart(3, '0')}`;
    n++;
  } while (used.has(candidate) || loginIdTaken(ctx, candidate));
  return candidate;
}

async function createStudent(ctx: Ctx, d: StudentInput): Promise<Student> {
  const { db, school, user } = ctx;
  const inClass = db.students.filter((s) => s.classId === d.classId);
  const studentEmail = str(d.email).toLowerCase();
  const st: Student = {
    id: nid(db, 'stu'), schoolId: school.id, name: str(d.name), dob: d.dob, gender: d.gender || 'X', classId: d.classId,
    admissionNo: str(d.admissionNo) || nextAdmissionNo(ctx),
    rollNo: Math.max(0, ...inClass.map((s) => s.rollNo)) + 1, status: 'enrolled', address: str(d.address), joinedOn: todayISO(),
    email: studentEmail,
  };
  db.students.push(st);
  const studentUser = createAccount(db, school.id, 'student', {
    name: st.name,
    email: studentEmail,
    studentId: st.id,
  }, loginIdForNumber(st.admissionNo, schoolDomain(school)));
  await firebaseHooks.syncUser(studentUser, INITIAL_PASSWORD);

  if (str(d.guardianName)) {
    const gPhone = str(d.guardianPhone);
    const gEmail = str(d.guardianEmail).toLowerCase();
    // Reuse an existing guardian in the same school if email or phone matches (siblings share a parent account).
    const existingGuardian = inSchool(db.guardians, school).find((g) =>
      (gEmail && g.email.toLowerCase() === gEmail) || (gPhone && g.phone === gPhone),
    );
    if (existingGuardian) {
      if (!existingGuardian.studentIds.includes(st.id)) existingGuardian.studentIds.push(st.id);
    } else {
      const g = {
        id: nid(db, 'grd'),
        schoolId: school.id,
        name: str(d.guardianName),
        relation: str(d.guardianRelation) || 'Guardian',
        phone: gPhone,
        email: str(d.guardianEmail) || `${slug(str(d.guardianName))}.${db.seq}@${schoolDomain(school)}`,
        studentIds: [st.id],
      };
      db.guardians.push(g);
      const parentUser = createAccount(db, school.id, 'parent', { name: g.name, email: g.email, guardianId: g.id });
      await firebaseHooks.syncUser(parentUser, INITIAL_PASSWORD);
    }
  }
  log(db, user, 'school', school.id, 'Enrolled student', `${st.name} (${st.admissionNo})`);
  return st;
}

type TeacherValues = { name: string; email: string; phone: string; employeeNo: string; joinedOn: string; status: 'active' | 'left' };

async function addTeacher(ctx: Ctx, vals: TeacherValues): Promise<Teacher> {
  const { db, school } = ctx;
  const t: Teacher = { id: nid(db, 'tch'), schoolId: school.id, ...vals };
  db.teachers.push(t);
  const teacherUser = createAccount(db, school.id, 'teacher', {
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
  return inSchool(ctx.db.classes, ctx.school).find((c) => norm(label(c)) === want || norm(`${c.grade}${c.section}`) === want) ?? null;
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
   * Firebase Auth email for a given portal, without disclosing whether inactive accounts exist.
   */
  resolveSignInEmail: (identifier: string, portal: Portal) => read(() => {
    const db = getDb();
    const q = str(identifier).trim().toLowerCase();
    if (!q) throw new ApiError('invalid', 'Enter your User ID or email address.');
    const user = db.users.find((u) => u.loginId.trim().toLowerCase() === q || (u.email.trim() !== '' && u.email.trim().toLowerCase() === q));
    if (!user) {
      throw new ApiError('unauthenticated', 'No active account matches that User ID or email.');
    }
    throwIfSuspended(user);
    if (!user.active) {
      throw new ApiError('unauthenticated', 'No active account matches that User ID or email.');
    }
    if (portalOfRole(user.role) !== portal) {
      const info = portalInfo(portalOfRole(user.role));
      throw new ApiError('forbidden', `That account opens the ${info.label.toLowerCase()}. Use the dedicated ${info.short} portal URL.`);
    }
    const school = db.schools.find((s) => s.id === user.schoolId);
    if (school?.status === 'suspended') {
      throw new ApiError('suspended', `${school.name} is suspended, so its accounts cannot sign in. Contact ${db.support.email}.`);
    }
    return { email: user.email, hasEmail: user.email.trim().length > 0, loginId: user.loginId, name: user.name };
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
    const school = db.schools.find((s) => s.id === user.schoolId) ?? null;
    if (school?.status === 'suspended') {
      throw new ApiError('suspended', `${school.name} is suspended, so its accounts cannot sign in. Contact ${db.support.email}.`);
    }
    return { user: publicUser(user), school, support: db.support };
  }),

  signIn: (loginId: string, password: string, portal: Portal) => run(() => {
    const db = getDb();
    const id = str(loginId).trim().toLowerCase();
    const mismatch = () => new ApiError('unauthenticated', 'That ID and password do not match an account.');
    const user = db.users.find((u) => u.loginId.trim().toLowerCase() === id || u.email.trim().toLowerCase() === id);
    if (!user) throw mismatch();
    throwIfSuspended(user);
    if (!user.active || !verifyPassword(password, user.passwordHash)) throw mismatch();
    if (portalOfRole(user.role) !== portal) {
      const info = portalInfo(portalOfRole(user.role));
      throw new ApiError('forbidden', `That ID opens the ${info.label.toLowerCase()}. Choose it on the sign-in page.`);
    }
    const school = db.schools.find((s) => s.id === user.schoolId);
    if (school?.status === 'suspended') throw new ApiError('suspended', `${school.name} is suspended, so its accounts cannot sign in. Contact ${db.support.email}.`);
    const token = openSession(db, user.id);
    return { token };
  }),

  passwordHelp: (loginId: string) => read(() => {
    const db = getDb();
    const q = str(loginId).trim().toLowerCase();
    const user = db.users.find((u) => u.loginId.trim().toLowerCase() === q || u.email.trim().toLowerCase() === q);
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
    const { db, user, school } = await authorize(token, ['student']);
    const nextEmail = str(email).toLowerCase();
    const prevEmail = str(user.email);
    const pw = str(currentPassword);
    check({
      email: emailRule(nextEmail, true)
        || (emailTakenGlobally(db, nextEmail, user.id) ? 'Another account already uses this email address.' : false),
      ...(pw && !verifyPassword(pw, user.passwordHash) ? { currentPassword: 'That is not your current password.' } : {}),
    });
    user.email = nextEmail;
    const st = db.students.find((s) => s.id === user.studentId && s.schoolId === school.id);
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
    if (!verifyPassword(current, user.passwordHash)) {
      throw new ApiError('invalid', 'That is not your current password.', { current: 'This is not your current password.' });
    }
    const staffManaged = user.role === 'teacher' || user.role === 'student';
    const onceOnly = staffManaged || user.role === 'admin';
    const lastChanged = user.passwordChangedAt ? new Date(user.passwordChangedAt).getTime() : 0;
    if (onceOnly && !user.mustChangePassword && lastChanged) {
      const who = user.role === 'admin'
        ? 'the platform owner'
        : 'the school office, or the appointed calendar and timetable faculty,';
      throw new ApiError('invalid', `You have already set your own password. Ask ${who} to reset it.`);
    }
    const cooldownMs = PASSWORD_CHANGE_COOLDOWN_HOURS * 60 * 60 * 1000;
    if (!onceOnly && !user.mustChangePassword && lastChanged && Date.now() < lastChanged + cooldownMs) {
      const after = new Date(lastChanged + cooldownMs).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });
      throw new ApiError('invalid', `You can change your password once every ${PASSWORD_CHANGE_COOLDOWN_HOURS} hours. Try again after ${after}.`);
    }
    const problem = passwordProblem(next);
    if (problem) throw new ApiError('invalid', problem, { next: problem });
    if (verifyPassword(next, user.passwordHash)) {
      throw new ApiError('invalid', 'Choose a password you have not used here.', { next: 'This is your current password. Choose a different one.' });
    }
    applyPassword(db, user, next, token);
    await firebaseHooks.resetPassword(user, next);
    log(db, user, user.schoolId ? 'school' : 'platform', user.schoolId, 'Changed password', `${user.name} (${user.loginId})`);
    return { ok: true };
  }),

  logout: (token: string | null) => run(() => { closeSession(getDb(), token); }),

  me: (token: string | null) => read(async () => {
    const db = getDb();
    const user = await authenticate(token);
    const s = db.schools.find((x) => x.id === user.schoolId) ?? null;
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
    return db.schools.map((s) => ({
      ...s,
      students: db.students.filter((x) => x.schoolId === s.id && x.status === 'enrolled').length,
      staff: db.users.filter((x) => x.schoolId === s.id && (x.role === 'admin' || x.role === 'teacher') && x.active).length,
    }));
  }),

  platformSchool: (token: string | null, id: ID) => read(async () => {
    const { db } = await authorizePlatform(token);
    const s = db.schools.find((x) => x.id === id);
    if (!s) throw notFound('School');
    return {
      school: s,
      counts: {
        students: db.students.filter((x) => x.schoolId === id && x.status === 'enrolled').length,
        teachers: db.teachers.filter((x) => x.schoolId === id && x.status === 'active').length,
        accounts: db.users.filter((x) => x.schoolId === id && x.active).length,
      },
      admins: db.users.filter((x) => x.schoolId === id && x.role === 'admin').map((u) => ({ id: u.id, name: u.name, email: u.email, loginId: u.loginId, active: u.active })),
      audit: db.audit.filter((a) => a.scope === 'platform' && a.schoolId === id).sort((a, b) => b.at.localeCompare(a.at)),
    };
  }),

  platformCreateAdmin: (token: string | null, schoolId: ID, d: { name: string; email: string }) => run(async () => {
    const { db, user } = await authorizePlatform(token);
    const school = db.schools.find((s) => s.id === schoolId);
    if (!school) throw notFound('School');
    check({
      name: need(d.name, 'the administrator’s name'),
      email: emailRule(d.email, true) || (emailTakenGlobally(db, d.email) ? 'Another account already uses this email address.' : false),
    });
    const u = createAccount(db, school.id, 'admin', { name: str(d.name), email: str(d.email) });
    await firebaseHooks.syncUser(u, INITIAL_PASSWORD);
    log(db, user, 'platform', school.id, 'Imported an administrator', `${u.name} (${u.loginId})`);
    log(db, user, 'school', school.id, 'Administrator added by platform owner', `${u.name} (${u.loginId})`);
    return { id: u.id, name: u.name, email: u.email, loginId: u.loginId, temporaryPassword: INITIAL_PASSWORD };
  }),

  platformResetAdminPassword: (token: string | null, userId: ID) => run(async () => {
    const { db, user } = await authorizePlatform(token);
    const target = db.users.find((u) => u.id === userId && u.role === 'admin' && !!u.schoolId);
    if (!target || !target.schoolId) throw notFound('Administrator account');
    if (!target.active) throw new ApiError('invalid', 'This account is deactivated. Reactivate it before resetting the password.');
    issueInitialPassword(db, target);
    await firebaseHooks.resetPassword(target, INITIAL_PASSWORD);
    log(db, user, 'platform', target.schoolId, 'Reset an administrator password', `${target.name} (${target.loginId})`);
    log(db, user, 'school', target.schoolId, 'Administrator password reset by platform owner', `${target.name} (${target.loginId})`);
    return { id: target.id, name: target.name, loginId: target.loginId, temporaryPassword: INITIAL_PASSWORD };
  }),

  createSchool: (token: string | null, d: { name: string; code: string; city: string; email: string; adminName: string; adminEmail: string; plan: string; status: Subscription['status']; renewsOn: string }) => run(async () => {
    const { db, user } = await authorizePlatform(token);
    const code = str(d.code).toUpperCase();
    const domain = (str(d.email).split('@')[1] ?? '').trim().toLowerCase();
    check({
      name: need(d.name, 'the school name'),
      code: !/^[A-Z0-9]{2,6}$/.test(code) ? 'Use 2 to 6 letters or digits, such as GPS.' : db.schools.some((s) => s.code === code) ? 'Another school already uses this code.' : false,
      city: need(d.city, 'the city'),
      email: emailRule(d.email, true)
        || (!domain ? 'Enter the school’s office email so its sign-in domain can be set.' : db.schools.some((s) => schoolDomain(s) === domain) ? 'Another school already uses this email domain. Use the school’s own domain.' : false),
      adminName: need(d.adminName, 'the first administrator’s name'),
      adminEmail: emailRule(d.adminEmail, true),
      plan: need(d.plan, 'a plan name'),
      renewsOn: isValidDate(d.renewsOn) ? false : 'Enter the renewal date.',
    });
    const school: School = {
      id: nid(db, 'sch'), name: str(d.name), code, city: str(d.city), address: '', phone: '', email: str(d.email), domain, principal: str(d.adminName),
      status: 'active', modules: ['core', 'attendance', 'timetable', 'exams', 'fees', 'homework', 'communication'],
      subscription: { plan: str(d.plan), status: d.status || 'trial', renewsOn: d.renewsOn, billingContact: str(d.email), notes: '' },
      settings: defaultSettings(), calendarEditors: { teacher: null, student: null }, createdAt: todayISO(),
    };
    db.schools.push(school);
    const y = Number(todayISO().slice(0, 4)) - (Number(todayISO().slice(5, 7)) < 4 ? 1 : 0);
    db.years.push({ id: nid(db, 'yr'), schoolId: school.id, name: `${y}–${String(y + 1).slice(2)}`, start: `${y}-04-01`, end: `${y + 1}-03-31`, current: true });
    const adminUser = createAccount(db, school.id, 'admin', { name: str(d.adminName), email: str(d.adminEmail) });
    await firebaseHooks.syncUser(adminUser, INITIAL_PASSWORD);
    log(db, user, 'platform', school.id, 'Created school workspace', school.name);
    return { ...school, adminLoginId: adminUser.loginId, adminEmail: adminUser.email, temporaryPassword: INITIAL_PASSWORD };
  }),

  updateSchoolByPlatform: (token: string | null, id: ID, d: { name: string; city: string; email: string; phone: string }) => run(async () => {
    const { db, user } = await authorizePlatform(token);
    const s = db.schools.find((x) => x.id === id);
    if (!s) throw notFound('School');
    check({ name: need(d.name, 'the school name'), city: need(d.city, 'the city'), email: emailRule(d.email, true) });
    Object.assign(s, { name: str(d.name), city: str(d.city), email: str(d.email), phone: str(d.phone) });
    log(db, user, 'platform', id, 'Updated school details', s.name);
  }),

  setSchoolStatus: (token: string | null, id: ID, status: School['status']) => run(async () => {
    const { db, user } = await authorizePlatform(token);
    const s = db.schools.find((x) => x.id === id);
    if (!s) throw notFound('School');
    s.status = status;
    log(db, user, 'platform', id, status === 'suspended' ? 'Suspended school workspace' : 'Reactivated school workspace', s.name);
  }),

  updateSubscription: (token: string | null, id: ID, d: Subscription) => run(async () => {
    const { db, user } = await authorizePlatform(token);
    const s = db.schools.find((x) => x.id === id);
    if (!s) throw notFound('School');
    check({ plan: need(d.plan, 'a plan name'), renewsOn: isValidDate(d.renewsOn) ? false : 'Enter the renewal date.', billingContact: emailRule(d.billingContact) });
    const before = `${s.subscription.plan}, ${s.subscription.status}`;
    s.subscription = { plan: str(d.plan), status: d.status, renewsOn: d.renewsOn, billingContact: str(d.billingContact), notes: str(d.notes) };
    log(db, user, 'platform', id, 'Changed subscription', `${s.name}: ${before} → ${s.subscription.plan}, ${s.subscription.status}; renews ${d.renewsOn}`);
    log(db, user, 'school', id, 'Subscription updated by platform owner', `${s.subscription.plan}, ${s.subscription.status}`);
  }),

  setSchoolModule: (token: string | null, id: ID, key: ModuleKey, enabled: boolean) => run(async () => {
    const { db, user } = await authorizePlatform(token);
    const s = db.schools.find((x) => x.id === id);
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
    const scopeFilter = filters?.scope ?? 'all';
    const schoolFilter = str(filters?.schoolId);
    const q = str(filters?.query).toLowerCase();
    return db.audit
      .filter((a) => scopeFilter === 'all' || a.scope === scopeFilter)
      .filter((a) => !schoolFilter || a.schoolId === schoolFilter)
      .map((a) => {
        const s = a.schoolId ? db.schools.find((x) => x.id === a.schoolId) : undefined;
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
    const activeSchools = db.schools.filter((s) => s.status === 'active').length;
    const suspendedSchools = db.schools.filter((s) => s.status === 'suspended').length;
    const byRole = {
      platform: db.users.filter((u) => u.role === 'platform').length,
      admin: db.users.filter((u) => u.role === 'admin').length,
      teacher: db.users.filter((u) => u.role === 'teacher').length,
      student: db.users.filter((u) => u.role === 'student').length,
      parent: db.users.filter((u) => u.role === 'parent').length,
    };
    const suspendedUsers = db.users.filter((u) => !u.active && !!u.suspendedReason).length;
    const fcmDevices = db.fcmTokens.length;
    const enrolledStudents = db.students.filter((s) => s.status === 'enrolled').length;
    const activeTeachers = db.teachers.filter((t) => t.status === 'active').length;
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
      .sort((a, b) => b.at.localeCompare(a.at))
      .slice(0, 12)
      .map((a) => ({
        ...a,
        actorName: a.actor,
        schoolName: a.schoolId ? (db.schools.find((s) => s.id === a.schoolId)?.name ?? 'School') : 'Platform',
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
    const schoolMap = new Map(db.schools.map((s) => [s.id, s]));
    const order = ['platform', 'admin', 'teacher', 'parent', 'student'];
    return db.users
      .map((u) => {
        const s = u.schoolId ? schoolMap.get(u.schoolId) : undefined;
        let linked = 'Platform Owner';
        if (u.role === 'admin') linked = s ? `${s.name} Office` : 'School Office';
        else if (u.role === 'teacher') {
          const t = db.teachers.find((x) => x.id === u.teacherId);
          linked = t ? `Emp ${t.employeeNo}` : 'Teacher';
        } else if (u.role === 'student') {
          const st = db.students.find((x) => x.id === u.studentId);
          const cls = st ? db.classes.find((c) => c.id === st.classId) : undefined;
          linked = st ? `${st.admissionNo}${cls ? ` · ${label(cls)}` : ''}` : 'Student';
        } else if (u.role === 'parent') {
          const g = db.guardians.find((x) => x.id === u.guardianId);
          linked = g ? `${g.studentIds.length} linked student(s)` : 'Guardian';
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
    const target = db.users.find((u) => u.id === userId);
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
    const { db, user, school } = ctx;
    const clsIds = scopeClassIds(ctx);
    const classView = (c: Ctx['db']['classes'][number]) => ({ ...c, label: label(c), classTeacher: db.teachers.find((t) => t.id === c.classTeacherId)?.name ?? '', students: db.students.filter((s) => s.classId === c.id && s.status === 'enrolled').length });
    const byLabel = (a: { label: string }, b: { label: string }) => a.label.localeCompare(b.label, undefined, { numeric: true });
    const classes = inSchool(db.classes, school).filter((c) => clsIds.has(c.id)).map(classView).sort(byLabel);
    const timetableIds = editsTimetable(user, school) ? new Set(inSchool(db.classes, school).map((c) => c.id)) : clsIds;
    const timetableClasses = inSchool(db.classes, school).filter((c) => timetableIds.has(c.id)).map(classView).sort(byLabel);
    const kids = scopeStudentIds(ctx);
    const visibleTeacherIds = user.role === 'student' || user.role === 'parent'
      ? new Set([
          ...inSchool(db.teaching, school).filter((t) => clsIds.has(t.classId)).map((t) => t.teacherId),
          ...classes.map((c) => c.classTeacherId).filter((id): id is string => !!id),
        ])
      : null;
    return {
      classes,
      subjects: inSchool(db.subjects, school),
      teachers: inSchool(db.teachers, school)
        .filter((t) => t.status === 'active' && (!visibleTeacherIds || visibleTeacherIds.has(t.id)))
        .map((t) => ({ id: t.id, name: t.name })),
      teaching: inSchool(db.teaching, school).filter((t) => clsIds.has(t.classId)),
      timetableClasses,
      timetableTeaching: inSchool(db.teaching, school).filter((t) => timetableIds.has(t.classId)),
      years: inSchool(db.years, school),
      myTeacherId: user.teacherId ?? null,
      myAttendanceSubjects: user.role === 'teacher'
        ? classes.map((c) => ({
            classId: c.id,
            classLabel: c.label,
            isClassTeacher: hasClassTeacherAccess(ctx, c.id),
            subjects: teacherAllowedSubjectsInClass(ctx, c.id).map((s) => ({ id: s.id, name: s.name, code: s.code })),
          }))
        : user.role === 'admin'
          ? classes.map((c) => ({
              classId: c.id,
              classLabel: c.label,
              isClassTeacher: true,
              subjects: (() => {
                const active = classActiveSubjects(ctx, c.id);
                const list = active.length ? active : inSchool(db.subjects, school).sort((a, b) => a.name.localeCompare(b.name));
                return list.map((s) => ({ id: s.id, name: s.name, code: s.code }));
              })(),
            }))
          : [],
      children: user.role === 'student' || user.role === 'parent'
        ? inSchool(db.students, school).filter((s) => kids.has(s.id)).map((s) => ({ id: s.id, name: s.name, classId: s.classId, classLabel: label(db.classes.find((c) => c.id === s.classId)), rollNo: s.rollNo, admissionNo: s.admissionNo }))
        : [],
    };
  }),

  listEvents: (token: string | null, calendar?: CalendarKind) => read(async () => {
    const { db, user, school } = await authorize(token, ANY);
    const visible = visibleCalendars(user, school);
    return inSchool(db.events, school)
      .filter((e) => visible.has(e.calendar) && (!calendar || e.calendar === calendar))
      .filter((e) => e.type !== 'exam' || hasModule(school, 'exams'))
      .sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title));
  }),

  // ── Admin dashboard ──
  adminDashboard: (token: string | null) => read(async () => {
    const { db, user, school } = await authorize(token, ['admin']);
    const today = todayISO();
    const classes = inSchool(db.classes, school);
    const recs = db.attendance.filter((a) => a.schoolId === school.id && a.date === today);
    const totals = recs.reduce((acc, r) => { const c = countMarks(r.entries); acc.present += c.present + c.late; acc.absent += c.absent; acc.leave += c.leave; acc.total += c.total; return acc; }, { present: 0, absent: 0, leave: 0, total: 0 });
    const expectedRegisters = classes.flatMap((c) =>
      classActiveSubjects(
        { db, user, school },
        c.id,
      ).map((sub) => {
        const rec = recs.find((r) => r.classId === c.id && r.subjectId === sub.id);
        const facultyNames = [...new Set([
          ...db.timetable.filter((t) => t.schoolId === school.id && t.classId === c.id && t.subjectId === sub.id).map((t) => t.teacherId),
          ...db.teaching.filter((t) => t.schoolId === school.id && t.classId === c.id && t.subjectId === sub.id).map((t) => t.teacherId),
        ])].map((tid) => db.teachers.find((t) => t.id === tid)?.name ?? '').filter(Boolean);
        return {
          classId: c.id,
          label: `${label(c)} · ${sub.name}`,
          classLabel: label(c),
          subjectId: sub.id,
          subjectName: sub.name,
          classTeacher: facultyNames.join(', ') || db.teachers.find((t) => t.id === c.classTeacherId)?.name || 'Unassigned',
          taken: !!rec,
        };
      }),
    );
    const takenRegisters = expectedRegisters.filter((r) => r.taken).length;
    const invoices = inSchool(db.invoices, school).map(invoiceView).filter((i) => !i.void);
    const seen = new Set<string>();
    const upcoming = inSchool(db.events, school).filter((e) => e.type !== 'exam' || hasModule(school, 'exams'))
      .filter((e) => e.date >= today && e.date <= addDays(today, 30)).sort((a, b) => a.date.localeCompare(b.date))
      .filter((e) => { const key = `${e.date}|${e.title}|${e.type}`; if (seen.has(key)) return false; seen.add(key); return true; });
    return {
      students: inSchool(db.students, school).filter((s) => s.status === 'enrolled').length,
      teachers: inSchool(db.teachers, school).filter((t) => t.status === 'active').length,
      classes: classes.length,
      admissionsWaiting: inSchool(db.admissions, school).filter((a) => a.status === 'applied').length,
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
      notices: hasModule(school, 'communication') ? inSchool(db.announcements, school).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 3) : null,
      platformNotices: db.platformBroadcasts.filter((b) => broadcastVisibleTo(b, user)).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 5),
      recent: db.audit.filter((a) => a.scope === 'school' && a.schoolId === school.id).sort((a, b) => b.at.localeCompare(a.at)).slice(0, 5),
    };
  }),

  // ── Students and guardians ──
  listStudents: (token: string | null) => read(async () => {
    const ctx = await authorize(token, STAFF);
    const { db, school } = ctx;
    const ids = scopeStudentIds(ctx);
    return inSchool(db.students, school).filter((s) => ids.has(s.id)).map((s) => {
      const acct = db.users.find((u) => u.studentId === s.id);
      return {
        ...s,
        email: acct?.email ?? s.email ?? '',
        classLabel: label(db.classes.find((c) => c.id === s.classId)),
        guardians: db.guardians.filter((g) => g.studentIds.includes(s.id)).map((g) => g.name).join(', '),
      };
    }).sort((a, b) => a.classLabel.localeCompare(b.classLabel, undefined, { numeric: true }) || a.rollNo - b.rollNo);
  }),

  getStudent: (token: string | null, id: ID) => read(async () => {
    const ctx = await authorize(token, STAFF);
    const { db, user } = ctx;
    const s = assertStudent(ctx, id);
    const acct = db.users.find((u) => u.studentId === id);
    const cls = db.classes.find((c) => c.id === s.classId);
    const email = acct?.email ?? s.email ?? '';
    return {
      student: { ...s, email },
      classLabel: label(cls),
      classTeacher: db.teachers.find((t) => t.id === cls?.classTeacherId)?.name ?? '',
      guardians: db.guardians.filter((g) => g.studentIds.includes(id)).map((g) => ({ ...g, otherChildren: user.role === 'admin' ? db.students.filter((x) => g.studentIds.includes(x.id) && x.id !== id).map((x) => x.name) : [] })),
    };
  }),

  createStudent: (token: string | null, d: StudentInput) => run(async () => {
    const ctx = await authorize(token, ['admin']);
    check({ ...studentRules(ctx, d), guardianName: need(d.guardianName, 'a parent or guardian’s name'), guardianPhone: need(d.guardianPhone, 'a contact phone number'), guardianEmail: emailRule(d.guardianEmail) });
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
        check({
          ...studentRules(ctx, d),
          guardianPhone: d.guardianName && !str(d.guardianPhone) ? 'Enter a contact phone number for the guardian.' : false,
          guardianEmail: emailRule(d.guardianEmail),
        });
        const guardianCount = db.guardians.length;
        const st = await createStudent(ctx, d);
        created++;
        const studentUser = db.users.find((u) => u.studentId === st.id);
        if (studentUser) accounts.push({ row: rowNo, name: st.name, loginId: studentUser.loginId, email: studentUser.email, role: 'student' });
        if (db.guardians.length > guardianCount) {
          const guardian = db.guardians[guardianCount];
          const guardianUser = guardian && db.users.find((u) => u.guardianId === guardian.id);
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
    const s = assertStudent(ctx, id);
    const rules = studentRules(ctx, d, id);
    check({ ...rules, admissionNo: need(d.admissionNo, 'the admission number') || rules.admissionNo });
    const moved = s.classId !== d.classId;
    if (moved) s.rollNo = Math.max(0, ...db.students.filter((x) => x.classId === d.classId).map((x) => x.rollNo)) + 1;
    const nextEmail = str(d.email).toLowerCase();
    Object.assign(s, {
      name: str(d.name), dob: d.dob, gender: d.gender, classId: d.classId, address: str(d.address), admissionNo: str(d.admissionNo),
      ...(d.email !== undefined ? { email: nextEmail } : {}),
    });
    const acct = db.users.find((u) => u.studentId === id);
    if (acct) {
      acct.name = s.name;
      if (d.email !== undefined) acct.email = nextEmail;
      syncLoginId(db, acct, s.admissionNo, school);
      await firebaseHooks.syncUser(acct);
    }
    log(db, user, 'school', school.id, moved ? 'Moved student to another class' : 'Updated student record', `${s.name} (${s.admissionNo})`);
  }),

  setStudentStatus: (token: string | null, id: ID, status: Student['status']) => run(async () => {
    const ctx = await authorize(token, ['admin']);
    const s = assertStudent(ctx, id);
    s.status = status;
    const acct = ctx.db.users.find((u) => u.studentId === id && u.schoolId === ctx.school.id);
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
    const { db, school } = await authorize(token, ['admin']);
    return inSchool(db.guardians, school).map((g) => ({
      ...g, children: db.students.filter((s) => g.studentIds.includes(s.id)).map((s) => ({ id: s.id, name: s.name, classLabel: label(db.classes.find((c) => c.id === s.classId)) })),
    })).sort((a, b) => a.name.localeCompare(b.name));
  }),

  saveGuardian: (token: string | null, d: { name: string; relation: string; phone: string; email: string; studentId?: ID; studentIds?: ID[] }, id?: ID) => run(async () => {
    const ctx = await authorize(token, ['admin']);
    const { db, user, school } = ctx;
    const rawIds = Array.isArray(d.studentIds) ? d.studentIds : (d.studentId ? [d.studentId] : undefined);
    const linkedIds = rawIds
      ? [...new Set(rawIds.map((sid) => str(sid)).filter(Boolean))].map((sid) => assertStudent(ctx, sid).id)
      : undefined;
    const accountId = id ? db.users.find((u) => u.guardianId === id)?.id : undefined;
    check({
      name: need(d.name, 'the guardian’s name'),
      phone: need(d.phone, 'a contact phone number'),
      email: emailRule(d.email) || (str(d.email) && emailTakenGlobally(db, str(d.email), accountId) ? 'Another account already uses this email address.' : false),
      relation: need(d.relation, 'the relationship, such as Mother'),
    });
    if (id) {
      const g = inSchool(db.guardians, school).find((x) => x.id === id);
      if (!g) throw notFound('Guardian');
      Object.assign(g, { name: str(d.name), relation: str(d.relation), phone: str(d.phone), email: str(d.email) || g.email });
      if (linkedIds !== undefined) g.studentIds = linkedIds;
      const acct = db.users.find((u) => u.guardianId === id);
      if (acct) { acct.name = g.name; acct.email = g.email; await firebaseHooks.syncUser(acct); }
      log(db, user, 'school', school.id, 'Updated guardian', `${g.name}${linkedIds !== undefined ? ` (${linkedIds.length} paired student${linkedIds.length === 1 ? '' : 's'})` : ''}`);
      return g;
    }
    const finalIds = linkedIds ?? [];
    const g = { id: nid(db, 'grd'), schoolId: school.id, name: str(d.name), relation: str(d.relation), phone: str(d.phone), email: str(d.email) || `${slug(str(d.name))}.${db.seq}@${schoolDomain(school)}`, studentIds: finalIds };
    db.guardians.push(g);
    const parentUser = createAccount(db, school.id, 'parent', { name: g.name, email: g.email, guardianId: g.id });
    await firebaseHooks.syncUser(parentUser, INITIAL_PASSWORD);
    const linkedNames = finalIds.map((sid) => db.students.find((s) => s.id === sid)?.name ?? '').filter(Boolean);
    log(db, user, 'school', school.id, 'Added guardian', `${g.name}${linkedNames.length ? `, paired with ${linkedNames.join(', ')}` : ''}`);
    return g;
  }),

  linkGuardian: (token: string | null, guardianId: ID, studentId: ID, linked: boolean) => run(async () => {
    const ctx = await authorize(token, ['admin']);
    const { db, user, school } = ctx;
    const g = inSchool(db.guardians, school).find((x) => x.id === guardianId);
    if (!g) throw notFound('Guardian');
    const st = assertStudent(ctx, studentId);
    g.studentIds = linked ? [...new Set([...g.studentIds, studentId])] : g.studentIds.filter((x) => x !== studentId);
    log(db, user, 'school', school.id, linked ? 'Linked guardian to student' : 'Removed guardian link', `${g.name} ↔ ${st.name}`);
  }),

  // ── Teachers, classes, subjects, academic years ──
  listTeachers: (token: string | null) => read(async () => {
    const { db, school } = await authorize(token, ['admin']);
    return inSchool(db.teachers, school).map((t) => ({
      ...t,
      classTeacherOf: db.classes.filter((c) => c.classTeacherId === t.id).map((c) => label(c)).join(', '),
      teaches: [...new Set(db.teaching.filter((x) => x.teacherId === t.id).map((x) => db.subjects.find((s) => s.id === x.subjectId)?.name ?? ''))].join(', '),
      classCount: new Set(db.teaching.filter((x) => x.teacherId === t.id).map((x) => x.classId)).size,
    })).sort((a, b) => a.name.localeCompare(b.name));
  }),

  saveTeacher: (token: string | null, d: { name: string; email: string; phone: string; employeeNo: string; joinedOn: string; status: 'active' | 'left' }, id?: ID) => run(async () => {
    const ctx = await authorize(token, ['admin']);
    const { db, user, school } = ctx;
    const accountId = id ? db.users.find((u) => u.teacherId === id)?.id : undefined;
    check({
      name: need(d.name, 'the teacher’s full name'), email: emailRule(d.email, true), joinedOn: isValidDate(d.joinedOn) ? false : 'Enter the joining date.',
      employeeNo: need(d.employeeNo, 'an employee number') || (/[@\s]/.test(str(d.employeeNo)) ? 'The employee number cannot contain spaces or @.' : inSchool(db.teachers, school).some((t) => t.employeeNo === str(d.employeeNo) && t.id !== id) ? 'Another teacher already has this employee number.' : loginIdTaken(ctx, str(d.employeeNo), accountId) ? 'Another account already uses this employee number as its sign-in ID.' : false),
    });
    const vals = { name: str(d.name), email: str(d.email), phone: str(d.phone), employeeNo: str(d.employeeNo), joinedOn: d.joinedOn, status: d.status || 'active' };
    if (id) {
      const t = inSchool(db.teachers, school).find((x) => x.id === id);
      if (!t) throw notFound('Teacher');
      Object.assign(t, vals);
      const acct = db.users.find((u) => u.teacherId === id);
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
        const duplicate = inSchool(db.teachers, school).some((t) => t.employeeNo.toLowerCase() === employeeNo.toLowerCase());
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
        const teacherUser = db.users.find((u) => u.teacherId === t.id);
        if (teacherUser) accounts.push({ row: rowNo, name: t.name, loginId: teacherUser.loginId, email: teacherUser.email, role: 'teacher' });
      } catch (e) {
        errors.push({ row: rowNo, message: importMessage(e) });
      }
    }
    if (created) log(db, user, 'school', school.id, 'Imported teachers', `${created} teacher${created === 1 ? '' : 's'} and staff account${created === 1 ? '' : 's'} from a spreadsheet`);
    return { created, failed: errors.length, errors, accounts, initialPassword: INITIAL_PASSWORD, domain: schoolDomain(school) };
  }),

  saveClass: (token: string | null, d: { grade: string; section: string; room: string; classTeacherId: ID | '' }, id?: ID) => run(async () => {
    const { db, user, school } = await authorize(token, ['admin']);
    const dup = inSchool(db.classes, school).some((c) => c.id !== id && c.grade.toLowerCase() === str(d.grade).toLowerCase() && c.section.toLowerCase() === str(d.section).toLowerCase());
    check({
      grade: need(d.grade, 'the class name, such as Grade 6'), section: need(d.section, 'a section, such as A') || (dup ? 'This class and section already exist.' : false),
      classTeacherId: d.classTeacherId && !inSchool(db.teachers, school).some((t) => t.id === d.classTeacherId) ? 'Choose a teacher from this school.' : false,
    });
    const vals = { grade: str(d.grade), section: str(d.section).toUpperCase(), room: str(d.room), classTeacherId: d.classTeacherId || null };
    if (id) {
      const c = inSchool(db.classes, school).find((x) => x.id === id);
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

  deleteClass: (token: string | null, id: ID) => run(async () => {
    const { db, user, school } = await authorize(token, ['admin']);
    const c = inSchool(db.classes, school).find((x) => x.id === id);
    if (!c) throw notFound('Class');
    if (db.students.some((s) => s.classId === id)) throw new ApiError('invalid', `${label(c)} still has student records. Move the students to another class first.`);
    if (db.attendance.some((a) => a.classId === id)) throw new ApiError('invalid', `${label(c)} has attendance history and cannot be deleted.`);
    db.classes = db.classes.filter((x) => x.id !== id);
    db.teaching = db.teaching.filter((x) => x.classId !== id);
    db.timetable = db.timetable.filter((x) => x.classId !== id);
    log(db, user, 'school', school.id, 'Deleted class', label(c));
  }),

  saveSubject: (token: string | null, d: { name: string; code: string }) => run(async () => {
    const { db, user, school } = await authorize(token, ['admin']);
    const code = str(d.code).toUpperCase();
    check({ name: need(d.name, 'the subject name'), code: need(code, 'a short code, such as MAT') || (inSchool(db.subjects, school).some((s) => s.code === code) ? 'Another subject already uses this code.' : false) });
    const s = { id: nid(db, 'sub'), schoolId: school.id, name: str(d.name), code };
    db.subjects.push(s);
    log(db, user, 'school', school.id, 'Added subject', s.name);
    return s;
  }),

  deleteSubject: (token: string | null, id: ID) => run(async () => {
    const { db, user, school } = await authorize(token, ['admin']);
    const s = inSchool(db.subjects, school).find((x) => x.id === id);
    if (!s) throw notFound('Subject');
    if (db.marks.some((m) => m.subjectId === id) || db.homework.some((h) => h.subjectId === id) || db.attendance.some((a) => a.subjectId === id)) {
      throw new ApiError('invalid', `${s.name} has marks, homework, or attendance recorded against it and cannot be deleted.`);
    }
    db.subjects = db.subjects.filter((x) => x.id !== id);
    db.teaching = db.teaching.filter((x) => x.subjectId !== id);
    db.timetable = db.timetable.filter((x) => x.subjectId !== id);
    log(db, user, 'school', school.id, 'Deleted subject', s.name);
  }),

  setTeaching: (token: string | null, classId: ID, subjectId: ID, teacherId: ID | '') => run(async () => {
    const { db, user, school } = await authorize(token, ['admin']);
    const c = inSchool(db.classes, school).find((x) => x.id === classId);
    const s = inSchool(db.subjects, school).find((x) => x.id === subjectId);
    const t = teacherId ? inSchool(db.teachers, school).find((x) => x.id === teacherId) : null;
    if (!c || !s || (teacherId && !t)) throw notFound('Class, subject or teacher');
    const matchingSlots = db.timetable.filter((slot) => slot.schoolId === school.id && slot.classId === classId && slot.subjectId === subjectId);
    if (t) {
      for (const slot of matchingSlots) {
        const clash = db.timetable.find((other) => other.schoolId === school.id && other.id !== slot.id && other.day === slot.day && other.period === slot.period && other.teacherId === t.id && other.classId !== classId);
        if (clash) {
          throw new ApiError('invalid', `${t.name} is already scheduled in ${label(db.classes.find((cl) => cl.id === clash.classId))} on day ${slot.day}, period ${slot.period}. Update the timetable slot first.`);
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
    const { db, user, school } = await authorize(token, ['admin']);
    check({ name: need(d.name, 'a name, such as 2027–28'), start: isValidDate(d.start) ? false : 'Enter the first day.', end: !isValidDate(d.end) ? 'Enter the last day.' : d.end <= d.start ? 'The last day must be after the first day.' : false });
    db.years.push({ id: nid(db, 'yr'), schoolId: school.id, name: str(d.name), start: d.start, end: d.end, current: false });
    log(db, user, 'school', school.id, 'Added academic year', str(d.name));
  }),

  setCurrentYear: (token: string | null, id: ID) => run(async () => {
    const { db, user, school } = await authorize(token, ['admin']);
    const y = inSchool(db.years, school).find((x) => x.id === id);
    if (!y) throw notFound('Academic year');
    inSchool(db.years, school).forEach((x) => { x.current = x.id === id; });
    log(db, user, 'school', school.id, 'Changed current academic year', y.name);
  }),

  // ── Admissions ──
  listAdmissions: (token: string | null) => read(async () => {
    const { db, school } = await authorize(token, ['admin']);
    return inSchool(db.admissions, school).map((a) => ({ ...a, classLabel: label(db.classes.find((c) => c.id === a.classId)) })).sort((a, b) => b.appliedOn.localeCompare(a.appliedOn));
  }),

  createAdmission: (token: string | null, d: Pick<Admission, 'applicantName' | 'dob' | 'gender' | 'classId' | 'guardianName' | 'guardianRelation' | 'guardianPhone' | 'guardianEmail' | 'note'>) => run(async () => {
    const { db, user, school } = await authorize(token, ['admin']);
    check({
      applicantName: need(d.applicantName, 'the applicant’s full name'), dob: isValidDate(d.dob) && d.dob < todayISO() ? false : 'Enter a date of birth in the past.',
      classId: inSchool(db.classes, school).some((c) => c.id === d.classId) ? false : 'Choose the class applied for.',
      guardianName: need(d.guardianName, 'a parent or guardian’s name'), guardianPhone: need(d.guardianPhone, 'a contact phone number'), guardianEmail: emailRule(d.guardianEmail),
    });
    const a: Admission = { id: nid(db, 'adm'), schoolId: school.id, applicantName: str(d.applicantName), dob: d.dob, gender: d.gender || 'X', classId: d.classId, guardianName: str(d.guardianName), guardianRelation: str(d.guardianRelation) || 'Guardian', guardianPhone: str(d.guardianPhone), guardianEmail: str(d.guardianEmail), status: 'applied', appliedOn: todayISO(), note: str(d.note) };
    db.admissions.push(a);
    log(db, user, 'school', school.id, 'Recorded admission application', a.applicantName);
    return a;
  }),

  setAdmissionStatus: (token: string | null, id: ID, status: 'applied' | 'accepted' | 'rejected') => run(async () => {
    const { db, user, school } = await authorize(token, ['admin']);
    const a = inSchool(db.admissions, school).find((x) => x.id === id);
    if (!a) throw notFound('Application');
    if (a.status === 'enrolled') throw new ApiError('invalid', 'This applicant is already enrolled.');
    a.status = status;
    log(db, user, 'school', school.id, `Marked application as ${status}`, a.applicantName);
  }),

  enrollAdmission: (token: string | null, id: ID) => run(async () => {
    const ctx = await authorize(token, ['admin']);
    const a = inSchool(ctx.db.admissions, ctx.school).find((x) => x.id === id);
    if (!a) throw notFound('Application');
    if (a.status !== 'accepted') throw new ApiError('invalid', 'Accept the application before enrolling the student.');
    const st = await createStudent(ctx, { name: a.applicantName, dob: a.dob, gender: a.gender, classId: a.classId, address: '', guardianName: a.guardianName, guardianRelation: a.guardianRelation, guardianPhone: a.guardianPhone, guardianEmail: a.guardianEmail });
    a.status = 'enrolled'; a.studentId = st.id;
    return st;
  }),

  // ── Accounts and permissions ──
  listUsers: (token: string | null) => read(async () => {
    const { db, school } = await authorize(token, ['admin']);
    const order = ['admin', 'teacher', 'parent', 'student'];
    return db.users.filter((u) => u.schoolId === school.id).map((u) => {
      const st = db.students.find((s) => s.id === u.studentId);
      const g = db.guardians.find((x) => x.id === u.guardianId);
      const linked = u.role === 'student' ? label(db.classes.find((c) => c.id === st?.classId))
        : u.role === 'parent' ? db.students.filter((s) => g?.studentIds.includes(s.id)).map((s) => s.name).join(', ') || 'No linked children'
        : u.role === 'teacher' ? `${new Set(db.teaching.filter((t) => t.teacherId === u.teacherId).map((t) => t.classId)).size} assigned classes` : 'Whole school';
      return { ...publicUser(u), linked, extraClassIds: (u.extraClassIds ?? []).filter((id) => db.classes.some((c) => c.id === id && c.schoolId === school.id)) };
    }).sort((a, b) => order.indexOf(a.role) - order.indexOf(b.role) || a.name.localeCompare(b.name));
  }),

  setUserActive: (token: string | null, id: ID, active: boolean) => run(async () => {
    const { db, user, school } = await authorize(token, ['admin']);
    const u = db.users.find((x) => x.id === id && x.schoolId === school.id);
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
    const { db, user, school } = await authorize(token, ['admin']);
    const u = db.users.find((x) => x.id === userId && x.schoolId === school.id && x.role === 'teacher');
    if (!u) throw notFound('Teacher account');
    const valid = classIds.filter((id) => db.classes.some((c) => c.id === id && c.schoolId === school.id));
    u.extraClassIds = valid;
    log(db, user, 'school', school.id, 'Changed additional class access', `${u.name}: ${valid.map((id) => label(db.classes.find((c) => c.id === id))).join(', ') || 'none'}`);
  }),

  passwordResetTargets: (token: string | null) => read(async () => {
    const { db, user, school } = await authorize(token, ['admin', 'teacher']);
    if (!canResetPasswords(user, school)) {
      throw new ApiError('forbidden', 'Only the school office or the calendar and timetable faculty can reset passwords.');
    }
    return db.users
      .filter((u) => u.schoolId === school.id && u.active && u.id !== user.id && (u.role === 'teacher' || u.role === 'student'))
      .map((u) => ({
        id: u.id, name: u.name, role: u.role, loginId: u.loginId, email: u.email,
        classLabel: u.role === 'student'
          ? label(db.classes.find((c) => c.id === db.students.find((s) => s.id === u.studentId)?.classId))
          : '',
      }))
      .sort((a, b) => a.role.localeCompare(b.role) || a.name.localeCompare(b.name));
  }),

  resetUserPassword: (token: string | null, userId: ID) => run(async () => {
    const { db, user, school } = await authorize(token, ['admin', 'teacher']);
    if (!canResetPasswords(user, school)) {
      throw new ApiError('forbidden', 'Only the school office or the calendar and timetable faculty can reset passwords.');
    }
    const target = db.users.find((u) => u.id === userId && u.schoolId === school.id);
    if (!target) throw notFound('Account');
    if (target.id === user.id) throw new ApiError('invalid', 'Use Change password for your own account.');
    if (target.role !== 'teacher' && target.role !== 'student') {
      throw new ApiError('forbidden', 'Only the passwords of teachers and students are reset here. Other accounts use their own portal.');
    }
    if (!target.active) throw new ApiError('invalid', 'This account is deactivated. Reactivate it before resetting the password.');
    issueInitialPassword(db, target);
    await firebaseHooks.resetPassword(target, INITIAL_PASSWORD);
    log(db, user, 'school', school.id, 'Reset a forgotten password', `${target.name} (${target.loginId})`);
    return { id: target.id, name: target.name, loginId: target.loginId, temporaryPassword: INITIAL_PASSWORD };
  }),

  // ── School profile, settings, calendar, audit ──
  updateSchoolProfile: (token: string | null, d: { name: string; address: string; city: string; phone: string; email: string; principal: string }) => run(async () => {
    const { db, user, school } = await authorize(token, ['admin']);
    check({ name: need(d.name, 'the school name'), city: need(d.city, 'the city'), email: emailRule(d.email, true), principal: need(d.principal, 'the principal’s name') });
    Object.assign(school, { name: str(d.name), address: str(d.address), city: str(d.city), phone: str(d.phone), email: str(d.email), principal: str(d.principal) });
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
    const { db, user, school } = await authorize(token, ['admin']);
    if (calendar !== 'teacher' && calendar !== 'student') throw new ApiError('invalid', 'Choose the teacher or student calendar.');
    const t = teacherId ? inSchool(db.teachers, school).find((x) => x.id === teacherId && x.status === 'active') : null;
    if (teacherId && !t) throw notFound('Teacher');
    school.calendarEditors[calendar] = t?.id ?? null;
    log(db, user, 'school', school.id, t ? 'Assigned calendar editor' : 'Removed calendar editor',
      `${calendar === 'teacher' ? 'Teacher' : 'Student'} calendar: ${t ? t.name : 'no editor'}`);
    return { calendar, teacherId: t?.id ?? null };
  }),

  saveEvent: (token: string | null, d: Pick<CalendarEvent, 'title' | 'date' | 'type' | 'calendar'> & { details?: string }, id?: ID) => run(async () => {
    const { db, user, school } = await authorize(token, ['teacher']);
    check({ title: need(d.title, 'a title'), date: isValidDate(d.date) ? false : 'Enter the date.' });
    if (d.calendar !== 'teacher' && d.calendar !== 'student') throw new ApiError('invalid', 'Choose a calendar.');
    if (!editsCalendar(user, school, d.calendar)) {
      throw new ApiError('forbidden', `Only the teacher assigned to the ${d.calendar === 'teacher' ? 'teacher' : 'student'} calendar can change it.`);
    }
    if (id) {
      const e = inSchool(db.events, school).find((x) => x.id === id);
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
    const { db, user, school } = await authorize(token, ['teacher']);
    const e = inSchool(db.events, school).find((x) => x.id === id);
    if (!e) throw notFound('Calendar entry');
    if (!editsCalendar(user, school, e.calendar)) throw new ApiError('forbidden', 'Only the teacher assigned to this calendar can remove entries.');
    db.events = db.events.filter((x) => x.id !== id);
    log(db, user, 'school', school.id, 'Removed calendar entry', e.title);
  }),

  schoolAudit: (token: string | null) => read(async () => {
    const { db, school } = await authorize(token, ['admin']);
    return db.audit.filter((a) => a.scope === 'school' && a.schoolId === school.id).sort((a, b) => b.at.localeCompare(a.at));
  }),
};
