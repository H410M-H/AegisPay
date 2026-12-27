import type { Transaction } from 'kysely';
import type { Database, OpMode } from '../../lib/db-types.js';
import { Errors } from '../../lib/errors.js';
import { ensureAccount, postEntry, type PostEntryResult, type PostingInput } from './service.js';

/**
 * Posting templates: the only shapes of entry Slice 1 creates. Each is a
 * pure function from amounts + account ids to balanced postings, plus a
 * convenience wrapper that ensures the accounts and posts in the caller's
 * transaction (so step 4 can transition a payment intent, post the entry,
 * and insert the outbox event in ONE transaction).
 *
 * Sign convention: debit positive, credit negative (see service.ts).
 */

export interface PaymentAccounts {
  partnerClearingId: string;
  merchantPayableId: string;
  platformFeeId: string;
}

export interface SuspenseAccounts {
  partnerClearingId: string;
  suspenseId: string;
}

function requirePositive(name: string, amountMinor: bigint): void {
  if (typeof amountMinor !== 'bigint' || amountMinor <= 0n) {
    throw Errors.invalid('invalid_amount', `${name} must be a positive bigint of minor units.`);
  }
}

function requireFeeWithinGross(grossMinor: bigint, feeMinor: bigint): void {
  if (typeof feeMinor !== 'bigint' || feeMinor < 0n || feeMinor > grossMinor) {
    throw Errors.invalid(
      'invalid_amount',
      'feeMinor must be a bigint between zero and the gross amount.',
    );
  }
}

/**
 * Platform fee in minor units for a basis-points rate, floored (the
 * merchant keeps the sub-minor-unit remainder; the fee can never exceed
 * the gross amount for bps <= 10000). Integer maths only.
 */
export function calculatePlatformFeeMinor(grossMinor: bigint, feeBps: number): bigint {
  requirePositive('grossMinor', grossMinor);
  if (!Number.isInteger(feeBps) || feeBps < 0 || feeBps > 10_000) {
    throw Errors.invalid('invalid_amount', 'feeBps must be an integer between 0 and 10000.');
  }
  return (grossMinor * BigInt(feeBps)) / 10_000n;
}

/**
 * Payment captured with fee -- 4 postings (2 when the fee is zero):
 *   partner_clearing  debit   gross   (funds now held at the partner)
 *   merchant_payable  credit  gross   (merchant owed the gross amount)
 *   merchant_payable  debit   fee     (fee deducted from the payable)
 *   platform_fee      credit  fee     (fee earned)
 * Net: payable balance rises by gross - fee. Posting the fee as its own
 * balanced pair against the payable keeps "fee deducted at settlement"
 * and "fee invoiced later" distinguishable in the posting history.
 */
export function paymentCapturedPostings(input: {
  accounts: PaymentAccounts;
  grossMinor: bigint;
  feeMinor: bigint;
  currency: string;
}): PostingInput[] {
  requirePositive('grossMinor', input.grossMinor);
  requireFeeWithinGross(input.grossMinor, input.feeMinor);
  const { accounts, grossMinor, feeMinor, currency } = input;
  const postings: PostingInput[] = [
    { accountId: accounts.partnerClearingId, amountMinor: grossMinor, currency },
    { accountId: accounts.merchantPayableId, amountMinor: -grossMinor, currency },
  ];
  if (feeMinor > 0n) {
    postings.push(
      { accountId: accounts.merchantPayableId, amountMinor: feeMinor, currency },
      { accountId: accounts.platformFeeId, amountMinor: -feeMinor, currency },
    );
  }
  return postings;
}

/**
 * Suspense receipt -- money arrived that cannot be attributed (unknown
 * reference or amount mismatch, FR-PAY-8). No merchant is involved:
 *   partner_clearing  debit   amount
 *   suspense          credit  amount
 */
export function suspenseReceiptPostings(input: {
  accounts: SuspenseAccounts;
  amountMinor: bigint;
  currency: string;
}): PostingInput[] {
  requirePositive('amountMinor', input.amountMinor);
  return [
    {
      accountId: input.accounts.partnerClearingId,
      amountMinor: input.amountMinor,
      currency: input.currency,
    },
    {
      accountId: input.accounts.suspenseId,
      amountMinor: -input.amountMinor,
      currency: input.currency,
    },
  ];
}

/**
 * Suspense resolution -- operations attributes a suspense receipt to a
 * merchant, with the platform fee deducted exactly as in a capture:
 *   suspense          debit   amount
 *   merchant_payable  credit  amount
 *   merchant_payable  debit   fee     (omitted when fee is zero)
 *   platform_fee      credit  fee     (omitted when fee is zero)
 * partner_clearing is untouched: it was debited at receipt. Resolving more
 * than the suspense balance is rejected by the database.
 */
export function suspenseResolutionPostings(input: {
  accounts: PaymentAccounts & { suspenseId: string };
  amountMinor: bigint;
  feeMinor: bigint;
  currency: string;
}): PostingInput[] {
  requirePositive('amountMinor', input.amountMinor);
  requireFeeWithinGross(input.amountMinor, input.feeMinor);
  const { accounts, amountMinor, feeMinor, currency } = input;
  const postings: PostingInput[] = [
    { accountId: accounts.suspenseId, amountMinor, currency },
    { accountId: accounts.merchantPayableId, amountMinor: -amountMinor, currency },
  ];
  if (feeMinor > 0n) {
    postings.push(
      { accountId: accounts.merchantPayableId, amountMinor: feeMinor, currency },
      { accountId: accounts.platformFeeId, amountMinor: -feeMinor, currency },
    );
  }
  return postings;
}

async function ensurePaymentAccounts(
  trx: Transaction<Database>,
  merchantId: string,
  mode: OpMode,
  currency: string,
): Promise<PaymentAccounts> {
  // Sequential: one transaction is one connection.
  const partnerClearingId = await ensureAccount(trx, {
    merchantId: null,
    mode,
    kind: 'partner_clearing',
    currency,
  });
  const merchantPayableId = await ensureAccount(trx, {
    merchantId,
    mode,
    kind: 'merchant_payable',
    currency,
  });
  const platformFeeId = await ensureAccount(trx, {
    merchantId: null,
    mode,
    kind: 'platform_fee',
    currency,
  });
  return { partnerClearingId, merchantPayableId, platformFeeId };
}

/** Ensure accounts and post a payment capture in the caller's transaction. */
export async function postPaymentCaptured(
  trx: Transaction<Database>,
  input: {
    merchantId: string;
    mode: OpMode;
    currency: string;
    grossMinor: bigint;
    feeMinor: bigint;
    idempotencyKey: string;
    reference?: string;
  },
): Promise<PostEntryResult> {
  const accounts = await ensurePaymentAccounts(trx, input.merchantId, input.mode, input.currency);
  return postEntry(trx, {
    merchantId: input.merchantId,
    mode: input.mode,
    idempotencyKey: input.idempotencyKey,
    template: 'payment_captured',
    ...(input.reference !== undefined ? { reference: input.reference } : {}),
    postings: paymentCapturedPostings({
      accounts,
      grossMinor: input.grossMinor,
      feeMinor: input.feeMinor,
      currency: input.currency,
    }),
  });
}

/**
 * Ensure platform accounts and post a suspense receipt. The caller's
 * transaction must carry a mode-only context (no merchant): the receipt is
 * unattributed by definition.
 */
export async function postSuspenseReceipt(
  trx: Transaction<Database>,
  input: {
    mode: OpMode;
    currency: string;
    amountMinor: bigint;
    idempotencyKey: string;
    reference?: string;
  },
): Promise<PostEntryResult> {
  const partnerClearingId = await ensureAccount(trx, {
    merchantId: null,
    mode: input.mode,
    kind: 'partner_clearing',
    currency: input.currency,
  });
  const suspenseId = await ensureAccount(trx, {
    merchantId: null,
    mode: input.mode,
    kind: 'suspense',
    currency: input.currency,
  });
  return postEntry(trx, {
    merchantId: null,
    mode: input.mode,
    idempotencyKey: input.idempotencyKey,
    template: 'suspense_receipt',
    ...(input.reference !== undefined ? { reference: input.reference } : {}),
    postings: suspenseReceiptPostings({
      accounts: { partnerClearingId, suspenseId },
      amountMinor: input.amountMinor,
      currency: input.currency,
    }),
  });
}

/** Ensure accounts and resolve suspense into a merchant payable, with fee. */
export async function postSuspenseResolution(
  trx: Transaction<Database>,
  input: {
    merchantId: string;
    mode: OpMode;
    currency: string;
    amountMinor: bigint;
    feeMinor: bigint;
    idempotencyKey: string;
    reference?: string;
  },
): Promise<PostEntryResult> {
  const accounts = await ensurePaymentAccounts(trx, input.merchantId, input.mode, input.currency);
  const suspenseId = await ensureAccount(trx, {
    merchantId: null,
    mode: input.mode,
    kind: 'suspense',
    currency: input.currency,
  });
  return postEntry(trx, {
    merchantId: input.merchantId,
    mode: input.mode,
    idempotencyKey: input.idempotencyKey,
    template: 'suspense_resolution',
    ...(input.reference !== undefined ? { reference: input.reference } : {}),
    postings: suspenseResolutionPostings({
      accounts: { ...accounts, suspenseId },
      amountMinor: input.amountMinor,
      feeMinor: input.feeMinor,
      currency: input.currency,
    }),
  });
}
