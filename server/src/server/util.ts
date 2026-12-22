import { DEMO_LATENCY_MS } from '../config';
import type { AttendanceMark, ClassRoom, Database, ID, Invoice, School, User } from '../domain/types';
import { nowISO, todayISO } from '../lib/dates';
import { ApiError } from './authz';
import { dbLock, pendingChangeCount, save } from './db';
import { cloneValue } from './changeTracker';

/**
 * Runs a mutating service function exclusively against the in-memory database, captures
 * its row-level changes, and persists them without holding the in-memory lock while SQL runs.
 */
export const run = async <T>(fn: () => T | Promise<T>): Promise<T> => {
  const release = await dbLock.acquireWrite();
  let cloned: T;
  let pending: Promise<void> = Promise.resolve();
  try {
    if (DEMO_LATENCY_MS) await new Promise((r) => setTimeout(r, DEMO_LATENCY_MS));
    const out = await fn();
    cloned = (out === undefined ? out : cloneValue(out)) as T;
    pending = save();
  } finally {
    release();
  }
  await pending;
  return cloned;
};

/** Runs a read-only service function concurrently with other reads and consistently vs writes. */
export const read = async <T>(fn: () => T | Promise<T>): Promise<T> => {
  const release = await dbLock.acquireRead();
  let out: T;
  let failed = false;
  let failure: unknown;
  try {
    if (DEMO_LATENCY_MS) await new Promise((r) => setTimeout(r, DEMO_LATENCY_MS));
    const result = await fn();
    out = (result === undefined ? result : cloneValue(result)) as T;
  } catch (e) {
    failed = true;
    failure = e;
  } finally {
    release();
  }
  // Session expiry cleanup / periodic heartbeat touches happen while authenticating a read.
  // They are normally rare; flush them under the write lock so the database never drifts
  // from memory merely because a session was refreshed on a read-only endpoint.
  if (pendingChangeCount() > 0) {
    const flushRelease = await dbLock.acquireWrite();
    try {
      await save();
    } catch (e) {
      if (!failed) { failed = true; failure = e; }
    } finally {
      flushRelease();
    }
  }
  if (failed) throw failure;
  return out!;
};

export const runAsync = run;

/** Saves only when the function reports a change, serialized under the write lock. */
export const runChanged = async <T>(fn: () => { value: T; changed: boolean } | Promise<{ value: T; changed: boolean }>): Promise<T> => {
  const release = await dbLock.acquireWrite();
  let cloned: T;
  let pending: Promise<void> = Promise.resolve();
  try {
    if (DEMO_LATENCY_MS) await new Promise((r) => setTimeout(r, DEMO_LATENCY_MS));
    const { value, changed } = await fn();
    cloned = (value === undefined ? value : cloneValue(value)) as T;
    if (changed) pending = save();
  } finally {
    release();
  }
  await pending;
  return cloned;
};

export const nid = (db: Database, prefix: string): ID => `${prefix}_${db.seq++}`;

type Rule = string | boolean | null | undefined;
export function check(rules: Record<string, Rule>) {
  const fields: Record<string, string> = {};
  for (const [k, v] of Object.entries(rules)) if (typeof v === 'string' && v) fields[k] = v;
  if (Object.keys(fields).length) throw new ApiError('invalid', 'Some details need attention. Check the highlighted fields.', fields);
}
export const need = (v: unknown, label: string): Rule => (String(v ?? '').trim() ? false : `Enter ${label}.`);
export const emailRule = (v: unknown, required = false): Rule => {
  const s = String(v ?? '').trim();
  if (!s) return required ? 'Enter an email address.' : false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s) ? false : 'Enter a valid email address, such as name@example.com.';
};
export const phoneRule = (v: unknown, required = false): Rule => {
  const s = String(v ?? '').trim();
  if (!s) return required ? 'Enter a valid phone number.' : false;
  if (!/^[0-9+\-\s().]+$/.test(s)) return 'Phone number can only include digits, spaces, +, -, and parentheses.';
  const digits = s.replace(/\D/g, '');
  if (digits.length < 7 || digits.length > 15) return 'Enter a phone number with 7 to 15 digits.';
  return false;
};
export const classGradeRule = (v: unknown): Rule => {
  const s = String(v ?? '').trim();
  if (!s) return 'Enter the class name, such as Grade 6.';
  if (s.startsWith('-') || !/[A-Za-z0-9]/.test(s)) return 'Enter a valid class or grade name, such as Grade 6 or Class 10.';
  if (s.length > 40) return 'Keep the class name under 40 characters.';
  return false;
};
export const subjectCodeRule = (v: unknown): Rule => {
  const s = String(v ?? '').trim().toUpperCase();
  if (!s) return 'Enter a short subject code, such as MAT.';
  if (!/^[A-Z0-9_-]{2,10}$/.test(s)) return 'Use 2 to 10 letters, numbers, - or _ (e.g. MAT or SCI_1).';
  return false;
};
export const str = (v: unknown) => String(v ?? '').trim();

const positiveNumber = (value: string | undefined, fallback: number) => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

export const auditRetentionDays = () => positiveNumber(process.env.AUDIT_RETENTION_DAYS, 365);
export const auditMaxEntries = () => Math.floor(positiveNumber(process.env.AUDIT_MAX_ENTRIES, 10_000));

/** Drops audit entries older than the retention window and caps the total audit table size. */
export function trimAudit(db: Database): number {
  const list = db.audit;
  if (!list.length) return 0;
  const max = auditMaxEntries();
  const cutoff = new Date(Date.now() - auditRetentionDays() * 24 * 60 * 60 * 1000).toISOString();
  let drop = 0;
  while (drop < list.length && typeof list[drop].at === 'string' && list[drop].at < cutoff) drop += 1;
  if (list.length - drop > max) drop = list.length - max;
  if (drop > 0) list.splice(0, drop);
  return drop;
}

export function log(db: Database, user: User, scope: 'platform' | 'school', schoolId: ID | null, action: string, detail: string) {
  db.audit.push({ id: nid(db, 'aud'), scope, schoolId, at: nowISO(), actor: user.name, actorRole: user.role, action, detail });
  trimAudit(db);
}

export const label = (c?: ClassRoom | null) => (c ? `${c.grade}-${c.section}` : '—');
export const inSchool = <T extends { schoolId: ID }>(rows: T[], school: School) => rows.filter((r) => r.schoolId === school.id);

export function countMarks(entries: Record<ID, AttendanceMark>) {
  const c = { present: 0, absent: 0, late: 0, leave: 0, total: 0 };
  for (const m of Object.values(entries)) { c[m]++; c.total++; }
  return c;
}

export type InvoiceStatus = 'paid' | 'partial' | 'overdue' | 'due' | 'void';
export function invoiceView(inv: Invoice) {
  const paid = inv.payments.reduce((a, p) => a + p.amount, 0);
  const balance = Math.max(0, inv.amount - paid);
  const status: InvoiceStatus = inv.void ? 'void' : balance === 0 ? 'paid' : inv.dueOn < todayISO() ? 'overdue' : paid > 0 ? 'partial' : 'due';
  return { ...inv, paid, balance, status };
}

export function gradeFor(school: School, percent: number) {
  const bands = [...school.settings.grading].sort((a, b) => b.min - a.min);
  return bands.find((b) => percent >= b.min)?.grade ?? '—';
}
