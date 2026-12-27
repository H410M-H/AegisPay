import { createHash } from 'node:crypto';
import { sql, type Transaction } from 'kysely';
import type { Database, OpMode, PaymentIntentStatus } from '../../lib/db-types.js';
import { AppError, Errors, errorBody } from '../../lib/errors.js';
import { ulid } from '../../lib/ids.js';
import { assertTransition, isOpen } from './state-machine.js';

/**
 * Payment intents + HTTP idempotency (Slice 1 step 3).
 *
 * Creation runs inside the caller's withTx transaction (tenant context =
 * the authenticated merchant+mode, so RLS applies) and is idempotent by
 * construction: the http.idempotency_keys row is claimed, the intent is
 * inserted, and the exact response bytes are stored on the claim -- all in
 * one transaction. A concurrent duplicate blocks on the unique index, then
 * replays the committed response; the same key with a different body is a
 * 409 and creates nothing. Domain validation failures (unknown currency,
 * amount below the exponent minimum) are stored and replayed too, so a key
 * is never silently reusable for a different request. Auth and Zod shape
 * failures happen before the claim and do not burn the key.
 */

export const DEFAULT_EXPIRES_IN_SECONDS = 900;
export const MIN_EXPIRES_IN_SECONDS = 60;
export const MAX_EXPIRES_IN_SECONDS = 86_400;
/** SRS FR-DEV-1: keys retained at least 24h. We keep 72h. */
export const IDEMPOTENCY_RETENTION_MS = 72 * 60 * 60 * 1000;

export interface PaymentIntentRow {
  id: string;
  public_id: string;
  merchant_id: string;
  mode: OpMode;
  amount_minor: bigint;
  currency: string;
  status: PaymentIntentStatus;
  order_reference: string | null;
  partner_reference: string;
  methods: string[];
  metadata: Record<string, string>;
  expires_at: Date;
  created_at: Date;
  updated_at: Date;
}

const INTENT_COLUMNS = [
  'id',
  'public_id',
  'merchant_id',
  'mode',
  'amount_minor',
  'currency',
  'status',
  'order_reference',
  'partner_reference',
  'methods',
  'metadata',
  'expires_at',
  'created_at',
  'updated_at',
] as const;

export interface CreatePaymentIntentInput {
  /** Positive minor units (paisa for PKR). */
  amountMinor: bigint;
  currency: string;
  orderReference?: string;
  methods: string[];
  metadata: Record<string, string>;
  expiresInSeconds: number;
}

export interface SerializedPaymentIntent {
  id: string;
  object: 'payment_intent';
  status: PaymentIntentStatus;
  /** Minor units; a string only when beyond the JS safe-integer range. */
  amount: number | string;
  currency: string;
  order_reference: string | null;
  partner_reference: string;
  methods: string[];
  metadata: Record<string, string>;
  checkout_url: string;
  livemode: boolean;
  expires_at: string;
  created_at: string;
  updated_at: string;
}

export function serializePaymentIntent(
  row: PaymentIntentRow,
  checkoutBaseUrl: string,
): SerializedPaymentIntent {
  const base = checkoutBaseUrl.replace(/\/+$/, '');
  return {
    id: row.public_id,
    object: 'payment_intent',
    status: row.status,
    // JSON.parse of the decimal string: exact for safe integers, and money
    // never passes through float arithmetic (eslint money rule).
    amount:
      row.amount_minor <= BigInt(Number.MAX_SAFE_INTEGER)
        ? (JSON.parse(row.amount_minor.toString()) as number)
        : row.amount_minor.toString(),
    currency: row.currency,
    order_reference: row.order_reference,
    partner_reference: row.partner_reference,
    methods: row.methods,
    metadata: row.metadata,
    checkout_url: `${base}/pay/${row.public_id}`,
    livemode: row.mode === 'live',
    expires_at: row.expires_at.toISOString(),
    created_at: row.created_at.toISOString(),
    updated_at: row.updated_at.toISOString(),
  };
}

/** Deterministic JSON (sorted keys) so semantically equal bodies hash equal. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
}

export function requestHash(method: string, path: string, canonicalBody: string): string {
  return createHash('sha256').update(`${method}\n${path}\n${canonicalBody}`).digest('hex');
}

export interface IdempotentCreateOptions {
  merchantId: string;
  mode: OpMode;
  idempotencyKey: string;
  method: string;
  path: string;
  /** For the stored error envelope; a replay returns it byte-identical. */
  requestId: string;
  now: Date;
  checkoutBaseUrl: string;
  input: CreatePaymentIntentInput;
}

export interface IdempotentCreateResult {
  status: number;
  /** Exact response bytes (JSON text). */
  body: string;
  replayed: boolean;
}

/**
 * Create a payment intent under an idempotency key, or replay the stored
 * response. Throws AppError 409 (idempotency_key_reuse) when the key was
 * already used with a different body; the throw rolls back this
 * transaction, which has written nothing.
 */
export async function createPaymentIntentIdempotent(
  trx: Transaction<Database>,
  opts: IdempotentCreateOptions,
): Promise<IdempotentCreateResult> {
  const { input, now } = opts;
  const canonicalBody = canonicalJson({
    amount: input.amountMinor.toString(),
    currency: input.currency,
    order_reference: input.orderReference ?? null,
    methods: input.methods,
    metadata: input.metadata,
    expires_in: input.expiresInSeconds,
  });
  const hash = requestHash(opts.method, opts.path, canonicalBody);
  const keyExpiresAt = new Date(now.getTime() + IDEMPOTENCY_RETENTION_MS);

  const claimed = await trx
    .insertInto('http.idempotency_keys')
    .values({
      merchant_id: opts.merchantId,
      mode: opts.mode,
      idempotency_key: opts.idempotencyKey,
      request_method: opts.method,
      request_path: opts.path,
      request_hash: hash,
      response_status: null,
      response_body: null,
      created_at: now,
      expires_at: keyExpiresAt,
    })
    .onConflict((oc) => oc.columns(['merchant_id', 'mode', 'idempotency_key']).doNothing())
    .returning('id')
    .executeTakeFirst();

  if (!claimed) {
    // Existing key. Lock the row: if a concurrent duplicate is still in
    // flight this waits for it to commit, then sees its stored response.
    const existing = await trx
      .selectFrom('http.idempotency_keys')
      .selectAll()
      .where('merchant_id', '=', opts.merchantId)
      .where('mode', '=', opts.mode)
      .where('idempotency_key', '=', opts.idempotencyKey)
      .forUpdate()
      .executeTakeFirstOrThrow();

    if (existing.expires_at.getTime() > now.getTime()) {
      if (existing.request_hash !== hash) {
        throw new AppError(
          'idempotency_error',
          'idempotency_key_reuse',
          'This Idempotency-Key was already used with a different request body.',
        );
      }
      if (existing.response_status === null || existing.response_body === null) {
        // Committed claim without a response cannot happen (claim, intent
        // and response commit together); treat defensively as in-progress.
        throw new AppError(
          'idempotency_error',
          'request_in_progress',
          'A request with this Idempotency-Key is still in progress.',
        );
      }
      return { status: existing.response_status, body: existing.response_body, replayed: true };
    }

    // Retention expired: reclaim the row in place for this request. The
    // row lock above serializes concurrent reclaimers; the loser then
    // sees the winner's fresh, unexpired row and replays/conflicts.
    await trx
      .updateTable('http.idempotency_keys')
      .set({
        request_method: opts.method,
        request_path: opts.path,
        request_hash: hash,
        response_status: null,
        response_body: null,
        created_at: now,
        expires_at: keyExpiresAt,
      })
      .where('id', '=', existing.id)
      .execute();
  }

  let status: number;
  let body: string;
  try {
    const row = await insertPaymentIntent(trx, opts);
    status = 201;
    body = JSON.stringify(serializePaymentIntent(row, opts.checkoutBaseUrl));
  } catch (err) {
    if (!(err instanceof AppError) || err.status >= 500) throw err;
    // Domain validation failure: store and replay it like a success, so
    // the key cannot be reused for a different body afterwards.
    status = err.status;
    body = JSON.stringify(errorBody(err, opts.requestId));
  }

  await trx
    .updateTable('http.idempotency_keys')
    .set({ response_status: status, response_body: body })
    .where('merchant_id', '=', opts.merchantId)
    .where('mode', '=', opts.mode)
    .where('idempotency_key', '=', opts.idempotencyKey)
    .execute();

  return { status, body, replayed: false };
}

async function insertPaymentIntent(
  trx: Transaction<Database>,
  opts: IdempotentCreateOptions,
): Promise<PaymentIntentRow> {
  const { input, now } = opts;

  // Amount/currency validation against ref.currencies: the currency must
  // exist and the amount must be at least one major unit (10^exponent
  // minor units -- 100 paisa for PKR, 1 for a zero-exponent currency).
  const currency = await trx
    .selectFrom('ref.currencies')
    .select(['code', 'exponent'])
    .where('code', '=', input.currency)
    .executeTakeFirst();
  if (!currency) {
    throw Errors.invalid(
      'currency_unsupported',
      `Currency ${input.currency} is not supported.`,
      'currency',
    );
  }
  const minimumMinor = 10n ** BigInt(currency.exponent);
  if (input.amountMinor < minimumMinor) {
    throw Errors.invalid(
      'amount_below_minimum',
      `Amount must be at least ${minimumMinor} minor units (one major unit of ${input.currency}).`,
      'amount',
    );
  }

  const row = await trx
    .insertInto('payments.payment_intents')
    .values({
      public_id: `pi_${ulid(now.getTime())}`,
      merchant_id: opts.merchantId,
      mode: opts.mode,
      amount_minor: input.amountMinor,
      currency: input.currency,
      status: 'requires_payment',
      order_reference: input.orderReference ?? null,
      partner_reference: `pr_${ulid(now.getTime())}`,
      methods: input.methods,
      metadata: input.metadata,
      expires_at: new Date(now.getTime() + input.expiresInSeconds * 1000),
      created_at: now,
      updated_at: now,
    })
    .returning(INTENT_COLUMNS)
    .executeTakeFirstOrThrow();
  return row as PaymentIntentRow;
}

/**
 * Fetch an intent visible to the current tenant context, applying lazy
 * expiry: an open intent at/past expires_at (injected clock) transitions
 * to expired in this transaction and is returned as expired. Returns null
 * for unknown, cross-tenant and cross-mode ids alike (RLS hides them).
 */
export async function getPaymentIntent(
  trx: Transaction<Database>,
  publicId: string,
  now: Date,
): Promise<PaymentIntentRow | null> {
  const row = await trx
    .selectFrom('payments.payment_intents')
    .select(INTENT_COLUMNS)
    .where('public_id', '=', publicId)
    .forUpdate()
    .executeTakeFirst();
  if (!row) return null;
  const intent = row as PaymentIntentRow;
  if (isOpen(intent.status) && now.getTime() >= intent.expires_at.getTime()) {
    return applyTransition(trx, intent, 'expired', now);
  }
  return intent;
}

/**
 * Move an intent to a new status through the state machine. Locks the row
 * so concurrent transitions serialize; illegal moves throw 409
 * invalid_state_transition. Used by the step 4 connector (partner
 * reference variant, worker_role mode-only context) and by tests.
 */
export async function transitionPaymentIntent(
  trx: Transaction<Database>,
  publicId: string,
  to: PaymentIntentStatus,
  now: Date,
): Promise<PaymentIntentRow> {
  const row = await trx
    .selectFrom('payments.payment_intents')
    .select(INTENT_COLUMNS)
    .where('public_id', '=', publicId)
    .forUpdate()
    .executeTakeFirst();
  if (!row) throw Errors.notFound('payment_intent', 'id');
  return applyTransition(trx, row as PaymentIntentRow, to, now);
}

/**
 * Fetch and lock an intent by partner reference, or null when no intent
 * with that reference is visible in the current context. The step 4
 * connector runs as worker_role with a mode-only context, so an intent in
 * the other mode is invisible here and its callback is treated as an
 * unknown reference (suspense) -- a test-mode partner can never succeed a
 * live intent. The row lock serializes concurrent callbacks for the same
 * intent; transitions then go through transitionPaymentIntent.
 */
export async function getPaymentIntentByPartnerReferenceForUpdate(
  trx: Transaction<Database>,
  partnerReference: string,
): Promise<PaymentIntentRow | null> {
  const row = await trx
    .selectFrom('payments.payment_intents')
    .select(INTENT_COLUMNS)
    .where('partner_reference', '=', partnerReference)
    .forUpdate()
    .executeTakeFirst();
  return row ? (row as PaymentIntentRow) : null;
}

export async function transitionPaymentIntentByPartnerReference(
  trx: Transaction<Database>,
  partnerReference: string,
  to: PaymentIntentStatus,
  now: Date,
): Promise<PaymentIntentRow> {
  const row = await trx
    .selectFrom('payments.payment_intents')
    .select(INTENT_COLUMNS)
    .where('partner_reference', '=', partnerReference)
    .forUpdate()
    .executeTakeFirst();
  if (!row) throw Errors.notFound('payment_intent', 'partner_reference');
  return applyTransition(trx, row as PaymentIntentRow, to, now);
}

export interface ListPaymentIntentsOptions {
  limit: number;
  status?: PaymentIntentStatus;
  now: Date;
}

/**
 * Newest-first payment intents visible to the current tenant context
 * (dashboard list, step 6). Open intents at/past expiry are bulk-expired
 * first -- the same lazy-expiry rule as getPaymentIntent, one UPDATE for
 * the page instead of a lock per row -- so the list never shows a payable
 * intent that has already timed out.
 */
export async function listPaymentIntents(
  trx: Transaction<Database>,
  opts: ListPaymentIntentsOptions,
): Promise<PaymentIntentRow[]> {
  await trx
    .updateTable('payments.payment_intents')
    .set({ status: 'expired', updated_at: opts.now })
    .where('status', 'in', ['requires_payment', 'processing'])
    .where('expires_at', '<=', opts.now)
    .execute();
  let query = trx
    .selectFrom('payments.payment_intents')
    .select(INTENT_COLUMNS)
    .orderBy('created_at', 'desc')
    .orderBy('id', 'desc')
    .limit(opts.limit);
  if (opts.status) query = query.where('status', '=', opts.status);
  const rows = await query.execute();
  return rows as PaymentIntentRow[];
}

export interface CheckoutSessionRow {
  public_id: string;
  merchant_display_name: string;
  amount_minor: bigint;
  currency: string;
  status: PaymentIntentStatus;
  order_reference: string | null;
  partner_reference: string;
  methods: string[];
  mode: OpMode;
  expires_at: Date;
  created_at: Date;
}

/**
 * Public hosted-checkout read (step 6): no API key, no tenant context --
 * the pi_ id in the checkout URL is the capability. All access goes
 * through the SECURITY DEFINER payments.checkout_session function
 * (migration 0007), which returns only checkout-safe fields for that one
 * intent and applies lazy expiry. Null for an unknown id.
 */
export async function getCheckoutSession(
  trx: Transaction<Database>,
  publicId: string,
  now: Date,
): Promise<CheckoutSessionRow | null> {
  const { rows } = await sql<CheckoutSessionRow>`
    select * from payments.checkout_session(${publicId}, ${now})
  `.execute(trx);
  return rows[0] ?? null;
}

export function serializeCheckoutSession(row: CheckoutSessionRow) {
  return {
    id: row.public_id,
    object: 'checkout_session' as const,
    status: row.status,
    amount:
      row.amount_minor <= BigInt(Number.MAX_SAFE_INTEGER)
        ? (JSON.parse(row.amount_minor.toString()) as number)
        : row.amount_minor.toString(),
    currency: row.currency,
    merchant_name: row.merchant_display_name,
    order_reference: row.order_reference,
    partner_reference: row.partner_reference,
    methods: row.methods,
    livemode: row.mode === 'live',
    expires_at: row.expires_at.toISOString(),
    created_at: row.created_at.toISOString(),
  };
}

async function applyTransition(
  trx: Transaction<Database>,
  intent: PaymentIntentRow,
  to: PaymentIntentStatus,
  now: Date,
): Promise<PaymentIntentRow> {
  assertTransition(intent.status, to, { now, expiresAt: intent.expires_at });
  const updated = await trx
    .updateTable('payments.payment_intents')
    .set({ status: to, updated_at: now })
    .where('id', '=', intent.id)
    .returning(INTENT_COLUMNS)
    .executeTakeFirstOrThrow();
  return updated as PaymentIntentRow;
}
