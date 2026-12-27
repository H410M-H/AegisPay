-- 0004 Payments minimum (Slice 1 step 3): payment intents + HTTP idempotency.
--
-- A payment intent is the merchant-facing object a customer pays against.
-- Amounts are bigint minor units (paisa for PKR) with the currency pinned
-- to ref.currencies; the API validates the amount against that currency's
-- exponent (minimum one major unit) before inserting. partner_reference is
-- our reference handed to the partner/simulator and echoed back on its
-- callback (step 4), so it is globally unique -- a callback carries no
-- tenant context, only this reference.
--
-- Status is the state machine in apps/api/src/modules/payments/
-- state-machine.ts:
--   requires_payment -> processing -> succeeded | failed | expired
--   requires_payment -> expired
--   expired -> succeeded   (late success, only within the grace window;
--                           the guard lives in the state machine, the
--                           check constraint only bounds the vocabulary)
-- succeeded/failed are terminal. Nothing is deleted.
--
-- http.idempotency_keys stores, per merchant+mode, the hash of
-- method+path+canonical body and the exact response status+body bytes, so
-- a replay returns the stored response byte-identical and the same key
-- with a different body is a 409. The row is claimed, the handler runs,
-- and the response is stored in ONE transaction: a concurrent duplicate
-- blocks on the unique index / row lock and then replays the committed
-- response instead of executing twice. Keys are retained 72h (SRS FR-DEV-1
-- requires at least 24h); after expiry a key may be reused.
--
-- RLS: tenant+mode policies for app_role (cross-tenant/cross-mode reads
-- are invisible -> 404, never 403). worker_role gets a mode-only policy on
-- payment_intents so the step 4 connector/worker, which starts from a
-- partner_reference with no merchant context, can find and transition the
-- intent in its mode; it has no access to idempotency keys.

create table payments.payment_intents (
  id                uuid primary key default public.uuid_v7(),
  public_id         text not null unique check (public_id ~ '^pi_[0-9A-Z]{26}$'),
  merchant_id       uuid not null references identity.merchants (id),
  mode              public.op_mode not null,
  -- Minor units, always positive. The exponent-aware minimum (one major
  -- unit) is validated in the API against ref.currencies.
  amount_minor      bigint not null check (amount_minor > 0),
  currency          char(3) not null references ref.currencies (code),
  status            text not null default 'requires_payment' check (status in
                      ('requires_payment', 'processing', 'succeeded', 'failed', 'expired')),
  order_reference   text check (order_reference is null
                      or length(trim(order_reference)) between 1 and 255),
  -- Our reference at the partner; globally unique (see header).
  partner_reference text not null unique
                      check (partner_reference ~ '^pr_[0-9A-Z]{26}$'),
  methods           text[] not null default array['raast_qr']
                      check (cardinality(methods) > 0
                        and methods <@ array['raast_qr', 'raast_rtp']),
  metadata          jsonb not null default '{}'::jsonb
                      check (jsonb_typeof(metadata) = 'object'),
  expires_at        timestamptz not null,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  check (expires_at > created_at)
);

create index payment_intents_merchant_mode_idx
  on payments.payment_intents (merchant_id, mode, created_at desc);
-- Expiry sweeper / lazy-expiry scans only care about open intents.
create index payment_intents_open_expiry_idx
  on payments.payment_intents (expires_at)
  where status in ('requires_payment', 'processing');

create table http.idempotency_keys (
  id              uuid primary key default public.uuid_v7(),
  merchant_id     uuid not null references identity.merchants (id),
  mode            public.op_mode not null,
  idempotency_key text not null check (length(idempotency_key) between 1 and 255),
  request_method  text not null,
  request_path    text not null,
  -- SHA-256 hex of method + path + canonical JSON body.
  request_hash    text not null check (request_hash ~ '^[0-9a-f]{64}$'),
  -- Null while the claiming transaction is in flight; set (with the exact
  -- response bytes) in the same transaction that performs the mutation.
  response_status integer check (response_status between 100 and 599),
  response_body   text,
  created_at      timestamptz not null default now(),
  expires_at      timestamptz not null,
  check ((response_status is null) = (response_body is null)),
  check (expires_at > created_at),
  unique (merchant_id, mode, idempotency_key)
);

create index idempotency_keys_expiry_idx on http.idempotency_keys (expires_at);

-- No updated_at trigger: the API sets created_at/updated_at/expires_at from
-- its injected clock so expiry behaviour is deterministic under test.

alter table payments.payment_intents enable row level security;
alter table http.idempotency_keys enable row level security;

create policy payment_intents_tenant_select on payments.payment_intents
  for select to app_role using (
    merchant_id = public.current_merchant_id() and mode = public.current_mode()
  );
create policy payment_intents_tenant_insert on payments.payment_intents
  for insert to app_role with check (
    merchant_id = public.current_merchant_id() and mode = public.current_mode()
  );
create policy payment_intents_tenant_update on payments.payment_intents
  for update to app_role
  using (
    merchant_id = public.current_merchant_id() and mode = public.current_mode()
  )
  with check (
    merchant_id = public.current_merchant_id() and mode = public.current_mode()
  );

-- Mode-only worker access for partner callbacks (step 4): the worker knows
-- the mode and the partner_reference, not yet the merchant. It can read
-- and transition intents in that mode, but cannot create them.
create policy payment_intents_worker_select on payments.payment_intents
  for select to worker_role using (mode = public.current_mode());
create policy payment_intents_worker_update on payments.payment_intents
  for update to worker_role
  using (mode = public.current_mode())
  with check (mode = public.current_mode());

create policy idempotency_keys_tenant_select on http.idempotency_keys
  for select to app_role using (
    merchant_id = public.current_merchant_id() and mode = public.current_mode()
  );
create policy idempotency_keys_tenant_insert on http.idempotency_keys
  for insert to app_role with check (
    merchant_id = public.current_merchant_id() and mode = public.current_mode()
  );
create policy idempotency_keys_tenant_update on http.idempotency_keys
  for update to app_role
  using (
    merchant_id = public.current_merchant_id() and mode = public.current_mode()
  )
  with check (
    merchant_id = public.current_merchant_id() and mode = public.current_mode()
  );

revoke all on payments.payment_intents, http.idempotency_keys from public;
-- No DELETE for anyone at runtime: intents are never deleted and expired
-- idempotency keys are reclaimed by updating the row in place.
revoke delete, truncate on payments.payment_intents, http.idempotency_keys
  from app_role, worker_role;
grant select, insert, update on payments.payment_intents to app_role;
grant select, update on payments.payment_intents to worker_role;
grant select, insert, update on http.idempotency_keys to app_role;
grant select on payments.payment_intents, http.idempotency_keys to backoffice_role;

