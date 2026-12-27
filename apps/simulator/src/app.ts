import Fastify, { type FastifyInstance } from 'fastify';
import { z } from 'zod';
import { signCallback, ulid } from './signing.js';

/**
 * Payment simulator (Slice 1 step 4): the stand-in partner.
 *
 * POST /pay { partner_reference, amount, currency?, mode?, event_id?,
 *             faults? } builds one payment.succeeded notification, signs
 * it, and delivers it to the API connector callback URL. The response
 * reports every delivery attempt so tests and the demo can assert what
 * the API did with each one (including a 401 for a forged signature --
 * that is a successful simulation, so /pay itself still returns 200;
 * 502 only when no delivery reached the API at all).
 *
 * Fault injection (faults object):
 *   duplicate: N          deliver the same event N times in total
 *   parallel: true | N    deliver all at once, or the first N at once
 *                         and the rest sequentially (duplicate x5 with
 *                         2 parallel = { duplicate: 5, parallel: 2 })
 *   delay_ms: N           wait N ms before the first delivery (late)
 *   forged: true          sign with the wrong secret -> API must 401
 *   unknown_reference     replace the reference with a fresh pr_… that
 *                         no intent owns -> API must suspense it
 *   amount_mismatch       true = amount + 100 minor units; a number is
 *                         the signed delta in minor units
 * Retries reuse the same event id and body bytes and re-sign with a
 * fresh timestamp, exactly like a real partner retrying a webhook.
 */

const MAX_BIGINT = 9_223_372_036_854_775_807n;

const PayBody = z.strictObject({
  partner_reference: z.string().trim().min(1).max(255).optional(),
  /** Alias for partner_reference. */
  reference: z.string().trim().min(1).max(255).optional(),
  amount: z
    .union([
      z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
      z.string().regex(/^[1-9]\d*$/, 'amount string must be positive minor units'),
    ])
    .transform((v) => BigInt(v))
    .refine((v) => v <= MAX_BIGINT, 'amount exceeds the maximum supported value'),
  currency: z
    .string()
    .regex(/^[A-Z]{3}$/, 'currency must be an uppercase ISO 4217 code')
    .default('PKR'),
  mode: z.enum(['test', 'live']).default('test'),
  event_id: z.string().min(1).max(255).optional(),
  faults: z
    .strictObject({
      duplicate: z.number().int().min(1).max(20).default(1),
      parallel: z.union([z.boolean(), z.number().int().min(1).max(20)]).default(false),
      delay_ms: z.number().int().min(0).max(60_000).default(0),
      forged: z.boolean().default(false),
      unknown_reference: z.boolean().default(false),
      amount_mismatch: z
        .union([z.boolean(), z.number().int().min(-1_000_000_000).max(1_000_000_000)])
        .default(false),
    })
    .default({
      duplicate: 1,
      parallel: false,
      delay_ms: 0,
      forged: false,
      unknown_reference: false,
      amount_mismatch: false,
    }),
});

export interface SimulatorAppOptions {
  signingSecret: string;
  callbackUrl: string;
  logger?: boolean | Record<string, unknown>;
  /** Injectable for tests; defaults to global fetch. */
  fetchFn?: typeof fetch;
  /** Injectable clock for deterministic signing timestamps in tests. */
  now?: () => Date;
}

export interface DeliveryResult {
  status: number;
  body: unknown;
  error?: string;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function buildSimulatorApp(opts: SimulatorAppOptions): Promise<FastifyInstance> {
  const fetchFn = opts.fetchFn ?? fetch;
  const now = opts.now ?? (() => new Date());
  const app = Fastify({
    logger: opts.logger ?? {
      level: 'info',
      redact: { paths: ['req.headers["x-partner-signature"]'], censor: '[redacted]' },
    },
    bodyLimit: 1_048_576,
  });

  app.get('/healthz', async () => ({ status: 'ok', service: 'simulator' }));

  app.post('/pay', async (req, reply) => {
    const parsed = PayBody.safeParse(req.body);
    if (!parsed.success) {
      const first = parsed.error.issues[0];
      return reply.status(400).send({
        error: {
          code: 'parameter_invalid',
          message: first?.message ?? 'Invalid request.',
          ...(first?.path.length ? { param: first.path.join('.') } : {}),
        },
      });
    }
    const body = parsed.data;
    const faults = body.faults;

    if (body.partner_reference && body.reference && body.partner_reference !== body.reference) {
      return reply.status(400).send({
        error: {
          code: 'parameter_invalid',
          message: 'partner_reference and reference disagree.',
          param: 'reference',
        },
      });
    }
    const requestedReference = body.partner_reference ?? body.reference;
    if (!requestedReference && !faults.unknown_reference) {
      return reply.status(400).send({
        error: {
          code: 'parameter_invalid',
          message: 'partner_reference is required unless faults.unknown_reference is set.',
          param: 'partner_reference',
        },
      });
    }
    const partnerReference = faults.unknown_reference
      ? `pr_${ulid(now().getTime())}`
      : requestedReference!;

    const mismatchDelta =
      faults.amount_mismatch === true
        ? 100n
        : faults.amount_mismatch === false
          ? 0n
          : BigInt(faults.amount_mismatch);
    const amount = body.amount + mismatchDelta;
    if (amount <= 0n || amount > MAX_BIGINT) {
      return reply.status(400).send({
        error: {
          code: 'parameter_invalid',
          message: 'Effective amount after faults.amount_mismatch must be positive.',
          param: 'faults.amount_mismatch',
        },
      });
    }

    const eventId = body.event_id ?? `sim_evt_${ulid(now().getTime())}`;
    const notification = {
      id: eventId,
      type: 'payment.succeeded',
      mode: body.mode,
      partner_reference: partnerReference,
      // Number when exact, decimal string beyond the safe range.
      amount:
        amount <= BigInt(Number.MAX_SAFE_INTEGER)
          ? (JSON.parse(amount.toString()) as number)
          : amount.toString(),
      currency: body.currency,
      occurred_at: now().toISOString(),
    };
    const rawBody = JSON.stringify(notification);
    const secret = faults.forged ? `${opts.signingSecret}-forged` : opts.signingSecret;

    const deliver = async (): Promise<DeliveryResult> => {
      const timestampSeconds = Math.floor(now().getTime() / 1000);
      try {
        const res = await fetchFn(opts.callbackUrl, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-partner-signature': signCallback(secret, rawBody, timestampSeconds),
          },
          body: rawBody,
        });
        const text = await res.text();
        let responseBody: unknown = text;
        try {
          responseBody = JSON.parse(text) as unknown;
        } catch {
          // Non-JSON callback response: report it verbatim.
        }
        return { status: res.status, body: responseBody };
      } catch (err) {
        return {
          status: 0,
          body: null,
          error: err instanceof Error ? err.message : String(err),
        };
      }
    };

    if (faults.delay_ms > 0) await sleep(faults.delay_ms);

    const total = faults.duplicate;
    const parallelBatch =
      faults.parallel === true
        ? total
        : faults.parallel === false
          ? 1
          : Math.min(faults.parallel, total);
    const deliveries: DeliveryResult[] = [];
    // First batch concurrently, the remainder sequentially: this is the
    // "duplicate x5, 2 of them parallel" acceptance shape.
    deliveries.push(...(await Promise.all(Array.from({ length: parallelBatch }, () => deliver()))));
    for (let i = parallelBatch; i < total; i++) {
      deliveries.push(await deliver());
    }

    const reachedApi = deliveries.some((d) => d.status !== 0);
    return reply.status(reachedApi ? 200 : 502).send({
      event_id: eventId,
      partner_reference: partnerReference,
      amount: notification.amount,
      currency: body.currency,
      mode: body.mode,
      deliveries,
    });
  });

  return app;
}
