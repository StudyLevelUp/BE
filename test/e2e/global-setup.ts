import { execSync } from 'node:child_process';
import { config } from 'dotenv';

/** Same database? Compares host, port and database name, ignoring credentials and options. */
function sameDatabase(a: string, b: string): boolean {
  const key = (raw: string) => {
    const url = new URL(raw);
    return `${url.hostname}:${url.port || '5432'}${url.pathname}`;
  };
  return key(a) === key(b);
}

/**
 * Runs once before the e2e files. The suite needs its own PostgreSQL
 * database (TEST_DATABASE_URL; docker compose creates `alcourses_test`).
 * Migrations are applied with `prisma migrate deploy`. The tests only add
 * rows with unique identities; nothing is ever truncated or reset.
 */
export default function setup(): void {
  config({ path: ['.env.local', '.env'], quiet: true });
  const testUrl = process.env.TEST_DATABASE_URL;
  if (!testUrl) {
    throw new Error(
      'Set TEST_DATABASE_URL to a dedicated test database, e.g. ' +
        'postgresql://alcourses:alcourses@localhost:5432/alcourses_test',
    );
  }
  const devUrl = process.env.DATABASE_URL;
  if (devUrl && sameDatabase(devUrl, testUrl)) {
    throw new Error('TEST_DATABASE_URL points at DATABASE_URL. Use a separate test database.');
  }
  execSync('npx prisma migrate deploy', {
    stdio: 'inherit',
    env: { ...process.env, DATABASE_URL: testUrl },
  });
}
