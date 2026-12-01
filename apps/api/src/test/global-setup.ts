import { resetDatabase, dbDir } from '@aegis/db';

/** Recreate the test database from migrations once per test run. */
export default async function setup(): Promise<void> {
  const url =
    process.env.TEST_DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5432/aegis_test';
  process.env.TEST_DATABASE_URL = url;
  await resetDatabase({ connectionString: url, dbDir });
}
