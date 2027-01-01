import { createDb, createPool } from '@aegis/db';
import { loadConfig } from './config.js';
import type { Database } from './lib/db-types.js';
import { seedDemoMerchant } from './modules/identity/index.js';

/**
 * Development seed: currency reference data plus the demo merchant with one
 * test API key (Slice 1 step 1).
 *
 * Idempotent: re-running creates no new merchant and mints no new key. The
 * key secret is printed exactly once, when minted; it is stored only as a
 * peppered hash and cannot be shown again. Pass `--rotate` to revoke the
 * demo test key and mint a replacement (printed once). Refuses production.
 *
 * Deployed seeding: set AEGISPAY_BOOTSTRAP_API_KEY to an operator-generated
 * sk_test_ key (same value the dashboard gets as AEGISPAY_API_KEY). The seed
 * stores only its hash and prints nothing secret, so deploy logs stay clean;
 * remove the bootstrap variable after the first successful seed.
 */
const CURRENCIES: ReadonlyArray<readonly [string, number, string]> = [
  ['PKR', 2, 'Pakistani rupee'],
  ['USD', 2, 'US dollar'],
  ['EUR', 2, 'Euro'],
  ['GBP', 2, 'Pound sterling'],
  ['AED', 2, 'UAE dirham'],
  ['SAR', 2, 'Saudi riyal'],
];

async function main(): Promise<void> {
  const rotate = process.argv.includes('--rotate');
  const config = loadConfig();
  const bootstrapKey = process.env.AEGISPAY_BOOTSTRAP_API_KEY || undefined;
  if (config.NODE_ENV === 'production' && !bootstrapKey) {
    throw new Error(
      'db:seed refuses production without AEGISPAY_BOOTSTRAP_API_KEY (deployed demo bootstrap)',
    );
  }

  const pool = createPool({
    connectionString: config.DATABASE_URL,
    applicationName: 'aegis-seed',
    max: 1,
  });
  try {
    const migrated = await pool.query<{ exists: boolean }>(
      `select to_regclass('ref.currencies') is not null
          and to_regclass('identity.merchants') is not null
          and to_regclass('identity.api_keys') is not null as exists`,
    );
    if (migrated.rows[0]?.exists !== true) {
      throw new Error(
        'identity/ref tables are missing — run `pnpm db:migrate` (or `pnpm db:reset`) first',
      );
    }

    for (const [code, exponent, name] of CURRENCIES) {
      await pool.query(
        `insert into ref.currencies (code, exponent, name)
         values ($1, $2, $3)
         on conflict (code) do update
           set exponent = excluded.exponent, name = excluded.name`,
        [code, exponent, name],
      );
    }

    const count = await pool.query<{ count: string }>(
      'select count(*)::text as count from ref.currencies',
    );
    console.warn(
      `Seeded reference data: ref.currencies now has ${count.rows[0]?.count ?? '?'} rows ` +
        `(${CURRENCIES.map(([code]) => code).join(', ')}).`,
    );

    const db = createDb<Database>(pool);
    const demo = await seedDemoMerchant(db, config.API_KEY_PEPPER, { rotate, bootstrapKey });
    console.warn(`Demo merchant: ${demo.merchantPublicId} (slug: ${demo.slug}, test mode).`);
    if (demo.apiKeyPlaintext) {
      console.warn(
        demo.rotated
          ? 'Rotated demo test API key (previous key revoked). New key, shown once:'
          : 'Demo test API key, shown once — store it now, it cannot be recovered:',
      );
      console.warn(demo.apiKeyPlaintext);
    } else if (bootstrapKey) {
      console.warn(
        'Demo test API key seeded from AEGISPAY_BOOTSTRAP_API_KEY (not printed). ' +
          'If a key already existed it was left unchanged; use --rotate to replace it.',
      );
    } else {
      console.warn(
        'Demo test API key already exists; its secret is not stored and cannot be ' +
          'shown again. Run `pnpm db:seed -- --rotate` to revoke it and mint a new one.',
      );
    }
  } finally {
    await pool.end();
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
