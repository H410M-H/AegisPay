import { createDb, createPool } from '@aegis/db';
import { loadConfig } from './config.js';
import { buildApp } from './http/app.js';
import { systemClock } from './lib/clock.js';
import type { Database } from './lib/db-types.js';

const config = loadConfig();
const pool = createPool({ connectionString: config.DATABASE_URL, applicationName: 'aegis-api' });
const db = createDb<Database>(pool);
const app = await buildApp({ config, db, clock: systemClock });

const shutdown = async (signal: string) => {
  app.log.info({ signal }, 'shutting down');
  await app.close();
  await db.destroy();
  process.exit(0);
};
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));

await app.listen({ port: config.API_PORT, host: config.API_HOST });
