/** Attendance, timetable, exams, fees, homework, communication, dashboards, exports, and FCM alerts. */
import type { Announcement, AttendanceMark, Database, Exam, ID, ModuleKey, School, Thread } from '../domain/types';
import { addDays, isValidDate, nowISO, todayISO, weekday } from '../lib/dates';
import { ANY, ApiError, assertCanMarkAttendance, assertClass, assertStudent, assertTeach, authorize, canTeach, classActiveSubjects, classSubjectTeacherIds, type Ctx, editsTimetable, FAMILY, hasClassTeacherAccess, hasModule, notFound, requireModule, scopeClassIds, scopeStudentIds, STAFF, teacherAllowedSubjectsInClass } from './authz';
import { firebaseHooks } from './hooks';
import { check, countMarks, gradeFor, inSchool, invoiceView, label, log, need, nid, read, run, str } from './util';

const MARKS: AttendanceMark[] = ['present', 'absent', 'late', 'leave'];
const enrolled = (ctx: Ctx, classId: ID) => ctx.db.students.filter((s) => s.classId === classId && s.status === 'enrolled').sort((a, b) => a.rollNo - b.rollNo);
const classSubjects = (ctx: Ctx, classId: ID) => classActiveSubjects(ctx, classId);
const classOf = (ctx: Ctx, id: ID) => ctx.db.classes.find((c) => c.id === id);
const subjectOf = (ctx: Ctx, id: ID) => ctx.db.subjects.find((s) => s.id === id);
const subjectName = (ctx: Ctx, id: ID) => subjectOf(ctx, id)?.name ?? 'General';
const teacherName = (ctx: Ctx, id: ID | null) => ctx.db.teachers.find((t) => t.id === id)?.name ?? '—';

/** Resolves active user IDs for students and/or their linked guardians. */
function familyUserIdsForStudents(db: Database, schoolId: ID, studentIds: ID[], includeStudents = true, includeParents = true): ID[] {
  const stuSet = new Set(studentIds);
  const guardianIds = new Set(
    db.guardians.filter((g) => g.schoolId === schoolId && g.studentIds.some((id) => stuSet.has(id))).map((g) => g.id),
  );
  return db.users
    .filter((u) => u.schoolId === schoolId && u.active && (
      (includeStudents && u.role === 'student' && u.studentId && stuSet.has(u.studentId))
      || (includeParents && u.role === 'parent' && u.guardianId && guardianIds.has(u.guardianId))
    ))
    .map((u) => u.id);
}

function schoolAdminUserIds(db: Database, school: School): ID[] {
  return db.users.filter((u) => u.schoolId === school.id && u.active && u.role === 'admin').map((u) => u.id);
}

function slotView(ctx: Ctx, s: Ctx['db']['timetable'][number]) {
  return { ...s, subjectName: subjectName(ctx, s.subjectId), teacherName: teacherName(ctx, s.teacherId), classLabel: label(classOf(ctx, s.classId)) };
}

function studentAttendanceSummary(ctx: Ctx, studentId: ID) {
  const records = ctx.db.attendance.filter((a) => a.schoolId === ctx.school.id && a.entries[studentId]);
  const days = records
    .map((a) => {
      const sub = subjectOf(ctx, a.subjectId);
      return {
        date: a.date,
        subjectId: a.subjectId,
        subjectName: sub?.name ?? 'General',
        subjectCode: sub?.code ?? '',
        mark: a.entries[studentId],
        takenBy: a.takenBy,
      };
    })
    .sort((a, b) => b.date.localeCompare(a.date) || a.subjectName.localeCompare(b.subjectName));
  const totals = { present: 0, absent: 0, late: 0, leave: 0 };
  const bySubMap = new Map<string, { subjectId: ID; subjectName: string; subjectCode: string; present: number; absent: number; late: number; leave: number; total: number; percent: number | null }>();
  for (const d of days) {
    totals[d.mark]++;
    let agg = bySubMap.get(d.subjectId);
    if (!agg) {
      agg = { subjectId: d.subjectId, subjectName: d.subjectName, subjectCode: d.subjectCode, present: 0, absent: 0, late: 0, leave: 0, total: 0, percent: null };
      bySubMap.set(d.subjectId, agg);
    }
    agg[d.mark]++;
    agg.total++;
  }
  const bySubject = [...bySubMap.values()]
    .map((agg) => ({
      ...agg,
      percent: agg.total ? Math.round(((agg.present + agg.late) / agg.total) * 100) : null,
    }))
    .sort((a, b) => a.subjectName.localeCompare(b.subjectName));
  const percent = days.length ? Math.round(((totals.present + totals.late) / days.length) * 100) : null;
  return { days, bySubject, totals, percent };
}

function examVisible(ctx: Ctx, e: Exam, classIds: Set<ID>) { return e.schoolId === ctx.school.id && e.classIds.some((c) => classIds.has(c)); }

function reportCardFor(ctx: Ctx, exam: Exam, studentId: ID) {
  const { db, school } = ctx;
  const st = db.students.find((s) => s.id === studentId)!;
  const rows = classSubjects(ctx, st.classId).map((sub) => {
    const m = db.marks.find((x) => x.examId === exam.id && x.studentId === studentId && x.subjectId === sub.id);
    const p = m ? (m.score / exam.maxMarks) * 100 : null;
    return { subject: sub.name, score: m ? m.score : null, grade: p === null ? '—' : gradeFor(school, p), passed: p === null ? null : p >= school.settings.passPercent };
  });
  const entered = rows.filter((r) => r.score !== null);
  const total = entered.reduce((a, r) => a + (r.score ?? 0), 0);
  const max = entered.length * exam.maxMarks;
  const percent = max ? Math.round((total / max) * 1000) / 10 : null;
  return {
    school: { name: school.name, address: [school.address, school.city].filter(Boolean).join(', ') },
    exam: { id: exam.id, name: exam.name, maxMarks: exam.maxMarks, status: exam.status, start: exam.start, end: exam.end },
    student: { id: st.id, name: st.name, admissionNo: st.admissionNo, rollNo: st.rollNo, classLabel: label(classOf(ctx, st.classId)) },
    rows, total, max, percent, complete: entered.length === rows.length && rows.length > 0,
    grade: percent === null ? '—' : gradeFor(school, percent),
    passed: entered.length ? entered.every((r) => r.passed) : null,
  };
}

function noticesFor(ctx: Ctx, studentId?: ID) {
  const { db, user, school } = ctx;
  const all = inSchool(db.announcements, school).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  if (user.role === 'admin') return all;
  const classes = studentId ? new Set([assertStudent(ctx, studentId).classId]) : scopeClassIds(ctx);
  const audiences: Announcement['audience'][] = user.role === 'teacher' ? ['everyone', 'staff', 'families'] : ['everyone', 'families'];
  return all.filter((a) => audiences.includes(a.audience) && (a.classId === null || classes.has(a.classId)));
}

function threadVisible(ctx: Ctx, t: Thread) {
  const { db, user, school } = ctx;
  if (t.schoolId !== school.id) return false;
  if (user.role === 'admin') return true;
  if (user.role === 'teacher') {
    if (t.startedBy === user.id) return true;
    if (t.to !== 'class_teacher') return false;
    const st = db.students.find((s) => s.id === t.studentId && s.schoolId === school.id);
    if (!st) return false;
    const cls = db.classes.find((c) => c.id === st.classId && c.schoolId === school.id);
    return !!cls && (cls.classTeacherId === user.teacherId || !!user.extraClassIds?.includes(cls.id));
  }
  if (user.role === 'parent') return scopeStudentIds(ctx).has(t.studentId);
  return false;
}
function threadView(ctx: Ctx, t: Thread) {
  const st = ctx.db.students.find((s) => s.id === t.studentId);
  return { ...t, studentName: st?.name ?? '—', classLabel: label(classOf(ctx, st?.classId ?? '')), lastAt: t.messages[t.messages.length - 1]?.at ?? '' };
}

function homeworkFor(ctx: Ctx, classIds: Set<ID>) {
  const { db, user, school } = ctx;
  return inSchool(db.homework, school).filter((h) => classIds.has(h.classId)).map((h) => ({
    ...h, subjectName: subjectName(ctx, h.subjectId), classLabel: label(classOf(ctx, h.classId)),
    canEdit: user.role === 'admin' || (user.role === 'teacher' && h.teacherId === user.teacherId),
  })).sort((a, b) => a.dueOn.localeCompare(b.dueOn));
}

export const modules = {
  // ── Subject-wise Attendance ──
  attendanceRegister: (token: string | null, classId: ID, date: string, subjectId: ID) => read(async () => {
    const ctx = await authorize(token, STAFF, 'attendance');
    if (!str(subjectId)) throw new ApiError('invalid', 'Choose a subject for attendance.');
    const { cls, sub } = assertCanMarkAttendance(ctx, classId, subjectId);
    if (!isValidDate(date)) throw new ApiError('invalid', 'Choose a valid date.');
    const record = ctx.db.attendance.find((a) => a.schoolId === ctx.school.id && a.classId === classId && a.subjectId === sub.id && a.date === date) ?? null;
    const facultyNames = [...classSubjectTeacherIds(ctx, classId, sub.id)].map((tid) => teacherName(ctx, tid));
    return {
      classLabel: label(cls),
      subjectId: sub.id,
      subjectName: sub.name,
      subjectCode: sub.code,
      isClassTeacher: hasClassTeacherAccess(ctx, classId),
      assignedFaculty: facultyNames,
      date,
      record,
      workingDay: ctx.school.settings.workingDays.includes(weekday(date)),
      holiday: ctx.db.events.find((e) => e.schoolId === ctx.school.id && e.date === date && e.type === 'holiday')?.title ?? null,
      students: enrolled(ctx, classId).map((s) => ({ id: s.id, name: s.name, rollNo: s.rollNo })),
    };
  }),

  saveAttendance: (token: string | null, classId: ID, date: string, entries: Record<ID, AttendanceMark>, subjectId: ID) => run(async () => {
    const ctx = await authorize(token, STAFF, 'attendance');
    const { db, user, school } = ctx;
    if (!str(subjectId)) throw new ApiError('invalid', 'Choose a subject before saving attendance.');
    const { cls, sub } = assertCanMarkAttendance(ctx, classId, subjectId);
    if (!isValidDate(date) || date > todayISO()) throw new ApiError('invalid', 'Attendance cannot be recorded for a future date.');
    const students = enrolled(ctx, classId);
    const missing = students.filter((s) => !MARKS.includes(entries[s.id]));
    if (missing.length) throw new ApiError('invalid', `Mark every student before saving. ${missing.length} still unmarked.`);
    const clean: Record<ID, AttendanceMark> = {};
    students.forEach((s) => { clean[s.id] = entries[s.id]; });
    const existing = db.attendance.find((a) => a.schoolId === school.id && a.classId === classId && a.subjectId === sub.id && a.date === date);
    if (existing) {
      existing.entries = { ...existing.entries, ...clean };
      existing.teacherId = user.teacherId ?? null;
      existing.takenBy = user.name;
      existing.updatedAt = nowISO();
      log(db, user, 'school', school.id, 'Updated subject attendance', `${label(cls)} · ${sub.name}, ${date}`);
    } else {
      db.attendance.push({
        id: nid(db, 'att'),
        schoolId: school.id,
        classId,
        subjectId: sub.id,
        teacherId: user.teacherId ?? null,
        date,
        entries: clean,
        takenBy: user.name,
        updatedAt: nowISO(),
      });
    }
    // Notify parents of students marked absent or late on today's subject register.
    if (date === todayISO()) {
      for (const s of students) {
        const mark = clean[s.id];
        if (mark === 'absent' || mark === 'late') {
          const parentIds = familyUserIdsForStudents(db, school.id, [s.id], false, true);
          firebaseHooks.push({
            userIds: parentIds,
            title: `Attendance alert: ${s.name}`,
            body: `${s.name} (${label(cls)} · ${sub.name}) was marked ${mark} today (${date}).`,
            data: { type: 'attendance', route: '/family/attendance', studentId: s.id, subjectId: sub.id },
          });
        }
      }
    }
    return countMarks(clean);
  }),

  attendanceOverview: (token: string | null, date: string) => read(async () => {
    const ctx = await authorize(token, ['admin'], 'attendance');
    const { db, school } = ctx;
    const classes = inSchool(db.classes, school).sort((a, b) => label(a).localeCompare(label(b), undefined, { numeric: true }));
    const registers: Record<string, unknown>[] = [];
    for (const c of classes) {
      const subs = classSubjects(ctx, c.id);
      const dayRecords = db.attendance.filter((a) => a.schoolId === school.id && a.classId === c.id && a.date === date);
      const seenSubIds = new Set(subs.map((s) => s.id));
      for (const rec of dayRecords) {
        if (rec.subjectId && !seenSubIds.has(rec.subjectId)) {
          const s = subjectOf(ctx, rec.subjectId);
          if (s) subs.push(s);
        }
      }
      const strength = enrolled(ctx, c.id).length;
      for (const s of subs) {
        const r = dayRecords.find((a) => a.subjectId === s.id);
        const facultyNames = [...classSubjectTeacherIds(ctx, c.id, s.id)].map((tid) => teacherName(ctx, tid));
        registers.push({
          classId: c.id,
          classLabel: label(c),
          classTeacher: teacherName(ctx, c.classTeacherId),
          subjectId: s.id,
          subjectName: s.name,
          subjectCode: s.code,
          facultyNames: facultyNames.join(', ') || '—',
          strength,
          taken: !!r,
          takenBy: r?.takenBy ?? '',
          updatedAt: r?.updatedAt ?? '',
          counts: r ? countMarks(r.entries) : null,
        });
      }
    }
    return {
      date,
      workingDay: school.settings.workingDays.includes(weekday(date)),
      registers,
      classes: classes.map((c) => {
        const subs = classSubjects(ctx, c.id);
        const recs = db.attendance.filter((a) => a.schoolId === school.id && a.classId === c.id && a.date === date);
        return {
          classId: c.id,
          label: label(c),
          classTeacher: teacherName(ctx, c.classTeacherId),
          strength: enrolled(ctx, c.id).length,
          totalSubjects: subs.length,
          takenSubjects: recs.length,
          taken: subs.length > 0 ? recs.length >= subs.length : recs.length > 0,
        };
      }),
    };
  }),

  studentAttendance: (token: string | null, studentId: ID) => read(async () => {
    const ctx = await authorize(token, ANY, 'attendance');
    assertStudent(ctx, studentId);
    return studentAttendanceSummary(ctx, studentId);
  }),

  // ── Timetable ──
  timetable: (token: string | null, q: { classId?: ID; teacherId?: ID; mine?: boolean }) => read(async () => {
    const ctx = await authorize(token, ANY, 'timetable');
    const { db, user, school } = ctx;
    let slots = inSchool(db.timetable, school);
    if (q.mine) {
      if (user.role !== 'teacher') throw new ApiError('forbidden', 'Only teachers have a personal teaching timetable.');
      slots = slots.filter((s) => s.teacherId === user.teacherId);
    } else if (q.teacherId) {
      const teacher = inSchool(db.teachers, school).find((t) => t.id === q.teacherId);
      if (!teacher) throw notFound('Teacher');
      if (!editsTimetable(user, school) && teacher.id !== user.teacherId) {
        throw new ApiError('forbidden', 'This timetable is not assigned to you.');
      }
      slots = slots.filter((s) => s.teacherId === teacher.id);
    } else {
      const cls = editsTimetable(user, school)
        ? inSchool(db.classes, school).find((c) => c.id === q.classId)
        : assertClass(ctx, q.classId ?? '');
      if (!cls) throw notFound('Class');
      slots = slots.filter((s) => s.classId === cls.id);
    }
    return { periods: school.settings.periods, workingDays: school.settings.workingDays, slots: slots.map((s) => slotView(ctx, s)) };
  }),

  setTimetableSlot: (token: string | null, d: { classId: ID; day: number; period: number; subjectId: ID | ''; teacherId: ID | '' }) => run(async () => {
    const ctx = await authorize(token, STAFF, 'timetable');
    const { db, user, school } = ctx;
    if (!editsTimetable(user, school)) {
      throw new ApiError('forbidden', 'Only the teacher assigned to the teacher calendar can change the timetable.');
    }
    const cls = inSchool(db.classes, school).find((c) => c.id === d.classId);
    if (!cls) throw notFound('Class');
    if (!school.settings.workingDays.includes(d.day) || !school.settings.periods.some((p) => p.n === d.period)) throw new ApiError('invalid', 'That day or period is not part of the school week.');
    const previous = db.timetable.find((s) => s.schoolId === school.id && s.classId === d.classId && s.day === d.day && s.period === d.period);
    const others = db.timetable.filter((s) => !(s.schoolId === school.id && s.classId === d.classId && s.day === d.day && s.period === d.period));
    if (d.subjectId) {
      const clash = others.find((s) => s.schoolId === school.id && s.day === d.day && s.period === d.period && s.teacherId === d.teacherId);
      check({
        subjectId: inSchool(db.subjects, school).some((s) => s.id === d.subjectId) ? false : 'Choose a subject.',
        teacherId: !inSchool(db.teachers, school).some((t) => t.id === d.teacherId && t.status === 'active')
          ? 'Choose an active faculty member for this subject.'
          : clash ? `${teacherName(ctx, d.teacherId)} is already teaching ${label(classOf(ctx, clash.classId))} in this period.` : false,
      });
      others.push({ id: nid(db, 'tt'), schoolId: school.id, classId: d.classId, day: d.day, period: d.period, subjectId: d.subjectId, teacherId: d.teacherId });
      // Sync teaching assignment for (classId, subjectId) -> timetable teachers (automatically replacing swapped-out faculty).
      const activeTeacherIds = new Set(others.filter((s) => s.schoolId === school.id && s.classId === d.classId && s.subjectId === d.subjectId).map((s) => s.teacherId));
      db.teaching = db.teaching.filter((t) => !(t.schoolId === school.id && t.classId === d.classId && t.subjectId === d.subjectId && !activeTeacherIds.has(t.teacherId)));
      if (!db.teaching.some((t) => t.schoolId === school.id && t.classId === d.classId && t.subjectId === d.subjectId && t.teacherId === d.teacherId)) {
        db.teaching.push({ id: nid(db, 'tg'), schoolId: school.id, classId: d.classId, subjectId: d.subjectId, teacherId: d.teacherId });
      }
    } else if (previous) {
      // Cleared slot: remove stale teaching assignment if no timetable periods remain for previous (classId, subjectId, teacherId).
      const stillScheduled = others.some((s) => s.schoolId === school.id && s.classId === d.classId && s.subjectId === previous.subjectId && s.teacherId === previous.teacherId);
      if (!stillScheduled) {
        db.teaching = db.teaching.filter((t) => !(t.schoolId === school.id && t.classId === d.classId && t.subjectId === previous.subjectId && t.teacherId === previous.teacherId));
      }
    }
    db.timetable = others;
    log(db, user, 'school', school.id, 'Changed timetable', `${label(cls)}, day ${d.day}, period ${d.period}`);
  }),

  // ── Exams and results ──
  listExams: (token: string | null, studentId?: ID) => read(async () => {
    const ctx = await authorize(token, ANY, 'exams');
    const { db, user, school } = ctx;
    const classes = studentId ? new Set([assertStudent(ctx, studentId).classId]) : scopeClassIds(ctx);
    return inSchool(db.exams, school).filter((e) => user.role === 'admin' || examVisible(ctx, e, classes)).map((e) => ({
      ...e, classLabels: e.classIds.filter((c) => user.role === 'admin' || classes.has(c)).map((c) => label(classOf(ctx, c))).sort(),
    })).sort((a, b) => b.start.localeCompare(a.start));
  }),

  saveExam: (token: string | null, d: { name: string; classIds: ID[]; start: string; end: string; maxMarks: number }, id?: ID) => run(async () => {
    const { db, user, school } = await authorize(token, ['admin'], 'exams');
    const classIds = (d.classIds ?? []).filter((c) => db.classes.some((x) => x.id === c && x.schoolId === school.id));
    const max = Number(d.maxMarks);
    check({
      name: need(d.name, 'the exam name'), classIds: classIds.length ? false : 'Choose at least one class.',
      start: isValidDate(d.start) ? false : 'Enter the first day.', end: !isValidDate(d.end) ? 'Enter the last day.' : d.end < d.start ? 'The last day cannot be before the first day.' : false,
      maxMarks: Number.isFinite(max) && max > 0 && max <= 1000 ? false : 'Enter the maximum marks per subject (1 to 1000).',
    });
    if (id) {
      const e = inSchool(db.exams, school).find((x) => x.id === id);
      if (!e) throw notFound('Exam');
      if (max < Math.max(0, ...db.marks.filter((m) => m.examId === id).map((m) => m.score))) check({ maxMarks: 'Marks higher than this have already been entered.' });
      const oldTitle = `${e.name} begins`;
      const oldStart = e.start;
      Object.assign(e, { name: str(d.name), classIds, start: d.start, end: d.end, maxMarks: max });
      for (const evt of db.events) {
        if (evt.schoolId === school.id && evt.type === 'exam' && evt.title === oldTitle && evt.date === oldStart) {
          evt.title = `${e.name} begins`;
          evt.date = e.start;
          evt.details = `Exam from ${e.start} to ${e.end}.`;
        }
      }
      log(db, user, 'school', school.id, 'Updated exam', e.name);
      return e;
    }
    const e: Exam = { id: nid(db, 'exm'), schoolId: school.id, name: str(d.name), classIds, start: d.start, end: d.end, maxMarks: max, status: 'scheduled' };
    db.exams.push(e);
    (['teacher', 'student'] as const).forEach((calendar) => db.events.push({
      id: nid(db, 'evt'), schoolId: school.id, title: `${e.name} begins`, date: e.start, type: 'exam',
      calendar, details: `Exam from ${e.start} to ${e.end}.`, createdBy: user.name,
    }));
    log(db, user, 'school', school.id, 'Scheduled exam', e.name);
    return e;
  }),

  setExamStatus: (token: string | null, id: ID, status: Exam['status']) => run(async () => {
    const { db, user, school } = await authorize(token, ['admin'], 'exams');
    const e = inSchool(db.exams, school).find((x) => x.id === id);
    if (!e) throw notFound('Exam');
    e.status = status;
    log(db, user, 'school', school.id, status === 'published' ? 'Published exam results' : status === 'marks_entry' ? 'Opened marks entry' : 'Returned exam to scheduled', e.name);
    if (status === 'published') {
      const classSet = new Set(e.classIds);
      const studentIds = inSchool(db.students, school).filter((s) => s.status === 'enrolled' && classSet.has(s.classId)).map((s) => s.id);
      const targetUsers = familyUserIdsForStudents(db, school.id, studentIds, true, true);
      firebaseHooks.push({
        userIds: targetUsers,
        title: `Results published: ${e.name}`,
        body: `Report cards for ${e.name} are now available in your portal.`,
        data: { type: 'exam_published', route: '/family/results', examId: e.id },
      });
    }
  }),

  deleteExam: (token: string | null, id: ID) => run(async () => {
    const { db, user, school } = await authorize(token, ['admin'], 'exams');
    const e = inSchool(db.exams, school).find((x) => x.id === id);
    if (!e) throw notFound('Exam');
    if (e.status === 'published') throw new ApiError('invalid', 'Published results cannot be deleted. Unpublish the exam first.');
    db.exams = db.exams.filter((x) => x.id !== id);
    db.marks = db.marks.filter((m) => m.examId !== id);
    db.events = db.events.filter((evt) => !(evt.schoolId === school.id && evt.type === 'exam' && evt.title === `${e.name} begins` && evt.date === e.start));
    log(db, user, 'school', school.id, 'Deleted exam and its marks', e.name);
  }),

  examDetail: (token: string | null, id: ID) => read(async () => {
    const ctx = await authorize(token, STAFF, 'exams');
    const { db, school } = ctx;
    const e = inSchool(db.exams, school).find((x) => x.id === id);
    const mine = scopeClassIds(ctx);
    if (!e || !examVisible(ctx, e, mine)) throw notFound('Exam');
    return {
      exam: e,
      classes: e.classIds.filter((c) => mine.has(c)).map((c) => {
        const students = enrolled(ctx, c);
        return {
          classId: c, label: label(classOf(ctx, c)), strength: students.length,
          subjects: classSubjects(ctx, c).map((s) => ({ id: s.id, name: s.name, teacher: teacherName(ctx, db.teaching.find((t) => t.classId === c && t.subjectId === s.id)?.teacherId ?? null), canEnter: canTeach(ctx, c, s.id), entered: students.filter((st) => db.marks.some((m) => m.examId === id && m.studentId === st.id && m.subjectId === s.id)).length })),
        };
      }).sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true })),
    };
  }),

  marksSheet: (token: string | null, examId: ID, classId: ID, subjectId: ID) => read(async () => {
    const ctx = await authorize(token, STAFF, 'exams');
    const { db, school } = ctx;
    const e = inSchool(db.exams, school).find((x) => x.id === examId);
    if (!e || !e.classIds.includes(classId)) throw notFound('Exam');
    assertClass(ctx, classId); assertTeach(ctx, classId, subjectId);
    return {
      exam: e, classLabel: label(classOf(ctx, classId)), subjectName: subjectName(ctx, subjectId),
      students: enrolled(ctx, classId).map((s) => ({ id: s.id, name: s.name, rollNo: s.rollNo, score: db.marks.find((m) => m.examId === examId && m.studentId === s.id && m.subjectId === subjectId)?.score ?? null })),
    };
  }),

  saveMarks: (token: string | null, examId: ID, classId: ID, subjectId: ID, scores: Record<ID, number | null>) => run(async () => {
    const ctx = await authorize(token, STAFF, 'exams');
    const { db, user, school } = ctx;
    const e = inSchool(db.exams, school).find((x) => x.id === examId);
    if (!e || !e.classIds.includes(classId)) throw notFound('Exam');
    assertClass(ctx, classId); assertTeach(ctx, classId, subjectId);
    if (e.status === 'scheduled') throw new ApiError('invalid', 'Marks entry has not been opened for this exam yet.');
    if (e.status === 'published' && user.role !== 'admin') throw new ApiError('forbidden', 'Results are published. Ask a school administrator to correct marks.');
    const students = enrolled(ctx, classId);
    const fields: Record<string, string> = {};
    students.forEach((s) => { const v = scores[s.id]; if (v !== null && v !== undefined && !(Number.isFinite(v) && v >= 0 && v <= e.maxMarks)) fields[s.id] = `Enter a number from 0 to ${e.maxMarks}.`; });
    check(fields);
    let saved = 0;
    students.forEach((s) => {
      const v = scores[s.id];
      if (v === undefined) return;
      db.marks = db.marks.filter((m) => !(m.examId === examId && m.studentId === s.id && m.subjectId === subjectId));
      if (v !== null) { db.marks.push({ id: nid(db, 'mk'), schoolId: school.id, examId, studentId: s.id, subjectId, score: v }); saved++; }
    });
    if (e.status === 'published') log(db, user, 'school', school.id, 'Corrected published marks', `${e.name}, ${label(classOf(ctx, classId))}, ${subjectName(ctx, subjectId)}`);
    return { saved, total: students.length };
  }),

  examResults: (token: string | null, examId: ID, classId: ID) => read(async () => {
    const ctx = await authorize(token, STAFF, 'exams');
    const e = inSchool(ctx.db.exams, ctx.school).find((x) => x.id === examId);
    if (!e || !e.classIds.includes(classId)) throw notFound('Exam');
    assertClass(ctx, classId);
    return { exam: e, classLabel: label(classOf(ctx, classId)), subjects: classSubjects(ctx, classId).map((s) => s.name), rows: enrolled(ctx, classId).map((s) => reportCardFor(ctx, e, s.id)) };
  }),

  reportCard: (token: string | null, examId: ID, studentId: ID) => read(async () => {
    const ctx = await authorize(token, ANY, 'exams');
    const st = assertStudent(ctx, studentId);
    const e = inSchool(ctx.db.exams, ctx.school).find((x) => x.id === examId);
    if (!e || !e.classIds.includes(st.classId)) throw notFound('Exam');
    if (FAMILY.includes(ctx.user.role) && e.status !== 'published') throw new ApiError('forbidden', 'Results for this exam have not been published yet.');
    return reportCardFor(ctx, e, studentId);
  }),

  // ── Fees ──
  listInvoices: (token: string | null) => read(async () => {
    const ctx = await authorize(token, ['admin'], 'fees');
    return inSchool(ctx.db.invoices, ctx.school).map((i) => {
      const st = ctx.db.students.find((s) => s.id === i.studentId);
      return { ...invoiceView(i), studentName: st?.name ?? '—', admissionNo: st?.admissionNo ?? '', classLabel: label(classOf(ctx, st?.classId ?? '')) };
    }).sort((a, b) => b.issuedOn.localeCompare(a.issuedOn) || a.number.localeCompare(b.number));
  }),

  createInvoices: (token: string | null, d: { target: 'student' | 'class'; studentId?: ID; classId?: ID; title: string; amount: number; dueOn: string }) => run(async () => {
    const ctx = await authorize(token, ['admin'], 'fees');
    const { db, user, school } = ctx;
    const amount = Number(d.amount);
    const targets = d.target === 'class' ? (classOf(ctx, d.classId ?? '')?.schoolId === school.id ? enrolled(ctx, d.classId!) : []) : inSchool(db.students, school).filter((s) => s.id === d.studentId);
    check({
      title: need(d.title, 'what the invoice is for'), amount: Number.isFinite(amount) && amount > 0 ? false : 'Enter an amount greater than zero.',
      dueOn: isValidDate(d.dueOn) ? false : 'Enter the due date.',
      [d.target === 'class' ? 'classId' : 'studentId']: targets.length ? false : d.target === 'class' ? 'Choose a class with enrolled students.' : 'Choose a student.',
    });
    let n = inSchool(db.invoices, school).length;
    targets.forEach((s) => db.invoices.push({ id: nid(db, 'inv'), schoolId: school.id, number: `${school.code}-INV-${String(++n).padStart(4, '0')}`, studentId: s.id, title: str(d.title), amount, issuedOn: todayISO(), dueOn: d.dueOn, void: false, payments: [] }));
    log(db, user, 'school', school.id, 'Raised fee invoices', `${str(d.title)}: ${targets.length} invoice${targets.length === 1 ? '' : 's'}`);
    const parentIds = familyUserIdsForStudents(db, school.id, targets.map((s) => s.id), false, true);
    firebaseHooks.push({
      userIds: parentIds,
      title: `New fee invoice: ${str(d.title)}`,
      body: `Due on ${d.dueOn}. Open Fees in the family portal for invoice details.`,
      data: { type: 'fee_invoice', route: '/family/fees' },
    });
    return { created: targets.length };
  }),

  recordPayment: (token: string | null, invoiceId: ID, d: { amount: number; paidOn: string; method: string; note?: string }) => run(async () => {
    const { db, user, school } = await authorize(token, ['admin'], 'fees');
    const inv = inSchool(db.invoices, school).find((x) => x.id === invoiceId);
    if (!inv) throw notFound('Invoice');
    const v = invoiceView(inv);
    if (inv.void) throw new ApiError('invalid', 'This invoice is void.');
    const amount = Number(d.amount);
    check({
      amount: !(Number.isFinite(amount) && amount > 0) ? 'Enter an amount greater than zero.' : amount > v.balance ? 'This is more than the balance due.' : false,
      paidOn: !isValidDate(d.paidOn) ? 'Enter the payment date.' : d.paidOn > todayISO() ? 'The payment date cannot be in the future.' : false,
      method: need(d.method, 'how the payment was made'),
    });
    const count = inSchool(db.invoices, school).reduce((a, i) => a + i.payments.length, 0);
    const note = str(d.note).slice(0, 200);
    const p = {
      id: nid(db, 'pay'),
      amount,
      paidOn: d.paidOn,
      method: str(d.method),
      receiptNo: `${school.code}-RC-${String(count + 1).padStart(4, '0')}`,
      recordedBy: user.name,
      ...(note ? { note } : {}),
    };
    inv.payments.push(p);
    log(db, user, 'school', school.id, 'Recorded fee payment', `${inv.number}: ${amount} on ${p.paidOn} (receipt ${p.receiptNo})`);
    const recipients = familyUserIdsForStudents(db, school.id, [inv.studentId], true, true);
    firebaseHooks.push({
      userIds: recipients,
      title: `Fee payment recorded (${p.receiptNo})`,
      body: `${amount} received on ${p.paidOn} for ${inv.title} (${inv.number}) via ${p.method}.`,
      data: { type: 'fee_payment', route: '/family/fees', receiptNo: p.receiptNo },
    });
    return p;
  }),

  voidInvoice: (token: string | null, id: ID) => run(async () => {
    const { db, user, school } = await authorize(token, ['admin'], 'fees');
    const inv = inSchool(db.invoices, school).find((x) => x.id === id);
    if (!inv) throw notFound('Invoice');
    if (inv.payments.length) throw new ApiError('invalid', 'An invoice with recorded payments cannot be voided.');
    inv.void = true;
    log(db, user, 'school', school.id, 'Voided fee invoice', inv.number);
  }),

  studentInvoices: (token: string | null, studentId: ID) => read(async () => {
    const ctx = await authorize(token, ['admin', 'parent', 'student'], 'fees');
    const st = assertStudent(ctx, studentId);
    if (ctx.user.role === 'student' && !ctx.school.settings.studentsCanSeeFees) throw new ApiError('forbidden', 'Your school shares fee details with parents and guardians only.');
    return {
      student: { name: st.name, admissionNo: st.admissionNo, classLabel: label(classOf(ctx, st.classId)) },
      school: { name: ctx.school.name, address: [ctx.school.address, ctx.school.city].filter(Boolean).join(', ') },
      invoices: inSchool(ctx.db.invoices, ctx.school).filter((i) => i.studentId === studentId && !i.void).map(invoiceView).sort((a, b) => b.dueOn.localeCompare(a.dueOn)),
    };
  }),

  // ── Announcements ──
  listAnnouncements: (token: string | null, studentId?: ID) => read(async () => {
    const ctx = await authorize(token, ANY, 'communication');
    return noticesFor(ctx, studentId).map((a) => ({ ...a, classLabel: a.classId ? label(classOf(ctx, a.classId)) : '' }));
  }),

  saveAnnouncement: (token: string | null, d: { title: string; body: string; audience: Announcement['audience']; classId: ID | '' }) => run(async () => {
    const { db, user, school } = await authorize(token, ['admin'], 'communication');
    check({ title: need(d.title, 'a title'), body: need(d.body, 'the notice text'), classId: d.classId && !db.classes.some((c) => c.id === d.classId && c.schoolId === school.id) ? 'Choose a class from this school.' : false });
    const a: Announcement = { id: nid(db, 'ann'), schoolId: school.id, title: str(d.title), body: str(d.body), audience: d.audience || 'everyone', classId: d.classId || null, createdBy: user.name, createdAt: nowISO() };
    db.announcements.push(a);
    log(db, user, 'school', school.id, 'Published notice', a.title);

    const targetIds = new Set<ID>();
    if (a.audience === 'everyone' || a.audience === 'staff') {
      db.users.filter((u) => u.schoolId === school.id && u.active && u.role === 'teacher').forEach((u) => {
        if (!a.classId) { targetIds.add(u.id); return; }
        const teaches = db.teaching.some((t) => t.schoolId === school.id && t.classId === a.classId && t.teacherId === u.teacherId)
          || db.classes.some((c) => c.id === a.classId && c.classTeacherId === u.teacherId)
          || !!u.extraClassIds?.includes(a.classId);
        if (teaches) targetIds.add(u.id);
      });
    }
    if (a.audience === 'everyone' || a.audience === 'families') {
      const stuIds = inSchool(db.students, school)
        .filter((s) => s.status === 'enrolled' && (!a.classId || s.classId === a.classId))
        .map((s) => s.id);
      familyUserIdsForStudents(db, school.id, stuIds, true, true).forEach((uid) => targetIds.add(uid));
    }
    firebaseHooks.push({
      userIds: [...targetIds],
      title: `Notice: ${a.title}`,
      body: a.body.slice(0, 140),
      data: { type: 'announcement', announcementId: a.id },
    });
    return a;
  }),

  deleteAnnouncement: (token: string | null, id: ID) => run(async () => {
    const { db, user, school } = await authorize(token, ['admin'], 'communication');
    const a = inSchool(db.announcements, school).find((x) => x.id === id);
    if (!a) throw notFound('Notice');
    db.announcements = db.announcements.filter((x) => x.id !== id);
    log(db, user, 'school', school.id, 'Removed notice', a.title);
  }),

  // ── Requests and messages between families and the school ──
  listThreads: (token: string | null) => read(async () => {
    const ctx = await authorize(token, ['admin', 'teacher', 'parent'], 'communication');
    return ctx.db.threads.filter((t) => threadVisible(ctx, t)).map((t) => threadView(ctx, t)).sort((a, b) => b.lastAt.localeCompare(a.lastAt));
  }),

  createThread: (token: string | null, d: { studentId: ID; subject: string; category: Thread['category']; to: Thread['to']; body: string }) => run(async () => {
    const ctx = await authorize(token, ['admin', 'teacher', 'parent'], 'communication');
    const { db, user, school } = ctx;
    check({ studentId: d.studentId ? false : 'Choose the student this is about.', subject: need(d.subject, 'a subject'), body: need(d.body, 'your message') });
    const st = assertStudent(ctx, d.studentId);
    const to: Thread['to'] = user.role === 'admin' ? 'office' : user.role === 'teacher' ? 'class_teacher' : d.to === 'office' ? 'office' : 'class_teacher';
    const t: Thread = { id: nid(db, 'thr'), schoolId: school.id, studentId: st.id, subject: str(d.subject), category: d.category || 'general', to, startedBy: user.id, status: 'open', messages: [{ by: user.name, byRole: user.role, userId: user.id, at: nowISO(), body: str(d.body) }] };
    db.threads.push(t);

    const recipients = new Set<ID>();
    if (user.role === 'parent') {
      schoolAdminUserIds(db, school).forEach((id) => recipients.add(id));
      if (to === 'class_teacher') {
        const cls = db.classes.find((c) => c.id === st.classId);
        const ctUser = cls?.classTeacherId ? db.users.find((u) => u.schoolId === school.id && u.active && u.teacherId === cls.classTeacherId) : undefined;
        if (ctUser) recipients.add(ctUser.id);
      }
    } else {
      familyUserIdsForStudents(db, school.id, [st.id], false, true).forEach((id) => recipients.add(id));
    }
    recipients.delete(user.id);
    firebaseHooks.push({
      userIds: [...recipients],
      title: `New message: ${t.subject}`,
      body: `${user.name}: ${str(d.body).slice(0, 120)}`,
      data: { type: 'thread', threadId: t.id },
    });

    return threadView(ctx, t);
  }),

  replyThread: (token: string | null, id: ID, body: string) => run(async () => {
    const ctx = await authorize(token, ['admin', 'teacher', 'parent'], 'communication');
    const { db, user, school } = ctx;
    const t = db.threads.find((x) => x.id === id);
    if (!t || !threadVisible(ctx, t)) throw notFound('Conversation');
    check({ body: need(body, 'your reply') });
    t.messages.push({ by: user.name, byRole: user.role, userId: user.id, at: nowISO(), body: str(body) });
    t.status = 'open';

    const recipients = new Set<ID>();
    if (user.role === 'parent') {
      schoolAdminUserIds(db, school).forEach((uid) => recipients.add(uid));
      const st = db.students.find((s) => s.id === t.studentId);
      const cls = st ? db.classes.find((c) => c.id === st.classId) : undefined;
      const ctUser = cls?.classTeacherId ? db.users.find((u) => u.schoolId === school.id && u.active && u.teacherId === cls.classTeacherId) : undefined;
      if (ctUser && t.to === 'class_teacher') recipients.add(ctUser.id);
    } else {
      familyUserIdsForStudents(db, school.id, [t.studentId], false, true).forEach((uid) => recipients.add(uid));
    }
    recipients.delete(user.id);
    firebaseHooks.push({
      userIds: [...recipients],
      title: `Reply: ${t.subject}`,
      body: `${user.name}: ${str(body).slice(0, 120)}`,
      data: { type: 'thread_reply', threadId: t.id },
    });

    return threadView(ctx, t);
  }),

  setThreadStatus: (token: string | null, id: ID, status: Thread['status']) => run(async () => {
    const ctx = await authorize(token, ['admin', 'teacher', 'parent'], 'communication');
    const t = ctx.db.threads.find((x) => x.id === id);
    if (!t || !threadVisible(ctx, t)) throw notFound('Conversation');
    t.status = status;
    return threadView(ctx, t);
  }),

  // ── Homework ──
  listHomework: (token: string | null, studentId?: ID) => read(async () => {
    const ctx = await authorize(token, ANY, 'homework');
    return homeworkFor(ctx, studentId ? new Set([assertStudent(ctx, studentId).classId]) : scopeClassIds(ctx));
  }),

  saveHomework: (token: string | null, d: { classId: ID; subjectId: ID; title: string; details: string; dueOn: string }, id?: ID) => run(async () => {
    const ctx = await authorize(token, STAFF, 'homework');
    const { db, user, school } = ctx;
    check({ classId: d.classId ? false : 'Choose a class.', subjectId: d.subjectId ? false : 'Choose a subject.', title: need(d.title, 'a title'), dueOn: !isValidDate(d.dueOn) ? 'Enter the due date.' : !id && d.dueOn < todayISO() ? 'The due date cannot be in the past.' : false });
    assertClass(ctx, d.classId); assertTeach(ctx, d.classId, d.subjectId);
    const vals = { classId: d.classId, subjectId: d.subjectId, title: str(d.title), details: str(d.details), dueOn: d.dueOn };
    if (id) {
      const h = inSchool(db.homework, school).find((x) => x.id === id);
      if (!h) throw notFound('Homework');
      if (user.role === 'teacher' && h.teacherId !== user.teacherId) throw new ApiError('forbidden', 'Only the teacher who set this homework can change it.');
      Object.assign(h, vals);
      return h;
    }
    const h = { id: nid(db, 'hw'), schoolId: school.id, ...vals, teacherId: user.teacherId ?? null, createdAt: nowISO(), createdBy: user.name };
    db.homework.push(h);

    const stuIds = enrolled(ctx, d.classId).map((s) => s.id);
    const targets = familyUserIdsForStudents(db, school.id, stuIds, true, true);
    firebaseHooks.push({
      userIds: targets,
      title: `Homework: ${h.title}`,
      body: `${subjectName(ctx, h.subjectId)} (${label(classOf(ctx, h.classId))}) · Due ${h.dueOn}`,
      data: { type: 'homework', route: '/family/homework', homeworkId: h.id },
    });
    return h;
  }),

  deleteHomework: (token: string | null, id: ID) => run(async () => {
    const { db, user, school } = await authorize(token, STAFF, 'homework');
    const h = inSchool(db.homework, school).find((x) => x.id === id);
    if (!h) throw notFound('Homework');
    if (user.role === 'teacher' && h.teacherId !== user.teacherId) throw new ApiError('forbidden', 'Only the teacher who set this homework can remove it.');
    db.homework = db.homework.filter((x) => x.id !== id);
  }),

  // ── Teacher dashboard and class roster ──
  teacherDashboard: (token: string | null) => read(async () => {
    const ctx = await authorize(token, ['teacher']);
    const { db, user, school } = ctx;
    const today = todayISO();
    const on = (m: ModuleKey) => hasModule(school, m);
    const mine = scopeClassIds(ctx);
    const classes = inSchool(db.classes, school).filter((c) => mine.has(c.id));
    const workingDay = school.settings.workingDays.includes(weekday(today));
    const attendanceItems = on('attendance')
      ? classes
          .flatMap((c) =>
            teacherAllowedSubjectsInClass(ctx, c.id).map((sub) => {
              const taken = db.attendance.some((a) => a.schoolId === school.id && a.classId === c.id && a.subjectId === sub.id && a.date === today);
              return {
                id: `${c.id}:${sub.id}`,
                classId: c.id,
                classLabel: label(c),
                subjectId: sub.id,
                subjectName: sub.name,
                label: `${label(c)} · ${sub.name}`,
                isClassTeacher: hasClassTeacherAccess(ctx, c.id),
                taken,
              };
            }),
          )
      : [];
    const attendanceToDo = on('attendance') ? (workingDay ? attendanceItems.filter((i) => !i.taken) : []) : null;
    const marksToEnter = on('exams') ? inSchool(db.exams, school).filter((e) => e.status === 'marks_entry').flatMap((e) =>
      e.classIds.filter((c) => mine.has(c)).flatMap((c) => classSubjects(ctx, c).filter((s) => canTeach(ctx, c, s.id)).map((s) => {
        const students = enrolled(ctx, c);
        const missing = students.filter((st) => !db.marks.some((m) => m.examId === e.id && m.studentId === st.id && m.subjectId === s.id)).length;
        return { examId: e.id, examName: e.name, classId: c, classLabel: label(classOf(ctx, c)), subjectId: s.id, subjectName: s.name, missing, total: students.length };
      }))).filter((x) => x.missing > 0) : null;
    return {
      workingDay,
      today: on('timetable') ? inSchool(db.timetable, school).filter((s) => s.teacherId === user.teacherId && s.day === weekday(today)).map((s) => ({ ...slotView(ctx, s), time: school.settings.periods.find((p) => p.n === s.period) })).sort((a, b) => a.period - b.period) : null,
      classes: classes.map((c) => ({ id: c.id, label: label(c), students: enrolled(ctx, c.id).length, isClassTeacher: c.classTeacherId === user.teacherId, extra: !!user.extraClassIds?.includes(c.id), subjects: teacherAllowedSubjectsInClass(ctx, c.id).map((s) => s.name) })).sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true })),
      attendanceToDo,
      attendanceItems: on('attendance') ? attendanceItems : null,
      marksToEnter,
      homework: on('homework') ? homeworkFor(ctx, mine).filter((h) => h.dueOn >= today && h.teacherId === user.teacherId).slice(0, 5) : null,
      exams: on('exams') ? inSchool(db.exams, school).filter((e) => examVisible(ctx, e, mine) && e.end >= today).sort((a, b) => a.start.localeCompare(b.start)) : null,
      events: inSchool(db.events, school).filter((e) => e.calendar === 'teacher' && e.date >= today && e.date <= addDays(today, 30) && (e.type !== 'exam' || on('exams'))).sort((a, b) => a.date.localeCompare(b.date)).slice(0, 4),
      notices: on('communication') ? noticesFor(ctx).slice(0, 3) : null,
      saved: [
        ...(on('attendance') ? db.attendance.filter((a) => a.schoolId === school.id && a.takenBy === user.name && mine.has(a.classId)).map((a) => ({ at: a.updatedAt, text: `Attendance saved for ${label(classOf(ctx, a.classId))} · ${subjectName(ctx, a.subjectId)}`, date: a.date })) : []),
        ...(on('homework') ? inSchool(db.homework, school).filter((h) => h.teacherId === user.teacherId).map((h) => ({ at: h.createdAt, text: `Homework set for ${label(classOf(ctx, h.classId))}: ${h.title}`, date: '' })) : []),
      ].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 6),
    };
  }),

  classRoster: (token: string | null, classId: ID) => read(async () => {
    const ctx = await authorize(token, STAFF);
    const { db, user } = ctx;
    const cls = assertClass(ctx, classId);
    return {
      id: cls.id, label: label(cls), room: cls.room, classTeacher: teacherName(ctx, cls.classTeacherId),
      isClassTeacher: cls.classTeacherId === user.teacherId,
      subjects: classSubjects(ctx, classId).map((s) => ({ id: s.id, name: s.name, teacher: teacherName(ctx, db.teaching.find((t) => t.classId === classId && t.subjectId === s.id)?.teacherId ?? null) })),
      students: enrolled(ctx, classId).map((s) => {
        const g = db.guardians.find((x) => x.studentIds.includes(s.id));
        const att = hasModule(ctx.school, 'attendance') ? studentAttendanceSummary(ctx, s.id).percent : null;
        return { id: s.id, name: s.name, rollNo: s.rollNo, admissionNo: s.admissionNo, guardian: g ? `${g.name} (${g.relation})` : '—', guardianPhone: g?.phone ?? '', attendance: att };
      }),
    };
  }),

  // ── Student and parent overview ──
  familyOverview: (token: string | null, studentId: ID) => read(async () => {
    const ctx = await authorize(token, FAMILY);
    const { db, user, school } = ctx;
    const st = assertStudent(ctx, studentId);
    const today = todayISO();
    const on = (m: ModuleKey) => hasModule(school, m);
    const cls = classOf(ctx, st.classId);
    const feesAllowed = on('fees') && (user.role === 'parent' || school.settings.studentsCanSeeFees);
    const invoices = feesAllowed ? inSchool(db.invoices, school).filter((i) => i.studentId === st.id && !i.void).map(invoiceView) : [];
    const published = on('exams') ? inSchool(db.exams, school).filter((e) => e.status === 'published' && e.classIds.includes(st.classId)).sort((a, b) => b.end.localeCompare(a.end))[0] : undefined;
    const att = on('attendance') ? studentAttendanceSummary(ctx, st.id) : null;
    return {
      student: { id: st.id, name: st.name, rollNo: st.rollNo, admissionNo: st.admissionNo, classLabel: label(cls), classTeacher: teacherName(ctx, cls?.classTeacherId ?? null) },
      workingDay: school.settings.workingDays.includes(weekday(today)),
      attendance: att ? { percent: att.percent, totals: att.totals, today: att.days.find((d) => d.date === today)?.mark ?? null } : null,
      today: on('timetable') ? inSchool(db.timetable, school).filter((s) => s.classId === st.classId && s.day === weekday(today)).map((s) => ({ ...slotView(ctx, s), time: school.settings.periods.find((p) => p.n === s.period) })).sort((a, b) => a.period - b.period) : null,
      homework: on('homework') ? homeworkFor(ctx, new Set([st.classId])).filter((h) => h.dueOn >= today).slice(0, 4) : null,
      examsOn: on('exams'),
      result: published ? reportCardFor(ctx, published, st.id) : null,
      nextExam: on('exams') ? inSchool(db.exams, school).filter((e) => e.classIds.includes(st.classId) && e.start >= today).sort((a, b) => a.start.localeCompare(b.start))[0] ?? null : null,
      fees: feesAllowed ? { balance: invoices.reduce((a, i) => a + i.balance, 0), overdue: invoices.filter((i) => i.status === 'overdue').length, nextDue: invoices.filter((i) => i.balance > 0).sort((a, b) => a.dueOn.localeCompare(b.dueOn))[0]?.dueOn ?? null } : null,
      notices: on('communication') ? noticesFor(ctx, st.id).slice(0, 3) : null,
      events: inSchool(db.events, school).filter((e) => e.calendar === 'student' && e.date >= today && e.date <= addDays(today, 30) && (e.type !== 'exam' || on('exams')) && (e.type !== 'deadline' || feesAllowed)).sort((a, b) => a.date.localeCompare(b.date)).slice(0, 4),
    };
  }),

  // ── Standard exports ──
  exportData: (token: string | null, kind: 'students' | 'guardians' | 'attendance' | 'invoices' | 'results', examId?: ID) => read(async () => {
    const ctx = await authorize(token, ['admin']);
    const { db, school } = ctx;
    type Row = Record<string, string | number>;
    let rows: Row[] = [];
    if (kind === 'students') {
      rows = inSchool(db.students, school).map((s) => ({ 'Admission no.': s.admissionNo, Name: s.name, Class: label(classOf(ctx, s.classId)), 'Roll no.': s.rollNo, 'Date of birth': s.dob, Gender: s.gender, Status: s.status, Guardians: db.guardians.filter((g) => g.studentIds.includes(s.id)).map((g) => `${g.name} (${g.phone})`).join('; ') }));
    } else if (kind === 'guardians') {
      rows = inSchool(db.guardians, school).map((g) => ({ Name: g.name, Relation: g.relation, Phone: g.phone, Email: g.email, Children: db.students.filter((s) => g.studentIds.includes(s.id)).map((s) => s.name).join('; ') }));
    } else if (kind === 'attendance') {
      requireModule(school, 'attendance');
      rows = inSchool(db.students, school).filter((s) => s.status === 'enrolled').map((s) => { const a = studentAttendanceSummary(ctx, s.id); return { 'Admission no.': s.admissionNo, Name: s.name, Class: label(classOf(ctx, s.classId)), 'Days recorded': a.days.length, Present: a.totals.present, Late: a.totals.late, Absent: a.totals.absent, 'On leave': a.totals.leave, 'Attendance %': a.percent ?? '' }; });
    } else if (kind === 'invoices') {
      requireModule(school, 'fees');
      rows = inSchool(db.invoices, school).map(invoiceView).map((i) => { const s = db.students.find((x) => x.id === i.studentId); return { 'Invoice no.': i.number, Student: s?.name ?? '', Class: label(classOf(ctx, s?.classId ?? '')), For: i.title, Amount: i.amount, Paid: i.paid, Balance: i.balance, 'Due on': i.dueOn, Status: i.status }; });
    } else {
      requireModule(school, 'exams');
      const e = inSchool(db.exams, school).find((x) => x.id === examId);
      if (!e) throw new ApiError('invalid', 'Choose an exam to export.');
      rows = e.classIds.flatMap((c) => enrolled(ctx, c).map((s) => { const r = reportCardFor(ctx, e, s.id); return { Exam: e.name, Class: r.student.classLabel, 'Roll no.': s.rollNo, Name: s.name, ...Object.fromEntries(r.rows.map((x) => [x.subject, x.score ?? ''])), Total: r.total, 'Out of': r.max, '%': r.percent ?? '', Grade: r.grade }; }));
    }
    return { filename: `${school.code.toLowerCase()}-${kind}-${todayISO()}.csv`, rows };
  }),
};
