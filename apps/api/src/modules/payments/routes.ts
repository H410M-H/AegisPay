import { withTx } from '@aegis/db';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { Deps } from '../../lib/deps.js';
import { Errors } from '../../lib/errors.js';
import { listWebhookDeliveriesForAggregate, serializeWebhookDelivery } from '../events/index.js';
import { authenticate, hasScope, requireAuth, tenantOf } from '../identity/index.js';
import { listPostingsForReference, type EntryPostingsRow } from '../ledger/index.js';
import {
  DEFAULT_EXPIRES_IN_SECONDS,
  MAX_EXPIRES_IN_SECONDS,
  MIN_EXPIRES_IN_SECONDS,
  createPaymentIntentIdempotent,
  getCheckoutSession,
  getPaymentIntent,
  listPaymentIntents,
  serializeCheckoutSession,
  serializePaymentIntent,
} from './service.js';
import { PAYMENT_INTENT_STATUSES } from './state-machine.js';

/**
 * POST/GET /v1/payment_intents (Slice 1 step 3).
 *
 * POST requires an Idempotency-Key header; the claim, the intent and the
 * stored response commit in one tenant-scoped transaction, and replays
 * return the stored bytes verbatim (see service.ts). Amount is minor
 * units: a JSON integer, or a decimal string for values beyond the JS
 * safe-integer range -- it is bigint from validation onwards, never a
 * float. Currency/amount-vs-exponent validation happens in the service
 * against ref.currencies so its failure can be stored under the key.
 */

const MAX_BIGINT = 9_223_372_036_854_775_807n;

const CreatePaymentIntentBody = z.strictObject({
  amount: z
    .union([
      z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
      z.string().regex(/^[1-9]\d*$/, 'amount string must be positive minor units'),
    ])
    .transform((v) => BigInt(v))
    .refine((v) => v <= MAX_BIGINT, 'amount exceeds the maximum supported value'),
  currency: z.string().regex(/^[A-Z]{3}$/, 'currency must be an uppercase ISO 4217 code'),
  order_reference: z.string().trim().min(1).max(255).optional(),
  methods: z
    .array(z.enum(['raast_qr', 'raast_rtp']))
    .min(1)
    .max(2)
    .refine((m) => new Set(m).size === m.length, 'methods must not contain duplicates')
    .default(['raast_qr']),
  expires_in: z
    .number()
    .int()
    .min(MIN_EXPIRES_IN_SECONDS)
    .max(MAX_EXPIRES_IN_SECONDS)
    .default(DEFAULT_EXPIRES_IN_SECONDS),
  metadata: z
    .record(z.string().min(1).max(40), z.string().max(500))
    .refine((m) => Object.keys(m).length <= 20, 'metadata may have at most 20 keys')
    .default({}),
});

const CreatePaymentIntentHeaders = z.looseObject({
  'idempotency-key': z.string().optional(),
});

const PaymentIntentParams = z.object({
  id: z.string().min(1).max(64),
});

const ListPaymentIntentsQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  status: z.enum(PAYMENT_INTENT_STATUSES).optional(),
});

/** Signed minor units as JSON: number when exact, decimal string beyond 2^53. */
function amountJson(amountMinor: bigint): number | string {
  const abs = amountMinor < 0n ? -amountMinor : amountMinor;
  return abs <= BigInt(Number.MAX_SAFE_INTEGER)
    ? (JSON.parse(amountMinor.toString()) as number)
    : amountMinor.toString();
}

/** Group flat entry+posting rows into entries with their legs, in leg order. */
function serializeLedgerEntries(rows: EntryPostingsRow[]) {
  const entries = new Map<string, ReturnType<typeof entryShell>>();
  function entryShell(row: EntryPostingsRow) {
    return {
      id: row.entry_id,
      object: 'ledger_entry' as const,
      template: row.template,
      reference: row.reference,
      created_at: row.entry_created_at.toISOString(),
      postings: [] as Array<Record<string, unknown>>,
    };
  }
  for (const row of rows) {
    let entry = entries.get(row.entry_id);
    if (!entry) {
      entry = entryShell(row);
      entries.set(row.entry_id, entry);
    }
    entry.postings.push({
      id: row.posting_id.toString(),
      object: 'ledger_posting',
      account_id: row.account_id,
      account_kind: row.account_kind,
      // Signed: debit positive, credit negative (ledger/service.ts).
      amount: amountJson(row.amount_minor),
      currency: row.currency,
      created_at: row.posting_created_at.toISOString(),
    });
  }
  return [...entries.values()];
}

export function registerPaymentRoutes(app: FastifyInstance, deps: Deps): void {
  void app.register(async (instance) => {
    // preValidation, not preHandler: authentication must run before body
    // validation so an unauthenticated request is a 401, never a 400 that
    // leaks schema details.
    instance.addHook('preValidation', authenticate(deps));
    const routes = instance.withTypeProvider<ZodTypeProvider>();

    routes.post(
      '/v1/payment_intents',
      { schema: { body: CreatePaymentIntentBody, headers: CreatePaymentIntentHeaders } },
      async (req, reply) => {
        const auth = requireAuth(req);
        if (!hasScope(auth.scopes, 'payments:write')) {
          throw Errors.forbidden('insufficient_scope', 'This API key lacks payments:write.');
        }
        const idempotencyKey = req.headers['idempotency-key']?.trim();
        if (!idempotencyKey) {
          throw Errors.invalid(
            'idempotency_key_required',
            'An Idempotency-Key header is required to create a payment intent.',
            'Idempotency-Key',
          );
        }
        if (idempotencyKey.length > 255) {
          throw Errors.invalid(
            'idempotency_key_invalid',
            'Idempotency-Key must be at most 255 characters.',
            'Idempotency-Key',
          );
        }

        const body = req.body;
        const result = await withTx(
          deps.db,
          (trx) =>
            createPaymentIntentIdempotent(trx, {
              merchantId: auth.merchantId,
              mode: auth.mode,
              idempotencyKey,
              method: 'POST',
              path: '/v1/payment_intents',
              requestId: req.id,
              now: deps.clock.now(),
              checkoutBaseUrl: deps.config.PUBLIC_CHECKOUT_BASE_URL,
              input: {
                amountMinor: body.amount,
                currency: body.currency,
                ...(body.order_reference ? { orderReference: body.order_reference } : {}),
                methods: body.methods,
                metadata: body.metadata,
                expiresInSeconds: body.expires_in,
              },
            }),
          { tenant: tenantOf(auth) },
        );

        // Send the stored bytes verbatim: a replay is byte-identical to
        // the original response, not merely semantically equal.
        if (result.replayed) reply.header('Idempotent-Replayed', 'true');
        return reply
          .status(result.status)
          .header('content-type', 'application/json; charset=utf-8')
          .send(result.body);
      },
    );

    routes.get(
      '/v1/payment_intents/:id',
      { schema: { params: PaymentIntentParams } },
      async (req) => {
        const auth = requireAuth(req);
        if (!hasScope(auth.scopes, 'payments:read')) {
          throw Errors.forbidden('insufficient_scope', 'This API key lacks payments:read.');
        }
        const intent = await withTx(
          deps.db,
          (trx) => getPaymentIntent(trx, req.params.id, deps.clock.now()),
          { tenant: tenantOf(auth) },
        );
        // Cross-tenant, cross-mode and unknown ids are all invisible
        // under RLS: one 404, existence never leaks.
        if (!intent) throw Errors.notFound('payment_intent', 'id');
        return serializePaymentIntent(intent, deps.config.PUBLIC_CHECKOUT_BASE_URL);
      },
    );

    // Dashboard read models (step 6). All tenant-scoped via RLS; scopes:
    // payments:read for the list and the ledger legs of a payment,
    // webhooks:read for its delivery attempts.
    routes.get(
      '/v1/payment_intents',
      { schema: { querystring: ListPaymentIntentsQuery } },
      async (req) => {
        const auth = requireAuth(req);
        if (!hasScope(auth.scopes, 'payments:read')) {
          throw Errors.forbidden('insufficient_scope', 'This API key lacks payments:read.');
        }
        const intents = await withTx(
          deps.db,
          (trx) =>
            listPaymentIntents(trx, {
              limit: req.query.limit,
              ...(req.query.status ? { status: req.query.status } : {}),
              now: deps.clock.now(),
            }),
          { tenant: tenantOf(auth) },
        );
        return {
          object: 'list',
          data: intents.map((intent) =>
            serializePaymentIntent(intent, deps.config.PUBLIC_CHECKOUT_BASE_URL),
          ),
        };
      },
    );

    routes.get(
      '/v1/payment_intents/:id/ledger_postings',
      { schema: { params: PaymentIntentParams } },
      async (req) => {
        const auth = requireAuth(req);
        if (!hasScope(auth.scopes, 'payments:read')) {
          throw Errors.forbidden('insufficient_scope', 'This API key lacks payments:read.');
        }
        const result = await withTx(
          deps.db,
          async (trx) => {
            const intent = await getPaymentIntent(trx, req.params.id, deps.clock.now());
            if (!intent) return null;
            // The capture entry carries the partner_reference (step 4);
            // RLS keeps other tenants' and unattributed suspense entries out.
            const rows = await listPostingsForReference(trx, intent.partner_reference);
            return { intent, rows };
          },
          { tenant: tenantOf(auth) },
        );
        if (!result) throw Errors.notFound('payment_intent', 'id');
        return {
          object: 'list',
          payment_intent_id: result.intent.public_id,
          data: serializeLedgerEntries(result.rows),
        };
      },
    );

    routes.get(
      '/v1/payment_intents/:id/webhook_deliveries',
      { schema: { params: PaymentIntentParams } },
      async (req) => {
        const auth = requireAuth(req);
        if (!hasScope(auth.scopes, 'webhooks:read')) {
          throw Errors.forbidden('insufficient_scope', 'This API key lacks webhooks:read.');
        }
        const deliveries = await withTx(
          deps.db,
          async (trx) => {
            const intent = await getPaymentIntent(trx, req.params.id, deps.clock.now());
            if (!intent) return null;
            return listWebhookDeliveriesForAggregate(trx, 'payment_intent', intent.public_id);
          },
          { tenant: tenantOf(auth) },
        );
        if (!deliveries) throw Errors.notFound('payment_intent', 'id');
        return { object: 'list', data: deliveries.map(serializeWebhookDelivery) };
      },
    );
  });

  // Public hosted-checkout read (step 6): no API key -- the pi_ id in the
  // checkout URL is the capability. Separate plugin so the authenticate
  // hook above never applies; access is only through the SECURITY DEFINER
  // payments.checkout_session function (migration 0007), which returns
  // checkout-safe fields for exactly one intent. Unknown id -> same 404
  // envelope as everywhere else.
  void app.register(async (instance) => {
    const routes = instance.withTypeProvider<ZodTypeProvider>();
    routes.get(
      '/v1/checkout/:id',
      { schema: { params: PaymentIntentParams } },
      async (req, reply) => {
        const session = await withTx(deps.db, (trx) =>
          getCheckoutSession(trx, req.params.id, deps.clock.now()),
        );
        if (!session) throw Errors.notFound('checkout_session', 'id');
        // Payer-facing status must never be served stale from a cache.
        reply.header('cache-control', 'no-store');
        return serializeCheckoutSession(session);
      },
    );
  });
}
