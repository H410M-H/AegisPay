import { withTx } from '@aegis/db';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { Deps } from '../../lib/deps.js';
import { Errors } from '../../lib/errors.js';
import { authenticate, hasScope, requireAuth, tenantOf } from '../identity/index.js';
import {
  DEFAULT_EXPIRES_IN_SECONDS,
  MAX_EXPIRES_IN_SECONDS,
  MIN_EXPIRES_IN_SECONDS,
  createPaymentIntentIdempotent,
  getPaymentIntent,
  serializePaymentIntent,
} from './service.js';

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
  });
}
