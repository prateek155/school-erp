/**
 * Builds the 4 separate Flutter Web bundles (one per hosted portal URL) from the single
 * shared Dart codebase, each with its own portal icon, favicon, title, and PWA manifest:
 *   - build/web_super-admin   (Super Admin / Platform Owner)
 *   - build/web_school-admin  (School Admin)
 *   - build/web_faculty       (Faculty / Teacher)
 *   - build/web_student       (Student & Parent)
 *
 * Usage:
 *   node scripts/build_portals.mjs [--api=https://api.kaksha.app]
 */
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, rmSync } from 'node:fs';
import path from 'node:path';
import { configurePortalWeb } from './configure_portal_web.mjs';

const args = process.argv.slice(2);
const apiArg = args.find((a) => a.startsWith('--api='))?.slice(6) ?? process.env.KAKSHA_API_URL ?? '';

const PORTALS = [
  { name: 'super-admin', target: 'lib/main_platform.dart', out: 'build/web_super-admin' },
  { name: 'school-admin', target: 'lib/main_admin.dart', out: 'build/web_school-admin' },
  { name: 'faculty', target: 'lib/main_faculty.dart', out: 'build/web_faculty' },
  { name: 'student', target: 'lib/main_family.dart', out: 'build/web_student' },
];

for (const p of PORTALS) {
  console.log(`\n=== Building Flutter Web portal: ${p.name} (${p.target}) ===`);
  const cmdArgs = ['build', 'web', '-t', p.target, '--release', '--no-web-resources-cdn'];
  if (apiArg) cmdArgs.push(`--dart-define=API_URL=${apiArg}`);
  if (existsSync('dart_defines.local.json')) cmdArgs.push('--dart-define-from-file=dart_defines.local.json');

  const res = spawnSync('flutter', cmdArgs, { stdio: 'inherit', shell: process.platform === 'win32' });
  if (res.status !== 0) {
    console.error(`Failed building ${p.name}`);
    process.exit(res.status ?? 1);
  }
  const dest = path.resolve(p.out);
  if (existsSync(dest)) rmSync(dest, { recursive: true, force: true });
  cpSync(path.resolve('build/web'), dest, { recursive: true });
  configurePortalWeb(p.name, dest);
  console.log(`Output ready with ${p.name} icon & manifest: ${p.out}`);
}
