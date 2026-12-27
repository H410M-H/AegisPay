-- 0006 Webhooks (Slice 1 step 5): merchant webhook endpoints and deliveries.
--
-- events.outbox already landed in 0005; this migration adds the two tables
-- the relay fans out into. The relay (apps/api/src/modules/events/relay.ts)
-- claims unpublished outbox rows FOR UPDATE SKIP LOCKED, inserts one
-- delivery per matching enabled endpoint (unique (outbox_event_id,
-- endpoint_id) makes fan-out idempotent), and stamps published_at in the
-- same transaction. Delivery itself happens OUTSIDE any transaction: a
-- worker claims a due delivery under a lease (claim_token/claimed_until),
-- POSTs the signed event, then acks. If the worker is killed mid-delivery
-- the lease expires and the event is redelivered with the SAME event id --
-- at-least-once delivery, receivers dedupe by event id (FR-EVT-6).
-- Failures retry with exponential backoff + jitter until max attempts,
-- then status = 'dead_letter' (visible via the deliveries API / dashboard,
-- never deleted).
--
-- Endpoint secrets: the plan said "secret hash", but HMAC signing needs the
-- secret itself, so it is stored encrypted at rest (AES-256-GCM under
-- DATA_KEY, see events/secret.ts) and shown to the merchant exactly once at
-- creation/rotation. secret_prefix is a non-sensitive display fragment.
-- Only the worker role can read secret_encrypted in bulk (mode-scoped);
-- app_role reads its own tenant's endpoints for CRUD but the API layer
-- never serializes the ciphertext.
--
-- RLS: app_role is tenant+mode scoped (cross-tenant/cross-mode = 404).
-- worker_role is mode-scoped across merchants, like the connector in 0005.
-- Nothing is deleted: DELETE on the API soft-disables (deleted_at).

create table events.webhook_endpoints (
  id               uuid primary key default public.uuid_v7(),
  public_id        text not null unique check (public_id ~ '^we_[0-9A-Z]{26}$'),
  merchant_id      uuid not null references identity.merchants (id),
  mode             public.op_mode not null,
  url              text not null check (length(url) between 1 and 2048
                     and url ~ '^https?://'),
  description      text check (description is null or length(description) <= 500),
  -- Event types subscribed to; '*' means all. Validated in the API layer.
  enabled_events   text[] not null default array['*']
                     check (cardinality(enabled_events) between 1 and 50),
  status           text not null default 'enabled'
                     check (status in ('enabled', 'disabled')),
  -- AES-256-GCM ciphertext of the whsec_… secret, format v1:<iv>:<tag>:<ct>
  -- (base64 parts). Plaintext exists only at creation/rotation and in the
  -- worker's memory while signing.
  secret_encrypted text not null check (secret_encrypted like 'v1:%'),
  secret_prefix    text not null check (secret_prefix ~ '^whsec_[0-9a-f]{6}$'),
  deleted_at       timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  check (deleted_at is null or status = 'disabled')
);

create index webhook_endpoints_merchant_mode_idx
  on events.webhook_endpoints (merchant_id, mode, created_at)
  where deleted_at is null;
-- Relay fan-out lookup: enabled endpoints for one merchant+mode.
create index webhook_endpoints_fanout_idx
  on events.webhook_endpoints (merchant_id, mode)
  where status = 'enabled' and deleted_at is null;

create table events.webhook_deliveries (
  id               uuid primary key default public.uuid_v7(),
  public_id        text not null unique check (public_id ~ '^whd_[0-9A-Z]{26}$'),
  outbox_event_id  uuid not null references events.outbox (id),
  endpoint_id      uuid not null references events.webhook_endpoints (id),
  -- Denormalized from the endpoint/event for RLS and worker scans.
  merchant_id      uuid not null references identity.merchants (id),
  mode             public.op_mode not null,
  event_type       text not null check (event_type ~ '^[a-z][a-z0-9_.]*$'),
  status           text not null default 'pending'
                     check (status in ('pending', 'succeeded', 'dead_letter')),
  attempts         integer not null default 0 check (attempts >= 0),
  next_attempt_at  timestamptz not null default now(),
  last_attempt_at  timestamptz,
  -- Delivery lease: set at claim time, cleared on ack. An expired lease on
  -- a pending row means the claiming worker died mid-delivery; the row is
  -- claimable again. claim_token stops a stale worker acking over a newer
  -- claim.
  claim_token      text,
  claimed_until    timestamptz,
  response_status  integer check (response_status is null
                     or response_status between 100 and 599),
  -- Truncated receiver response excerpt / transport error, for debugging.
  last_error       text check (last_error is null or length(last_error) <= 1024),
  delivered_at     timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (outbox_event_id, endpoint_id),
  check ((status = 'succeeded') = (delivered_at is not null)),
  check (status <> 'dead_letter' or claim_token is null),
  check ((claim_token is null) = (claimed_until is null))
);

-- Worker claim scan: due pending deliveries, oldest first.
create index webhook_deliveries_due_idx
  on events.webhook_deliveries (mode, next_attempt_at)
  where status = 'pending';
create index webhook_deliveries_endpoint_idx
  on events.webhook_deliveries (endpoint_id, created_at desc);
create index webhook_deliveries_merchant_idx
  on events.webhook_deliveries (merchant_id, mode, created_at desc);

create trigger webhook_endpoints_set_updated_at
  before update on events.webhook_endpoints
  for each row execute function identity.set_updated_at();
create trigger webhook_deliveries_set_updated_at
  before update on events.webhook_deliveries
  for each row execute function identity.set_updated_at();

alter table events.webhook_endpoints enable row level security;
alter table events.webhook_deliveries enable row level security;

create policy webhook_endpoints_tenant_select on events.webhook_endpoints
  for select to app_role using (
    merchant_id = public.current_merchant_id() and mode = public.current_mode()
  );
create policy webhook_endpoints_tenant_insert on events.webhook_endpoints
  for insert to app_role with check (
    merchant_id = public.current_merchant_id() and mode = public.current_mode()
  );
create policy webhook_endpoints_tenant_update on events.webhook_endpoints
  for update to app_role
  using (
    merchant_id = public.current_merchant_id() and mode = public.current_mode()
  )
  with check (
    merchant_id = public.current_merchant_id() and mode = public.current_mode()
  );
create policy webhook_endpoints_worker_select on events.webhook_endpoints
  for select to worker_role using (mode = public.current_mode());

create policy webhook_deliveries_tenant_select on events.webhook_deliveries
  for select to app_role using (
    merchant_id = public.current_merchant_id() and mode = public.current_mode()
  );
create policy webhook_deliveries_worker_select on events.webhook_deliveries
  for select to worker_role using (mode = public.current_mode());
create policy webhook_deliveries_worker_insert on events.webhook_deliveries
  for insert to worker_role with check (mode = public.current_mode());
create policy webhook_deliveries_worker_update on events.webhook_deliveries
  for update to worker_role
  using (mode = public.current_mode())
  with check (mode = public.current_mode());

revoke all on events.webhook_endpoints, events.webhook_deliveries from public;
revoke delete, truncate on events.webhook_endpoints, events.webhook_deliveries
  from app_role, worker_role;
grant select, insert, update on events.webhook_endpoints to app_role;
grant select on events.webhook_endpoints to worker_role;
grant select on events.webhook_deliveries to app_role;
grant select, insert, update on events.webhook_deliveries to worker_role;
grant select on events.webhook_endpoints, events.webhook_deliveries to backoffice_role;
