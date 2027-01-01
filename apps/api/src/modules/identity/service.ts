import type { Kysely, Transaction } from 'kysely';
import type { Database, OpMode } from '../../lib/db-types.js';
import { IdPrefix, publicId } from '../../lib/ids.js';
import { generateApiKey, hashApiKey, parseApiKey } from './keys.js';

export interface CreatedApiKey {
  id: string;
  prefix: string;
  mode: OpMode;
  scopes: string[];
  /** Full secret — return to the merchant once, never persist or log. */
  plaintext: string;
}

export interface CreateApiKeyOptions {
  merchantId: string;
  mode: OpMode;
  pepper: string;
  label?: string;
  scopes?: string[];
  /**
   * Operator-supplied key plaintext (bootstrap seeding only): stored as its
   * peppered hash like a generated key, so the secret never has to be
   * printed to a log to be captured. Must match the key format and mode.
   */
  plaintext?: string | undefined;
}

/**
 * Mint an API key inside the caller's transaction. When the transaction runs
 * as app_role it must already carry the matching tenant context (RLS insert
 * policy); the seed runs as the operator and bypasses RLS.
 */
export async function createApiKey(
  trx: Transaction<Database>,
  opts: CreateApiKeyOptions,
): Promise<CreatedApiKey> {
  const key = opts.plaintext
    ? (() => {
        const parsed = parseApiKey(opts.plaintext);
        if (!parsed || parsed.mode !== opts.mode) {
          throw new Error(`bootstrap API key must be a valid sk_${opts.mode}_ key`);
        }
        return { plaintext: opts.plaintext, prefix: parsed.prefix, mode: opts.mode };
      })()
    : generateApiKey(opts.mode);
  const scopes = opts.scopes ?? ['*'];
  const row = await trx
    .insertInto('identity.api_keys')
    .values({
      public_id: publicId(IdPrefix.apiKey),
      merchant_id: opts.merchantId,
      mode: opts.mode,
      prefix: key.prefix,
      secret_hash: hashApiKey(key.plaintext, opts.pepper),
      scopes,
      label: opts.label ?? null,
    })
    .returning(['public_id', 'prefix', 'mode', 'scopes'])
    .executeTakeFirstOrThrow();
  return {
    id: row.public_id,
    prefix: row.prefix,
    mode: row.mode,
    scopes: row.scopes,
    plaintext: key.plaintext,
  };
}

/** Revoke a key (idempotent). Returns true if this call revoked it. */
export async function revokeApiKey(
  trx: Transaction<Database>,
  keyPublicId: string,
  now: Date,
): Promise<boolean> {
  const rows = await trx
    .updateTable('identity.api_keys')
    .set({ revoked_at: now })
    .where('public_id', '=', keyPublicId)
    .where('revoked_at', 'is', null)
    .returning('public_id')
    .execute();
  return rows.length > 0;
}

/**
 * Platform fee rate for a merchant, read inside the caller's transaction.
 * The transaction's tenant context must already be that merchant: RLS on
 * identity.merchants hides every other merchant (worker_role holds only a
 * column SELECT grant for this lookup, migration 0005). Returns null when
 * the merchant is not visible in the current context.
 */
export async function getMerchantPlatformFeeBps(
  trx: Transaction<Database>,
  merchantId: string,
): Promise<number | null> {
  const row = await trx
    .selectFrom('identity.merchants')
    .select(['id', 'platform_fee_bps'])
    .where('id', '=', merchantId)
    .executeTakeFirst();
  return row ? row.platform_fee_bps : null;
}

export const DEMO_MERCHANT_SLUG = 'demo-store';

export interface SeedDemoResult {
  merchantPublicId: string;
  slug: string;
  /** Set only when a key was minted by this run; print once, then discard. */
  apiKeyPlaintext: string | null;
  rotated: boolean;
}

/**
 * Idempotent demo seed: one merchant (fixed slug) with one active test key.
 * Re-running mints nothing and cannot re-show the secret; `--rotate` revokes
 * the active demo test key(s) and mints a replacement. Runs as the operator
 * connection (seed refuses production), not as app_role.
 */
export async function seedDemoMerchant(
  db: Kysely<Database>,
  pepper: string,
  opts: { rotate?: boolean; bootstrapKey?: string | undefined } = {},
): Promise<SeedDemoResult> {
  return db.transaction().execute(async (trx) => {
    await trx
      .insertInto('identity.merchants')
      .values({
        public_id: publicId(IdPrefix.merchant),
        slug: DEMO_MERCHANT_SLUG,
        display_name: 'Demo Store',
        platform_fee_bps: 20,
      })
      .onConflict((oc) => oc.column('slug').doNothing())
      .execute();
    // Lock the merchant row so concurrent seeds serialize on key minting.
    const merchant = await trx
      .selectFrom('identity.merchants')
      .select(['id', 'public_id'])
      .where('slug', '=', DEMO_MERCHANT_SLUG)
      .forUpdate()
      .executeTakeFirstOrThrow();

    const active = await trx
      .selectFrom('identity.api_keys')
      .select(['public_id', 'secret_hash'])
      .where('merchant_id', '=', merchant.id)
      .where('mode', '=', 'test')
      .where('revoked_at', 'is', null)
      .execute();

    // A supplied bootstrap key is authoritative for the deployed demo: if
    // the active key is not that key (dashboard/API mismatch), replace it
    // instead of silently leaving payment creation unauthenticated.
    const bootstrapMatches =
      opts.bootstrapKey !== undefined &&
      active.some((key) => key.secret_hash === hashApiKey(opts.bootstrapKey!, pepper));
    if (
      active.length > 0 &&
      !opts.rotate &&
      (opts.bootstrapKey === undefined || bootstrapMatches)
    ) {
      return {
        merchantPublicId: merchant.public_id,
        slug: DEMO_MERCHANT_SLUG,
        apiKeyPlaintext: null,
        rotated: false,
      };
    }
    if (active.length > 0) {
      await trx
        .updateTable('identity.api_keys')
        .set({ revoked_at: new Date() })
        .where('merchant_id', '=', merchant.id)
        .where('mode', '=', 'test')
        .where('revoked_at', 'is', null)
        .execute();
    }
    const created = await createApiKey(trx, {
      merchantId: merchant.id,
      mode: 'test',
      pepper,
      label: 'Demo seed key',
      plaintext: opts.bootstrapKey,
    });
    return {
      merchantPublicId: merchant.public_id,
      slug: DEMO_MERCHANT_SLUG,
      // A bootstrap key is already known to the operator; never echo it.
      apiKeyPlaintext: opts.bootstrapKey ? null : created.plaintext,
      rotated: active.length > 0,
    };
  });
}
