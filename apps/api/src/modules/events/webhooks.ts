import type { Transaction } from 'kysely';
import type {
  Database,
  OpMode,
  WebhookDeliveryStatus,
  WebhookEndpointStatus,
} from '../../lib/db-types.js';
import { IdPrefix, publicId } from '../../lib/ids.js';
import { encryptWebhookSecret, generateWebhookSecret } from './secret.js';
import { validateWebhookUrl } from './ssrf.js';

/**
 * Webhook endpoint management (Slice 1 step 5).
 *
 * Every function runs inside the caller's tenant-scoped transaction
 * (app_role + merchant/mode context), so RLS hides other tenants' and other
 * modes' endpoints: unknown, cross-tenant and cross-mode ids are all the
 * same 404 at the route layer. URL validation (SSRF guard, ssrf.ts) runs
 * here so no caller can persist an endpoint the worker would refuse.
 * Secrets are generated, encrypted under DATA_KEY, and returned in
 * plaintext exactly once (create/rotate); reads never expose ciphertext.
 * Delete is a soft-disable: rows are never removed (delivery history must
 * keep pointing at its endpoint).
 */

export interface WebhookEndpointRow {
  id: string;
  public_id: string;
  merchant_id: string;
  mode: OpMode;
  url: string;
  description: string | null;
  enabled_events: string[];
  status: WebhookEndpointStatus;
  secret_prefix: string;
  deleted_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

const ENDPOINT_COLUMNS = [
  'id',
  'public_id',
  'merchant_id',
  'mode',
  'url',
  'description',
  'enabled_events',
  'status',
  'secret_prefix',
  'deleted_at',
  'created_at',
  'updated_at',
] as const;

export interface CreateWebhookEndpointInput {
  merchantId: string;
  mode: OpMode;
  url: string;
  description?: string;
  enabledEvents: string[];
  dataKey: string;
}

export interface CreatedWebhookEndpoint {
  endpoint: WebhookEndpointRow;
  /** Full whsec_ secret. Return to the merchant once, never persist/log. */
  secret: string;
}

export async function createWebhookEndpoint(
  trx: Transaction<Database>,
  input: CreateWebhookEndpointInput,
): Promise<CreatedWebhookEndpoint> {
  const url = validateWebhookUrl(input.url, input.mode);
  const secret = generateWebhookSecret();
  const endpointPublicId = publicId(IdPrefix.webhookEndpoint);
  const endpoint = await trx
    .insertInto('events.webhook_endpoints')
    .values({
      public_id: endpointPublicId,
      merchant_id: input.merchantId,
      mode: input.mode,
      url: url.toString(),
      description: input.description ?? null,
      enabled_events: input.enabledEvents,
      status: 'enabled',
      secret_encrypted: encryptWebhookSecret(secret.plaintext, input.dataKey, endpointPublicId),
      secret_prefix: secret.prefix,
      deleted_at: null,
    })
    .returning(ENDPOINT_COLUMNS)
    .executeTakeFirstOrThrow();
  return { endpoint, secret: secret.plaintext };
}

export async function listWebhookEndpoints(
  trx: Transaction<Database>,
): Promise<WebhookEndpointRow[]> {
  return trx
    .selectFrom('events.webhook_endpoints')
    .select(ENDPOINT_COLUMNS)
    .where('deleted_at', 'is', null)
    .orderBy('created_at', 'asc')
    .execute();
}

export async function getWebhookEndpoint(
  trx: Transaction<Database>,
  endpointPublicId: string,
): Promise<WebhookEndpointRow | null> {
  const row = await trx
    .selectFrom('events.webhook_endpoints')
    .select(ENDPOINT_COLUMNS)
    .where('public_id', '=', endpointPublicId)
    .where('deleted_at', 'is', null)
    .executeTakeFirst();
  return row ?? null;
}

export interface UpdateWebhookEndpointInput {
  mode: OpMode;
  url?: string;
  description?: string | null;
  enabledEvents?: string[];
  status?: WebhookEndpointStatus;
}

export async function updateWebhookEndpoint(
  trx: Transaction<Database>,
  endpointPublicId: string,
  input: UpdateWebhookEndpointInput,
): Promise<WebhookEndpointRow | null> {
  const patch: {
    url?: string;
    description?: string | null;
    enabled_events?: string[];
    status?: WebhookEndpointStatus;
  } = {};
  if (input.url !== undefined) patch.url = validateWebhookUrl(input.url, input.mode).toString();
  if (input.description !== undefined) patch.description = input.description;
  if (input.enabledEvents !== undefined) patch.enabled_events = input.enabledEvents;
  if (input.status !== undefined) patch.status = input.status;
  const row = await trx
    .updateTable('events.webhook_endpoints')
    .set(patch)
    .where('public_id', '=', endpointPublicId)
    .where('deleted_at', 'is', null)
    .returning(ENDPOINT_COLUMNS)
    .executeTakeFirst();
  return row ?? null;
}

/** Rotate the signing secret; the old secret stops working immediately. */
export async function rotateWebhookEndpointSecret(
  trx: Transaction<Database>,
  endpointPublicId: string,
  dataKey: string,
): Promise<CreatedWebhookEndpoint | null> {
  const secret = generateWebhookSecret();
  const endpoint = await trx
    .updateTable('events.webhook_endpoints')
    .set({
      secret_encrypted: encryptWebhookSecret(secret.plaintext, dataKey, endpointPublicId),
      secret_prefix: secret.prefix,
    })
    .where('public_id', '=', endpointPublicId)
    .where('deleted_at', 'is', null)
    .returning(ENDPOINT_COLUMNS)
    .executeTakeFirst();
  return endpoint ? { endpoint, secret: secret.plaintext } : null;
}

/** Soft-delete: disable + stamp deleted_at. Returns false if not visible. */
export async function deleteWebhookEndpoint(
  trx: Transaction<Database>,
  endpointPublicId: string,
  now: Date,
): Promise<boolean> {
  const rows = await trx
    .updateTable('events.webhook_endpoints')
    .set({ status: 'disabled', deleted_at: now })
    .where('public_id', '=', endpointPublicId)
    .where('deleted_at', 'is', null)
    .returning('public_id')
    .execute();
  return rows.length > 0;
}

export interface WebhookDeliveryRow {
  public_id: string;
  endpoint_public_id: string;
  event_public_id: string;
  event_type: string;
  status: WebhookDeliveryStatus;
  attempts: number;
  next_attempt_at: Date;
  last_attempt_at: Date | null;
  response_status: number | null;
  last_error: string | null;
  delivered_at: Date | null;
  created_at: Date;
}

/**
 * Delivery history for one endpoint (dashboard step 6 reads this; dead
 * letters are visible here). RLS scopes both tables to the tenant, so a
 * cross-tenant endpoint id yields an empty list -- the route checks the
 * endpoint first and 404s.
 */
export async function listWebhookDeliveries(
  trx: Transaction<Database>,
  endpointPublicId: string,
  limit = 100,
): Promise<WebhookDeliveryRow[]> {
  return trx
    .selectFrom('events.webhook_deliveries')
    .innerJoin(
      'events.webhook_endpoints',
      'events.webhook_endpoints.id',
      'events.webhook_deliveries.endpoint_id',
    )
    .innerJoin('events.outbox', 'events.outbox.id', 'events.webhook_deliveries.outbox_event_id')
    .select([
      'events.webhook_deliveries.public_id as public_id',
      'events.webhook_endpoints.public_id as endpoint_public_id',
      'events.outbox.public_id as event_public_id',
      'events.webhook_deliveries.event_type as event_type',
      'events.webhook_deliveries.status as status',
      'events.webhook_deliveries.attempts as attempts',
      'events.webhook_deliveries.next_attempt_at as next_attempt_at',
      'events.webhook_deliveries.last_attempt_at as last_attempt_at',
      'events.webhook_deliveries.response_status as response_status',
      'events.webhook_deliveries.last_error as last_error',
      'events.webhook_deliveries.delivered_at as delivered_at',
      'events.webhook_deliveries.created_at as created_at',
    ])
    .where('events.webhook_endpoints.public_id', '=', endpointPublicId)
    .orderBy('events.webhook_deliveries.created_at', 'desc')
    .limit(limit)
    .execute();
}

/**
 * Delivery history for one aggregate (dashboard payment detail, step 6:
 * aggregate_type 'payment_intent', aggregate_id = pi_ id). Same tenant
 * scoping as listWebhookDeliveries -- RLS hides other tenants' rows, so an
 * unknown or foreign aggregate yields an empty list; the route checks the
 * payment intent itself first and 404s there.
 */
export async function listWebhookDeliveriesForAggregate(
  trx: Transaction<Database>,
  aggregateType: string,
  aggregateId: string,
  limit = 100,
): Promise<WebhookDeliveryRow[]> {
  return trx
    .selectFrom('events.webhook_deliveries')
    .innerJoin(
      'events.webhook_endpoints',
      'events.webhook_endpoints.id',
      'events.webhook_deliveries.endpoint_id',
    )
    .innerJoin('events.outbox', 'events.outbox.id', 'events.webhook_deliveries.outbox_event_id')
    .select([
      'events.webhook_deliveries.public_id as public_id',
      'events.webhook_endpoints.public_id as endpoint_public_id',
      'events.outbox.public_id as event_public_id',
      'events.webhook_deliveries.event_type as event_type',
      'events.webhook_deliveries.status as status',
      'events.webhook_deliveries.attempts as attempts',
      'events.webhook_deliveries.next_attempt_at as next_attempt_at',
      'events.webhook_deliveries.last_attempt_at as last_attempt_at',
      'events.webhook_deliveries.response_status as response_status',
      'events.webhook_deliveries.last_error as last_error',
      'events.webhook_deliveries.delivered_at as delivered_at',
      'events.webhook_deliveries.created_at as created_at',
    ])
    .where('events.outbox.aggregate_type', '=', aggregateType)
    .where('events.outbox.aggregate_id', '=', aggregateId)
    .orderBy('events.webhook_deliveries.created_at', 'desc')
    .limit(limit)
    .execute();
}

export function serializeWebhookEndpoint(endpoint: WebhookEndpointRow, secret?: string) {
  return {
    id: endpoint.public_id,
    object: 'webhook_endpoint',
    url: endpoint.url,
    description: endpoint.description,
    enabled_events: endpoint.enabled_events,
    status: endpoint.status,
    livemode: endpoint.mode === 'live',
    secret_prefix: endpoint.secret_prefix,
    // Present only on create/rotate responses.
    ...(secret ? { secret } : {}),
    created_at: endpoint.created_at.toISOString(),
    updated_at: endpoint.updated_at.toISOString(),
  };
}

export function serializeWebhookDelivery(delivery: WebhookDeliveryRow) {
  return {
    id: delivery.public_id,
    object: 'webhook_delivery',
    endpoint_id: delivery.endpoint_public_id,
    event_id: delivery.event_public_id,
    event_type: delivery.event_type,
    status: delivery.status,
    attempts: delivery.attempts,
    next_attempt_at: delivery.next_attempt_at.toISOString(),
    last_attempt_at: delivery.last_attempt_at?.toISOString() ?? null,
    response_status: delivery.response_status,
    last_error: delivery.last_error,
    delivered_at: delivery.delivered_at?.toISOString() ?? null,
    created_at: delivery.created_at.toISOString(),
  };
}
