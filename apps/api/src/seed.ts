import { createPool } from '@aegis/db';
import { loadConfig } from './config.js';

/**
 * Phase 0 seed: reference data only.
 *
 * There are no identity/merchant/API-key tables yet (Slice 1, step 1), so this
 * deliberately does NOT invent a demo merchant or test keys. It idempotently
 * ensures the currency reference rows from migration 0001 exist, verifies the
 * database has been migrated, and says plainly what is not seeded yet.
 * Safe to run repeatedly; refuses to run in production.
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
  const config = loadConfig();
  if (config.NODE_ENV === 'production') {
    throw new Error('db:seed is a development command and refuses to run in production');
  }

  const pool = createPool({
    connectionString: config.DATABASE_URL,
    applicationName: 'aegis-seed',
    max: 1,
  });
  try {
    const migrated = await pool.query<{ exists: boolean }>(
      `select to_regclass('ref.currencies') is not null as exists`,
    );
    if (migrated.rows[0]?.exists !== true) {
      throw new Error(
        'ref.currencies is missing — run `pnpm db:migrate` (or `pnpm db:reset`) first',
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
    console.log(
      `Seeded reference data: ref.currencies now has ${count.rows[0]?.count ?? '?'} rows ` +
        `(${CURRENCIES.map(([code]) => code).join(', ')}).`,
    );
    console.log(
      'Note: no demo merchant or test API keys yet — identity tables land in Slice 1 step 1, ' +
        'and this seed will create them then.',
    );
  } finally {
    await pool.end();
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
