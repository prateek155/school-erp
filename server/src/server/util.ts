import { DEMO_LATENCY_MS } from '../config';
import type { AttendanceMark, ClassRoom, Database, ID, Invoice, School, User } from '../domain/types';
import { nowISO, todayISO } from '../lib/dates';
import { ApiError } from './authz';
import { save } from './db';

let mutationQueue: Promise<void> = Promise.resolve();

function withMutationLock<T>(work: () => Promise<T>): Promise<T> {
  const next = mutationQueue.then(work, work);
  mutationQueue = next.then(() => undefined, () => undefined);
  return next;
}

/** Runs a mutating service function sequentially and persists the updated state to PostgreSQL. */
export const run = <T>(fn: () => T | Promise<T>): Promise<T> =>
  withMutationLock(async () => {
    if (DEMO_LATENCY_MS) await new Promise((r) => setTimeout(r, DEMO_LATENCY_MS));
    const out = await fn();
    await save();
    return out === undefined ? out : structuredClone(out);
  });

/** Runs a read-only service function concurrently without waiting for writes or rewriting PostgreSQL. */
export const read = <T>(fn: () => T | Promise<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    const go = async () => {
      try {
        const out = await fn();
        resolve(out === undefined ? out : structuredClone(out));
      } catch (e) { reject(e); }
    };
    if (DEMO_LATENCY_MS) setTimeout(() => { void go(); }, DEMO_LATENCY_MS); else void go();
  });

export const runAsync = run;

/** Saves only when the function reports a change, serialized cleanly under mutation lock. */
export const runChanged = <T>(fn: () => { value: T; changed: boolean } | Promise<{ value: T; changed: boolean }>): Promise<T> =>
  withMutationLock(async () => {
    if (DEMO_LATENCY_MS) await new Promise((r) => setTimeout(r, DEMO_LATENCY_MS));
    const { value, changed } = await fn();
    if (changed) await save();
    return value === undefined ? value : structuredClone(value);
  });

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
export const str = (v: unknown) => String(v ?? '').trim();

export function log(db: Database, user: User, scope: 'platform' | 'school', schoolId: ID | null, action: string, detail: string) {
  db.audit.push({ id: nid(db, 'aud'), scope, schoolId, at: nowISO(), actor: user.name, actorRole: user.role, action, detail });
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
