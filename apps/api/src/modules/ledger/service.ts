import { sql, type Transaction } from 'kysely';
import type { Database, LedgerAccountKind, OpMode } from '../../lib/db-types.js';
import { AppError, Errors } from '../../lib/errors.js';

/**
 * Thin TypeScript wrapper over ledger.post_entry / ledger.ensure_account
 * (db/functions/ledger_post_entry.sql). The database enforces every
 * invariant -- balanced per currency, idempotency, non-negative normal
 * balances, immutability, tenant context -- this module only validates
 * shape early (so callers get a clean 400 instead of a SQLSTATE) and maps
 * database rejections onto the API error taxonomy. No other module writes
 * ledger tables; application roles cannot write them directly at all.
 *
 * Sign convention: amountMinor is signed minor units, debit positive,
 * credit negative. partner_clearing is debit-normal; merchant_payable,
 * platform_fee and suspense are credit-normal.
 *
 * Every function here must run inside a withTx transaction whose tenant
 * context matches the entry: { merchantId, mode } for merchant entries, or
 * a mode-only context ({ mode }) for unattributed suspense receipts. The
 * database rejects a mismatched context.
 */

export type { LedgerAccountKind };

export interface PostingInput {
  accountId: string;
  /** Signed minor units (debit +, credit -), non-zero. */
  amountMinor: bigint;
  currency: string;
}

export interface PostEntryInput {
  /** Null only for unattributed entries (suspense receipts). */
  merchantId: string | null;
  mode: OpMode;
  idempotencyKey: string;
  template: string;
  reference?: string;
  reversesEntryId?: string;
  postings: PostingInput[];
}

export interface PostEntryResult {
  entryId: string;
  /** True when the idempotency key already existed with this exact payload. */
  replayed: boolean;
}

export interface EnsureAccountInput {
  /** Required for merchant_payable; must be null for platform kinds. */
  merchantId: string | null;
  mode: OpMode;
  kind: LedgerAccountKind;
  currency: string;
}

function pgCode(err: unknown): string | undefined {
  if (typeof err === 'object' && err !== null && 'code' in err) {
    const code = (err as { code: unknown }).code;
    return typeof code === 'string' ? code : undefined;
  }
  return undefined;
}

/** Map ledger SQLSTATEs onto the API taxonomy; rethrow anything else. */
function mapLedgerError(err: unknown): never {
  const code = pgCode(err);
  const message = err instanceof Error ? err.message : '';
  if (code === '23505' && message.includes('idempotency key')) {
    throw new AppError(
      'idempotency_error',
      'idempotency_key_reused',
      'This idempotency key was already used with a different ledger payload.',
    );
  }
  if (code === '23514' && message.includes('insufficient')) {
    throw Errors.conflict('insufficient_balance', message);
  }
  if (code === '23514' || code === '23503') {
    throw Errors.invalid('ledger_entry_rejected', message);
  }
  if (code === '42501') {
    throw Errors.forbidden('ledger_context_mismatch', message);
  }
  throw err;
}

function validatePostings(postings: PostingInput[]): void {
  if (postings.length < 2) {
    throw Errors.invalid('ledger_entry_rejected', 'A ledger entry requires at least 2 postings.');
  }
  const sumByCurrency = new Map<string, bigint>();
  for (const posting of postings) {
    if (typeof posting.amountMinor !== 'bigint' || posting.amountMinor === 0n) {
      throw Errors.invalid(
        'ledger_entry_rejected',
        'Posting amountMinor must be a non-zero bigint of minor units.',
      );
    }
    if (!/^[A-Z]{3}$/.test(posting.currency)) {
      throw Errors.invalid('ledger_entry_rejected', `Invalid currency ${posting.currency}.`);
    }
    sumByCurrency.set(
      posting.currency,
      (sumByCurrency.get(posting.currency) ?? 0n) + posting.amountMinor,
    );
  }
  for (const [currency, sum] of sumByCurrency) {
    if (sum !== 0n) {
      throw Errors.invalid(
        'ledger_entry_rejected',
        `Unbalanced ledger entry: ${currency} postings sum to ${sum}, not zero.`,
      );
    }
  }
}

/** Get-or-create the (merchant, mode, kind, currency) account; returns its id. */
export async function ensureAccount(
  trx: Transaction<Database>,
  input: EnsureAccountInput,
): Promise<string> {
  try {
    const { rows } = await sql<{ account_id: string }>`
      select ledger.ensure_account(
        ${input.merchantId}::uuid, ${input.mode}::public.op_mode,
        ${input.kind}, ${input.currency}::char(3)) as account_id
    `.execute(trx);
    return rows[0]!.account_id;
  } catch (err) {
    return mapLedgerError(err);
  }
}

/**
 * Post one balanced entry atomically. Replaying the same idempotency key
 * with an identical payload returns the original entry with
 * `replayed: true` and changes no balances; the same key with a different
 * payload is an idempotency_error.
 */
export async function postEntry(
  trx: Transaction<Database>,
  input: PostEntryInput,
): Promise<PostEntryResult> {
  validatePostings(input.postings);
  // amount_minor travels as a string so bigint values beyond 2^53 stay exact.
  const postingsJson = JSON.stringify(
    input.postings.map((p) => ({
      account_id: p.accountId,
      amount_minor: p.amountMinor.toString(),
      currency: p.currency,
    })),
  );
  try {
    const { rows } = await sql<{ entry_id: string; replayed: boolean }>`
      select entry_id, replayed from ledger.post_entry(
        ${input.merchantId}::uuid, ${input.mode}::public.op_mode,
        ${input.idempotencyKey}, ${input.template},
        ${input.reference ?? null}, ${postingsJson}::jsonb,
        ${input.reversesEntryId ?? null}::uuid)
    `.execute(trx);
    return { entryId: rows[0]!.entry_id, replayed: rows[0]!.replayed };
  } catch (err) {
    return mapLedgerError(err);
  }
}

/**
 * Normal-direction balance of an account visible to the current tenant
 * context (i.e. the merchant's own payable), or null when the account is
 * not visible -- platform-account balances are operations data, read as
 * backoffice_role, and cross-tenant accounts simply do not exist here.
 */
export async function getAccountBalance(
  trx: Transaction<Database>,
  accountId: string,
): Promise<bigint | null> {
  const row = await trx
    .selectFrom('ledger.balances')
    .select('normal_balance_minor')
    .where('account_id', '=', accountId)
    .executeTakeFirst();
  return row ? row.normal_balance_minor : null;
}

/** Postings of an entry visible to the current tenant context, in leg order. */
export async function listEntryPostings(trx: Transaction<Database>, entryId: string) {
  return trx
    .selectFrom('ledger.postings')
    .select(['id', 'account_id', 'amount_minor', 'currency', 'created_at'])
    .where('entry_id', '=', entryId)
    .orderBy('id')
    .execute();
}

export interface BalanceRow {
  account_id: string;
  kind: LedgerAccountKind;
  currency: string;
  /** Normal-direction balance (credit-normal for merchant_payable). */
  normal_balance_minor: bigint;
}

/**
 * Balances of the tenant's own accounts (dashboard, step 6): RLS on
 * balances + accounts means this is exactly the merchant's payable
 * account(s) in the current mode -- platform balances stay operations
 * data. Read straight from ledger.balances, so dashboard numbers match
 * SQL by construction.
 */
export async function listBalances(trx: Transaction<Database>): Promise<BalanceRow[]> {
  return trx
    .selectFrom('ledger.balances')
    .innerJoin('ledger.accounts', 'ledger.accounts.id', 'ledger.balances.account_id')
    .select([
      'ledger.accounts.id as account_id',
      'ledger.accounts.kind as kind',
      'ledger.accounts.currency as currency',
      'ledger.balances.normal_balance_minor as normal_balance_minor',
    ])
    .orderBy('ledger.accounts.currency')
    .orderBy('ledger.accounts.kind')
    .execute();
}

export interface EntryPostingsRow {
  entry_id: string;
  template: string;
  reference: string | null;
  entry_created_at: Date;
  posting_id: bigint;
  account_id: string;
  /** Null only if the account is invisible; platform kinds are readable since 0007. */
  account_kind: LedgerAccountKind | null;
  amount_minor: bigint;
  currency: string;
  posting_created_at: Date;
}

/**
 * Every entry (with legs) the tenant owns under one reference -- for a
 * payment intent that is its partner_reference, which the capture entry
 * carries (connectors/service.ts). Suspense entries for the same reference
 * are unattributed (merchant_id null) and stay invisible here, as they
 * should: they are operations data, not the merchant's books.
 */
export async function listPostingsForReference(
  trx: Transaction<Database>,
  reference: string,
): Promise<EntryPostingsRow[]> {
  return trx
    .selectFrom('ledger.entries')
    .innerJoin('ledger.postings', 'ledger.postings.entry_id', 'ledger.entries.id')
    .leftJoin('ledger.accounts', 'ledger.accounts.id', 'ledger.postings.account_id')
    .select([
      'ledger.entries.id as entry_id',
      'ledger.entries.template as template',
      'ledger.entries.reference as reference',
      'ledger.entries.created_at as entry_created_at',
      'ledger.postings.id as posting_id',
      'ledger.postings.account_id as account_id',
      'ledger.accounts.kind as account_kind',
      'ledger.postings.amount_minor as amount_minor',
      'ledger.postings.currency as currency',
      'ledger.postings.created_at as posting_created_at',
    ])
    .where('ledger.entries.reference', '=', reference)
    .orderBy('ledger.entries.created_at')
    .orderBy('ledger.postings.id')
    .execute();
}
