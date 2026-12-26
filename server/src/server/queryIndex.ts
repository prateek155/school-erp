/**
 * Lazily-built, request-scoped lookup indexes for school data.
 *
 * Service reads repeatedly need lookups by id / class / student / teacher. Scanning the full
 * in-memory collections for each row turns list and dashboard views into O(n²) work. This
 * index builds each map once per request (and only when first needed), and is invalidated
 * whenever the tracked database revision changes (writes, hydrations, resets).
 */
import type {
  Admission, Announcement, AttendanceRecord, AuditEntry, CalendarEvent, ClassRoom, Database, Exam, FaceJob,
  FaceTemplate, Guardian, Homework, ID, Invoice, KioskDevice, Mark, Role, School, StaffAttendance,
  StaffRequest, Student, Subject, Teacher, Teaching, Thread, TimetableSlot, AcademicYear, User,
} from '../domain/types';
import { getDbEpoch, getDbRevision } from './db';

export interface IndexContext {
  db: Database;
  user: User;
  school: School;
}

const table = <T extends { id: ID; schoolId: ID | null }>(rows: T[], schoolId: ID): T[] =>
  rows.filter((row) => row.schoolId === schoolId);

const byIdMap = <T extends { id: ID }>(rows: T[]): Map<ID, T> => {
  const map = new Map<ID, T>();
  for (const row of rows) if (!map.has(row.id)) map.set(row.id, row);
  return map;
};

function groupBy<T>(rows: T[], key: (row: T) => string): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const row of rows) {
    const k = key(row);
    let list = map.get(k);
    if (!list) { list = []; map.set(k, list); }
    list.push(row);
  }
  return map;
}

export class QueryIndex {
  private cache = new Map<string, unknown>();
  private readonly schoolId: ID;

  constructor(private readonly ctx: IndexContext) {
    this.schoolId = ctx.school.id;
  }

  private get<T>(key: string, build: () => T): T {
    if (this.cache.has(key)) return this.cache.get(key) as T;
    const value = build();
    this.cache.set(key, value);
    return value;
  }

  // ── Core school collections ──
  get classes(): ClassRoom[] { return this.get('classes', () => table(this.ctx.db.classes, this.schoolId)); }
  classById(id: ID | null | undefined): ClassRoom | undefined {
    if (!id) return undefined;
    return this.get('classById', () => byIdMap(this.classes)).get(id);
  }
  classesWithClassTeacher(teacherId: ID | null | undefined): ClassRoom[] {
    if (!teacherId) return [];
    return this.get('classesByClassTeacher', () => {
      const out = new Map<ID, ClassRoom[]>();
      for (const c of this.classes) {
        if (!c.classTeacherId) continue;
        let list = out.get(c.classTeacherId);
        if (!list) { list = []; out.set(c.classTeacherId, list); }
        list.push(c);
      }
      return out;
    }).get(teacherId) ?? [];
  }

  get students(): Student[] { return this.get('students', () => table(this.ctx.db.students, this.schoolId)); }
  studentById(id: ID | null | undefined): Student | undefined {
    if (!id) return undefined;
    return this.get('studentById', () => byIdMap(this.students)).get(id);
  }
  studentsByClassId(classId: ID): Student[] {
    return this.get('studentsByClassId', () => groupBy(this.students, (s) => s.classId)).get(classId) ?? [];
  }
  admissionNoTaken(admissionNo: string, excludeId?: ID): boolean {
    if (!admissionNo) return false;
    return (this.get('studentsByAdmissionNo', () => groupBy(this.students, (s) => s.admissionNo)).get(admissionNo) ?? [])
      .some((s) => s.id !== excludeId);
  }
  /** Enrolled students for a class, ordered by roll number. */
  enrolledByClassId(classId: ID): Student[] {
    const map = this.get('enrolledByClassId', () => {
      const out = new Map<ID, Student[]>();
      for (const student of this.students) {
        if (student.status !== 'enrolled') continue;
        let list = out.get(student.classId);
        if (!list) { list = []; out.set(student.classId, list); }
        list.push(student);
      }
      for (const list of out.values()) list.sort((a, b) => a.rollNo - b.rollNo);
      return out;
    });
    return map.get(classId) ?? [];
  }

  get teachers(): Teacher[] { return this.get('teachers', () => table(this.ctx.db.teachers, this.schoolId)); }
  teacherById(id: ID | null | undefined): Teacher | undefined {
    if (!id) return undefined;
    return this.get('teacherById', () => byIdMap(this.teachers)).get(id);
  }

  get users(): User[] { return this.get('users', () => table(this.ctx.db.users, this.schoolId)); }
  userById(id: ID | null | undefined): User | undefined {
    if (!id) return undefined;
    return this.get('userById', () => byIdMap(this.users)).get(id);
  }
  userForStudent(studentId: ID | null | undefined): User | undefined {
    if (!studentId) return undefined;
    const map = this.get('userForStudent', () => {
      const out = new Map<ID, User>();
      for (const user of this.users) if (user.studentId && !out.has(user.studentId)) out.set(user.studentId, user);
      return out;
    });
    return map.get(studentId);
  }
  userForGuardian(guardianId: ID | null | undefined): User | undefined {
    if (!guardianId) return undefined;
    const map = this.get('userForGuardian', () => {
      const out = new Map<ID, User>();
      for (const user of this.users) if (user.guardianId && !out.has(user.guardianId)) out.set(user.guardianId, user);
      return out;
    });
    return map.get(guardianId);
  }
  userForTeacher(teacherId: ID | null | undefined): User | undefined {
    if (!teacherId) return undefined;
    const map = this.get('userForTeacher', () => {
      const out = new Map<ID, User>();
      for (const user of this.users) if (user.teacherId && !out.has(user.teacherId)) out.set(user.teacherId, user);
      return out;
    });
    return map.get(teacherId);
  }
  usersForTeacher(teacherId: ID | null | undefined): User[] {
    if (!teacherId) return [];
    return this.get('usersForTeacher', () => groupBy(this.users, (u) => u.teacherId ?? '')).get(teacherId) ?? [];
  }
  activeAdminUsers(): User[] {
    return this.get('activeAdminUsers', () => this.users.filter((u) => u.active && u.role === 'admin'));
  }
  activeTeacherUsers(): User[] {
    return this.get('activeTeacherUsers', () => this.users.filter((u) => u.active && u.role === 'teacher'));
  }

  get subjects(): Subject[] { return this.get('subjects', () => table(this.ctx.db.subjects, this.schoolId)); }
  subjectById(id: ID | null | undefined): Subject | undefined {
    if (!id) return undefined;
    return this.get('subjectById', () => byIdMap(this.subjects)).get(id);
  }
  subjectsSorted(): Subject[] {
    return this.get('subjectsSorted', () => this.subjects.slice().sort((a, b) => a.name.localeCompare(b.name)));
  }

  get guardians(): Guardian[] { return this.get('guardians', () => table(this.ctx.db.guardians, this.schoolId)); }
  guardianById(id: ID | null | undefined): Guardian | undefined {
    if (!id) return undefined;
    return this.get('guardianById', () => byIdMap(this.guardians)).get(id);
  }
  guardiansForStudent(studentId: ID): Guardian[] {
    return this.get('guardiansByStudent', () => {
      const out = new Map<ID, Guardian[]>();
      for (const guardian of this.guardians) {
        for (const id of guardian.studentIds) {
          let list = out.get(id);
          if (!list) { list = []; out.set(id, list); }
          list.push(guardian);
        }
      }
      return out;
    }).get(studentId) ?? [];
  }

  /** Finds a guardian already linked to the school by matching email (case-insensitive) or phone. */
  guardianByContact(email: string, phone: string): Guardian | undefined {
    if (!email && !phone) return undefined;
    const list = this.get('guardiansByContact', () => {
      const byEmail = new Map<string, { g: Guardian; i: number }>();
      const byPhone = new Map<string, { g: Guardian; i: number }>();
      this.guardians.forEach((g, i) => {
        const e = g.email.trim().toLowerCase();
        if (e && !byEmail.has(e)) byEmail.set(e, { g, i });
        if (g.phone && !byPhone.has(g.phone)) byPhone.set(g.phone, { g, i });
      });
      return { byEmail, byPhone };
    });
    const matches = [email ? list.byEmail.get(email) : undefined, phone ? list.byPhone.get(phone) : undefined]
      .filter((x): x is { g: Guardian; i: number } => !!x);
    if (!matches.length) return undefined;
    return matches.reduce((a, b) => (a.i <= b.i ? a : b)).g;
  }

  // ── Timetable / teaching links ──
  get timetable(): TimetableSlot[] { return this.get('timetable', () => table(this.ctx.db.timetable, this.schoolId)); }
  get teaching(): Teaching[] { return this.get('teaching', () => table(this.ctx.db.teaching, this.schoolId)); }
  timetableForClass(classId: ID): TimetableSlot[] {
    return this.get('timetableByClass', () => groupBy(this.timetable, (t) => t.classId)).get(classId) ?? [];
  }
  timetableForTeacher(teacherId: ID): TimetableSlot[] {
    return this.get('timetableByTeacher', () => groupBy(this.timetable, (t) => t.teacherId)).get(teacherId) ?? [];
  }
  timetableForClassSubject(classId: ID, subjectId: ID): TimetableSlot[] {
    return this.get('timetableByClassSubject', () => groupBy(this.timetable, (t) => `${t.classId}|${t.subjectId}`)).get(`${classId}|${subjectId}`) ?? [];
  }
  teachingForClassSubject(classId: ID, subjectId: ID): Teaching[] {
    return this.get('teachingByClassSubject', () => groupBy(this.teaching, (t) => `${t.classId}|${t.subjectId}`)).get(`${classId}|${subjectId}`) ?? [];
  }
  teachingForClass(classId: ID): Teaching[] {
    return this.get('teachingByClass', () => groupBy(this.teaching, (t) => t.classId)).get(classId) ?? [];
  }
  teachingForTeacher(teacherId: ID): Teaching[] {
    return this.get('teachingByTeacher', () => groupBy(this.teaching, (t) => t.teacherId)).get(teacherId) ?? [];
  }

  classSubjectTeacherIds(classId: ID, subjectId: ID): Set<ID> {
    const key = `${classId}|${subjectId}`;
    return this.get(`classSubjectTeacherIds:${key}`, () => {
      const ids = new Set<ID>();
      for (const slot of this.timetableForClassSubject(classId, subjectId)) if (slot.teacherId) ids.add(slot.teacherId);
      for (const row of this.teachingForClassSubject(classId, subjectId)) if (row.teacherId) ids.add(row.teacherId);
      return ids;
    });
  }

  teachersForClassSubject(classId: ID, subjectId: ID): Teacher[] {
    const key = `${classId}|${subjectId}`;
    return this.get(`teachersForClassSubject:${key}`, () => {
      const out: Teacher[] = [];
      for (const id of this.classSubjectTeacherIds(classId, subjectId)) {
        const teacher = this.teacherById(id);
        if (teacher) out.push(teacher);
      }
      return out;
    });
  }

  /** Subjects with a timetable slot or teaching assignment in a class, ordered by name. */
  classActiveSubjects(classId: ID): Subject[] {
    return this.get(`classActiveSubjects:${classId}`, () => {
      const ids = new Set<ID>();
      for (const slot of this.timetableForClass(classId)) if (slot.subjectId) ids.add(slot.subjectId);
      for (const row of this.teachingForClass(classId)) if (row.subjectId) ids.add(row.subjectId);
      const out: Subject[] = [];
      for (const id of ids) {
        const subject = this.subjectById(id);
        if (subject) out.push(subject);
      }
      return out.sort((a, b) => a.name.localeCompare(b.name));
    });
  }

  // ── Authz scope caches (valid for the lifetime of this index/revision) ──
  scopeClassIds(user: User): Set<ID> {
    return this.get(`scopeClassIds:${user.id}`, () => {
      if (user.role === 'admin') return new Set(this.classes.map((c) => c.id));
      if (user.role === 'teacher') {
        const ids = new Set<ID>();
        for (const c of this.classes) {
          if ((user.teacherId && c.classTeacherId === user.teacherId) || user.extraClassIds?.includes(c.id)) ids.add(c.id);
        }
        if (user.teacherId) {
          for (const t of this.teachingForTeacher(user.teacherId)) ids.add(t.classId);
          for (const t of this.timetableForTeacher(user.teacherId)) ids.add(t.classId);
        }
        return ids;
      }
      const students = this.scopeStudentIds(user);
      return new Set(this.students.filter((s) => students.has(s.id)).map((s) => s.classId));
    });
  }

  scopeStudentIds(user: User): Set<ID> {
    return this.get(`scopeStudentIds:${user.id}`, () => {
      if (user.role === 'admin') return new Set(this.students.map((s) => s.id));
      if (user.role === 'teacher') {
        const classIds = this.scopeClassIds(user);
        return new Set(this.students.filter((s) => classIds.has(s.classId)).map((s) => s.id));
      }
      if (user.role === 'student') {
        const own = this.studentById(user.studentId);
        return new Set(own ? [own.id] : []);
      }
      const guardian = this.guardianById(user.guardianId);
      if (!guardian) return new Set();
      const linked = new Set(guardian.studentIds);
      return new Set(this.students.filter((s) => linked.has(s.id)).map((s) => s.id));
    });
  }

  // ── Attendance, exams, fees, notices, calendar ──
  get attendance(): AttendanceRecord[] { return this.get('attendance', () => table(this.ctx.db.attendance, this.schoolId)); }
  attendanceForDate(date: string): AttendanceRecord[] {
    return this.get('attendanceByDate', () => groupBy(this.attendance, (a) => a.date)).get(date) ?? [];
  }
  attendanceForClassDate(classId: ID, date: string): AttendanceRecord[] {
    return this.get('attendanceByClassDate', () => groupBy(this.attendance, (a) => `${a.classId}|${a.date}`)).get(`${classId}|${date}`) ?? [];
  }
  /** Daily class register for (classId, date), preferring class-level records over legacy subject rows. */
  attendanceForClassDay(classId: ID, date: string): AttendanceRecord | undefined {
    const dayRecords = this.attendanceForClassDate(classId, date);
    if (!dayRecords.length) return undefined;
    return dayRecords.find((r) => !r.subjectId) ?? dayRecords[dayRecords.length - 1];
  }
  attendanceForClassSubjectDate(classId: ID, subjectId: ID, date: string): AttendanceRecord | undefined {
    return this.get('attendanceByClassSubjectDate', () => {
      const map = new Map<string, AttendanceRecord>();
      for (const record of this.attendance) {
        if (!record.subjectId) continue;
        const key = `${record.classId}|${record.subjectId}|${record.date}`;
        if (!map.has(key)) map.set(key, record);
      }
      return map;
    }).get(`${classId}|${subjectId}|${date}`);
  }
  attendanceSubjectIdsForClass(classId: ID): Set<ID> {
    return this.get(`attendanceSubjectsForClass:${classId}`, () => {
      const ids = new Set<ID>();
      for (const record of this.attendanceForClass(classId)) if (record.subjectId) ids.add(record.subjectId);
      return ids;
    });
  }
  attendanceForClass(classId: ID): AttendanceRecord[] {
    return this.get('attendanceByClass', () => groupBy(this.attendance, (a) => a.classId)).get(classId) ?? [];
  }
  attendanceForStudent(studentId: ID): AttendanceRecord[] {
    return this.get('attendanceByStudent', () => {
      const out = new Map<ID, AttendanceRecord[]>();
      for (const record of this.attendance) {
        for (const id of Object.keys(record.entries)) {
          if (!record.entries[id]) continue;
          let list = out.get(id);
          if (!list) { list = []; out.set(id, list); }
          list.push(record);
        }
      }
      return out;
    }).get(studentId) ?? [];
  }

  get exams(): Exam[] { return this.get('exams', () => table(this.ctx.db.exams, this.schoolId)); }
  examById(id: ID): Exam | undefined {
    return this.get('examById', () => byIdMap(this.exams)).get(id);
  }
  get marks(): Mark[] { return this.get('marks', () => table(this.ctx.db.marks, this.schoolId)); }
  markFor(examId: ID, studentId: ID, subjectId: ID): Mark | undefined {
    return this.get('markByKey', () => {
      const map = new Map<string, Mark>();
      for (const mark of this.marks) {
        const key = `${mark.examId}|${mark.studentId}|${mark.subjectId}`;
        if (!map.has(key)) map.set(key, mark);
      }
      return map;
    }).get(`${examId}|${studentId}|${subjectId}`);
  }
  marksForExamStudent(examId: ID, studentId: ID): Mark[] {
    return this.get('marksByExamStudent', () => groupBy(this.marks, (m) => `${m.examId}|${m.studentId}`)).get(`${examId}|${studentId}`) ?? [];
  }
  marksForExam(examId: ID): Mark[] {
    return this.get('marksByExam', () => groupBy(this.marks, (m) => m.examId)).get(examId) ?? [];
  }
  marksForExamSubject(examId: ID, subjectId: ID): Mark[] {
    return this.get('marksByExamSubject', () => groupBy(this.marks, (m) => `${m.examId}|${m.subjectId}`)).get(`${examId}|${subjectId}`) ?? [];
  }

  get invoices(): Invoice[] { return this.get('invoices', () => table(this.ctx.db.invoices, this.schoolId)); }
  invoiceById(id: ID): Invoice | undefined {
    return this.get('invoiceById', () => byIdMap(this.invoices)).get(id);
  }
  invoicesForStudent(studentId: ID): Invoice[] {
    return this.get('invoicesByStudent', () => groupBy(this.invoices, (i) => i.studentId)).get(studentId) ?? [];
  }

  get homework(): Homework[] { return this.get('homework', () => table(this.ctx.db.homework, this.schoolId)); }
  get events(): CalendarEvent[] { return this.get('events', () => table(this.ctx.db.events, this.schoolId)); }
  eventById(id: ID): CalendarEvent | undefined {
    return this.get('eventById', () => byIdMap(this.events)).get(id);
  }
  get announcements(): Announcement[] { return this.get('announcements', () => table(this.ctx.db.announcements, this.schoolId)); }
  get threads(): Thread[] { return this.get('threads', () => table(this.ctx.db.threads, this.schoolId)); }
  threadById(id: ID): Thread | undefined {
    return this.get('threadById', () => byIdMap(this.threads)).get(id);
  }
  get years(): AcademicYear[] { return this.get('years', () => table(this.ctx.db.years, this.schoolId)); }
  get admissions(): Admission[] { return this.get('admissions', () => table(this.ctx.db.admissions, this.schoolId)); }
  admissionById(id: ID): Admission | undefined {
    return this.get('admissionById', () => byIdMap(this.admissions)).get(id);
  }
  /** School-scoped audit rows, newest first (reverses insertion order first so same-ms logs keep LIFO order). */
  get schoolAudit(): AuditEntry[] {
    return this.get('schoolAudit', () => this.ctx.db.audit
      .filter((a) => a.scope === 'school' && a.schoolId === this.schoolId)
      .reverse()
      .sort((a, b) => b.at.localeCompare(a.at)));
  }

  // ── Staff attendance / face kiosk ──
  get staffAttendance(): StaffAttendance[] { return this.get('staffAttendance', () => table(this.ctx.db.staffAttendance, this.schoolId)); }
  staffAttendanceForTeacher(teacherId: ID): StaffAttendance[] {
    return this.get('staffAttendanceByTeacher', () => groupBy(this.staffAttendance, (r) => r.teacherId)).get(teacherId) ?? [];
  }
  staffAttendanceForTeacherDate(teacherId: ID, date: string): StaffAttendance | undefined {
    return this.get('staffAttendanceByTeacherDate', () => {
      const map = new Map<string, StaffAttendance>();
      for (const row of this.staffAttendance) {
        const key = `${row.teacherId}|${row.date}`;
        if (!map.has(key)) map.set(key, row);
      }
      return map;
    }).get(`${teacherId}|${date}`);
  }
  get staffRequests(): StaffRequest[] { return this.get('staffRequests', () => table(this.ctx.db.staffRequests, this.schoolId)); }
  staffRequestsForTeacher(teacherId: ID): StaffRequest[] {
    return this.get('staffRequestsByTeacher', () => groupBy(this.staffRequests, (r) => r.teacherId)).get(teacherId) ?? [];
  }
  get faceTemplates(): FaceTemplate[] { return this.get('faceTemplates', () => table(this.ctx.db.faceTemplates, this.schoolId)); }
  templateForTeacher(teacherId: ID): FaceTemplate | undefined {
    return this.get('templateByTeacher', () => byIdMap(this.faceTemplates.map((f) => ({ ...f, id: f.teacherId })))).get(teacherId);
  }
  get kioskDevices(): KioskDevice[] { return this.get('kioskDevices', () => table(this.ctx.db.kioskDevices, this.schoolId)); }
  kioskDeviceById(id: ID): KioskDevice | undefined {
    return this.get('kioskDeviceById', () => byIdMap(this.kioskDevices)).get(id);
  }
  get faceJobs(): FaceJob[] { return this.get('faceJobs', () => table(this.ctx.db.faceJobs, this.schoolId)); }
  faceJobById(id: ID): FaceJob | undefined {
    return this.get('faceJobById', () => byIdMap(this.faceJobs)).get(id);
  }
}

const activeIndexes = new WeakMap<object, { revision: number; index: QueryIndex }>();

/** Returns the request-scoped index for a context, rebuilding after any tracked mutation. */
export function getIndex(ctx: IndexContext): QueryIndex {
  const revision = getDbRevision();
  const existing = activeIndexes.get(ctx);
  if (existing && existing.revision === revision) return existing.index;
  const index = new QueryIndex(ctx);
  activeIndexes.set(ctx, { revision, index });
  return index;
}

interface SchoolStats {
  enrolledStudents: number;
  activeTeachers: number;
  activeAccounts: number;
  activeStaff: number;
  admins: User[];
}

/**
 * Cross-school lookups shared by sign-in, platform administration and global uniqueness checks.
 * Built once per database revision; invalidated by any mutation or hydrate/reset.
 */
export class GlobalIndex {
  private cache = new Map<string, unknown>();

  constructor(private readonly db: Database) {}

  private get<T>(key: string, build: () => T): T {
    if (this.cache.has(key)) return this.cache.get(key) as T;
    const value = build();
    this.cache.set(key, value);
    return value;
  }

  get schools(): School[] { return this.db.schools; }
  schoolById(id: ID | null | undefined): School | undefined {
    if (!id) return undefined;
    return this.get('schoolById', () => byIdMap(this.db.schools)).get(id);
  }

  userById(id: ID | null | undefined): User | undefined {
    if (!id) return undefined;
    return this.get('userById', () => byIdMap(this.db.users)).get(id);
  }
  /** Same lookup order as the old `users.find(loginId === q || email === q)` scans. */
  userByIdentifier(q: string): User | undefined {
    return this.get('userByIdentifier', () => {
      const map = new Map<string, User>();
      for (const u of this.db.users) {
        const login = u.loginId.trim().toLowerCase();
        if (!map.has(login)) map.set(login, u);
        const email = u.email.trim().toLowerCase();
        if (!map.has(email)) map.set(email, u);
      }
      return map;
    }).get(q);
  }
  emailTaken(email: string, excludeUserId?: ID): boolean {
    const target = email.trim().toLowerCase();
    if (!target) return false;
    const map = this.get('usersByEmail', () => groupBy(this.db.users, (u) => u.email.trim().toLowerCase()));
    return (map.get(target) ?? []).some((u) => u.id !== excludeUserId);
  }
  loginIdTaken(normalizedLoginId: string, excludeUserId?: ID): boolean {
    if (!normalizedLoginId) return false;
    const map = this.get('usersByLoginId', () => groupBy(this.db.users, (u) => u.loginId.trim().toLowerCase()));
    return (map.get(normalizedLoginId) ?? []).some((u) => u.id !== excludeUserId);
  }

  userForStudent(studentId: ID | null | undefined): User | undefined {
    if (!studentId) return undefined;
    return this.get('userForStudent', () => {
      const out = new Map<ID, User>();
      for (const u of this.db.users) if (u.studentId && !out.has(u.studentId)) out.set(u.studentId, u);
      return out;
    }).get(studentId);
  }
  userForTeacher(teacherId: ID | null | undefined): User | undefined {
    if (!teacherId) return undefined;
    return this.get('userForTeacher', () => {
      const out = new Map<ID, User>();
      for (const u of this.db.users) if (u.teacherId && !out.has(u.teacherId)) out.set(u.teacherId, u);
      return out;
    }).get(teacherId);
  }
  usersForTeacher(teacherId: ID | null | undefined): User[] {
    if (!teacherId) return [];
    return this.get('usersByTeacher', () => groupBy(this.db.users, (u) => u.teacherId ?? '')).get(teacherId) ?? [];
  }
  userForGuardian(guardianId: ID | null | undefined): User | undefined {
    if (!guardianId) return undefined;
    return this.get('userForGuardian', () => {
      const out = new Map<ID, User>();
      for (const u of this.db.users) if (u.guardianId && !out.has(u.guardianId)) out.set(u.guardianId, u);
      return out;
    }).get(guardianId);
  }

  teacherById(id: ID | null | undefined): Teacher | undefined {
    if (!id) return undefined;
    return this.get('teacherById', () => byIdMap(this.db.teachers)).get(id);
  }
  studentById(id: ID | null | undefined): Student | undefined {
    if (!id) return undefined;
    return this.get('studentById', () => byIdMap(this.db.students)).get(id);
  }
  classById(id: ID | null | undefined): ClassRoom | undefined {
    if (!id) return undefined;
    return this.get('classById', () => byIdMap(this.db.classes)).get(id);
  }
  guardianById(id: ID | null | undefined): Guardian | undefined {
    if (!id) return undefined;
    return this.get('guardianById', () => byIdMap(this.db.guardians)).get(id);
  }

  schoolStats(schoolId: ID): SchoolStats {
    return this.allSchoolStats().get(schoolId) ?? { enrolledStudents: 0, activeTeachers: 0, activeAccounts: 0, activeStaff: 0, admins: [] };
  }
  private allSchoolStats(): Map<ID, SchoolStats> {
    return this.get('schoolStats', () => {
      const stats = new Map<ID, SchoolStats>();
      const forSchool = (id: ID): SchoolStats => {
        let s = stats.get(id);
        if (!s) { s = { enrolledStudents: 0, activeTeachers: 0, activeAccounts: 0, activeStaff: 0, admins: [] }; stats.set(id, s); }
        return s;
      };
      for (const s of this.db.students) {
        if (s.status === 'enrolled' && s.schoolId) forSchool(s.schoolId).enrolledStudents += 1;
      }
      for (const t of this.db.teachers) {
        if (t.status === 'active' && t.schoolId) forSchool(t.schoolId).activeTeachers += 1;
      }
      for (const u of this.db.users) {
        if (!u.schoolId) continue;
        const s = forSchool(u.schoolId);
        if (u.role === 'admin') s.admins.push(u);
        if (u.active) {
          s.activeAccounts += 1;
          if (u.role === 'admin' || u.role === 'teacher') s.activeStaff += 1;
        }
      }
      return stats;
    });
  }

  roleCounts(): Record<Role, number> {
    return this.get('roleCounts', () => {
      const counts: Record<Role, number> = { platform: 0, admin: 0, teacher: 0, student: 0, parent: 0 };
      for (const u of this.db.users) counts[u.role] = (counts[u.role] ?? 0) + 1;
      return counts;
    });
  }
  suspendedUserCount(): number {
    return this.get('suspendedUserCount', () => this.db.users.filter((u) => !u.active && !!u.suspendedReason).length);
  }
  globalCounts(): { enrolledStudents: number; activeTeachers: number } {
    return this.get('globalCounts', () => {
      let enrolledStudents = 0;
      let activeTeachers = 0;
      for (const s of this.db.students) if (s.status === 'enrolled') enrolledStudents += 1;
      for (const t of this.db.teachers) if (t.status === 'active') activeTeachers += 1;
      return { enrolledStudents, activeTeachers };
    });
  }
}

let globalCache: { epoch: number; revision: number; db: Database; index: GlobalIndex } | null = null;

/** Returns the cross-school lookup index, rebuilt after any tracked mutation or hydrate/reset. */
export function getGlobalIndex(db: Database): GlobalIndex {
  const epoch = getDbEpoch();
  const revision = getDbRevision();
  if (globalCache && globalCache.db === db && globalCache.epoch === epoch && globalCache.revision === revision) {
    return globalCache.index;
  }
  const index = new GlobalIndex(db);
  globalCache = { epoch, revision, db, index };
  return index;
}
