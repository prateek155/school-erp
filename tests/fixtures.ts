/**
 * Isolated multi-tenant test fixtures used ONLY by automated tests under `tests/`.
 * Production runtime starts from `createEmptyDatabase()` in `server/src/server/seed.ts`.
 */
import { randomBytes, scryptSync } from 'node:crypto';
import { loginIdFor, loginIdForNumber, portalOfRole, schoolDomain } from '../server/src/domain/accounts';
import type { Database, ModuleKey, Role, School, StaffAttendanceStatus, User } from '../server/src/domain/types';
import { addDays, todayISO, weekday } from '../server/src/lib/dates';
import { DB_VERSION, defaultSettings } from '../server/src/server/seed';

// Test fixtures are built synchronously; production hashing uses async scrypt in passwords.ts.
function hashFixturePassword(password: string, salt = randomBytes(16).toString('hex')): string {
  const N = 16384, r = 8, p = 1;
  const key = scryptSync(password, salt, 32, { N, r, p });
  return `scrypt$${N}$${r}$${p}$${salt}$${key.toString('hex')}`;
}

const TEST_PASSWORDS: Record<string, string> = {
  platform: 'TestOwner@2026',
  admin: 'TestAdmin@2026',
  teacher: 'TestTeach@2026',
  family: 'TestFamily@2026',
};

export const testPasswordFor = (role: Role): string => TEST_PASSWORDS[portalOfRole(role)];

const TEACHERS = ['Anita Deshmukh', 'Rajesh Menon', 'Sunita Rao', 'Vikram Sethi'];
const SUBJECTS: [string, string][] = [
  ['English', 'ENG'],
  ['Hindi', 'HIN'],
  ['Mathematics', 'MAT'],
  ['Science', 'SCI'],
];

interface Spec {
  name: string;
  code: string;
  city: string;
  domain: string;
  principal: string;
  classes: [string, string][];
  modules: ModuleKey[];
  status: School['status'];
  studentsSeeFees?: boolean;
}

export function createTestDb(): Database {
  const db: Database = {
    version: DB_VERSION,
    seq: 1000,
    support: {
      email: 'support@kaksha.test',
      phone: '+91 141 555 0100',
      hours: 'Mon-Sat 9:00-18:00 IST',
      helpNote: 'Contact platform support.',
    },
    schools: [],
    users: [],
    years: [],
    classes: [],
    subjects: [],
    teaching: [],
    teachers: [],
    students: [],
    guardians: [],
    admissions: [],
    attendance: [],
    timetable: [],
    exams: [],
    marks: [],
    invoices: [],
    announcements: [],
    threads: [],
    homework: [],
    events: [],
    audit: [],
    staffAttendance: [],
    staffRequests: [],
    faceTemplates: [],
    kioskDevices: [],
    faceJobs: [],
    fcmTokens: [],
    platformBroadcasts: [],
    sessions: {},
  };

  const id = (p: string) => `${p}_${db.seq++}`;
  const today = todayISO();
  const hashes = new Map<string, string>();
  const addUser = (fields: Omit<User, 'loginId' | 'passwordHash' | 'mustChangePassword'>, number?: string) => {
    const pw = testPasswordFor(fields.role);
    let hash = hashes.get(pw);
    if (!hash) {
      hash = hashFixturePassword(pw);
      hashes.set(pw, hash);
    }
    const school = fields.schoolId ? db.schools.find((s) => s.id === fields.schoolId) : undefined;
    const loginId = number && school && (fields.role === 'student' || fields.role === 'teacher')
      ? loginIdForNumber(number, schoolDomain(school))
      : loginIdFor(fields.id, fields.role);
    const u: User = { ...fields, loginId, passwordHash: hash, mustChangePassword: false };
    db.users.push(u);
    return u;
  };

  addUser({ id: 'usr_platform_1', schoolId: null, role: 'platform', name: 'Platform Owner', email: 'owner@kaksha.test', active: true });

  const build = (spec: Spec) => {
    const settings = defaultSettings();
    if (spec.studentsSeeFees) settings.studentsCanSeeFees = true;
    const school: School = {
      id: id('sch'),
      name: spec.name,
      code: spec.code,
      city: spec.city,
      address: '12 Station Road',
      phone: '+91 98765 00001',
      email: `office@${spec.domain}`,
      domain: spec.domain,
      principal: spec.principal,
      status: spec.status,
      modules: spec.modules,
      subscription: { plan: 'Standard', status: 'active', renewsOn: addDays(today, 90), billingContact: `accounts@${spec.domain}`, notes: '' },
      settings,
      calendarEditors: { teacher: null, student: null },
      createdAt: addDays(today, -200),
    };
    db.schools.push(school);
    const S = school.id;
    const mail = (n: string) => `${n.toLowerCase().replace(/[^a-z0-9]+/g, '.')}@${spec.domain}`;

    db.years.push({ id: id('yr'), schoolId: S, name: '2026-27', start: '2026-04-01', end: '2027-03-31', current: true });
    addUser({ id: id('usr'), schoolId: S, role: 'admin', name: spec.principal, email: mail(spec.principal), active: true });

    const subjects = SUBJECTS.map(([name, code]) => ({ id: id('sub'), schoolId: S, name, code }));
    db.subjects.push(...subjects);

    const teachers = TEACHERS.map((name, i) => ({
      id: id('tch'),
      schoolId: S,
      employeeNo: `${spec.code}-T${String(i + 1).padStart(2, '0')}`,
      name,
      email: mail(name),
      phone: `+91 90000 1000${i}`,
      joinedOn: addDays(today, -300),
      status: 'active' as const,
    }));
    db.teachers.push(...teachers);
    teachers.forEach((t) => addUser({ id: id('usr'), schoolId: S, role: 'teacher', name: t.name, email: t.email, active: true, teacherId: t.id }, t.employeeNo));
    school.calendarEditors.teacher = teachers[0].id;

    // Seed classes where teachers[0] teaches ONLY in class 0 & 1 so class 2 stays outside Anita's scope.
    const classes = spec.classes.map(([grade, section], idx) => ({
      id: id('cls'),
      schoolId: S,
      grade,
      section,
      room: `Room ${101 + idx}`,
      classTeacherId: teachers[idx === 0 ? 0 : Math.min(idx + 1, teachers.length - 1)].id,
    }));
    db.classes.push(...classes);

    classes.forEach((cls, cIdx) => {
      subjects.forEach((sub, sIdx) => {
        const tIdx = cIdx < classes.length - 1
          ? (sIdx === 0 && cIdx === 0 ? 0 : Math.max(1, (cIdx + sIdx) % teachers.length))
          : Math.max(1, (cIdx + sIdx) % teachers.length);
        db.teaching.push({ id: id('tg'), schoolId: S, classId: cls.id, subjectId: sub.id, teacherId: teachers[tIdx].id });
      });
    });

    const studentsInSchool: string[] = [];
    classes.forEach((cls, cIdx) => {
      for (let r = 1; r <= 3; r++) {
        const sId = id('stu');
        const adm = `${spec.code}/2026/${String(cIdx * 10 + r).padStart(3, '0')}`;
        db.students.push({
          id: sId,
          schoolId: S,
          admissionNo: adm,
          name: `Student ${spec.code} ${cIdx + 1}-${r}`,
          dob: '2014-05-10',
          gender: r % 2 === 0 ? 'M' : 'F',
          classId: cls.id,
          rollNo: r,
          address: '10 Main St',
          joinedOn: addDays(today, -100),
          status: 'enrolled',
        });
        addUser({ id: id('usr'), schoolId: S, role: 'student', name: `Student ${spec.code} ${cIdx + 1}-${r}`, email: `${adm.toLowerCase().replace(/[^a-z0-9]+/g, '')}@${spec.domain}`, active: true, studentId: sId }, adm);
        studentsInSchool.push(sId);
      }
    });

    // Multi-child guardian in classes[0] and classes[1] + single-child guardian in last class
    if (classes.length >= 2) {
      const c0Stu = db.students.find((s) => s.classId === classes[0].id)!;
      const c1Stu = db.students.find((s) => s.classId === classes[1].id)!;
      const gId = id('grd');
      db.guardians.push({
        id: gId,
        schoolId: S,
        name: `${spec.code} Multi Parent`,
        relation: 'Mother',
        phone: '+91 98111 00001',
        email: `parent1@${spec.domain}`,
        studentIds: [c0Stu.id, c1Stu.id],
      });
      addUser({ id: id('usr'), schoolId: S, role: 'parent', name: `${spec.code} Multi Parent`, email: `parent1@${spec.domain}`, active: true, guardianId: gId });
    }

    if (spec.modules.includes('exams')) {
      const exDraft = { id: id('exm'), schoolId: S, name: 'Unit Test 1', classIds: classes.map((c) => c.id), start: today, end: addDays(today, 3), maxMarks: 100, status: 'marks_entry' as const };
      const exDone = { id: id('exm'), schoolId: S, name: 'Mid Term', classIds: classes.map((c) => c.id), start: addDays(today, -30), end: addDays(today, -25), maxMarks: 100, status: 'published' as const };
      db.exams.push(exDraft, exDone);
      for (const sId of studentsInSchool) {
        db.marks.push({ id: id('mk'), schoolId: S, examId: exDone.id, studentId: sId, subjectId: subjects[0].id, score: 82 });
      }
    }

    if (spec.modules.includes('fees')) {
      db.invoices.push({
        id: id('inv'),
        schoolId: S,
        number: `${spec.code}-INV-0001`,
        studentId: studentsInSchool[0],
        title: 'Term 1 Tuition',
        amount: 5000,
        issuedOn: addDays(today, -10),
        dueOn: addDays(today, 10),
        void: false,
        payments: [],
      });
    }

    if (spec.code === 'GPS' || spec.code === 'RVA') {
      const attDate = addDays(today, -1);
      const status: StaffAttendanceStatus = settings.workingDays.includes(weekday(attDate)) ? 'present' : 'holiday';
      db.staffAttendance.push({
        id: id('sat'),
        schoolId: S,
        teacherId: teachers[0].id,
        date: attDate,
        status,
        fraction: status === 'present' ? 1 : 0,
        session: 'full',
        checkInAt: `${attDate}T08:25:00`,
        checkOutAt: `${attDate}T15:30:00`,
        method: 'manual',
        liveness: false,
        faceScore: null,
        device: '',
        note: '',
        recordedBy: spec.principal,
        updatedAt: `${attDate}T08:25:00`,
      });
      if (spec.code === 'GPS') {
        db.staffRequests.push({
          id: id('srq'),
          schoolId: S,
          teacherId: teachers[1].id,
          kind: 'half_day',
          date: addDays(today, 2),
          session: 'afternoon',
          reason: 'Medical appointment',
          status: 'pending',
          requestedAt: `${today}T09:00:00`,
          decidedBy: '',
          decidedAt: '',
          decisionNote: '',
        });
      }
    }
  };

  build({
    name: 'Greenfield Public School',
    code: 'GPS',
    city: 'Jaipur',
    domain: 'greenfield.example',
    principal: 'Meenakshi Rathore',
    classes: [['Grade 6', 'A'], ['Grade 7', 'A'], ['Grade 8', 'A']],
    modules: ['core', 'attendance', 'timetable', 'exams', 'fees', 'homework', 'communication', 'face_attendance'],
    status: 'active',
    studentsSeeFees: true,
  });

  build({
    name: 'Riverview Academy',
    code: 'RVA',
    city: 'Pune',
    domain: 'riverside.example',
    principal: 'Suresh Kulkarni',
    classes: [['Grade 5', 'A'], ['Grade 6', 'B']],
    modules: ['core', 'attendance', 'timetable'],
    status: 'active',
  });

  build({
    name: 'Harmony Montessori',
    code: 'HMS',
    city: 'Kochi',
    domain: 'harmony.example',
    principal: 'Teresa Paul',
    classes: [['Grade 1', 'A'], ['Grade 2', 'A']],
    modules: ['core'],
    status: 'suspended',
  });

  return db;
}
