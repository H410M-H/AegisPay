-- 0005 Connectors + events outbox minimum (Slice 1 step 4): partner
-- notification dedupe and the transactional outbox.
--
-- connectors.partner_notifications is the dedupe ledger for signed partner
-- callbacks. The unique (partner, partner_event_id) constraint is the
-- exactly-once gate: the connector claims the row, then transitions the
-- payment intent, posts the ledger entry and inserts the outbox event in
-- ONE transaction. A duplicate delivery (including parallel ones) blocks
-- on the unique index, then sees the committed row and returns its stored
-- disposition without writing anything else. payload_hash pins the event
-- id to one payload: the same id arriving with a different body is a 409,
-- never a silent replay. Dispositions:
--   applied                        intent succeeded, fee template posted
--   suspense_unknown_reference     no intent for the reference (or it is
--                                  not in this mode); money parked in
--                                  suspense, no intent touched
--   suspense_amount_mismatch       amount/currency differ from the intent;
--                                  suspense + flagged, never auto-succeed
--   suspense_intent_terminal       intent already succeeded/failed and a
--                                  NEW event id paid it again; suspense
--   suspense_late_beyond_grace     success arrived after expiry + grace;
--                                  suspense for manual resolution
-- Flagged rows are the operations queue: money we hold but could not
-- attribute to a payable. Nothing is deleted.
--
-- events.outbox lands here (step 5 adds webhook endpoints/deliveries and
-- the relay worker): every state change that merchants must hear about is
-- inserted in the same transaction as the change itself, so an event can
-- never be lost or emitted for a rolled-back change. dedupe_key is a
-- second exactly-once gate behind the notification claim. merchant_id is
-- null for unattributed events (unknown-reference suspense); those are
-- operations events, not merchant webhooks. published_at is set by the
-- step 5 relay; until then rows accumulate unpublished, by design.
--
-- RLS: the connector runs as worker_role with a mode-only context (the
-- callback carries a partner_reference, not a tenant). Worker policies are
-- mode-only on both tables. app_role gets tenant+mode SELECT on the outbox
-- (dashboard/event reads later) and no access to raw partner notifications.
-- worker_role also gets column SELECT on identity.merchants so the
-- connector can read platform_fee_bps once it has set the tenant context
-- to the intent's merchant; the existing merchants RLS policy
-- (id = current_merchant_id()) still restricts it to that one merchant.

create table connectors.partner_notifications (
  id                uuid primary key default public.uuid_v7(),
  partner           text not null check (partner in ('simulator')),
  partner_event_id  text not null check (length(partner_event_id) between 1 and 255),
  mode              public.op_mode not null,
  partner_reference text not null check (length(trim(partner_reference)) between 1 and 255),
  amount_minor      bigint not null check (amount_minor > 0),
  currency          char(3) not null references ref.currencies (code),
  -- SHA-256 hex of the exact signed request body bytes.
  payload_hash      text not null check (payload_hash ~ '^[0-9a-f]{64}$'),
  payload           jsonb not null check (jsonb_typeof(payload) = 'object'),
  disposition       text check (disposition in (
                      'applied',
                      'suspense_unknown_reference',
                      'suspense_amount_mismatch',
                      'suspense_intent_terminal',
                      'suspense_late_beyond_grace')),
  flagged           boolean not null default false,
  flag_reason       text check (flag_reason is null
                      or length(trim(flag_reason)) between 1 and 255),
  merchant_id       uuid references identity.merchants (id),
  payment_intent_id uuid references payments.payment_intents (id),
  ledger_entry_id   uuid references ledger.entries (id),
  outbox_event_id   uuid,
  received_at       timestamptz not null default now(),
  processed_at      timestamptz,
  check ((disposition is null) = (processed_at is null)),
  check (flagged = (flag_reason is not null)),
  unique (partner, partner_event_id)
);

create index partner_notifications_flagged_idx
  on connectors.partner_notifications (mode, received_at)
  where flagged;
create index partner_notifications_reference_idx
  on connectors.partner_notifications (partner_reference, received_at);

create table events.outbox (
  id             uuid primary key default public.uuid_v7(),
  public_id      text not null unique check (public_id ~ '^evt_[0-9A-Z]{26}$'),
  merchant_id    uuid references identity.merchants (id),
  mode           public.op_mode not null,
  aggregate_type text not null check (aggregate_type ~ '^[a-z][a-z0-9_]*$'),
  aggregate_id   text not null check (length(trim(aggregate_id)) between 1 and 255),
  event_type     text not null check (event_type ~ '^[a-z][a-z0-9_.]*$'),
  payload        jsonb not null check (jsonb_typeof(payload) = 'object'),
  dedupe_key     text unique check (dedupe_key is null
                   or length(dedupe_key) between 1 and 255),
  created_at     timestamptz not null default now(),
  published_at   timestamptz,
  check (published_at is null or published_at >= created_at)
);

-- Relay scan (step 5): oldest unpublished first.
create index outbox_unpublished_idx
  on events.outbox (created_at)
  where published_at is null;
create index outbox_merchant_mode_idx
  on events.outbox (merchant_id, mode, created_at desc);

alter table connectors.partner_notifications
  add constraint partner_notifications_outbox_fk
  foreign key (outbox_event_id) references events.outbox (id);

alter table connectors.partner_notifications enable row level security;
alter table events.outbox enable row level security;

create policy partner_notifications_worker_select on connectors.partner_notifications
  for select to worker_role using (mode = public.current_mode());
create policy partner_notifications_worker_insert on connectors.partner_notifications
  for insert to worker_role with check (mode = public.current_mode());
create policy partner_notifications_worker_update on connectors.partner_notifications
  for update to worker_role
  using (mode = public.current_mode())
  with check (mode = public.current_mode());

create policy outbox_tenant_select on events.outbox
  for select to app_role using (
    merchant_id = public.current_merchant_id() and mode = public.current_mode()
  );
create policy outbox_worker_select on events.outbox
  for select to worker_role using (mode = public.current_mode());
create policy outbox_worker_insert on events.outbox
  for insert to worker_role with check (mode = public.current_mode());
create policy outbox_worker_update on events.outbox
  for update to worker_role
  using (mode = public.current_mode())
  with check (mode = public.current_mode());

revoke all on connectors.partner_notifications, events.outbox from public;
revoke delete, truncate on connectors.partner_notifications, events.outbox
  from app_role, worker_role;
grant select, insert, update on connectors.partner_notifications to worker_role;
grant select on events.outbox to app_role;
grant select, insert, update on events.outbox to worker_role;
grant select on connectors.partner_notifications, events.outbox to backoffice_role;

-- Fee lookup for the connector, scoped by the existing merchants RLS
-- policy to the merchant in the transaction's tenant context.
grant select (id, platform_fee_bps, status) on identity.merchants to worker_role;
