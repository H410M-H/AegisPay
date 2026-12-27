-- 0002 Identity minimum (Slice 1 step 1): merchants and API keys.
--
-- A merchant spans both modes; each API key is pinned to one mode, so a test
-- key can never resolve to live data. Only a peppered HMAC of the key secret
-- is stored (see apps/api/src/modules/identity/keys.ts); the plaintext is
-- shown once at creation and is unrecoverable afterwards.
--
-- Row-level security: application transactions run as app_role with
-- app.merchant_id / app.mode set by withTx (packages/db/src/tx.ts). Policies
-- below make cross-tenant and cross-mode rows invisible (404, not 403).
-- The table owner (operator/migration user, used by seed) is not subject to
-- RLS; app_role always is. Authentication happens before a tenant context
-- exists, so the prefix lookup goes through the SECURITY DEFINER function
-- identity.authenticate_api_key instead of a permissive SELECT policy that
-- would let any tenant enumerate key hashes.

create table identity.merchants (
  id               uuid primary key default public.uuid_v7(),
  public_id        text not null unique check (public_id ~ '^mer_[0-9A-Z]{26}$'),
  slug             text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]*$'),
  display_name     text not null check (length(trim(display_name)) > 0),
  platform_fee_bps integer not null default 20 check (platform_fee_bps between 0 and 10000),
  status           text not null default 'active' check (status in ('active', 'suspended')),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

create table identity.api_keys (
  id           uuid primary key default public.uuid_v7(),
  public_id    text not null unique check (public_id ~ '^key_[0-9A-Z]{26}$'),
  merchant_id  uuid not null references identity.merchants (id),
  mode         public.op_mode not null,
  -- Lookup prefix: 'sk_test_' / 'sk_live_' plus the first 12 hex chars of the
  -- secret body. Safe to display; not enough to authenticate.
  prefix       text not null unique check (prefix ~ '^sk_(test|live)_[0-9a-f]{12}$'),
  -- HMAC-SHA256(API_KEY_PEPPER, full plaintext key), hex. Pepper never in DB.
  secret_hash  text not null check (secret_hash ~ '^[0-9a-f]{64}$'),
  scopes       text[] not null default array['*'] check (cardinality(scopes) > 0),
  label        text,
  last_used_at timestamptz,
  revoked_at   timestamptz,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  -- The mode column and the key prefix can never disagree.
  check ((mode = 'test') = (prefix like 'sk_test_%'))
);

create index api_keys_merchant_mode_idx
  on identity.api_keys (merchant_id, mode)
  where revoked_at is null;

create or replace function identity.set_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end $$;

create trigger merchants_set_updated_at
  before update on identity.merchants
  for each row execute function identity.set_updated_at();
create trigger api_keys_set_updated_at
  before update on identity.api_keys
  for each row execute function identity.set_updated_at();

alter table identity.merchants enable row level security;
alter table identity.api_keys enable row level security;

-- A merchant row is visible/writable only inside its own tenant context.
-- No INSERT/DELETE policy for app_role: merchant creation is an operator /
-- onboarding flow (seed runs as owner), and nothing is ever deleted.
create policy merchants_tenant_select on identity.merchants
  for select using (id = public.current_merchant_id());
create policy merchants_tenant_update on identity.merchants
  for update
  using (id = public.current_merchant_id())
  with check (id = public.current_merchant_id());

-- Keys are tenant- AND mode-scoped: a test-mode transaction cannot see,
-- create, or modify live-mode keys (and vice versa).
create policy api_keys_tenant_select on identity.api_keys
  for select using (
    merchant_id = public.current_merchant_id() and mode = public.current_mode()
  );
create policy api_keys_tenant_insert on identity.api_keys
  for insert with check (
    merchant_id = public.current_merchant_id() and mode = public.current_mode()
  );
create policy api_keys_tenant_update on identity.api_keys
  for update
  using (
    merchant_id = public.current_merchant_id() and mode = public.current_mode()
  )
  with check (
    merchant_id = public.current_merchant_id() and mode = public.current_mode()
  );

revoke all on identity.merchants, identity.api_keys from public;
grant select, update on identity.merchants to app_role;
grant select, insert, update on identity.api_keys to app_role;
-- Back-office reads across tenants (BYPASSRLS role from 0001); audited reads
-- are a later slice, but the grant is read-only from the start.
grant select on identity.merchants, identity.api_keys to backoffice_role;

-- Pre-authentication lookup by key prefix. SECURITY DEFINER so app_role can
-- resolve a presented key without a tenant context and without a permissive
-- SELECT policy on api_keys. Returns the stored hash for constant-time
-- comparison in the API (the pepper is not in the database, so the hash
-- alone cannot be used to forge a key).
create or replace function identity.authenticate_api_key(p_prefix text)
returns table (
  api_key_id         uuid,
  merchant_id        uuid,
  merchant_public_id text,
  merchant_status    text,
  mode               public.op_mode,
  secret_hash        text,
  scopes             text[],
  revoked_at         timestamptz,
  last_used_at       timestamptz
)
language sql
stable
security definer
set search_path = identity, public, pg_temp
as $$
  select k.id, k.merchant_id, m.public_id, m.status, k.mode, k.secret_hash,
         k.scopes, k.revoked_at, k.last_used_at
  from identity.api_keys k
  join identity.merchants m on m.id = k.merchant_id
  where k.prefix = p_prefix
$$;

revoke all on function identity.authenticate_api_key(text) from public;
grant execute on function identity.authenticate_api_key(text) to app_role;
