import { execFileSync } from 'node:child_process';
import pg from 'pg';
import { OWNER_URL } from '../vitest.config.js';

/** Migrates and empties the separate hankra_test database. Never touches the development database. */
export default async function setup() {
  execFileSync('npx', ['prisma', 'migrate', 'deploy'], { env: { ...process.env, MIGRATION_DATABASE_URL: OWNER_URL }, stdio: 'pipe' });
  const db = new pg.Client({ connectionString: OWNER_URL });
  await db.connect();
  await db.query('TRUNCATE "User", "School" CASCADE');
  await db.end();
}
