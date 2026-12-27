import type { Transaction } from 'kysely';
import type { Database, OpMode } from '../../lib/db-types.js';
import { IdPrefix, publicId } from '../../lib/ids.js';

/**
 * Transactional outbox (Slice 1 step 4; relay + webhooks landed in step 5).
 *
 * insertOutboxEvent must run inside the caller's transaction -- the same
 * transaction that performs the state change the event describes -- so an
 * event exists if and only if the change committed. The connector is the
 * first writer; the step 5 relay (relay.ts) claims unpublished rows with
 * FOR UPDATE SKIP LOCKED, fans them out to webhook deliveries, and sets
 * published_at in the same transaction.
 *
 * Payload amounts are minor units as JSON numbers when safely
 * representable, decimal strings beyond that (never floats); callers
 * convert with amountJson below.
 */

export interface OutboxEventInput {
  /** Null for unattributed operations events (e.g. unknown-reference suspense). */
  merchantId: string | null;
  mode: OpMode;
  aggregateType: string;
  aggregateId: string;
  eventType: string;
  payload: Record<string, unknown>;
  /** Exactly-once gate behind the caller's own dedupe; unique when present. */
  dedupeKey?: string;
  now: Date;
}

export interface OutboxEventRow {
  id: string;
  public_id: string;
  event_type: string;
  created_at: Date;
}

/** Minor units for a JSON payload: number when exact, string beyond 2^53. */
export function amountJson(amountMinor: bigint): number | string {
  return amountMinor <= BigInt(Number.MAX_SAFE_INTEGER) &&
    amountMinor >= -BigInt(Number.MAX_SAFE_INTEGER)
    ? (JSON.parse(amountMinor.toString()) as number)
    : amountMinor.toString();
}

export async function insertOutboxEvent(
  trx: Transaction<Database>,
  input: OutboxEventInput,
): Promise<OutboxEventRow> {
  const row = await trx
    .insertInto('events.outbox')
    .values({
      public_id: publicId(IdPrefix.event),
      merchant_id: input.merchantId,
      mode: input.mode,
      aggregate_type: input.aggregateType,
      aggregate_id: input.aggregateId,
      event_type: input.eventType,
      payload: input.payload,
      dedupe_key: input.dedupeKey ?? null,
      created_at: input.now,
      published_at: null,
    })
    .returning(['id', 'public_id', 'event_type', 'created_at'])
    .executeTakeFirstOrThrow();
  return row;
}
