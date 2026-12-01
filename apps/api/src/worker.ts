import { createDb, createPool } from '@aegis/db';
import { loadConfig } from './config.js';
import { systemClock } from './lib/clock.js';
import type { Database } from './lib/db-types.js';

/** Worker entrypoint: outbox relay, webhook delivery, timers and reconciliation jobs. */
const config = loadConfig();
const pool = createPool({ connectionString: config.DATABASE_URL, applicationName: 'aegis-worker' });
const db = createDb<Database>(pool);
const deps = { config, db, clock: systemClock };
void deps;

console.warn(JSON.stringify({ level: 'info', msg: 'worker started', jobs: [] }));
const stop = async () => {
  await db.destroy();
  process.exit(0);
};
process.on('SIGTERM', () => void stop());
process.on('SIGINT', () => void stop());
