import { createDb, createPool } from '@aegis/db';
import type { Kysely } from 'kysely';
import { loadConfig } from '../config.js';
import { buildApp } from '../http/app.js';
import { FakeClock } from '../lib/clock.js';
import type { Database } from '../lib/db-types.js';
import type { Deps } from '../lib/deps.js';

export const testDbUrl = () =>
  process.env.TEST_DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5432/aegis_test';

export function testDb(): Kysely<Database> {
  return createDb<Database>(createPool({ connectionString: testDbUrl(), max: 20 }));
}

export function testDeps(
  db: Kysely<Database>,
  clock = new FakeClock(),
): Deps & { clock: FakeClock } {
  const config = loadConfig({ NODE_ENV: 'test', DATABASE_URL: testDbUrl(), LOG_LEVEL: 'silent' });
  return { config, db, clock };
}

export async function testApp(deps: Deps) {
  return buildApp(deps, { logger: false });
}
