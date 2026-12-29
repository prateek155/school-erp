/**
 * Configures per-portal Web icon, favicon, title, and PWA manifest inside a built Flutter Web
 * output directory (or a destination portal bundle directory).
 *
 * Usage:
 *   node scripts/configure_portal_web.mjs <student|faculty|school-admin|super-admin> [outDir]
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const PORTAL_WEB_META = {
  'student': {
    name: 'Kaksha Student & Parent',
    shortName: 'Kaksha Student',
    title: 'Kaksha ERP · Student & Parent',
    description: 'Kaksha ERP Student & Parent Portal — attendance, timetable, homework, fees & results.',
    themeColor: '#0592FB',
    backgroundColor: '#0F172A',
  },
  'faculty': {
    name: 'Kaksha Faculty Portal',
    shortName: 'Kaksha Faculty',
    title: 'Kaksha ERP · Faculty',
    description: 'Kaksha ERP Faculty Portal — daily registers, classes, marks entry, homework & notices.',
    themeColor: '#4F46E5',
    backgroundColor: '#0F172A',
  },
  'school-admin': {
    name: 'Kaksha School Admin',
    shortName: 'School Admin',
    title: 'Kaksha ERP · School Admin',
    description: 'Kaksha ERP School Administration — students, faculty, admissions, fees & attendance.',
    themeColor: '#0F766E',
    backgroundColor: '#0F172A',
  },
  'super-admin': {
    name: 'Kaksha Super Admin',
    shortName: 'Super Admin',
    title: 'Kaksha ERP · Super Admin',
    description: 'Kaksha ERP Super Admin Control Center — multi-school management, users, modules & audit.',
    themeColor: '#1E3A8A',
    backgroundColor: '#0F172A',
  },
};

const ICON_FILES = [
  'Icon-192.png',
  'Icon-512.png',
  'Icon-maskable-192.png',
  'Icon-maskable-512.png',
];

export function configurePortalWeb(slug, outDir = 'build/web') {
  const meta = PORTAL_WEB_META[slug];
  if (!meta) {
    throw new Error(`Unknown portal slug "${slug}". Expected one of: ${Object.keys(PORTAL_WEB_META).join(', ')}`);
  }

  const dest = path.resolve(outDir);
  if (!existsSync(dest)) {
    throw new Error(`Build output directory does not exist: ${dest}`);
  }

  const srcIconsDir = path.resolve('web', 'portal-icons', slug);
  if (!existsSync(srcIconsDir)) {
    throw new Error(`Portal icons directory missing: ${srcIconsDir}`);
  }

  copyFileSync(path.join(srcIconsDir, 'favicon.png'), path.join(dest, 'favicon.png'));
  copyFileSync(path.join(srcIconsDir, 'Icon-192.png'), path.join(dest, 'apple-touch-icon.png'));

  const destIconsDir = path.join(dest, 'icons');
  mkdirSync(destIconsDir, { recursive: true });
  for (const file of ICON_FILES) {
    copyFileSync(path.join(srcIconsDir, file), path.join(destIconsDir, file));
  }

  const manifest = {
    name: meta.name,
    short_name: meta.shortName,
    start_url: '.',
    display: 'standalone',
    background_color: meta.backgroundColor,
    theme_color: meta.themeColor,
    description: meta.description,
    orientation: 'portrait-primary',
    prefer_related_applications: false,
    icons: [
      { src: 'icons/Icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: 'icons/Icon-512.png', sizes: '512x512', type: 'image/png' },
      { src: 'icons/Icon-maskable-192.png', sizes: '192x192', type: 'image/png', purpose: 'maskable' },
      { src: 'icons/Icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
  writeFileSync(path.join(dest, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');

  const indexPath = path.join(dest, 'index.html');
  if (existsSync(indexPath)) {
    let html = readFileSync(indexPath, 'utf8');
    html = html
      .replace(/<title>.*?<\/title>/i, `<title>${meta.title}</title>`)
      .replace(
        /(name="apple-mobile-web-app-title"\s+content=")[^"]*(")/i,
        `$1${meta.shortName}$2`,
      )
      .replace(
        /(name="description"\s+content=")[^"]*(")/i,
        `$1${meta.description}$2`,
      );
    writeFileSync(indexPath, html, 'utf8');
  }
}

const isEntrypoint = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isEntrypoint) {
  const [, , slug, outDir] = process.argv;
  if (!slug) {
    console.error('Usage: node scripts/configure_portal_web.mjs <student|faculty|school-admin|super-admin> [outDir]');
    process.exit(1);
  }
  configurePortalWeb(slug, outDir || 'build/web');
  console.log(`Configured portal web icons & manifest for "${slug}" in ${outDir || 'build/web'}`);
}
