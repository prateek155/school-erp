/** Clean production database initializer (0 schools, 0 users — no demo accounts). */
import { DEFAULT_CURRENCY, DEFAULT_LOCALE } from '../config';
import type { Database, SchoolSettings } from '../domain/types';

/** 14: Enable student fee ledger visibility by default on existing schools. */
export const DB_VERSION = 14;

export const defaultSettings = (): SchoolSettings => ({
  locale: DEFAULT_LOCALE,
  currency: DEFAULT_CURRENCY,
  studentsCanSeeFees: true,
  periods: [
    { n: 1, start: '08:00', end: '08:45' },
    { n: 2, start: '08:45', end: '09:30' },
    { n: 3, start: '09:30', end: '10:15' },
    { n: 4, start: '10:45', end: '11:30' },
    { n: 5, start: '11:30', end: '12:15' },
    { n: 6, start: '12:15', end: '13:00' },
  ],
  workingDays: [1, 2, 3, 4, 5, 6],
  grading: [
    { grade: 'A1', min: 91 },
    { grade: 'A2', min: 81 },
    { grade: 'B1', min: 71 },
    { grade: 'B2', min: 61 },
    { grade: 'C', min: 45 },
    { grade: 'D', min: 33 },
    { grade: 'E', min: 0 },
  ],
  passPercent: 33,
});

export function createEmptyDatabase(): Database {
  return {
    version: DB_VERSION,
    seq: 1000,
    support: {
      email: process.env.SUPPORT_EMAIL?.trim() || 'support@kaksha.app',
      phone: process.env.SUPPORT_PHONE?.trim() || '+91 00000 00000',
      hours: process.env.SUPPORT_HOURS?.trim() || 'Monday to Saturday, 9:00 to 18:00 IST',
      helpNote: 'Contact platform support from your school’s registered email address for plan or module changes.',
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
}
