/** Attendance, timetable, exams, fees, homework, communication, dashboards, exports, and FCM alerts. */
import type { Announcement, AttendanceMark, AttendanceRecord, Exam, ID, ModuleKey, Thread } from '../domain/types';
import { addDays, isValidDate, nowISO, todayISO, weekday } from '../lib/dates';
import { ANY, ApiError, assertCanMarkAttendance, assertClass, assertStudent, assertTeach, authorize, canTeach, classActiveSubjects, classSubjectTeacherIds, type Ctx, editsTimetable, FAMILY, hasClassTeacherAccess, hasModule, notFound, requireModule, scopeClassIds, STAFF, teacherAllowedSubjectsInClass } from './authz';
import { firebaseHooks } from './hooks';
import { getIndex } from './queryIndex';
import { check, countMarks, gradeFor, invoiceView, label, log, need, nid, read, run, str } from './util';
import { broadcastVisibleTo } from './api.core';

const MARKS: AttendanceMark[] = ['present', 'absent', 'late', 'leave'];
const enrolled = (ctx: Ctx, classId: ID) => getIndex(ctx).enrolledByClassId(classId);
const classSubjects = (ctx: Ctx, classId: ID) => classActiveSubjects(ctx, classId);
const classOf = (ctx: Ctx, id: ID) => getIndex(ctx).classById(id);
const subjectOf = (ctx: Ctx, id: ID) => getIndex(ctx).subjectById(id);
const subjectName = (ctx: Ctx, id: ID) => subjectOf(ctx, id)?.name ?? 'General';
const teacherName = (ctx: Ctx, id: ID | null) => getIndex(ctx).teacherById(id)?.name ?? '—';

/** Resolves active user IDs for students and/or their linked guardians. */
function familyUserIdsForStudents(ctx: Ctx, studentIds: ID[], includeStudents = true, includeParents = true): ID[] {
  const idx = getIndex(ctx);
  const stuSet = new Set(studentIds);
  const guardianIds = new Set<ID>();
  if (includeParents) {
    for (const id of stuSet) for (const g of idx.guardiansForStudent(id)) guardianIds.add(g.id);
  }
  return idx.users
    .filter((u) => u.active && (
      (includeStudents && u.role === 'student' && u.studentId && stuSet.has(u.studentId))
      || (includeParents && u.role === 'parent' && u.guardianId && guardianIds.has(u.guardianId))
    ))
    .map((u) => u.id);
}

function schoolAdminUserIds(ctx: Ctx): ID[] {
  return getIndex(ctx).activeAdminUsers().map((u) => u.id);
}

function slotView(ctx: Ctx, s: Ctx['db']['timetable'][number]) {
  return { ...s, subjectName: subjectName(ctx, s.subjectId), teacherName: teacherName(ctx, s.teacherId), classLabel: label(classOf(ctx, s.classId)) };
}

function studentAttendanceSummary(ctx: Ctx, studentId: ID) {
  const idx = getIndex(ctx);
  const records = idx.attendanceForStudent(studentId).filter((a) => a.entries[studentId]);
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

function reportCardSchool(ctx: Ctx, includeLogo = true) {
  const { school } = ctx;
  return {
    name: school.name,
    logo: includeLogo ? (school.logo ?? '') : '',
    address: [school.address, school.city].filter(Boolean).join(', '),
  };
}

function reportCardFor(ctx: Ctx, exam: Exam, studentId: ID, includeLogo = true) {
  const { school } = ctx;
  const idx = getIndex(ctx);
  const st = idx.studentById(studentId)!;
  const rows = classSubjects(ctx, st.classId).map((sub) => {
    const m = idx.markFor(exam.id, studentId, sub.id);
    const p = m ? (m.score / exam.maxMarks) * 100 : null;
    return { subject: sub.name, score: m ? m.score : null, grade: p === null ? '—' : gradeFor(school, p), passed: p === null ? null : p >= school.settings.passPercent };
  });
  const entered = rows.filter((r) => r.score !== null);
  const total = entered.reduce((a, r) => a + (r.score ?? 0), 0);
  const max = entered.length * exam.maxMarks;
  const percent = max ? Math.round((total / max) * 1000) / 10 : null;
  return {
    school: reportCardSchool(ctx, includeLogo),
    exam: { id: exam.id, name: exam.name, maxMarks: exam.maxMarks, status: exam.status, start: exam.start, end: exam.end },
    student: { id: st.id, name: st.name, admissionNo: st.admissionNo, rollNo: st.rollNo, classLabel: label(classOf(ctx, st.classId)) },
    rows, total, max, percent, complete: entered.length === rows.length && rows.length > 0,
    grade: percent === null ? '—' : gradeFor(school, percent),
    passed: entered.length ? entered.every((r) => r.passed) : null,
  };
}

function noticesFor(ctx: Ctx, studentId?: ID) {
  const { user } = ctx;
  const idx = getIndex(ctx);
  const today = todayISO();
  const all = idx.announcements.slice().sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  if (user.role === 'admin') return all;
  const activeOnly = all.filter((a) => !a.expiresOn || a.expiresOn >= today);
  const classes = studentId ? new Set([assertStudent(ctx, studentId).classId]) : idx.scopeClassIds(user);
  const audiences: Announcement['audience'][] = user.role === 'teacher' ? ['everyone', 'staff', 'families'] : ['everyone', 'families'];
  return activeOnly.filter((a) => audiences.includes(a.audience) && (a.classId === null || classes.has(a.classId)));
}

function threadVisible(ctx: Ctx, t: Thread) {
  const { user, school } = ctx;
  const idx = getIndex(ctx);
  if (t.schoolId !== school.id) return false;
  if (user.role === 'admin') return true;
  if (user.role === 'teacher') {
    if (t.startedBy === user.id) return true;
    if (t.to !== 'class_teacher') return false;
    const st = idx.studentById(t.studentId);
    if (!st) return false;
    const cls = idx.classById(st.classId);
    return !!cls && (cls.classTeacherId === user.teacherId || !!user.extraClassIds?.includes(cls.id));
  }
  if (user.role === 'parent') return idx.scopeStudentIds(user).has(t.studentId);
  if (user.role === 'student') return !!user.studentId && t.studentId === user.studentId;
  return false;
}
function threadView(ctx: Ctx, t: Thread) {
  const idx = getIndex(ctx);
  const st = idx.studentById(t.studentId);
  return { ...t, studentName: st?.name ?? '—', classLabel: label(classOf(ctx, st?.classId ?? '')), lastAt: t.messages[t.messages.length - 1]?.at ?? '' };
}

function homeworkFor(ctx: Ctx, classIds: Set<ID>) {
  const { user } = ctx;
  const idx = getIndex(ctx);
  return idx.homework.filter((h) => classIds.has(h.classId)).map((h) => ({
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
    const idx = getIndex(ctx);
    const record = idx.attendanceForClassSubjectDate(classId, sub.id, date) ?? null;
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
      holiday: idx.events.find((e) => e.date === date && e.type === 'holiday')?.title ?? null,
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
    const existing = getIndex(ctx).attendanceForClassSubjectDate(classId, sub.id, date);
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
          const parentIds = familyUserIdsForStudents(ctx, [s.id], false, true);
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
    const { school } = ctx;
    const idx = getIndex(ctx);
    const classes = idx.classes.slice().sort((a, b) => label(a).localeCompare(label(b), undefined, { numeric: true }));
    const registers: Record<string, unknown>[] = [];
    const classSummaries = classes.map((c) => {
      const subs = [...classSubjects(ctx, c.id)];
      const dayRecords = idx.attendanceForClassDate(c.id, date);
      const recordBySubject = new Map<ID, AttendanceRecord>();
      for (const rec of dayRecords) if (rec.subjectId && !recordBySubject.has(rec.subjectId)) recordBySubject.set(rec.subjectId, rec);
      const seenSubIds = new Set(subs.map((s) => s.id));
      for (const rec of dayRecords) {
        if (rec.subjectId && !seenSubIds.has(rec.subjectId)) {
          const s = subjectOf(ctx, rec.subjectId);
          if (s) subs.push(s);
        }
      }
      const strength = enrolled(ctx, c.id).length;
      for (const s of subs) {
        const r = recordBySubject.get(s.id);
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
      return {
        classId: c.id,
        label: label(c),
        classTeacher: teacherName(ctx, c.classTeacherId),
        strength,
        totalSubjects: subs.length,
        takenSubjects: dayRecords.length,
        taken: subs.length > 0 ? dayRecords.length >= subs.length : dayRecords.length > 0,
      };
    });
    return {
      date,
      workingDay: school.settings.workingDays.includes(weekday(date)),
      registers,
      classes: classSummaries,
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
    const { user, school } = ctx;
    const idx = getIndex(ctx);
    let slots = idx.timetable;
    if (q.mine) {
      if (user.role !== 'teacher') throw new ApiError('forbidden', 'Only teachers have a personal teaching timetable.');
      slots = slots.filter((s) => s.teacherId === user.teacherId);
    } else if (q.teacherId) {
      const teacher = idx.teacherById(q.teacherId);
      if (!teacher) throw notFound('Teacher');
      if (!editsTimetable(user, school) && teacher.id !== user.teacherId) {
        throw new ApiError('forbidden', 'This timetable is not assigned to you.');
      }
      slots = slots.filter((s) => s.teacherId === teacher.id);
    } else {
      const cls = editsTimetable(user, school)
        ? idx.classById(q.classId)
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
    const idx = getIndex(ctx);
    const cls = idx.classById(d.classId);
    if (!cls) throw notFound('Class');
    if (!school.settings.workingDays.includes(d.day) || !school.settings.periods.some((p) => p.n === d.period)) throw new ApiError('invalid', 'That day or period is not part of the school week.');
    const previous = idx.timetableForClass(d.classId).find((s) => s.day === d.day && s.period === d.period);
    const othersAllSchools = db.timetable.filter((s) => !(s.schoolId === school.id && s.classId === d.classId && s.day === d.day && s.period === d.period));
    const schoolOthers = othersAllSchools.filter((s) => s.schoolId === school.id);
    if (d.subjectId) {
      const clash = schoolOthers.find((s) => s.day === d.day && s.period === d.period && s.teacherId === d.teacherId);
      const teacher = idx.teacherById(d.teacherId);
      check({
        subjectId: idx.subjectById(d.subjectId) ? false : 'Choose a subject.',
        teacherId: !teacher || teacher.status !== 'active'
          ? 'Choose an active faculty member for this subject.'
          : clash ? `${teacherName(ctx, d.teacherId)} is already teaching ${label(classOf(ctx, clash.classId))} in this period.` : false,
      });
      othersAllSchools.push({ id: nid(db, 'tt'), schoolId: school.id, classId: d.classId, day: d.day, period: d.period, subjectId: d.subjectId, teacherId: d.teacherId });
      // Sync teaching assignment for (classId, subjectId) -> timetable teachers (automatically replacing swapped-out faculty).
      const activeTeacherIds = new Set(othersAllSchools.filter((s) => s.schoolId === school.id && s.classId === d.classId && s.subjectId === d.subjectId).map((s) => s.teacherId));
      db.teaching = db.teaching.filter((t) => !(t.schoolId === school.id && t.classId === d.classId && t.subjectId === d.subjectId && !activeTeacherIds.has(t.teacherId)));
      if (!db.teaching.some((t) => t.schoolId === school.id && t.classId === d.classId && t.subjectId === d.subjectId && t.teacherId === d.teacherId)) {
        db.teaching.push({ id: nid(db, 'tg'), schoolId: school.id, classId: d.classId, subjectId: d.subjectId, teacherId: d.teacherId });
      }
    } else if (previous) {
      // Cleared slot: remove stale teaching assignment if no timetable periods remain for previous (classId, subjectId, teacherId).
      const stillScheduled = schoolOthers.some((s) => s.classId === d.classId && s.subjectId === previous.subjectId && s.teacherId === previous.teacherId);
      if (!stillScheduled) {
        db.teaching = db.teaching.filter((t) => !(t.schoolId === school.id && t.classId === d.classId && t.subjectId === previous.subjectId && t.teacherId === previous.teacherId));
      }
    }
    db.timetable = othersAllSchools;
    log(db, user, 'school', school.id, 'Changed timetable', `${label(cls)}, day ${d.day}, period ${d.period}`);
  }),

  copyTimetable: (token: string | null, fromClassId: ID, toClassId: ID) => run(async () => {
    const ctx = await authorize(token, STAFF, 'timetable');
    const { db, user, school } = ctx;
    if (!editsTimetable(user, school)) {
      throw new ApiError('forbidden', 'Only the teacher assigned to the teacher calendar can change the timetable.');
    }
    const idx = getIndex(ctx);
    const fromCls = idx.classById(fromClassId);
    const toCls = idx.classById(toClassId);
    if (!fromCls || !toCls) throw notFound('Class');
    if (fromClassId === toClassId) throw new ApiError('invalid', 'Choose two different classes.');
    const sourceSlots = idx.timetableForClass(fromClassId);
    if (!sourceSlots.length) throw new ApiError('invalid', `${label(fromCls)} does not have any timetable periods to copy.`);
    const otherClasses = db.timetable.filter((s) => !(s.schoolId === school.id && s.classId === toClassId));
    const clashes: string[] = [];
    const copiedSlots = [];
    for (const src of sourceSlots) {
      const clash = otherClasses.find((s) => s.schoolId === school.id && s.day === src.day && s.period === src.period && s.teacherId === src.teacherId);
      if (clash) {
        clashes.push(`Day ${src.day} P${src.period} (${teacherName(ctx, src.teacherId)})`);
        continue;
      }
      copiedSlots.push({
        id: nid(db, 'tt'), schoolId: school.id, classId: toClassId, day: src.day, period: src.period,
        subjectId: src.subjectId, teacherId: src.teacherId,
      });
    }
    if (!copiedSlots.length && clashes.length) {
      throw new ApiError('invalid', `All periods conflict with existing teacher schedules: ${clashes.slice(0, 3).join(', ')}.`);
    }
    db.timetable = [...otherClasses, ...copiedSlots];
    db.teaching = db.teaching.filter((t) => !(t.schoolId === school.id && t.classId === toClassId));
    const pairs = new Set<string>();
    for (const slot of copiedSlots) {
      const key = `${slot.subjectId}|${slot.teacherId}`;
      if (pairs.add(key)) {
        db.teaching.push({ id: nid(db, 'tg'), schoolId: school.id, classId: toClassId, subjectId: slot.subjectId, teacherId: slot.teacherId });
      }
    }
    log(db, user, 'school', school.id, 'Copied timetable', `${label(fromCls)} → ${label(toCls)} (${copiedSlots.length} periods)`);
    return { copied: copiedSlots.length, skippedClashes: clashes.length };
  }),

  // ── Exams and results ──
  listExams: (token: string | null, studentId?: ID) => read(async () => {
    const ctx = await authorize(token, ANY, 'exams');
    const { user } = ctx;
    const idx = getIndex(ctx);
    const classes = studentId ? new Set([assertStudent(ctx, studentId).classId]) : idx.scopeClassIds(user);
    return idx.exams.filter((e) => user.role === 'admin' || examVisible(ctx, e, classes)).map((e) => ({
      ...e, classLabels: e.classIds.filter((c) => user.role === 'admin' || classes.has(c)).map((c) => label(classOf(ctx, c))).sort(),
    })).sort((a, b) => b.start.localeCompare(a.start));
  }),

  saveExam: (token: string | null, d: { name: string; classIds: ID[]; start: string; end: string; maxMarks: number }, id?: ID) => run(async () => {
    const ctx = await authorize(token, ['admin'], 'exams');
    const { db, user, school } = ctx;
    const idx = getIndex(ctx);
    const classIds = (d.classIds ?? []).filter((c) => !!idx.classById(c));
    const max = Number(d.maxMarks);
    check({
      name: need(d.name, 'the exam name'), classIds: classIds.length ? false : 'Choose at least one class.',
      start: isValidDate(d.start) ? false : 'Enter the first day.', end: !isValidDate(d.end) ? 'Enter the last day.' : d.end < d.start ? 'The last day cannot be before the first day.' : false,
      maxMarks: Number.isFinite(max) && max > 0 && max <= 1000 ? false : 'Enter the maximum marks per subject (1 to 1000).',
    });
    if (id) {
      const e = idx.examById(id);
      if (!e) throw notFound('Exam');
      if (max < Math.max(0, ...idx.marksForExam(id).map((m) => m.score))) check({ maxMarks: 'Marks higher than this have already been entered.' });
      const oldTitle = `${e.name} begins`;
      const oldStart = e.start;
      Object.assign(e, { name: str(d.name), classIds, start: d.start, end: d.end, maxMarks: max });
      for (const evt of idx.events) {
        if (evt.type === 'exam' && evt.title === oldTitle && evt.date === oldStart) {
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
    const ctx = await authorize(token, ['admin'], 'exams');
    const { db, user, school } = ctx;
    const e = getIndex(ctx).examById(id);
    if (!e) throw notFound('Exam');
    e.status = status;
    log(db, user, 'school', school.id, status === 'published' ? 'Published exam results' : status === 'marks_entry' ? 'Opened marks entry' : 'Returned exam to scheduled', e.name);
    if (status === 'published') {
      const classSet = new Set(e.classIds);
      const studentIds = getIndex(ctx).students.filter((s) => s.status === 'enrolled' && classSet.has(s.classId)).map((s) => s.id);
      const targetUsers = familyUserIdsForStudents(ctx, studentIds, true, true);
      firebaseHooks.push({
        userIds: targetUsers,
        title: `Results published: ${e.name}`,
        body: `Report cards for ${e.name} are now available in your portal.`,
        data: { type: 'exam_published', route: '/family/results', examId: e.id },
      });
    }
  }),

  deleteExam: (token: string | null, id: ID) => run(async () => {
    const ctx = await authorize(token, ['admin'], 'exams');
    const { db, user, school } = ctx;
    const e = getIndex(ctx).examById(id);
    if (!e) throw notFound('Exam');
    if (e.status === 'published') throw new ApiError('invalid', 'Published results cannot be deleted. Unpublish the exam first.');
    db.exams = db.exams.filter((x) => x.id !== id);
    db.marks = db.marks.filter((m) => m.examId !== id);
    db.events = db.events.filter((evt) => !(evt.schoolId === school.id && evt.type === 'exam' && evt.title === `${e.name} begins` && evt.date === e.start));
    log(db, user, 'school', school.id, 'Deleted exam and its marks', e.name);
  }),

  examDetail: (token: string | null, id: ID) => read(async () => {
    const ctx = await authorize(token, STAFF, 'exams');
    const idx = getIndex(ctx);
    const e = idx.examById(id);
    const mine = scopeClassIds(ctx);
    if (!e || !examVisible(ctx, e, mine)) throw notFound('Exam');
    return {
      exam: e,
      classes: e.classIds.filter((c) => mine.has(c)).map((c) => {
        const students = enrolled(ctx, c);
        return {
          classId: c, label: label(classOf(ctx, c)), strength: students.length,
          subjects: classSubjects(ctx, c).map((s) => {
            const marked = new Set(idx.marksForExamSubject(id, s.id).map((m) => m.studentId));
            return {
              id: s.id, name: s.name,
              teacher: teacherName(ctx, idx.teachingForClassSubject(c, s.id)[0]?.teacherId ?? null),
              canEnter: canTeach(ctx, c, s.id),
              entered: students.filter((st) => marked.has(st.id)).length,
            };
          }),
        };
      }).sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true })),
    };
  }),

  marksSheet: (token: string | null, examId: ID, classId: ID, subjectId: ID) => read(async () => {
    const ctx = await authorize(token, STAFF, 'exams');
    const idx = getIndex(ctx);
    const e = idx.examById(examId);
    if (!e || !e.classIds.includes(classId)) throw notFound('Exam');
    assertClass(ctx, classId); assertTeach(ctx, classId, subjectId);
    return {
      exam: e, classLabel: label(classOf(ctx, classId)), subjectName: subjectName(ctx, subjectId),
      students: enrolled(ctx, classId).map((s) => ({ id: s.id, name: s.name, rollNo: s.rollNo, score: idx.markFor(examId, s.id, subjectId)?.score ?? null })),
    };
  }),

  saveMarks: (token: string | null, examId: ID, classId: ID, subjectId: ID, scores: Record<ID, number | null>) => run(async () => {
    const ctx = await authorize(token, STAFF, 'exams');
    const { db, user, school } = ctx;
    const idx = getIndex(ctx);
    const e = idx.examById(examId);
    if (!e || !e.classIds.includes(classId)) throw notFound('Exam');
    assertClass(ctx, classId); assertTeach(ctx, classId, subjectId);
    if (e.status === 'scheduled') throw new ApiError('invalid', 'Marks entry has not been opened for this exam yet.');
    if (e.status === 'published' && user.role !== 'admin') throw new ApiError('forbidden', 'Results are published. Ask a school administrator to correct marks.');
    const students = enrolled(ctx, classId);
    const fields: Record<string, string> = {};
    students.forEach((s) => { const v = scores[s.id]; if (v !== null && v !== undefined && !(Number.isFinite(v) && v >= 0 && v <= e.maxMarks)) fields[s.id] = `Enter a number from 0 to ${e.maxMarks}.`; });
    check(fields);
    const updates = new Map<ID, number | null>();
    for (const s of students) {
      const v = scores[s.id];
      if (v === undefined) continue;
      updates.set(s.id, v === null ? null : v);
    }
    let saved = 0;
    if (updates.size) {
      db.marks = db.marks.filter((m) => !(m.examId === examId && m.subjectId === subjectId && updates.has(m.studentId)));
      for (const s of students) {
        if (!updates.has(s.id)) continue;
        const v = updates.get(s.id);
        if (v === null || v === undefined) continue;
        db.marks.push({ id: nid(db, 'mk'), schoolId: school.id, examId, studentId: s.id, subjectId, score: v });
        saved++;
      }
    }
    if (e.status === 'published') log(db, user, 'school', school.id, 'Corrected published marks', `${e.name}, ${label(classOf(ctx, classId))}, ${subjectName(ctx, subjectId)}`);
    return { saved, total: students.length };
  }),

  examResults: (token: string | null, examId: ID, classId: ID) => read(async () => {
    const ctx = await authorize(token, STAFF, 'exams');
    const idx = getIndex(ctx);
    const e = idx.examById(examId);
    if (!e || !e.classIds.includes(classId)) throw notFound('Exam');
    assertClass(ctx, classId);
    // Send the logo once per response instead of repeating it on every student's card.
    return { exam: e, classLabel: label(classOf(ctx, classId)), subjects: classSubjects(ctx, classId).map((s) => s.name), school: reportCardSchool(ctx), rows: enrolled(ctx, classId).map((s) => reportCardFor(ctx, e, s.id, false)) };
  }),

  reportCard: (token: string | null, examId: ID, studentId: ID) => read(async () => {
    const ctx = await authorize(token, ANY, 'exams');
    const st = assertStudent(ctx, studentId);
    const e = getIndex(ctx).examById(examId);
    if (!e || !e.classIds.includes(st.classId)) throw notFound('Exam');
    if (FAMILY.includes(ctx.user.role) && e.status !== 'published') throw new ApiError('forbidden', 'Results for this exam have not been published yet.');
    return reportCardFor(ctx, e, studentId);
  }),

  // ── Fees ──
  listInvoices: (token: string | null) => read(async () => {
    const ctx = await authorize(token, ['admin'], 'fees');
    const idx = getIndex(ctx);
    return idx.invoices.map((i) => {
      const st = idx.studentById(i.studentId);
      return { ...invoiceView(i), studentName: st?.name ?? '—', admissionNo: st?.admissionNo ?? '', classLabel: label(classOf(ctx, st?.classId ?? '')) };
    }).sort((a, b) => b.issuedOn.localeCompare(a.issuedOn) || a.number.localeCompare(b.number));
  }),

  createInvoices: (token: string | null, d: { target: 'student' | 'class'; studentId?: ID; classId?: ID; title: string; amount: number; dueOn: string }) => run(async () => {
    const ctx = await authorize(token, ['admin'], 'fees');
    const { db, user, school } = ctx;
    const idx = getIndex(ctx);
    const amount = Number(d.amount);
    const targetStudent = d.target === 'student' ? idx.studentById(d.studentId) : undefined;
    const targets = d.target === 'class'
      ? (idx.classById(d.classId) ? enrolled(ctx, d.classId!) : [])
      : targetStudent ? [targetStudent] : [];
    check({
      title: need(d.title, 'what the invoice is for'), amount: Number.isFinite(amount) && amount > 0 ? false : 'Enter an amount greater than zero.',
      dueOn: isValidDate(d.dueOn) ? false : 'Enter the due date.',
      [d.target === 'class' ? 'classId' : 'studentId']: targets.length ? false : d.target === 'class' ? 'Choose a class with enrolled students.' : 'Choose a student.',
    });
    let n = idx.invoices.length;
    targets.forEach((s) => db.invoices.push({ id: nid(db, 'inv'), schoolId: school.id, number: `${school.code}-INV-${String(++n).padStart(4, '0')}`, studentId: s.id, title: str(d.title), amount, issuedOn: todayISO(), dueOn: d.dueOn, void: false, payments: [] }));
    log(db, user, 'school', school.id, 'Raised fee invoices', `${str(d.title)}: ${targets.length} invoice${targets.length === 1 ? '' : 's'}`);
    const parentIds = familyUserIdsForStudents(ctx, targets.map((s) => s.id), false, true);
    firebaseHooks.push({
      userIds: parentIds,
      title: `New fee invoice: ${str(d.title)}`,
      body: `Due on ${d.dueOn}. Open Fees in the family portal for invoice details.`,
      data: { type: 'fee_invoice', route: '/family/fees' },
    });
    return { created: targets.length };
  }),

  recordPayment: (token: string | null, invoiceId: ID, d: { amount: number; paidOn: string; method: string; note?: string }) => run(async () => {
    const ctx = await authorize(token, ['admin'], 'fees');
    const { db, user, school } = ctx;
    const idx = getIndex(ctx);
    const inv = idx.invoiceById(invoiceId);
    if (!inv) throw notFound('Invoice');
    const v = invoiceView(inv);
    if (inv.void) throw new ApiError('invalid', 'This invoice is void.');
    const amount = Number(d.amount);
    check({
      amount: !(Number.isFinite(amount) && amount > 0) ? 'Enter an amount greater than zero.' : amount > v.balance ? 'This is more than the balance due.' : false,
      paidOn: !isValidDate(d.paidOn) ? 'Enter the payment date.' : d.paidOn > todayISO() ? 'The payment date cannot be in the future.' : false,
      method: need(d.method, 'how the payment was made'),
    });
    const count = idx.invoices.reduce((a, i) => a + i.payments.length, 0);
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
    const recipients = familyUserIdsForStudents(ctx, [inv.studentId], true, true);
    firebaseHooks.push({
      userIds: recipients,
      title: `Fee payment recorded (${p.receiptNo})`,
      body: `${amount} received on ${p.paidOn} for ${inv.title} (${inv.number}) via ${p.method}.`,
      data: { type: 'fee_payment', route: '/family/fees', receiptNo: p.receiptNo },
    });
    return p;
  }),

  voidInvoice: (token: string | null, id: ID) => run(async () => {
    const ctx = await authorize(token, ['admin'], 'fees');
    const { db, user, school } = ctx;
    const inv = getIndex(ctx).invoiceById(id);
    if (!inv) throw notFound('Invoice');
    if (inv.payments.length) throw new ApiError('invalid', 'An invoice with recorded payments cannot be voided.');
    inv.void = true;
    log(db, user, 'school', school.id, 'Voided fee invoice', inv.number);
  }),

  studentInvoices: (token: string | null, studentId: ID) => read(async () => {
    const ctx = await authorize(token, ['admin', 'parent', 'student'], 'fees');
    const st = assertStudent(ctx, studentId);
    if (ctx.user.role === 'student' && !ctx.school.settings.studentsCanSeeFees) throw new ApiError('forbidden', 'Your school shares fee details with parents and guardians only.');
    const idx = getIndex(ctx);
    return {
      student: { name: st.name, admissionNo: st.admissionNo, classLabel: label(classOf(ctx, st.classId)) },
      school: { name: ctx.school.name, address: [ctx.school.address, ctx.school.city].filter(Boolean).join(', ') },
      invoices: idx.invoicesForStudent(studentId).filter((i) => !i.void).map(invoiceView).sort((a, b) => b.dueOn.localeCompare(a.dueOn)),
    };
  }),

  // ── Announcements ──
  listAnnouncements: (token: string | null, studentId?: ID) => read(async () => {
    const ctx = await authorize(token, ANY, 'communication');
    return noticesFor(ctx, studentId).map((a) => ({ ...a, classLabel: a.classId ? label(classOf(ctx, a.classId)) : '' }));
  }),

  saveAnnouncement: (token: string | null, d: { title: string; body: string; audience: Announcement['audience']; classId: ID | ''; expiresOn?: string | null }, id?: ID) => run(async () => {
    const ctx = await authorize(token, ['admin'], 'communication');
    const { db, user, school } = ctx;
    const idx = getIndex(ctx);
    const exp = str(d.expiresOn);
    check({
      title: need(d.title, 'a title'),
      body: need(d.body, 'the notice text'),
      classId: d.classId && !idx.classById(d.classId) ? 'Choose a class from this school.' : false,
      expiresOn: exp && !isValidDate(exp) ? 'Use YYYY-MM-DD for expiry date.' : false,
    });
    if (id) {
      const existing = idx.announcements.find((x) => x.id === id);
      if (!existing) throw notFound('Notice');
      Object.assign(existing, {
        title: str(d.title),
        body: str(d.body),
        audience: d.audience || 'everyone',
        classId: d.classId || null,
        expiresOn: exp || null,
        updatedAt: nowISO(),
      });
      log(db, user, 'school', school.id, 'Updated notice', existing.title);
      return existing;
    }
    const a: Announcement = {
      id: nid(db, 'ann'), schoolId: school.id, title: str(d.title), body: str(d.body),
      audience: d.audience || 'everyone', classId: d.classId || null, createdBy: user.name, createdAt: nowISO(),
      expiresOn: exp || null,
    };
    db.announcements.push(a);
    log(db, user, 'school', school.id, 'Published notice', a.title);

    const targetIds = new Set<ID>();
    if (a.audience === 'everyone' || a.audience === 'staff') {
      const teachingTeacherIds = a.classId ? new Set(idx.teachingForClass(a.classId).map((t) => t.teacherId)) : null;
      const classTeacherId = a.classId ? idx.classById(a.classId)?.classTeacherId : null;
      for (const u of idx.activeTeacherUsers()) {
        if (!a.classId) { targetIds.add(u.id); continue; }
        const teaches = (!!u.teacherId && teachingTeacherIds!.has(u.teacherId))
          || (!!u.teacherId && classTeacherId === u.teacherId)
          || !!u.extraClassIds?.includes(a.classId);
        if (teaches) targetIds.add(u.id);
      }
    }
    if (a.audience === 'everyone' || a.audience === 'families') {
      const stuIds = idx.students
        .filter((s) => s.status === 'enrolled' && (!a.classId || s.classId === a.classId))
        .map((s) => s.id);
      familyUserIdsForStudents(ctx, stuIds, true, true).forEach((uid) => targetIds.add(uid));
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
    const ctx = await authorize(token, ['admin'], 'communication');
    const { db, user, school } = ctx;
    const a = getIndex(ctx).announcements.find((x) => x.id === id);
    if (!a) throw notFound('Notice');
    db.announcements = db.announcements.filter((x) => x.id !== id);
    log(db, user, 'school', school.id, 'Removed notice', a.title);
  }),

  // ── Requests and messages between families, students, and the school ──
  listThreads: (token: string | null) => read(async () => {
    const ctx = await authorize(token, ANY, 'communication');
    return getIndex(ctx).threads.filter((t) => threadVisible(ctx, t)).map((t) => threadView(ctx, t)).sort((a, b) => b.lastAt.localeCompare(a.lastAt));
  }),

  createThread: (token: string | null, d: { studentId: ID; subject: string; category: Thread['category']; to: Thread['to']; body: string }) => run(async () => {
    const ctx = await authorize(token, ANY, 'communication');
    const { db, user, school } = ctx;
    check({ studentId: d.studentId ? false : 'Choose the student this is about.', subject: need(d.subject, 'a subject'), body: need(d.body, 'your message') });
    const st = assertStudent(ctx, d.studentId);
    const to: Thread['to'] = user.role === 'admin' ? 'office' : user.role === 'teacher' ? 'class_teacher' : d.to === 'office' ? 'office' : 'class_teacher';
    const t: Thread = { id: nid(db, 'thr'), schoolId: school.id, studentId: st.id, subject: str(d.subject), category: d.category || 'general', to, startedBy: user.id, status: 'open', messages: [{ by: user.name, byRole: user.role, userId: user.id, at: nowISO(), body: str(d.body) }] };
    db.threads.push(t);

    const idx = getIndex(ctx);
    const recipients = new Set<ID>();
    if (user.role === 'parent' || user.role === 'student') {
      schoolAdminUserIds(ctx).forEach((id) => recipients.add(id));
      if (to === 'class_teacher') {
        const cls = idx.classById(st.classId);
        const ctUser = cls?.classTeacherId ? idx.usersForTeacher(cls.classTeacherId).find((u) => u.active) : undefined;
        if (ctUser) recipients.add(ctUser.id);
      }
    } else {
      familyUserIdsForStudents(ctx, [st.id], true, true).forEach((id) => recipients.add(id));
    }
    recipients.delete(user.id);
    firebaseHooks.push({
      userIds: [...recipients],
      title: `New request: ${t.subject}`,
      body: `${user.name}: ${str(d.body).slice(0, 120)}`,
      data: { type: 'thread', threadId: t.id },
    });

    return threadView(ctx, t);
  }),

  replyThread: (token: string | null, id: ID, body: string) => run(async () => {
    const ctx = await authorize(token, ANY, 'communication');
    const { user } = ctx;
    const idx = getIndex(ctx);
    const t = idx.threads.find((x) => x.id === id);
    if (!t || !threadVisible(ctx, t)) throw notFound('Conversation');
    check({ body: need(body, 'your reply') });
    t.messages.push({ by: user.name, byRole: user.role, userId: user.id, at: nowISO(), body: str(body) });
    t.status = 'open';

    const recipients = new Set<ID>();
    if (user.role === 'parent' || user.role === 'student') {
      schoolAdminUserIds(ctx).forEach((uid) => recipients.add(uid));
      const st = getIndex(ctx).studentById(t.studentId);
      const cls = st ? getIndex(ctx).classById(st.classId) : undefined;
      const ctUser = cls?.classTeacherId ? getIndex(ctx).usersForTeacher(cls.classTeacherId).find((u) => u.active) : undefined;
      if (ctUser && t.to === 'class_teacher') recipients.add(ctUser.id);
    } else {
      familyUserIdsForStudents(ctx, [t.studentId], true, true).forEach((uid) => recipients.add(uid));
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
    const ctx = await authorize(token, ANY, 'communication');
    const t = getIndex(ctx).threads.find((x) => x.id === id);
    if (!t || !threadVisible(ctx, t)) throw notFound('Conversation');
    t.status = status;
    if (ctx.user.role === 'admin' || ctx.user.role === 'teacher') {
      const recipients = familyUserIdsForStudents(ctx, [t.studentId], true, true).filter((uid) => uid !== ctx.user.id);
      firebaseHooks.push({
        userIds: recipients,
        title: `Request ${status}: ${t.subject}`,
        body: `${ctx.user.name} marked your request as ${status}.`,
        data: { type: 'thread_status', threadId: t.id, status },
      });
    }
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
      const h = getIndex(ctx).homework.find((x) => x.id === id);
      if (!h) throw notFound('Homework');
      if (user.role === 'teacher' && h.teacherId !== user.teacherId) throw new ApiError('forbidden', 'Only the teacher who set this homework can change it.');
      Object.assign(h, vals);
      return h;
    }
    const h = { id: nid(db, 'hw'), schoolId: school.id, ...vals, teacherId: user.teacherId ?? null, createdAt: nowISO(), createdBy: user.name };
    db.homework.push(h);

    const stuIds = enrolled(ctx, d.classId).map((s) => s.id);
    const targets = familyUserIdsForStudents(ctx, stuIds, true, true);
    firebaseHooks.push({
      userIds: targets,
      title: `Homework: ${h.title}`,
      body: `${subjectName(ctx, h.subjectId)} (${label(classOf(ctx, h.classId))}) · Due ${h.dueOn}`,
      data: { type: 'homework', route: '/family/homework', homeworkId: h.id },
    });
    return h;
  }),

  deleteHomework: (token: string | null, id: ID) => run(async () => {
    const ctx = await authorize(token, STAFF, 'homework');
    const { db, user } = ctx;
    const h = getIndex(ctx).homework.find((x) => x.id === id);
    if (!h) throw notFound('Homework');
    if (user.role === 'teacher' && h.teacherId !== user.teacherId) throw new ApiError('forbidden', 'Only the teacher who set this homework can remove it.');
    db.homework = db.homework.filter((x) => x.id !== id);
  }),

  // ── Teacher dashboard and class roster ──
  teacherDashboard: (token: string | null) => read(async () => {
    const ctx = await authorize(token, ['teacher']);
    const { user, school } = ctx;
    const idx = getIndex(ctx);
    const today = todayISO();
    const on = (m: ModuleKey) => hasModule(school, m);
    const mine = idx.scopeClassIds(user);
    const classes = idx.classes.filter((c) => mine.has(c.id));
    const workingDay = school.settings.workingDays.includes(weekday(today));
    const attendanceItems = on('attendance')
      ? classes
          .flatMap((c) =>
            teacherAllowedSubjectsInClass(ctx, c.id).map((sub) => {
              const taken = !!idx.attendanceForClassSubjectDate(c.id, sub.id, today);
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
    const marksToEnter = on('exams') ? idx.exams.filter((e) => e.status === 'marks_entry').flatMap((e) =>
      e.classIds.filter((c) => mine.has(c)).flatMap((c) => classSubjects(ctx, c).filter((s) => canTeach(ctx, c, s.id)).map((s) => {
        const students = enrolled(ctx, c);
        const marked = new Set(idx.marksForExamSubject(e.id, s.id).map((m) => m.studentId));
        const missing = students.filter((st) => !marked.has(st.id)).length;
        return { examId: e.id, examName: e.name, classId: c, classLabel: label(classOf(ctx, c)), subjectId: s.id, subjectName: s.name, missing, total: students.length };
      }))).filter((x) => x.missing > 0) : null;
    return {
      workingDay,
      today: on('timetable') ? (user.teacherId ? idx.timetableForTeacher(user.teacherId) : []).filter((s) => s.day === weekday(today)).map((s) => ({ ...slotView(ctx, s), time: school.settings.periods.find((p) => p.n === s.period) })).sort((a, b) => a.period - b.period) : null,
      classes: classes.map((c) => ({ id: c.id, label: label(c), students: enrolled(ctx, c.id).length, isClassTeacher: c.classTeacherId === user.teacherId, extra: !!user.extraClassIds?.includes(c.id), subjects: teacherAllowedSubjectsInClass(ctx, c.id).map((s) => s.name) })).sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true })),
      attendanceToDo,
      attendanceItems: on('attendance') ? attendanceItems : null,
      marksToEnter,
      homework: on('homework') ? homeworkFor(ctx, mine).filter((h) => h.dueOn >= today && h.teacherId === user.teacherId).slice(0, 5) : null,
      exams: on('exams') ? idx.exams.filter((e) => examVisible(ctx, e, mine) && e.end >= today).sort((a, b) => a.start.localeCompare(b.start)) : null,
      events: idx.events.filter((e) => e.calendar === 'teacher' && e.date >= today && e.date <= addDays(today, 30) && (e.type !== 'exam' || on('exams'))).sort((a, b) => a.date.localeCompare(b.date)).slice(0, 4),
      notices: on('communication') ? noticesFor(ctx).slice(0, 3) : null,
      platformNotices: ctx.db.platformBroadcasts.filter((b) => broadcastVisibleTo(b, user)).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 5),
      saved: [
        ...(on('attendance') ? idx.attendance.filter((a) => a.takenBy === user.name && mine.has(a.classId)).map((a) => ({ at: a.updatedAt, text: `Attendance saved for ${label(classOf(ctx, a.classId))} · ${subjectName(ctx, a.subjectId)}`, date: a.date })) : []),
        ...(on('homework') ? idx.homework.filter((h) => h.teacherId === user.teacherId).map((h) => ({ at: h.createdAt, text: `Homework set for ${label(classOf(ctx, h.classId))}: ${h.title}`, date: '' })) : []),
      ].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 6),
    };
  }),

  classRoster: (token: string | null, classId: ID) => read(async () => {
    const ctx = await authorize(token, STAFF);
    const { user } = ctx;
    const idx = getIndex(ctx);
    const cls = assertClass(ctx, classId);
    return {
      id: cls.id, label: label(cls), room: cls.room, classTeacher: teacherName(ctx, cls.classTeacherId),
      isClassTeacher: cls.classTeacherId === user.teacherId,
      subjects: classSubjects(ctx, classId).map((s) => ({ id: s.id, name: s.name, teacher: teacherName(ctx, idx.teachingForClassSubject(classId, s.id)[0]?.teacherId ?? null) })),
      students: enrolled(ctx, classId).map((s) => {
        const g = idx.guardiansForStudent(s.id)[0];
        const att = hasModule(ctx.school, 'attendance') ? studentAttendanceSummary(ctx, s.id).percent : null;
        return { id: s.id, name: s.name, rollNo: s.rollNo, admissionNo: s.admissionNo, guardian: g ? `${g.name} (${g.relation})` : '—', guardianPhone: g?.phone ?? '', attendance: att };
      }),
    };
  }),

  // ── Student and parent overview ──
  familyOverview: (token: string | null, studentId: ID) => read(async () => {
    const ctx = await authorize(token, FAMILY);
    const { user, school } = ctx;
    const idx = getIndex(ctx);
    const st = assertStudent(ctx, studentId);
    const today = todayISO();
    const on = (m: ModuleKey) => hasModule(school, m);
    const cls = classOf(ctx, st.classId);
    const feesAllowed = on('fees') && (user.role === 'parent' || school.settings.studentsCanSeeFees);
    const invoices = feesAllowed ? idx.invoicesForStudent(st.id).filter((i) => !i.void).map(invoiceView) : [];
    const published = on('exams') ? idx.exams.filter((e) => e.status === 'published' && e.classIds.includes(st.classId)).sort((a, b) => b.end.localeCompare(a.end))[0] : undefined;
    const att = on('attendance') ? studentAttendanceSummary(ctx, st.id) : null;
    return {
      student: { id: st.id, name: st.name, rollNo: st.rollNo, admissionNo: st.admissionNo, classLabel: label(cls), classTeacher: teacherName(ctx, cls?.classTeacherId ?? null) },
      workingDay: school.settings.workingDays.includes(weekday(today)),
      attendance: att ? { percent: att.percent, totals: att.totals, today: att.days.find((d) => d.date === today)?.mark ?? null } : null,
      today: on('timetable') ? idx.timetableForClass(st.classId).filter((s) => s.day === weekday(today)).map((s) => ({ ...slotView(ctx, s), time: school.settings.periods.find((p) => p.n === s.period) })).sort((a, b) => a.period - b.period) : null,
      homework: on('homework') ? homeworkFor(ctx, new Set([st.classId])).filter((h) => h.dueOn >= today).slice(0, 4) : null,
      examsOn: on('exams'),
      result: published ? reportCardFor(ctx, published, st.id) : null,
      nextExam: on('exams') ? idx.exams.filter((e) => e.classIds.includes(st.classId) && e.start >= today).sort((a, b) => a.start.localeCompare(b.start))[0] ?? null : null,
      fees: feesAllowed ? { balance: invoices.reduce((a, i) => a + i.balance, 0), overdue: invoices.filter((i) => i.status === 'overdue').length, nextDue: invoices.filter((i) => i.balance > 0).sort((a, b) => a.dueOn.localeCompare(b.dueOn))[0]?.dueOn ?? null } : null,
      notices: on('communication') ? noticesFor(ctx, st.id).slice(0, 3) : null,
      platformNotices: ctx.db.platformBroadcasts.filter((b) => broadcastVisibleTo(b, user)).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 5),
      events: idx.events.filter((e) => e.calendar === 'student' && e.date >= today && e.date <= addDays(today, 30) && (e.type !== 'exam' || on('exams')) && (e.type !== 'deadline' || feesAllowed)).sort((a, b) => a.date.localeCompare(b.date)).slice(0, 4),
    };
  }),

  // ── Standard exports ──
  exportData: (token: string | null, kind: 'students' | 'guardians' | 'attendance' | 'invoices' | 'results', examId?: ID) => run(async () => {
    const ctx = await authorize(token, ['admin']);
    const { db, user, school } = ctx;
    const idx = getIndex(ctx);
    type Row = Record<string, string | number>;
    let rows: Row[] = [];
    if (kind === 'students') {
      rows = idx.students.map((s) => ({ 'Admission no.': s.admissionNo, Name: s.name, Class: label(classOf(ctx, s.classId)), 'Roll no.': s.rollNo, 'Date of birth': s.dob, Gender: s.gender, Status: s.status, Guardians: idx.guardiansForStudent(s.id).map((g) => `${g.name} (${g.phone})`).join('; ') }));
    } else if (kind === 'guardians') {
      rows = idx.guardians.map((g) => ({ Name: g.name, Relation: g.relation, Phone: g.phone, Email: g.email, Children: idx.students.filter((s) => g.studentIds.includes(s.id)).map((s) => s.name).join('; ') }));
    } else if (kind === 'attendance') {
      requireModule(school, 'attendance');
      rows = idx.students.filter((s) => s.status === 'enrolled').map((s) => { const a = studentAttendanceSummary(ctx, s.id); return { 'Admission no.': s.admissionNo, Name: s.name, Class: label(classOf(ctx, s.classId)), 'Days recorded': a.days.length, Present: a.totals.present, Late: a.totals.late, Absent: a.totals.absent, 'On leave': a.totals.leave, 'Attendance %': a.percent ?? '' }; });
    } else if (kind === 'invoices') {
      requireModule(school, 'fees');
      rows = idx.invoices.map(invoiceView).map((i) => { const s = idx.studentById(i.studentId); return { 'Invoice no.': i.number, Student: s?.name ?? '', Class: label(classOf(ctx, s?.classId ?? '')), For: i.title, Amount: i.amount, Paid: i.paid, Balance: i.balance, 'Due on': i.dueOn, Status: i.status }; });
    } else {
      requireModule(school, 'exams');
      const e = idx.examById(examId ?? '');
      if (!e) throw new ApiError('invalid', 'Choose an exam to export.');
      rows = e.classIds.flatMap((c) => enrolled(ctx, c).map((s) => { const r = reportCardFor(ctx, e, s.id, false); return { Exam: e.name, Class: r.student.classLabel, 'Roll no.': s.rollNo, Name: s.name, ...Object.fromEntries(r.rows.map((x) => [x.subject, x.score ?? ''])), Total: r.total, 'Out of': r.max, '%': r.percent ?? '', Grade: r.grade }; }));
    }
    log(db, user, 'school', school.id, 'Exported CSV report', `${kind} (${rows.length} rows)`);
    return { filename: `${school.code.toLowerCase()}-${kind}-${todayISO()}.csv`, rows };
  }),
};
