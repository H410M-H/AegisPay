import { createHash } from 'node:crypto';
import { withTx } from '@aegis/db';
import { sql, type Transaction } from 'kysely';
import { z } from 'zod';
import type { Database, PartnerNotificationDisposition } from '../../lib/db-types.js';
import type { Deps } from '../../lib/deps.js';
import { AppError, Errors } from '../../lib/errors.js';
import { amountJson, insertOutboxEvent } from '../events/index.js';
import { getMerchantPlatformFeeBps } from '../identity/index.js';
import {
  calculatePlatformFeeMinor,
  postPaymentCaptured,
  postSuspenseReceipt,
} from '../ledger/index.js';
import {
  canTransition,
  getPaymentIntentByPartnerReferenceForUpdate,
  isOpen,
  isTerminal,
  transitionPaymentIntent,
  type PaymentIntentRow,
} from '../payments/index.js';
import { verifyPartnerSignature } from './signature.js';

/**
 * Simulator partner callbacks (Slice 1 step 4):
 * POST /v1/connectors/simulator/notifications
 *
 * Order of defences, each before the next can write anything:
 *   1. HMAC signature + timestamp window over the raw bytes -> 401.
 *      A forged callback never reaches the database.
 *   2. Payload shape (Zod) and test-mode-only -> 400. The simulator is a
 *      test partner; its secret must never move live money, so a live-mode
 *      notification is refused and a live intent is invisible to the
 *      test-mode lookup (its reference reads as unknown -> suspense).
 *   3. One worker_role transaction: claim the partner event id (unique
 *      constraint = dedupe), lock the intent by partner_reference, then
 *      transition + ledger post_entry + outbox insert atomically.
 *
 * Money that cannot be attributed to a payable -- unknown reference,
 * amount/currency mismatch, already-terminal intent, success after the
 * late grace window -- is posted to suspense and flagged for operations.
 * It is never dropped and never auto-succeeds an intent.
 */

const MAX_BIGINT = 9_223_372_036_854_775_807n;

const SimulatorNotificationBody = z.strictObject({
  /** Partner event id; the dedupe key. Retries must reuse it verbatim. */
  id: z.string().min(1).max(255),
  type: z.literal('payment.succeeded'),
  mode: z.enum(['test', 'live']),
  partner_reference: z.string().trim().min(1).max(255),
  /** Minor units: JSON integer, or decimal string beyond the safe range. */
  amount: z
    .union([
      z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
      z.string().regex(/^[1-9]\d*$/, 'amount string must be positive minor units'),
    ])
    .transform((v) => BigInt(v))
    .refine((v) => v <= MAX_BIGINT, 'amount exceeds the maximum supported value'),
  currency: z.string().regex(/^[A-Z]{3}$/, 'currency must be an uppercase ISO 4217 code'),
  occurred_at: z.iso.datetime().optional(),
});

export type SimulatorNotification = z.infer<typeof SimulatorNotificationBody>;

export interface SimulatorNotificationResult {
  status: number;
  body: {
    received: true;
    duplicate: boolean;
    disposition: PartnerNotificationDisposition;
    flagged: boolean;
    payment_intent_id: string | null;
    event_id: string | null;
  };
}

interface Outcome {
  disposition: PartnerNotificationDisposition;
  flagged: boolean;
  flagReason: string | null;
  merchantId: string | null;
  paymentIntentId: string | null;
  paymentIntentPublicId: string | null;
  ledgerEntryId: string;
  eventId: string;
  outboxEventUuid: string;
}

export async function processSimulatorNotification(
  deps: Deps,
  rawBody: string,
  signatureHeader: string | undefined,
): Promise<SimulatorNotificationResult> {
  const now = deps.clock.now();

  const signature = verifyPartnerSignature({
    header: signatureHeader,
    rawBody,
    secret: deps.config.SIMULATOR_SIGNING_SECRET,
    now,
  });
  if (!signature.ok) {
    throw new AppError(
      'authentication_error',
      'invalid_signature',
      'Partner signature verification failed.',
    );
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawBody) as unknown;
  } catch {
    throw Errors.invalid('parameter_invalid', 'Request body must be valid JSON.');
  }
  const parsed = SimulatorNotificationBody.safeParse(parsedJson);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    const param = first?.path.join('.') || undefined;
    throw Errors.invalid(
      'parameter_invalid',
      first?.message ?? 'Invalid notification payload.',
      param,
    );
  }
  const notification = parsed.data;
  if (notification.mode !== 'test') {
    throw Errors.invalid(
      'simulator_test_mode_only',
      'Simulator notifications are accepted in test mode only.',
      'mode',
    );
  }

  const payloadHash = createHash('sha256').update(rawBody).digest('hex');

  return withTx(
    deps.db,
    (trx) => processInTransaction(trx, notification, payloadHash, now),
    // Mode-only worker context: the callback names a partner_reference,
    // not a tenant. The merchant context is set inside the transaction
    // once (and only if) the intent identifies the merchant.
    { role: 'worker_role', tenant: { mode: 'test' } },
  );
}

async function processInTransaction(
  trx: Transaction<Database>,
  notification: SimulatorNotification,
  payloadHash: string,
  now: Date,
): Promise<SimulatorNotificationResult> {
  // Unknown currency can never be posted to suspense either; refuse before
  // claiming the event id so a corrected retry with the same id works.
  const currency = await trx
    .selectFrom('ref.currencies')
    .select('code')
    .where('code', '=', notification.currency)
    .executeTakeFirst();
  if (!currency) {
    throw Errors.invalid(
      'currency_unsupported',
      `Currency ${notification.currency} is not supported.`,
      'currency',
    );
  }

  const claimed = await trx
    .insertInto('connectors.partner_notifications')
    .values({
      partner: 'simulator',
      partner_event_id: notification.id,
      mode: 'test',
      partner_reference: notification.partner_reference,
      amount_minor: notification.amount,
      currency: notification.currency,
      payload_hash: payloadHash,
      // Amount stored as a decimal string: exact beyond 2^53, JSON-safe.
      payload: { ...notification, amount: notification.amount.toString() },
      disposition: null,
      flagged: false,
      flag_reason: null,
      merchant_id: null,
      payment_intent_id: null,
      ledger_entry_id: null,
      outbox_event_id: null,
      received_at: now,
      processed_at: null,
    })
    .onConflict((oc) => oc.columns(['partner', 'partner_event_id']).doNothing())
    .returning('id')
    .executeTakeFirst();

  if (!claimed) {
    // Duplicate delivery. A parallel duplicate blocks on the unique index
    // until the winner commits, then lands here and replays its outcome.
    return duplicateResult(trx, notification.id, payloadHash);
  }

  const intent = await getPaymentIntentByPartnerReferenceForUpdate(
    trx,
    notification.partner_reference,
  );

  const outcome = await applyNotification(trx, notification, intent, now);

  await trx
    .updateTable('connectors.partner_notifications')
    .set({
      disposition: outcome.disposition,
      flagged: outcome.flagged,
      flag_reason: outcome.flagReason,
      merchant_id: outcome.merchantId,
      payment_intent_id: outcome.paymentIntentId,
      ledger_entry_id: outcome.ledgerEntryId,
      outbox_event_id: outcome.outboxEventUuid,
      processed_at: now,
    })
    .where('id', '=', claimed.id)
    .execute();

  return {
    status: 200,
    body: {
      received: true,
      duplicate: false,
      disposition: outcome.disposition,
      flagged: outcome.flagged,
      payment_intent_id: outcome.paymentIntentPublicId,
      event_id: outcome.eventId,
    },
  };
}

async function duplicateResult(
  trx: Transaction<Database>,
  partnerEventId: string,
  payloadHash: string,
): Promise<SimulatorNotificationResult> {
  const existing = await trx
    .selectFrom('connectors.partner_notifications')
    .select(['payload_hash', 'disposition', 'flagged', 'payment_intent_id', 'outbox_event_id'])
    .where('partner', '=', 'simulator')
    .where('partner_event_id', '=', partnerEventId)
    .executeTakeFirstOrThrow();

  if (existing.payload_hash !== payloadHash) {
    throw Errors.conflict(
      'partner_event_conflict',
      'This partner event id was already used with a different payload.',
    );
  }
  if (existing.disposition === null) {
    // Claim and processing commit together, so a committed row always has
    // a disposition; defensive only.
    throw Errors.conflict('request_in_progress', 'This partner event is still being processed.');
  }

  let paymentIntentPublicId: string | null = null;
  if (existing.payment_intent_id) {
    const intent = await trx
      .selectFrom('payments.payment_intents')
      .select('public_id')
      .where('id', '=', existing.payment_intent_id)
      .executeTakeFirst();
    paymentIntentPublicId = intent?.public_id ?? null;
  }
  let eventId: string | null = null;
  if (existing.outbox_event_id) {
    const event = await trx
      .selectFrom('events.outbox')
      .select('public_id')
      .where('id', '=', existing.outbox_event_id)
      .executeTakeFirst();
    eventId = event?.public_id ?? null;
  }

  return {
    status: 200,
    body: {
      received: true,
      duplicate: true,
      disposition: existing.disposition,
      flagged: existing.flagged,
      payment_intent_id: paymentIntentPublicId,
      event_id: eventId,
    },
  };
}

async function applyNotification(
  trx: Transaction<Database>,
  notification: SimulatorNotification,
  intent: PaymentIntentRow | null,
  now: Date,
): Promise<Outcome> {
  if (!intent) {
    return suspenseOutcome(trx, notification, now, {
      disposition: 'suspense_unknown_reference',
      flagReason: 'unknown_reference',
      intent: null,
    });
  }

  if (notification.amount !== intent.amount_minor || notification.currency !== intent.currency) {
    // Never auto-succeed on a mismatch, and do not touch the intent: the
    // correct payment may still arrive under a new event id.
    return suspenseOutcome(trx, notification, now, {
      disposition: 'suspense_amount_mismatch',
      flagReason: 'amount_mismatch',
      intent,
    });
  }

  if (isTerminal(intent.status)) {
    // A new event id paid an already-settled intent: real money, wrong
    // place. Suspense it; never credit the merchant twice.
    return suspenseOutcome(trx, notification, now, {
      disposition: 'suspense_intent_terminal',
      flagReason: `intent_already_${intent.status}`,
      intent,
    });
  }

  // Open or expired. An open intent at/past expires_at is expired first
  // (lazy expiry, as on GET); success is then honoured only inside the
  // late-success grace window.
  let status = intent.status;
  if (isOpen(status) && now.getTime() >= intent.expires_at.getTime()) {
    status = (await transitionPaymentIntent(trx, intent.public_id, 'expired', now)).status;
  }
  if (
    status === 'expired' &&
    !canTransition('expired', 'succeeded', { now, expiresAt: intent.expires_at })
  ) {
    return suspenseOutcome(trx, notification, now, {
      disposition: 'suspense_late_beyond_grace',
      flagReason: 'late_beyond_grace',
      intent,
    });
  }

  if (status === 'requires_payment') {
    await transitionPaymentIntent(trx, intent.public_id, 'processing', now);
  }
  await transitionPaymentIntent(trx, intent.public_id, 'succeeded', now);

  // Ledger merchant entries require the tenant context to be the merchant
  // (post_entry validates it). Set it now that the intent has identified
  // the merchant; it is transaction-local and dies at commit.
  await sql`select set_config('app.merchant_id', ${intent.merchant_id}, true)`.execute(trx);

  const feeBps = await getMerchantPlatformFeeBps(trx, intent.merchant_id);
  if (feeBps === null) {
    throw new AppError('api_error', 'internal_error', 'Merchant for payment intent not found.');
  }
  const feeMinor = calculatePlatformFeeMinor(intent.amount_minor, feeBps);
  const entry = await postPaymentCaptured(trx, {
    merchantId: intent.merchant_id,
    mode: 'test',
    currency: intent.currency,
    grossMinor: intent.amount_minor,
    feeMinor,
    // Keyed by intent, not event: even a second event id can never post a
    // second capture for the same intent.
    idempotencyKey: `payment_captured:${intent.public_id}`,
    reference: intent.partner_reference,
  });

  const event = await insertOutboxEvent(trx, {
    merchantId: intent.merchant_id,
    mode: 'test',
    aggregateType: 'payment_intent',
    aggregateId: intent.public_id,
    eventType: 'payment_intent.succeeded',
    dedupeKey: `simulator:${notification.id}`,
    now,
    payload: {
      payment_intent_id: intent.public_id,
      partner_reference: intent.partner_reference,
      partner_event_id: notification.id,
      amount: amountJson(intent.amount_minor),
      currency: intent.currency,
      fee_amount: amountJson(feeMinor),
      ledger_entry_id: entry.entryId,
      livemode: false,
    },
  });

  return {
    disposition: 'applied',
    flagged: false,
    flagReason: null,
    merchantId: intent.merchant_id,
    paymentIntentId: intent.id,
    paymentIntentPublicId: intent.public_id,
    ledgerEntryId: entry.entryId,
    eventId: event.public_id,
    outboxEventUuid: event.id,
  };
}

async function suspenseOutcome(
  trx: Transaction<Database>,
  notification: SimulatorNotification,
  now: Date,
  opts: {
    disposition: Exclude<PartnerNotificationDisposition, 'applied'>;
    flagReason: string;
    intent: PaymentIntentRow | null;
  },
): Promise<Outcome> {
  // Suspense receipts are unattributed: the transaction context must stay
  // mode-only (no merchant) for post_entry, even when we know which
  // merchant the reference belonged to. That attribution lives on the
  // notification/outbox rows for operations, not in the ledger entry.
  const entry = await postSuspenseReceipt(trx, {
    mode: 'test',
    currency: notification.currency,
    amountMinor: notification.amount,
    idempotencyKey: `suspense_receipt:simulator:${notification.id}`,
    reference: notification.partner_reference,
  });

  const event = await insertOutboxEvent(trx, {
    merchantId: opts.intent?.merchant_id ?? null,
    mode: 'test',
    aggregateType: opts.intent ? 'payment_intent' : 'partner_notification',
    aggregateId: opts.intent?.public_id ?? notification.partner_reference,
    eventType: 'payment.suspense_received',
    dedupeKey: `simulator:${notification.id}`,
    now,
    payload: {
      payment_intent_id: opts.intent?.public_id ?? null,
      partner_reference: notification.partner_reference,
      partner_event_id: notification.id,
      amount: amountJson(notification.amount),
      currency: notification.currency,
      ...(opts.intent
        ? {
            expected_amount: amountJson(opts.intent.amount_minor),
            expected_currency: opts.intent.currency,
          }
        : {}),
      disposition: opts.disposition,
      flagged: true,
      flag_reason: opts.flagReason,
      ledger_entry_id: entry.entryId,
      livemode: false,
    },
  });

  return {
    disposition: opts.disposition,
    flagged: true,
    flagReason: opts.flagReason,
    merchantId: opts.intent?.merchant_id ?? null,
    paymentIntentId: opts.intent?.id ?? null,
    paymentIntentPublicId: opts.intent?.public_id ?? null,
    ledgerEntryId: entry.entryId,
    eventId: event.public_id,
    outboxEventUuid: event.id,
  };
}
