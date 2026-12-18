/**
 * Local PostgreSQL helper for development.
 *
 *   node scripts/pg.mjs init     create a private cluster + database, then start it
 *   node scripts/pg.mjs start    start the cluster
 *   node scripts/pg.mjs stop     stop the cluster
 *   node scripts/pg.mjs status   show whether it is running
 *   node scripts/pg.mjs reset    empty the app schema (restart the API afterwards)
 *
 * The cluster lives in .pgdata and listens on 127.0.0.1:5433 with `trust` auth, so it
 * never touches the machine-wide PostgreSQL service and needs no password.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = path.join(root, '.pgdata');
const logFile = path.join(dataDir, 'server.log');
const port = process.env.PGPORT ?? '5433';
const user = 'postgres';
const database = process.env.PGDATABASE ?? 'kaksha_erp';

function tool(name) {
  if (process.env.PGBIN) return path.join(process.env.PGBIN, process.platform === 'win32' ? `${name}.exe` : name);
  const found = spawnSync('where', [name], { encoding: 'utf8', shell: true });
  if (found.status === 0) {
    const first = found.stdout.split(/\r?\n/).find((line) => line.trim());
    if (first) return first.trim();
  }
  return name;
}

function run(name, args, options = {}) {
  const result = spawnSync(tool(name), args, { stdio: 'inherit', ...options });
  if (result.error) throw result.error;
  return result.status ?? 1;
}

function quiet(name, args) {
  return spawnSync(tool(name), args, { encoding: 'utf8', shell: false });
}

const initialized = () => existsSync(path.join(dataDir, 'PG_VERSION'));

function status() {
  if (!initialized()) return false;
  return quiet('pg_ctl', ['-D', dataDir, 'status']).status === 0;
}

async function waitForReady() {
  for (let i = 0; i < 60; i++) {
    if (quiet('pg_isready', ['-h', '127.0.0.1', '-p', port]).status === 0) return;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error('PostgreSQL did not become ready in time.');
}

function start() {
  if (!initialized()) return init();
  if (status()) {
    console.log(`PostgreSQL is already running on 127.0.0.1:${port}.`);
    return;
  }
  mkdirSync(dataDir, { recursive: true });
  const code = run('pg_ctl', ['-D', dataDir, '-l', logFile, '-o', `-p ${port}`, 'start']);
  if (code !== 0) throw new Error(`pg_ctl start failed (${code}). See ${logFile}`);
  return waitForReady().then(() => console.log(`PostgreSQL started on 127.0.0.1:${port}.`));
}

function createDatabase() {
  const exists = quiet('psql', ['-h', '127.0.0.1', '-p', port, '-U', user, '-d', 'postgres', '-tAc', `SELECT 1 FROM pg_database WHERE datname = '${database}'`]);
  if ((exists.stdout ?? '').trim() === '1') {
    console.log(`Database ${database} already exists.`);
    return;
  }
  const code = run('createdb', ['-h', '127.0.0.1', '-p', port, '-U', user, database]);
  if (code !== 0) throw new Error(`createdb failed (${code}).`);
  console.log(`Database ${database} created.`);
}

async function init() {
  if (!initialized()) {
    mkdirSync(dataDir, { recursive: true });
    console.log(`Creating a local PostgreSQL cluster in ${dataDir}...`);
    const code = run('initdb', ['-D', dataDir, '-U', user, '-A', 'trust', '--encoding', 'UTF8', '--locale', 'C']);
    if (code !== 0) throw new Error(`initdb failed (${code}).`);
  }
  await start();
  createDatabase();
  console.log(`\nDATABASE_URL=postgresql://${user}@127.0.0.1:${port}/${database}`);
}

const command = process.argv[2] ?? 'status';

try {
  if (command === 'init') await init();
  else if (command === 'start') {
    await start();
    createDatabase();
  } else if (command === 'stop') {
    if (!status()) console.log('PostgreSQL is not running.');
    else {
      const code = run('pg_ctl', ['-D', dataDir, 'stop', '-m', 'fast']);
      if (code !== 0) throw new Error(`pg_ctl stop failed (${code}).`);
      console.log('PostgreSQL stopped.');
    }
  } else if (command === 'status') {
    console.log(status() ? `PostgreSQL is running on 127.0.0.1:${port}.` : 'PostgreSQL is not running.');
  } else if (command === 'reset') {
    if (!status()) await start();
    const code = run('psql', ['-h', '127.0.0.1', '-p', port, '-U', user, '-d', database, '-c', 'DROP SCHEMA public CASCADE; CREATE SCHEMA public;']);
    if (code !== 0) throw new Error('Could not reset the schema.');
    console.log('Schema emptied. Restart the API server so it seeds fresh data.');
  } else {
    console.error(`Unknown command: ${command}`);
    process.exit(1);
  }
} catch (e) {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
}
