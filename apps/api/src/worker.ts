import { createDb, createPool } from '@aegis/db';
import { loadConfig } from './config.js';
import { systemClock } from './lib/clock.js';
import type { Database } from './lib/db-types.js';
import { runWebhookWorkerOnce } from './modules/events/index.js';
import { createWorkerHealthServer, resolveWorkerHealthPort } from './worker-health.js';

/**
 * Worker entrypoint: outbox relay + webhook delivery (Slice 1 step 5).
 * Polls Postgres (ADR-0005): each pass fans unpublished outbox rows out to
 * webhook deliveries and attempts every due delivery once, in both modes.
 * Claims use FOR UPDATE SKIP LOCKED under a lease, so running several
 * workers is safe and a killed worker's deliveries are redelivered after
 * the lease expires (at-least-once; receivers dedupe by event id).
 * Timers/reconciliation jobs join here in later slices.
 */
const config = loadConfig();
const pool = createPool({ connectionString: config.DATABASE_URL, applicationName: 'aegis-worker' });
const db = createDb<Database>(pool);
const deps = { config, db, clock: systemClock };

let stopping = false;
let timer: NodeJS.Timeout | undefined;

async function tick(): Promise<void> {
  try {
    const stats = await runWebhookWorkerOnce(deps, {
      maxAttempts: config.WEBHOOK_MAX_ATTEMPTS,
      timeoutMs: config.WEBHOOK_TIMEOUT_MS,
    });
    if (stats.published > 0 || stats.attempted > 0) {
      console.warn(JSON.stringify({ level: 'info', msg: 'webhook relay pass', ...stats }));
    }
  } catch (err) {
    // A failed pass (e.g. database briefly unavailable) must not kill the
    // worker: deliveries stay pending and the next pass retries them.
    console.error(
      JSON.stringify({
        level: 'error',
        msg: 'webhook relay pass failed',
        err: err instanceof Error ? err.message : String(err),
      }),
    );
  } finally {
    if (!stopping) timer = setTimeout(() => void tick(), config.WORKER_POLL_MS);
  }
}

const healthPort = resolveWorkerHealthPort();
const healthServer = createWorkerHealthServer(async () => {
  await pool.query('select 1');
});
await new Promise<void>((resolve, reject) => {
  healthServer.once('error', reject);
  healthServer.listen(healthPort, config.API_HOST, resolve);
});

console.warn(
  JSON.stringify({
    level: 'info',
    msg: 'worker started',
    jobs: ['outbox-relay', 'webhooks'],
    healthPort,
  }),
);
void tick();

const stop = async () => {
  stopping = true;
  if (timer) clearTimeout(timer);
  await new Promise<void>((resolve) => healthServer.close(() => resolve()));
  await db.destroy();
  process.exit(0);
};
process.on('SIGTERM', () => void stop());
process.on('SIGINT', () => void stop());
