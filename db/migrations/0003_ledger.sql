-- 0003 Ledger minimum (Slice 1 step 2): accounts, entries, postings, balances.
--
-- The ledger's invariants live in the database (ADR-0003), not in TypeScript:
--   * every entry has >= 2 postings summing to zero per currency
--     (deferred constraint triggers below, checked at commit);
--   * entries/postings/accounts are immutable (triggers + revoked grants);
--   * idempotency keys are unique per merchant+mode;
--   * account balances (normal-direction, see below) can never go negative
--     (check constraint on ledger.balances, maintained by post_entry).
-- All writes go through ledger.post_entry / ledger.ensure_account
-- (db/functions/ledger_post_entry.sql, SECURITY DEFINER). Application roles
-- get SELECT only -- no INSERT/UPDATE/DELETE/TRUNCATE on any ledger table.
--
-- Sign convention: posting amount_minor is signed, debit positive, credit
-- negative, in minor units. Each account kind has a normal side:
--   partner_clearing  debit-normal  (asset: funds held at the partner)
--   merchant_payable  credit-normal (liability: owed to the merchant)
--   platform_fee      credit-normal (revenue: fees earned)
--   suspense          credit-normal (liability: unattributed receipts)
-- ledger.balances.normal_balance_minor is the balance in the account's
-- normal direction (so a payable's balance is what the merchant is owed)
-- and is constrained >= 0. It is a projection maintained in the same
-- transaction as the postings (FR-LED-5) and is always recomputable as
-- +/- sum(postings.amount_minor) with the sign of the normal side.
-- Known scaling note: platform balance rows (partner_clearing, platform_fee)
-- are hot rows updated by every entry; account locking serializes posts
-- touching them. Correct for Slice 1; sharding platform accounts is the
-- Phase 1+ answer if throughput ever demands it.
--
-- Chart of accounts (Slice 1): merchant_payable is per merchant;
-- partner_clearing / platform_fee / suspense are platform accounts
-- (merchant_id IS NULL) -- suspense in particular must exist before a
-- receipt can be attributed to any merchant (unknown reference, FR-PAY-8).
-- A per-partner dimension on partner_clearing is a later migration; the
-- simulator is the only partner in Slice 1. Every account is pinned to one
-- mode and one currency: test and live money never mix (FR-IAM-7).

create table ledger.accounts (
  id          uuid primary key default public.uuid_v7(),
  merchant_id uuid references identity.merchants (id),
  mode        public.op_mode not null,
  kind        text not null check (kind in
                ('merchant_payable', 'platform_fee', 'partner_clearing', 'suspense')),
  currency    char(3) not null references ref.currencies (code),
  created_at  timestamptz not null default now(),
  -- Only merchant_payable is per-merchant; the rest are platform accounts.
  check ((kind = 'merchant_payable') = (merchant_id is not null)),
  -- One account per (merchant, mode, kind, currency); NULLS NOT DISTINCT so
  -- platform accounts (merchant_id null) are unique too.
  unique nulls not distinct (merchant_id, mode, kind, currency),
  -- Composite-FK targets so postings can pin mode/currency to the account.
  unique (id, mode),
  unique (id, currency)
);

create table ledger.entries (
  id                uuid primary key default public.uuid_v7(),
  -- Null for unattributed entries (suspense receipts). A suspense resolution
  -- entry carries the resolved merchant.
  merchant_id       uuid references identity.merchants (id),
  mode              public.op_mode not null,
  idempotency_key   text not null check (length(idempotency_key) between 1 and 255),
  template          text not null check (template ~ '^[a-z][a-z0-9_]*$'),
  -- External reference the entry is about (partner reference, payment intent
  -- public id, ...). Free-form until the payments schema lands in step 3.
  reference         text check (reference is null or length(trim(reference)) > 0),
  -- Corrections are reversing entries referencing the original (FR-LED-2).
  reverses_entry_id uuid references ledger.entries (id),
  created_at        timestamptz not null default now(),
  unique nulls not distinct (merchant_id, mode, idempotency_key),
  unique (id, mode),
  check (reverses_entry_id is null or reverses_entry_id <> id)
);

create table ledger.postings (
  id           bigint generated always as identity primary key,
  entry_id     uuid not null,
  account_id   uuid not null,
  -- Denormalised from the entry so RLS and composite FKs need no joins.
  -- post_entry is the only writer and always sets these from the entry;
  -- the composite FKs below make a mismatch impossible anyway.
  merchant_id  uuid references identity.merchants (id),
  mode         public.op_mode not null,
  amount_minor bigint not null check (amount_minor <> 0),
  currency     char(3) not null references ref.currencies (code),
  created_at   timestamptz not null default now(),
  foreign key (entry_id, mode) references ledger.entries (id, mode),
  foreign key (account_id, mode) references ledger.accounts (id, mode),
  foreign key (account_id, currency) references ledger.accounts (id, currency)
);

create index postings_entry_idx on ledger.postings (entry_id);
create index postings_account_idx on ledger.postings (account_id, id);
create index entries_merchant_mode_idx on ledger.entries (merchant_id, mode, created_at);

create table ledger.balances (
  account_id           uuid primary key references ledger.accounts (id),
  -- Balance in the account's normal direction; never negative (FR-LED-6).
  normal_balance_minor bigint not null default 0 check (normal_balance_minor >= 0),
  version              bigint not null default 0 check (version >= 0),
  updated_at           timestamptz not null default now()
);

-- Invariant 1: every entry balances per currency, with >= 2 postings.
-- Deferred so post_entry can insert the entry before its postings; the
-- check runs at commit and no application bug can commit past it.
-- SECURITY DEFINER: the trigger runs as the inserting role, and RLS would
-- hide unattributed (merchant_id null) postings from a worker context,
-- making a valid suspense entry look like it has zero postings.
create or replace function ledger.assert_entry_balanced() returns trigger
language plpgsql
security definer
set search_path = ledger, public, pg_temp
as $$
declare
  v_entry_id uuid;
  v_count bigint;
begin
  -- IF/ELSE, not CASE: plpgsql resolves NEW.<field> eagerly in an expression,
  -- and entries rows have no entry_id field (postings rows have no bare id
  -- meaning the entry).
  if tg_table_name = 'entries' then
    v_entry_id := new.id;
  else
    v_entry_id := new.entry_id;
  end if;
  select count(*) into v_count from ledger.postings where entry_id = v_entry_id;
  if v_count < 2 then
    raise exception 'ledger entry % has % posting(s); at least 2 required', v_entry_id, v_count
      using errcode = '23514';
  end if;
  if exists (
    select 1 from ledger.postings
    where entry_id = v_entry_id
    group by currency
    having sum(amount_minor) <> 0
  ) then
    raise exception 'unbalanced ledger entry %: postings do not sum to zero per currency',
      v_entry_id using errcode = '23514';
  end if;
  return null;
end $$;

create constraint trigger entries_balanced
  after insert on ledger.entries
  deferrable initially deferred
  for each row execute function ledger.assert_entry_balanced();
create constraint trigger postings_balanced
  after insert on ledger.postings
  deferrable initially deferred
  for each row execute function ledger.assert_entry_balanced();

-- Invariant 2: ledger rows are append-only. The trigger fires even for the
-- table owner; grants below additionally deny the application roles.
create or replace function ledger.forbid_change() returns trigger
language plpgsql as $$
begin
  raise exception 'ledger rows are immutable: % on ledger.% is forbidden', tg_op, tg_table_name
    using errcode = '42501';
end $$;

create trigger entries_immutable
  before update or delete on ledger.entries
  for each row execute function ledger.forbid_change();
create trigger postings_immutable
  before update or delete on ledger.postings
  for each row execute function ledger.forbid_change();
create trigger accounts_immutable
  before update or delete on ledger.accounts
  for each row execute function ledger.forbid_change();
create trigger entries_no_truncate
  before truncate on ledger.entries
  for each statement execute function ledger.forbid_change();
create trigger postings_no_truncate
  before truncate on ledger.postings
  for each statement execute function ledger.forbid_change();
create trigger accounts_no_truncate
  before truncate on ledger.accounts
  for each statement execute function ledger.forbid_change();
create trigger balances_no_truncate
  before truncate on ledger.balances
  for each statement execute function ledger.forbid_change();

-- Row-level security: a tenant sees its own accounts/entries/postings in its
-- own mode. Platform accounts and unattributed (suspense) entries have
-- merchant_id null and are invisible to tenant contexts; operations read
-- them as backoffice_role (BYPASSRLS, read-only). A tenant still sees every
-- posting leg of its own entries, including platform-account legs.
-- No INSERT/UPDATE/DELETE policies: writes only via the SECURITY DEFINER
-- functions, which validate the tenant context themselves.
alter table ledger.accounts enable row level security;
alter table ledger.entries enable row level security;
alter table ledger.postings enable row level security;
alter table ledger.balances enable row level security;

create policy accounts_tenant_select on ledger.accounts
  for select using (
    merchant_id = public.current_merchant_id() and mode = public.current_mode()
  );
create policy entries_tenant_select on ledger.entries
  for select using (
    merchant_id = public.current_merchant_id() and mode = public.current_mode()
  );
create policy postings_tenant_select on ledger.postings
  for select using (
    merchant_id = public.current_merchant_id() and mode = public.current_mode()
  );
create policy balances_tenant_select on ledger.balances
  for select using (
    exists (
      select 1 from ledger.accounts a
      where a.id = balances.account_id
        and a.merchant_id = public.current_merchant_id()
        and a.mode = public.current_mode()
    )
  );

revoke all on ledger.accounts, ledger.entries, ledger.postings, ledger.balances from public;
-- Explicitly revoked (not merely ungranted) so the immutability acceptance
-- check -- UPDATE/DELETE as app_role fails -- holds by construction.
revoke insert, update, delete, truncate
  on ledger.accounts, ledger.entries, ledger.postings, ledger.balances
  from app_role, worker_role;
grant select on ledger.accounts, ledger.entries, ledger.postings, ledger.balances
  to app_role, worker_role;
grant select on ledger.accounts, ledger.entries, ledger.postings, ledger.balances
  to backoffice_role;

-- Trigger functions are not callable API surface.
revoke all on function ledger.assert_entry_balanced(), ledger.forbid_change() from public;
