/**
 * Production CLI utilities for Kaksha ERP:
 *   npm run setup:superadmin  -> Create a Platform Owner / Super Admin in PostgreSQL & Firebase Auth
 *   npm run db:clean          -> Reset PostgreSQL to a clean empty database (0 demo accounts/schools)
 */
import 'dotenv/config';
import { createInterface } from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { loginIdFor, passwordProblem } from './src/domain/accounts';
import { hashPassword } from './src/server/passwords';
import { createEmptyDatabase, DB_VERSION } from './src/server/seed';
import { bootstrap, createPool, ensureDatabase, saveDatabase } from './database';
import { initFirebaseAdmin, isFirebaseReady, syncFirebaseUser } from './firebase';

const databaseUrl = process.env.DATABASE_URL ?? 'postgresql://postgres@127.0.0.1:5433/kaksha_erp';

function argValue(flag: string): string {
  const eq = process.argv.find((a) => a.startsWith(`--${flag}=`));
  if (eq) return eq.slice(flag.length + 3).trim();
  const idx = process.argv.indexOf(`--${flag}`);
  if (idx >= 0 && idx + 1 < process.argv.length) return process.argv[idx + 1].trim();
  return '';
}

async function main() {
  const cmd = process.argv[2] ?? '';
  if (cmd !== 'create-superadmin' && cmd !== 'db-clean') {
    console.log('Usage:');
    console.log('  npm run db:clean [-- --yes]');
    console.log('  npm run setup:superadmin [-- --name "Your Name" --email "owner@domain.com" --password "StrongPassword"]');
    process.exit(1);
  }

  await ensureDatabase(databaseUrl);
  const pool = createPool(databaseUrl);
  const rl = createInterface({ input, output });

  try {
    if (cmd === 'db-clean') {
      const confirmed = process.argv.includes('--yes');
      if (!confirmed) {
        const answer = (await rl.question('This will erase ALL existing demo/school data in PostgreSQL and leave 0 accounts. Type RESET to continue: ')).trim();
        if (answer !== 'RESET') {
          console.log('Aborted.');
          return;
        }
      }
      const empty = createEmptyDatabase();
      await pool.query(`CREATE TABLE IF NOT EXISTS state (id INTEGER PRIMARY KEY, version INTEGER NOT NULL, data JSONB NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`);
      await pool.query(`CREATE TABLE IF NOT EXISTS fcm_tokens (token TEXT PRIMARY KEY, user_id TEXT NOT NULL, platform TEXT NOT NULL DEFAULT 'web', updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`);
      await pool.query('DELETE FROM fcm_tokens');
      await saveDatabase(pool, empty);
      console.log(`[db] wiped old data and initialized clean production database (schema version ${DB_VERSION}, 0 schools, 0 accounts).`);
      console.log('Next step: run `npm run setup:superadmin` to create your first Super Admin account.');
      return;
    }

    const state = await bootstrap(pool);
    const name = argValue('name') || (await rl.question('Super Admin full name: ')).trim();
    const email = (argValue('email') || (await rl.question('Super Admin email (used for Firebase sign-in & Forgot Password): ')).trim()).toLowerCase();
    const password = argValue('password') || (await rl.question('Password (min 8 chars, include letters & numbers): ')).trim();

    if (!name) throw new Error('Name is required.');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Enter a valid email address.');
    const problem = passwordProblem(password);
    if (problem) throw new Error(problem);
    if (state.users.some((u) => u.email.trim().toLowerCase() === email)) {
      throw new Error(`An account with email ${email} already exists in the database.`);
    }

    const id = `usr_${state.seq++}`;
    const user = {
      id,
      schoolId: null,
      role: 'platform' as const,
      name,
      email,
      active: true,
      loginId: loginIdFor(id, 'platform'),
      passwordHash: hashPassword(password),
      mustChangePassword: false,
    };
    state.users.push(user);
    state.audit.push({
      id: `aud_${state.seq++}`,
      at: new Date().toISOString(),
      scope: 'platform',
      schoolId: null,
      actor: `${name} (CLI)`,
      actorRole: 'platform',
      action: 'Created Super Admin account',
      detail: `${user.loginId} (${user.email})`,
    });

    initFirebaseAdmin();
    await syncFirebaseUser(user, password);
    await saveDatabase(pool, state);

    console.log('');
    console.log('Super Admin account created cleanly:');
    console.log(`  Name:          ${user.name}`);
    console.log(`  User ID:       ${user.loginId}`);
    console.log(`  Email:         ${user.email}`);
    console.log(`  Firebase Auth: ${isFirebaseReady() ? 'Synced & linked cleanly' : 'Skipped (configure FIREBASE_* in .env first)'}`);
    console.log('');
    console.log('You can now sign in on the Platform Owner URL (lib/main_platform.dart) and create your schools & school admins.');
  } finally {
    rl.close();
    await pool.end();
  }
}

main().catch((e) => {
  console.error('[cli] failed:', e instanceof Error ? e.message : e);
  process.exit(1);
});
