/**
 * Reusable authorization logic for the service layer.
 *
 * Supports both:
 * 1. Firebase Auth ID tokens (verified via firebase-admin when configured)
 * 2. Opaque SHA-256 session tokens (used in unit tests and fallback mode)
 */
import { moduleInfo } from '../domain/modules';
import type { CalendarKind, Database, ID, ModuleKey, Role, School, Subject, User } from '../domain/types';
import { getDb } from './db';
import { getIndex } from './queryIndex';
import { sessionUserId } from './sessions';

export type ErrorCode = 'unauthenticated' | 'forbidden' | 'module_disabled' | 'suspended' | 'not_found' | 'invalid';

export class ApiError extends Error {
  constructor(public code: ErrorCode, message: string, public fields?: Record<string, string>) {
    super(message);
    this.name = 'ApiError';
  }
}

export interface Ctx { db: Database; user: User; school: School }

export interface VerifiedFirebaseUser {
  uid: string;
  email: string;
  emailVerified: boolean;
}

type FirebaseTokenVerifier = (idToken: string) => Promise<VerifiedFirebaseUser | null>;
let verifyFirebaseIdToken: FirebaseTokenVerifier | null = null;

export function setFirebaseVerifier(fn: FirebaseTokenVerifier | null) {
  verifyFirebaseIdToken = fn;
}

const forbidden = (msg = 'You do not have permission to do this.') => new ApiError('forbidden', msg);
export const notFound = (what = 'Record') => new ApiError('not_found', `${what} was not found.`);

export async function authenticate(token: string | null | undefined): Promise<User> {
  const db = getDb();
  const raw = (token ?? '').trim();
  if (!raw) throw new ApiError('unauthenticated', 'Your session has ended. Sign in again.');

  // 1. Try local/test session store first (fast O(1) lookup).
  const uid = sessionUserId(db, raw);
  if (uid) {
    const user = db.users.find((u) => u.id === uid);
    if (!user) throw new ApiError('unauthenticated', 'Your session has ended. Sign in again.');
    if (!user.active) {
      if (user.suspendedReason) {
        throw new ApiError('suspended', `Your account has been suspended by the platform administrator.\nReason: ${user.suspendedReason}`);
      }
      throw new ApiError('unauthenticated', 'This account has been deactivated. Contact your school office.');
    }
    return user;
  }

  // 2. Verify Firebase Auth ID token (JWT has 3 dot-separated parts).
  if (verifyFirebaseIdToken && raw.split('.').length === 3) {
    const decoded = await verifyFirebaseIdToken(raw);
    if (decoded) {
      const email = decoded.email.trim().toLowerCase();
      const user = db.users.find((u) => u.firebaseUid === decoded.uid)
        ?? (email ? db.users.find((u) => u.email.trim().toLowerCase() === email) : undefined);
      if (!user) throw new ApiError('unauthenticated', 'No Kaksha ERP account is linked to this Firebase sign-in.');
      if (!user.active) {
        if (user.suspendedReason) {
          throw new ApiError('suspended', `Your account has been suspended by the platform administrator.\nReason: ${user.suspendedReason}`);
        }
        throw new ApiError('unauthenticated', 'This account has been deactivated. Contact your school office.');
      }
      if (!user.firebaseUid) user.firebaseUid = decoded.uid;
      return user;
    }
  }

  throw new ApiError('unauthenticated', 'Your session has ended. Sign in again.');
}

export async function authorizePlatform(token: string | null): Promise<{ db: Database; user: User }> {
  const user = await authenticate(token);
  if (user.role !== 'platform' || user.schoolId !== null) throw forbidden('This area is restricted to platform staff.');
  return { db: getDb(), user };
}

export async function authorize(token: string | null, roles: Role[], module?: ModuleKey): Promise<Ctx> {
  const db = getDb();
  const user = await authenticate(token);
  if (user.role === 'platform' || !user.schoolId) throw forbidden('Platform accounts cannot open school workspaces.');
  if (!roles.includes(user.role)) throw forbidden();
  const school = db.schools.find((s) => s.id === user.schoolId);
  if (!school) throw notFound('School');
  if (school.status === 'suspended') throw new ApiError('suspended', `${school.name} is suspended. Contact the platform owner to restore access.`);
  if (module) requireModule(school, module);
  return { db, user, school };
}

export const hasModule = (school: Pick<School, 'modules'>, key: ModuleKey) => key === 'core' || school.modules.includes(key);

export function requireModule(school: School, key: ModuleKey) {
  if (!hasModule(school, key)) throw new ApiError('module_disabled', `${moduleInfo(key).name} is not enabled for ${school.name}.`);
}

export const hasFaceAttendance = (school: Pick<School, 'modules'>) => hasModule(school, 'attendance') && hasModule(school, 'face_attendance');

export function requireFaceAttendance(school: School) {
  requireModule(school, 'attendance');
  requireModule(school, 'face_attendance');
}

export const STAFF: Role[] = ['admin', 'teacher'];
export const FAMILY: Role[] = ['student', 'parent'];
export const ANY: Role[] = ['admin', 'teacher', 'student', 'parent'];

export function editsCalendar(user: User, school: School, calendar: CalendarKind): boolean {
  return user.role === 'teacher' && !!user.teacherId && school.calendarEditors?.[calendar] === user.teacherId;
}

export function editsTimetable(user: User, school: School): boolean {
  return user.role === 'admin' || editsCalendar(user, school, 'teacher');
}

export function canResetPasswords(user: User, school: School): boolean {
  return user.role === 'admin' || editsCalendar(user, school, 'teacher');
}

export function visibleCalendars(user: User, school: School): Set<CalendarKind> {
  if (user.role === 'admin') return new Set<CalendarKind>(['teacher', 'student']);
  if (user.role === 'teacher') {
    const set = new Set<CalendarKind>(['teacher']);
    if (editsCalendar(user, school, 'student')) set.add('student');
    return set;
  }
  return new Set<CalendarKind>(['student']);
}

export function scopeClassIds(ctx: Ctx): Set<ID> {
  return getIndex(ctx).scopeClassIds(ctx.user);
}

export function scopeStudentIds(ctx: Ctx): Set<ID> {
  return getIndex(ctx).scopeStudentIds(ctx.user);
}

export function assertClass(ctx: Ctx, classId: ID) {
  const idx = getIndex(ctx);
  const cls = idx.classById(classId);
  if (!cls) throw notFound('Class');
  if (!idx.scopeClassIds(ctx.user).has(classId)) throw forbidden('This class is not assigned to you.');
  return cls;
}

export function assertStudent(ctx: Ctx, studentId: ID) {
  const idx = getIndex(ctx);
  const st = idx.studentById(studentId);
  if (!st) throw notFound('Student');
  if (!idx.scopeStudentIds(ctx.user).has(studentId)) throw forbidden(ctx.user.role === 'parent' ? 'This student is not linked to your account.' : 'You do not have access to this student.');
  return st;
}

export function classSubjectTeacherIds(ctx: Ctx, classId: ID, subjectId: ID): Set<ID> {
  return new Set(getIndex(ctx).classSubjectTeacherIds(classId, subjectId));
}

export function classActiveSubjects(ctx: Ctx, classId: ID): Subject[] {
  return getIndex(ctx).classActiveSubjects(classId);
}

export function hasClassTeacherAccess(ctx: Ctx, classId: ID): boolean {
  const { user } = ctx;
  const idx = getIndex(ctx);
  if (user.role === 'admin') return !!idx.classById(classId);
  if (user.role !== 'teacher') return false;
  const cls = idx.classById(classId);
  return !!cls && ((!!user.teacherId && cls.classTeacherId === user.teacherId) || !!user.extraClassIds?.includes(classId));
}

export function teacherAllowedSubjectsInClass(ctx: Ctx, classId: ID): Subject[] {
  const { user } = ctx;
  const idx = getIndex(ctx);
  const schoolSubs = idx.subjectsSorted();
  const activeInClass = idx.classActiveSubjects(classId);
  if (user.role === 'admin') return activeInClass.length ? activeInClass : schoolSubs;
  if (hasClassTeacherAccess(ctx, classId)) {
    const attSubIds = idx.attendanceSubjectIdsForClass(classId);
    const combined = schoolSubs.filter((s) => activeInClass.some((a) => a.id === s.id) || attSubIds.has(s.id));
    return combined.length ? combined : schoolSubs;
  }
  if (user.role !== 'teacher' || !user.teacherId) return [];
  return activeInClass.filter((s) => idx.classSubjectTeacherIds(classId, s.id).has(user.teacherId!));
}

export function canTeach(ctx: Ctx, classId: ID, subjectId: ID) {
  const { user } = ctx;
  const idx = getIndex(ctx);
  if (user.role === 'admin') return !!idx.classById(classId);
  if (user.role !== 'teacher') return false;
  if (user.extraClassIds?.includes(classId) && idx.classById(classId)) return true;
  return idx.classSubjectTeacherIds(classId, subjectId).has(user.teacherId ?? '');
}

export function canMarkSubjectAttendance(ctx: Ctx, classId: ID, subjectId: ID): boolean {
  const { user } = ctx;
  const idx = getIndex(ctx);
  if (!idx.classById(classId)) return false;
  if (!idx.subjectById(subjectId)) return false;
  if (hasClassTeacherAccess(ctx, classId)) return true;
  if (user.role !== 'teacher' || !user.teacherId) return false;
  return idx.classSubjectTeacherIds(classId, subjectId).has(user.teacherId);
}

export function assertCanMarkAttendance(ctx: Ctx, classId: ID, subjectId: ID) {
  const cls = assertClass(ctx, classId);
  const sub = getIndex(ctx).subjectById(subjectId);
  if (!sub) throw notFound('Subject');
  if (!canMarkSubjectAttendance(ctx, classId, subjectId)) {
    throw forbidden('You are not assigned to take attendance for this subject in this class.');
  }
  return { cls, sub };
}

export function assertTeach(ctx: Ctx, classId: ID, subjectId: ID) {
  if (!canTeach(ctx, classId, subjectId)) throw forbidden('You are not assigned to teach this subject in this class.');
}
