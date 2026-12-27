import { randomBytes } from 'node:crypto';
import { withTx } from '@aegis/db';
import { sql } from 'kysely';
import type { OpMode } from '../../lib/db-types.js';
import type { Deps } from '../../lib/deps.js';
import { IdPrefix, publicId } from '../../lib/ids.js';
import { decryptWebhookSecret } from './secret.js';
import {
  WEBHOOK_DELIVERY_ID_HEADER,
  WEBHOOK_EVENT_ID_HEADER,
  WEBHOOK_SIGNATURE_HEADER,
  signWebhookPayload,
} from './signature.js';
import { SsrfBlockedError, validateWebhookUrl } from './ssrf.js';
import { pinnedWebhookTransport, type WebhookTransport } from './transport.js';

/**
 * Outbox relay + webhook delivery worker (Slice 1 step 5, ADR-0004/0005).
 *
 * Two phases, both Postgres-backed, no external queue:
 *
 *   1. Fan-out: claim unpublished outbox rows FOR UPDATE SKIP LOCKED
 *      (oldest first), insert one pending delivery per matching enabled
 *      endpoint, stamp published_at -- all in one worker_role transaction.
 *      The unique (outbox_event_id, endpoint_id) constraint makes a
 *      re-run after a crash a no-op. Events with no merchant (operations /
 *      suspense events) or no subscribed endpoint are published with zero
 *      deliveries. An endpoint created after an event does not receive it.
 *
 *   2. Delivery: claim due pending deliveries FOR UPDATE SKIP LOCKED under
 *      a lease (claim_token + claimed_until, attempts incremented at claim
 *      time), then POST outside any transaction (withTx callbacks are
 *      DB-only; a retry must never repeat an HTTP side effect), then ack in
 *      a short transaction guarded by the claim token. If the worker is
 *      killed mid-delivery -- receiver got it, ack never landed -- the
 *      lease expires and the SAME event id is redelivered; receivers dedupe
 *      by event id (at-least-once, FR-EVT-6).
 *
 * Failures (non-2xx, timeout, DNS, connection) retry with exponential
 * backoff + jitter until maxAttempts, then dead_letter. An SSRF-blocked
 * target or a disabled/deleted endpoint dead-letters immediately: retrying
 * cannot fix a configuration the guard will always refuse.
 */

export interface WebhookWorkerOptions {
  /** Modes to process (default both; test mode is where the demo lives). */
  modes?: OpMode[];
  /** Outbox rows / deliveries claimed per pass, per mode. */
  batchSize?: number;
  /** Attempts before dead-letter (default 8, spanning ~72h at defaults). */
  maxAttempts?: number;
  /** First retry delay; doubles each attempt (default 60s). */
  baseDelayMs?: number;
  /** Backoff cap (default 24h). */
  maxDelayMs?: number;
  /** Delivery claim lease; must exceed timeoutMs (default 60s). */
  leaseMs?: number;
  /** Per-attempt HTTP timeout (default 10s). */
  timeoutMs?: number;
  /** Jitter source in [0,1); injectable for deterministic tests. */
  random?: () => number;
  /** HTTP transport; defaults to the SSRF-pinned transport. */
  transport?: WebhookTransport;
}

export interface WebhookWorkerStats {
  published: number;
  deliveriesCreated: number;
  attempted: number;
  succeeded: number;
  failed: number;
  deadLettered: number;
}

const DEFAULTS = {
  batchSize: 50,
  maxAttempts: 8,
  baseDelayMs: 60_000,
  maxDelayMs: 24 * 60 * 60 * 1000,
  leaseMs: 60_000,
  timeoutMs: 10_000,
} as const;

/**
 * Delay before the next attempt after `attempts` failed attempts:
 * base * 2^(attempts-1), capped, with equal jitter (half fixed, half
 * random) so a fleet of workers does not retry in lockstep.
 */
export function backoffDelayMs(
  attempts: number,
  opts: { baseDelayMs?: number; maxDelayMs?: number; random?: () => number } = {},
): number {
  const base = opts.baseDelayMs ?? DEFAULTS.baseDelayMs;
  const cap = opts.maxDelayMs ?? DEFAULTS.maxDelayMs;
  const random = opts.random ?? Math.random;
  const exponential = Math.min(cap, base * 2 ** Math.max(0, attempts - 1));
  return Math.floor(exponential / 2 + random() * (exponential / 2));
}

/** The exact JSON body POSTed to receivers; signed as-is, never re-serialized. */
export function webhookEventBody(event: {
  publicId: string;
  eventType: string;
  mode: OpMode;
  createdAt: Date;
  payload: Record<string, unknown>;
}): string {
  return JSON.stringify({
    id: event.publicId,
    object: 'event',
    type: event.eventType,
    livemode: event.mode === 'live',
    created: Math.floor(event.createdAt.getTime() / 1000),
    data: event.payload,
  });
}

interface ClaimedDelivery {
  deliveryId: string;
  deliveryPublicId: string;
  claimToken: string;
  attempts: number;
  mode: OpMode;
  endpointPublicId: string;
  endpointUrl: string;
  endpointStatus: string;
  endpointDeletedAt: Date | null;
  secretEncrypted: string;
  eventPublicId: string;
  eventType: string;
  eventCreatedAt: Date;
  payload: Record<string, unknown>;
}

async function fanOut(
  deps: Deps,
  mode: OpMode,
  batchSize: number,
  now: Date,
): Promise<{ published: number; deliveriesCreated: number }> {
  return withTx(
    deps.db,
    async (trx) => {
      const events = await trx
        .selectFrom('events.outbox')
        .select(['id', 'merchant_id', 'event_type'])
        .where('mode', '=', mode)
        .where('published_at', 'is', null)
        .orderBy('created_at', 'asc')
        .limit(batchSize)
        .forUpdate()
        .skipLocked()
        .execute();

      let deliveriesCreated = 0;
      for (const event of events) {
        if (event.merchant_id !== null) {
          const endpoints = await trx
            .selectFrom('events.webhook_endpoints')
            .select(['id'])
            .where('merchant_id', '=', event.merchant_id)
            .where('mode', '=', mode)
            .where('status', '=', 'enabled')
            .where('deleted_at', 'is', null)
            .where((eb) =>
              eb.or([
                sql<boolean>`enabled_events @> array[${event.event_type}]::text[]`,
                sql<boolean>`enabled_events @> array['*']::text[]`,
              ]),
            )
            .execute();
          for (const endpoint of endpoints) {
            const inserted = await trx
              .insertInto('events.webhook_deliveries')
              .values({
                public_id: publicId(IdPrefix.webhookDelivery),
                outbox_event_id: event.id,
                endpoint_id: endpoint.id,
                merchant_id: event.merchant_id,
                mode,
                event_type: event.event_type,
                status: 'pending',
                attempts: 0,
                next_attempt_at: now,
                last_attempt_at: null,
                claim_token: null,
                claimed_until: null,
                response_status: null,
                last_error: null,
                delivered_at: null,
              })
              .onConflict((oc) => oc.columns(['outbox_event_id', 'endpoint_id']).doNothing())
              .returning('id')
              .executeTakeFirst();
            if (inserted) deliveriesCreated += 1;
          }
        }
        await trx
          .updateTable('events.outbox')
          // greatest(): a skewed worker clock must not violate
          // published_at >= created_at and wedge the relay.
          .set({ published_at: sql`greatest(${now}::timestamptz, created_at)` })
          .where('id', '=', event.id)
          .execute();
      }
      return { published: events.length, deliveriesCreated };
    },
    { role: 'worker_role', tenant: { mode } },
  );
}

async function claimDueDeliveries(
  deps: Deps,
  mode: OpMode,
  batchSize: number,
  leaseMs: number,
  now: Date,
): Promise<ClaimedDelivery[]> {
  return withTx(
    deps.db,
    async (trx) => {
      // Lock due delivery rows first (single-table FOR UPDATE SKIP LOCKED:
      // concurrent workers skip rows another worker is claiming), stamp the
      // lease, then read the joined endpoint/event details. Locking only
      // the delivery row keeps fan-out and endpoint updates unblocked.
      const due = await trx
        .selectFrom('events.webhook_deliveries')
        .select(['id', 'attempts'])
        .where('mode', '=', mode)
        .where('status', '=', 'pending')
        .where('next_attempt_at', '<=', now)
        .where((eb) => eb.or([eb('claimed_until', 'is', null), eb('claimed_until', '<=', now)]))
        .orderBy('next_attempt_at', 'asc')
        .limit(batchSize)
        .forUpdate()
        .skipLocked()
        .execute();
      if (due.length === 0) return [];

      const claimTokens = new Map<string, { token: string; attempts: number }>();
      for (const row of due) {
        const token = randomBytes(16).toString('hex');
        const attempts = row.attempts + 1;
        claimTokens.set(row.id, { token, attempts });
        await trx
          .updateTable('events.webhook_deliveries')
          .set({
            claim_token: token,
            claimed_until: new Date(now.getTime() + leaseMs),
            attempts,
            last_attempt_at: now,
          })
          .where('id', '=', row.id)
          .execute();
      }

      const rows = await trx
        .selectFrom('events.webhook_deliveries')
        .innerJoin(
          'events.webhook_endpoints',
          'events.webhook_endpoints.id',
          'events.webhook_deliveries.endpoint_id',
        )
        .innerJoin('events.outbox', 'events.outbox.id', 'events.webhook_deliveries.outbox_event_id')
        .select([
          'events.webhook_deliveries.id as delivery_id',
          'events.webhook_deliveries.public_id as delivery_public_id',
          'events.webhook_endpoints.public_id as endpoint_public_id',
          'events.webhook_endpoints.url as endpoint_url',
          'events.webhook_endpoints.status as endpoint_status',
          'events.webhook_endpoints.deleted_at as endpoint_deleted_at',
          'events.webhook_endpoints.secret_encrypted as secret_encrypted',
          'events.outbox.public_id as event_public_id',
          'events.outbox.event_type as event_type',
          'events.outbox.created_at as event_created_at',
          'events.outbox.payload as payload',
        ])
        .where(
          'events.webhook_deliveries.id',
          'in',
          due.map((row) => row.id),
        )
        .execute();

      return rows.map((row) => {
        const claim = claimTokens.get(row.delivery_id)!;
        return {
          deliveryId: row.delivery_id,
          deliveryPublicId: row.delivery_public_id,
          claimToken: claim.token,
          attempts: claim.attempts,
          mode,
          endpointPublicId: row.endpoint_public_id,
          endpointUrl: row.endpoint_url,
          endpointStatus: row.endpoint_status,
          endpointDeletedAt: row.endpoint_deleted_at,
          secretEncrypted: row.secret_encrypted,
          eventPublicId: row.event_public_id,
          eventType: row.event_type,
          eventCreatedAt: row.event_created_at,
          payload: row.payload,
        };
      });
    },
    { role: 'worker_role', tenant: { mode } },
  );
}

type AttemptOutcome =
  | { kind: 'succeeded'; responseStatus: number }
  | { kind: 'failed'; responseStatus: number | null; error: string; permanent: boolean };

async function attemptDelivery(
  deps: Deps,
  delivery: ClaimedDelivery,
  opts: Required<Pick<WebhookWorkerOptions, 'timeoutMs'>> & {
    transport: WebhookTransport;
    now: Date;
  },
): Promise<AttemptOutcome> {
  if (delivery.endpointStatus !== 'enabled' || delivery.endpointDeletedAt !== null) {
    return {
      kind: 'failed',
      responseStatus: null,
      error: 'endpoint_disabled',
      permanent: true,
    };
  }
  let url: URL;
  try {
    // Re-validate at delivery time: mode rules may have tightened, and the
    // stored URL must never be trusted blindly.
    url = validateWebhookUrl(delivery.endpointUrl, delivery.mode);
  } catch (err) {
    return {
      kind: 'failed',
      responseStatus: null,
      error: err instanceof Error ? err.message : 'invalid webhook URL',
      permanent: true,
    };
  }
  let secret: string;
  try {
    secret = decryptWebhookSecret(
      delivery.secretEncrypted,
      deps.config.DATA_KEY,
      delivery.endpointPublicId,
    );
  } catch {
    return {
      kind: 'failed',
      responseStatus: null,
      error: 'endpoint secret could not be decrypted (DATA_KEY mismatch?)',
      permanent: true,
    };
  }

  const body = webhookEventBody({
    publicId: delivery.eventPublicId,
    eventType: delivery.eventType,
    mode: delivery.mode,
    createdAt: delivery.eventCreatedAt,
    payload: delivery.payload,
  });
  const timestampSeconds = Math.floor(opts.now.getTime() / 1000);
  try {
    const response = await opts.transport({
      url,
      mode: delivery.mode,
      body,
      headers: {
        'content-type': 'application/json',
        'user-agent': 'AegisPay-Webhooks/1.0',
        [WEBHOOK_SIGNATURE_HEADER]: signWebhookPayload(secret, body, timestampSeconds),
        [WEBHOOK_EVENT_ID_HEADER]: delivery.eventPublicId,
        [WEBHOOK_DELIVERY_ID_HEADER]: delivery.deliveryPublicId,
      },
      timeoutMs: opts.timeoutMs,
    });
    if (response.status >= 200 && response.status < 300) {
      return { kind: 'succeeded', responseStatus: response.status };
    }
    return {
      kind: 'failed',
      responseStatus: response.status,
      error: `receiver responded ${response.status}${response.body ? `: ${response.body}` : ''}`,
      permanent: false,
    };
  } catch (err) {
    return {
      kind: 'failed',
      responseStatus: null,
      error: err instanceof Error ? err.message : 'delivery transport failed',
      // SSRF refusal at resolve/connect time will not fix itself by retrying.
      permanent: err instanceof SsrfBlockedError,
    };
  }
}

async function ackDelivery(
  deps: Deps,
  delivery: ClaimedDelivery,
  outcome: AttemptOutcome,
  opts: {
    maxAttempts: number;
    baseDelayMs: number;
    maxDelayMs: number;
    random: () => number;
    now: Date;
  },
): Promise<'succeeded' | 'failed' | 'dead_letter' | 'stale_claim'> {
  const deadLetter =
    outcome.kind === 'failed' && (outcome.permanent || delivery.attempts >= opts.maxAttempts);
  const patch =
    outcome.kind === 'succeeded'
      ? {
          status: 'succeeded' as const,
          delivered_at: opts.now,
          response_status: outcome.responseStatus,
          last_error: null,
          claim_token: null,
          claimed_until: null,
        }
      : deadLetter
        ? {
            status: 'dead_letter' as const,
            response_status: outcome.responseStatus,
            last_error: outcome.error.slice(0, 1024),
            claim_token: null,
            claimed_until: null,
          }
        : {
            status: 'pending' as const,
            next_attempt_at: new Date(
              opts.now.getTime() +
                backoffDelayMs(delivery.attempts, {
                  baseDelayMs: opts.baseDelayMs,
                  maxDelayMs: opts.maxDelayMs,
                  random: opts.random,
                }),
            ),
            response_status: outcome.responseStatus,
            last_error: outcome.error.slice(0, 1024),
            claim_token: null,
            claimed_until: null,
          };
  const rows = await withTx(
    deps.db,
    (trx) =>
      trx
        .updateTable('events.webhook_deliveries')
        .set(patch)
        .where('id', '=', delivery.deliveryId)
        // A stale worker whose lease expired and was re-claimed must not
        // ack over the newer claim.
        .where('claim_token', '=', delivery.claimToken)
        .returning('id')
        .execute(),
    { role: 'worker_role', tenant: { mode: delivery.mode } },
  );
  if (rows.length === 0) return 'stale_claim';
  return outcome.kind === 'succeeded' ? 'succeeded' : deadLetter ? 'dead_letter' : 'failed';
}

/**
 * One relay pass: fan out new outbox events, then attempt every due
 * delivery once. The worker entrypoint loops this on a poll interval;
 * tests drive it directly with a fake clock.
 */
export async function runWebhookWorkerOnce(
  deps: Deps,
  opts: WebhookWorkerOptions = {},
): Promise<WebhookWorkerStats> {
  const modes = opts.modes ?? ['test', 'live'];
  const batchSize = opts.batchSize ?? DEFAULTS.batchSize;
  const maxAttempts = opts.maxAttempts ?? DEFAULTS.maxAttempts;
  const baseDelayMs = opts.baseDelayMs ?? DEFAULTS.baseDelayMs;
  const maxDelayMs = opts.maxDelayMs ?? DEFAULTS.maxDelayMs;
  const leaseMs = opts.leaseMs ?? DEFAULTS.leaseMs;
  const timeoutMs = opts.timeoutMs ?? DEFAULTS.timeoutMs;
  const random = opts.random ?? Math.random;
  const transport = opts.transport ?? pinnedWebhookTransport;

  const stats: WebhookWorkerStats = {
    published: 0,
    deliveriesCreated: 0,
    attempted: 0,
    succeeded: 0,
    failed: 0,
    deadLettered: 0,
  };

  for (const mode of modes) {
    const now = deps.clock.now();
    const fan = await fanOut(deps, mode, batchSize, now);
    stats.published += fan.published;
    stats.deliveriesCreated += fan.deliveriesCreated;

    const claimed = await claimDueDeliveries(deps, mode, batchSize, leaseMs, now);
    for (const delivery of claimed) {
      stats.attempted += 1;
      const outcome = await attemptDelivery(deps, delivery, { transport, timeoutMs, now });
      const acked = await ackDelivery(deps, delivery, outcome, {
        maxAttempts,
        baseDelayMs,
        maxDelayMs,
        random,
        now: deps.clock.now(),
      });
      if (acked === 'succeeded') stats.succeeded += 1;
      else if (acked === 'dead_letter') stats.deadLettered += 1;
      else if (acked === 'failed') stats.failed += 1;
      // stale_claim: another worker owns it now; its ack will count.
    }
  }
  return stats;
}
