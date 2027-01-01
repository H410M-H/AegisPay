import type { Kysely } from 'kysely';
import type { Config } from './config.js';
import type { Database } from './lib/db-types.js';
import {
  DEMO_MERCHANT_SLUG,
  seedDemoMerchant,
  type SeedDemoResult,
} from './modules/identity/index.js';

/**
 * Deployed-demo bootstrap, run by the API itself on boot when
 * AEGISPAY_BOOTSTRAP_API_KEY is set. The old separate seed step's stdout
 * was invisible in Syncbay logs, so a failed/never-run seed left
 * merchants=0 while the API reported ready. This is idempotent, stores
 * only the peppered hash, logs to stderr, and throws on failure so the
 * health check fails loudly. Sandbox test-mode only, never live money.
 */
export async function ensureBootstrapDemoMerchant(
  db: Kysely<Database>,
  config: Config,
): Promise<SeedDemoResult | null> {
  const bootstrapKey = config.AEGISPAY_BOOTSTRAP_API_KEY;
  if (!bootstrapKey) return null;

  const demo = await seedDemoMerchant(db, config.API_KEY_PEPPER, { bootstrapKey });

  const merchants = await db
    .selectFrom('identity.merchants')
    .select('id')
    .where('slug', '=', DEMO_MERCHANT_SLUG)
    .execute();
  const activeKeys = await db
    .selectFrom('identity.api_keys')
    .innerJoin('identity.merchants', 'identity.merchants.id', 'identity.api_keys.merchant_id')
    .select('identity.api_keys.public_id')
    .where('identity.merchants.slug', '=', DEMO_MERCHANT_SLUG)
    .where('identity.api_keys.mode', '=', 'test')
    .where('identity.api_keys.revoked_at', 'is', null)
    .execute();

  if (merchants.length !== 1 || activeKeys.length < 1) {
    throw new Error(
      `bootstrap seed verification failed: merchants=${merchants.length} ` +
        `active_test_keys=${activeKeys.length}`,
    );
  }

  console.warn(
    JSON.stringify({
      level: 'info',
      msg: 'bootstrap demo merchant seeded',
      merchant: demo.merchantPublicId,
      slug: demo.slug,
      rotated: demo.rotated,
      activeTestKeys: activeKeys.length,
    }),
  );
  return demo;
}
