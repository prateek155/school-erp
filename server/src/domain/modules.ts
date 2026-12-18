import type { ModuleKey } from './types';

export interface ModuleInfo {
  key: ModuleKey;
  name: string;
  description: string;
  /** 'available' modules are built. 'planned' modules are listed for transparency and cannot be switched on. */
  availability: 'available' | 'planned';
  /** Core records underpin every other module and cannot be switched off. */
  required?: boolean;
}

/** The central module catalogue. Each school stores the keys it has enabled in `school.modules`. */
export const MODULES: ModuleInfo[] = [
  { key: 'core', name: 'Core school records', description: 'Students, guardians, teachers, classes, admissions and the school calendar.', availability: 'available', required: true },
  { key: 'attendance', name: 'Attendance', description: 'Daily class registers, oversight and attendance history for families.', availability: 'available' },
  { key: 'face_attendance', name: 'Staff face attendance', description: 'Optional teacher face enrolment and check-in through a paired school camera kiosk. Requires Attendance; manual staff attendance and half-days work without it.', availability: 'available' },
  { key: 'timetable', name: 'Timetable', description: 'Weekly class timetables for staff, students and parents.', availability: 'available' },
  { key: 'exams', name: 'Exams and results', description: 'Exam schedule, marks entry, grading and report cards.', availability: 'available' },
  { key: 'fees', name: 'Fees and payment tracking', description: 'Invoices, recorded payments, balances and receipts.', availability: 'available' },
  { key: 'homework', name: 'Homework and learning materials', description: 'Homework set by teachers and shown to students and parents.', availability: 'available' },
  { key: 'communication', name: 'Communication and announcements', description: 'School notices and requests between families and the school.', availability: 'available' },
  { key: 'transport', name: 'Transport', description: 'Routes, stops and bus allocation.', availability: 'planned' },
  { key: 'library', name: 'Library', description: 'Catalogue, issue and return.', availability: 'planned' },
  { key: 'hr', name: 'Staff HR and payroll', description: 'Payroll, service records and a full leave ledger. Basic staff attendance and half-day approval are part of Attendance.', availability: 'planned' },
  { key: 'inventory', name: 'Inventory', description: 'Stock, purchases and asset tracking.', availability: 'planned' },
  { key: 'hostel', name: 'Hostel', description: 'Rooms, allocation and hostel attendance.', availability: 'planned' },
  { key: 'reports', name: 'Custom reports', description: 'Build and save custom reports. Standard exports are part of core records.', availability: 'planned' },
];

export const moduleInfo = (key: ModuleKey) => MODULES.find((m) => m.key === key)!;
