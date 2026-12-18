/**
 * Who signs in where. Every person has one user ID, and the ID's prefix and the portal
 * it opens are fixed by the account's role.
 */
import type { Portal, Role } from './types';

export interface PortalInfo {
  id: Portal;
  label: string;
  short: string;
  roles: Role[];
  /** User ID prefixes that belong to this portal, e.g. ADM for administrators. */
  prefixes: string[];
}

export const PORTALS: PortalInfo[] = [
  { id: 'admin', label: 'School administration', short: 'Admin', roles: ['admin'], prefixes: ['ADM'] },
  { id: 'teacher', label: 'Teacher portal', short: 'Teacher', roles: ['teacher'], prefixes: ['TCH'] },
  { id: 'family', label: 'Student and parent portal', short: 'Student / Parent', roles: ['student', 'parent'], prefixes: ['STU', 'PAR'] },
  { id: 'platform', label: 'Platform owner controls', short: 'Platform', roles: ['platform'], prefixes: ['PLT'] },
];

export const PREFIX_BY_ROLE: Record<Role, string> = {
  platform: 'PLT', admin: 'ADM', teacher: 'TCH', student: 'STU', parent: 'PAR',
};

export const portalInfo = (portal: Portal) => PORTALS.find((p) => p.id === portal)!;

export const portalOfRole = (role: Role): Portal => PORTALS.find((p) => p.roles.includes(role))!.id;

/**
 * Every account created by the office, an admission or a spreadsheet import starts with
 * this password. It must be replaced at the first sign-in.
 */
export const INITIAL_PASSWORD = '123456';

/**
 * Parents and platform staff may change their own password once every this many hours.
 * Administrators, teachers and students get one self-service change, then need a reset
 * (platform owner for administrators; school office or appointed faculty for teachers
 * and students).
 */
export const PASSWORD_CHANGE_COOLDOWN_HOURS = 24;

/**
 * The domain a school signs its teachers and students in with. It is taken from the
 * school's office email (office@greenfield.example → greenfield.example) so an ID
 * carries its school with it and can never open another school's workspace.
 */
export function schoolDomain(school: { domain?: string; email?: string; code: string }): string {
  const fromEmail = (school.email ?? '').split('@')[1]?.trim();
  const domain = school.domain?.trim() || fromEmail || `${school.code}.school`;
  return domain.toLowerCase();
}

/** Sign-in ID for a teacher or student: their employee or admission number at the school's own domain. */
export function loginIdForNumber(number: string, domain: string): string {
  return `${number.trim()}@${domain}`;
}

/**
 * A stable, readable sign-in ID derived from the account's internal id, for the office,
 * parent and platform portals: usr_1019 becomes ADM-1019. Teachers and students use
 * `loginIdForNumber` instead, so their ID carries the school's domain.
 */
export function loginIdFor(userId: string, role: Role): string {
  const suffix = userId.slice(userId.lastIndexOf('_') + 1) || userId;
  return `${PREFIX_BY_ROLE[role]}-${suffix.toUpperCase()}`;
}

/** The password rule, shared by the change-password form and the service layer. Null means it passes. */
export function passwordProblem(password: string): string | null {
  if (!password || password.length < 8) return 'Use at least 8 characters.';
  if (password.length > 72) return 'Use 72 characters or fewer.';
  if (!/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) return 'Use letters and at least one number.';
  return null;
}
