import { sql, type Kysely, type Transaction } from 'kysely';
import { isRetryableTxError } from './errors.js';

/** Database role every application transaction runs as. Grants and RLS are enforced on it. */
export type AppRole = 'app_role' | 'worker_role' | 'backoffice_role';

export interface TenantContext {
  /**
   * Omit for a mode-only context (connector/worker work that is not yet
   * attributed to a merchant, e.g. a suspense receipt for an unknown
   * reference). Tenant RLS policies then match no merchant rows.
   */
  merchantId?: string;
  mode: 'test' | 'live';
}

export interface TxOptions {
  role?: AppRole;
  isolation?: 'read committed' | 'repeatable read' | 'serializable';
  tenant?: TenantContext;
  /** Max attempts for serializable / deadlock retries (default 5). */
  attempts?: number;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Run `fn` in a transaction as a restricted role, optionally scoped to a tenant for RLS.
 * Serialization failures and deadlocks are retried with jittered backoff (NFR-7).
 */
export async function withTx<DB, T>(
  db: Kysely<DB>,
  fn: (trx: Transaction<DB>) => Promise<T>,
  opts: TxOptions = {},
): Promise<T> {
  const attempts = opts.attempts ?? 5;
  const role = opts.role ?? 'app_role';
  for (let attempt = 1; ; attempt++) {
    try {
      return await db
        .transaction()
        .setIsolationLevel(opts.isolation ?? 'read committed')
        .execute(async (trx) => {
          await sql`select set_config('role', ${role}, true)`.execute(trx);
          if (opts.tenant) {
            await sql`select set_config('app.merchant_id', ${opts.tenant.merchantId ?? ''}, true),
                             set_config('app.mode', ${opts.tenant.mode}, true)`.execute(trx);
          }
          return fn(trx);
        });
    } catch (err) {
      if (attempt >= attempts || !isRetryableTxError(err)) throw err;
      const base = Math.min(200, 5 * 2 ** attempt);
      await sleep(base / 2 + Math.random() * base);
    }
  }
}

export function withSerializableTx<DB, T>(
  db: Kysely<DB>,
  fn: (trx: Transaction<DB>) => Promise<T>,
  opts: Omit<TxOptions, 'isolation'> = {},
): Promise<T> {
  return withTx(db, fn, { ...opts, isolation: 'serializable' });
}
