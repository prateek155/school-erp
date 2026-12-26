export type ID = string;
export type Role = 'platform' | 'admin' | 'teacher' | 'student' | 'parent';
export type Portal = 'platform' | 'admin' | 'teacher' | 'family';
/** The two calendars a school can keep. */
export type CalendarKind = 'teacher' | 'student';

export type ModuleKey =
  | 'core' | 'attendance' | 'face_attendance' | 'timetable' | 'exams' | 'fees' | 'homework' | 'communication'
  | 'transport' | 'library' | 'hr' | 'inventory' | 'hostel' | 'reports';

export interface Period { n: number; start: string; end: string }
export interface GradeBand { grade: string; min: number }

export interface SchoolSettings {
  locale: string;
  currency: string;
  studentsCanSeeFees: boolean;
  periods: Period[];
  workingDays: number[]; // 1 = Monday … 7 = Sunday
  grading: GradeBand[];
  passPercent: number;
}

export interface Subscription {
  plan: string;
  status: 'trial' | 'active' | 'past_due' | 'cancelled';
  renewsOn: string;
  billingContact: string;
  notes: string;
}

export interface School {
  id: ID; name: string; code: string; city: string; address: string;
  phone: string; email: string; principal: string;
  /** Domain used in teachers' and students' sign-in IDs, e.g. greenfield.example. */
  domain?: string;
  /** Optional school logo stored as a small PNG/JPEG/WebP data URL. */
  logo?: string;
  status: 'active' | 'suspended';
  modules: ModuleKey[];
  subscription: Subscription;
  settings: SchoolSettings;
  /** Teachers the administrator has allowed to edit each calendar. Only this teacher sees editing controls in their portal. */
  calendarEditors: Record<CalendarKind, ID | null>;
  createdAt: string;
}

export interface User {
  id: ID; schoolId: ID | null; role: Role; name: string; email: string; active: boolean;
  /** Unique sign-in ID. Its prefix (ADM, TCH, STU, PAR, PLT) fixes the portal it opens. */
  loginId: string;
  /** Firebase Authentication UID once linked or provisioned. */
  firebaseUid?: string;
  /** scrypt hash for local/test fallback, never sent to the browser. */
  passwordHash: string;
  passwordChangedAt?: string;
  /** True until the person replaces an initial or office-issued password. */
  mustChangePassword?: boolean;
  /** Set when suspended by a platform administrator; cleared upon resume. */
  suspendedReason?: string;
  suspendedAt?: string;
  suspendedBy?: ID;
  teacherId?: ID; studentId?: ID; guardianId?: ID;
  /** Classes a school administrator has explicitly opened to this teacher beyond their assignments. */
  extraClassIds?: ID[];
}

export interface AcademicYear { id: ID; schoolId: ID; name: string; start: string; end: string; current: boolean }
export interface ClassRoom { id: ID; schoolId: ID; grade: string; section: string; classTeacherId: ID | null; room: string }
export interface Subject { id: ID; schoolId: ID; name: string; code: string }
export interface Teaching { id: ID; schoolId: ID; classId: ID; subjectId: ID; teacherId: ID }
export interface Teacher { id: ID; schoolId: ID; employeeNo: string; name: string; email: string; phone: string; joinedOn: string; status: 'active' | 'left' }

export interface Student {
  id: ID; schoolId: ID; admissionNo: string; name: string; dob: string; gender: 'F' | 'M' | 'X';
  classId: ID; rollNo: number; status: 'enrolled' | 'withdrawn'; address: string; joinedOn: string;
  email?: string;
}
export interface Guardian { id: ID; schoolId: ID; name: string; relation: string; phone: string; email: string; studentIds: ID[] }

export interface Admission {
  id: ID; schoolId: ID; applicantName: string; dob: string; gender: 'F' | 'M' | 'X'; classId: ID;
  guardianName: string; guardianRelation: string; guardianPhone: string; guardianEmail: string;
  status: 'applied' | 'accepted' | 'rejected' | 'enrolled'; appliedOn: string; note: string; studentId?: ID;
}

export type AttendanceMark = 'present' | 'absent' | 'late' | 'leave';
export interface AttendanceRecord {
  id: ID; schoolId: ID; classId: ID; subjectId?: ID | null; teacherId?: ID | null; date: string; entries: Record<ID, AttendanceMark>;
  takenBy: string; updatedAt: string;
}

export type StaffAttendanceStatus = 'present' | 'half_day' | 'late' | 'early_leave' | 'leave' | 'absent' | 'holiday';
export type StaffSession = 'full' | 'morning' | 'afternoon';

export interface StaffAttendance {
  id: ID;
  schoolId: ID;
  teacherId: ID;
  date: string;
  status: StaffAttendanceStatus;
  fraction: number;
  session: StaffSession;
  checkInAt: string | null;
  checkOutAt: string | null;
  method: 'face' | 'manual' | 'import';
  liveness: boolean;
  faceScore: number | null;
  device: string;
  note: string;
  recordedBy: string;
  updatedAt: string;
}

export interface StaffRequest {
  id: ID;
  schoolId: ID;
  teacherId: ID;
  kind: 'half_day' | 'leave';
  date: string;
  session: StaffSession;
  reason: string;
  status: 'pending' | 'approved' | 'rejected';
  requestedAt: string;
  decidedBy: string;
  decidedAt: string;
  decisionNote: string;
}

export interface FaceTemplate {
  id: ID;
  schoolId: ID;
  teacherId: ID;
  embedding: number[];
  samples: number;
  quality: number;
  consentAt: string;
  createdAt: string;
  updatedAt: string;
}

export type FacePurpose = 'enroll' | 'check_in' | 'check_out' | 'auto';
export type LivenessAction = 'blink_turn_left' | 'blink_turn_right';
export type KioskCameraStatus = 'unknown' | 'online' | 'offline' | 'error';

export interface KioskDevice {
  id: ID;
  schoolId: ID;
  name: string;
  location: string;
  status: 'active' | 'revoked';
  pairingCodeHash: string;
  pairingCodeExpiresAt: string;
  agentTokenHash: string;
  kioskKeyHash: string;
  pairedAt: string | null;
  kioskLastSeenAt: string | null;
  lastSeenAt: string | null;
  agentVersion: string;
  cameraStatus: KioskCameraStatus;
  cameraDetail: string;
  createdAt: string;
  createdBy: string;
  revokedAt: string;
  revokedBy: string;
}

export type FaceJobStatus = 'pending' | 'processing' | 'completed' | 'failed' | 'cancelled';

export interface FaceJobResult {
  kind: 'enrolled' | 'checked_in' | 'checked_out';
  at: string;
  score?: number;
  checkInAt?: string | null;
  checkOutAt?: string | null;
}

export interface FaceJob {
  id: ID;
  schoolId: ID;
  deviceId: ID;
  teacherId: ID;
  userId: ID;
  purpose: FacePurpose;
  action: LivenessAction;
  status: FaceJobStatus;
  consent: boolean;
  createdAt: string;
  expiresAt: string;
  claimedAt: string;
  completedAt: string;
  error: string;
  result: FaceJobResult | null;
}

export interface TimetableSlot { id: ID; schoolId: ID; classId: ID; day: number; period: number; subjectId: ID; teacherId: ID }

export interface Exam {
  id: ID; schoolId: ID; name: string; classIds: ID[]; start: string; end: string; maxMarks: number;
  status: 'scheduled' | 'marks_entry' | 'published';
}
export interface Mark { id: ID; schoolId: ID; examId: ID; studentId: ID; subjectId: ID; score: number }

export interface Payment { id: ID; amount: number; paidOn: string; method: string; receiptNo: string; recordedBy: string; note?: string }
export interface Invoice {
  id: ID; schoolId: ID; number: string; studentId: ID; title: string; amount: number; dueOn: string;
  issuedOn: string; void: boolean; payments: Payment[];
}

export interface Announcement {
  id: ID; schoolId: ID; title: string; body: string; audience: 'everyone' | 'staff' | 'families';
  classId: ID | null; createdBy: string; createdAt: string;
  expiresOn?: string | null; updatedAt?: string;
}

export interface ThreadMessage { by: string; byRole: Role; userId: ID; at: string; body: string }
export interface Thread {
  id: ID; schoolId: ID; studentId: ID; subject: string;
  category: 'general' | 'leave' | 'fees' | 'documents';
  to: 'office' | 'class_teacher'; startedBy: ID; status: 'open' | 'closed'; messages: ThreadMessage[];
}

export interface Homework {
  id: ID; schoolId: ID; classId: ID; subjectId: ID; teacherId: ID | null; title: string; details: string;
  dueOn: string; createdAt: string; createdBy: string;
}

export interface CalendarEvent {
  id: ID; schoolId: ID; title: string; date: string; type: 'holiday' | 'event' | 'exam' | 'deadline';
  calendar: CalendarKind;
  details?: string;
  createdBy: string;
}

export interface AuditEntry {
  id: ID; scope: 'platform' | 'school'; schoolId: ID | null; at: string; actor: string; actorRole: Role;
  action: string; detail: string;
}

export interface Support { email: string; phone: string; hours: string; helpNote: string }

export interface SessionRecord {
  userId: ID;
  createdAt: string;
  lastSeenAt: string;
}

export interface PlatformBroadcast {
  id: ID;
  schoolId: ID | null;
  audience: 'all' | 'admins' | 'staff' | 'families';
  title: string;
  body: string;
  createdAt: string;
  createdBy: string;
}

export interface FcmTokenRecord {
  id: ID;
  schoolId: ID | null;
  userId: ID;
  token: string;
  platform: 'web' | 'android' | 'ios' | 'other';
  updatedAt: string;
}

export interface Database {
  version: number;
  seq: number;
  support: Support;
  schools: School[]; users: User[]; years: AcademicYear[]; classes: ClassRoom[]; subjects: Subject[];
  teaching: Teaching[]; teachers: Teacher[]; students: Student[]; guardians: Guardian[];
  admissions: Admission[]; attendance: AttendanceRecord[]; timetable: TimetableSlot[]; exams: Exam[];
  marks: Mark[]; invoices: Invoice[]; announcements: Announcement[]; threads: Thread[];
  homework: Homework[]; events: CalendarEvent[]; audit: AuditEntry[];
  staffAttendance: StaffAttendance[]; staffRequests: StaffRequest[]; faceTemplates: FaceTemplate[];
  kioskDevices: KioskDevice[]; faceJobs: FaceJob[];
  fcmTokens: FcmTokenRecord[];
  platformBroadcasts: PlatformBroadcast[];
  sessions: Record<string, SessionRecord>;
}
