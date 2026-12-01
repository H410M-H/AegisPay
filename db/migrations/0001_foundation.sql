-- 0001 Foundation: roles, schemas, extensions, reference data, shared helpers.
-- Roles are cluster-wide and created idempotently. Login users for the API and worker are
-- created by the operator and granted membership of these roles; every application
-- transaction runs `SET LOCAL ROLE <role>` so grants and row-level security always apply.

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'app_role') then
    create role app_role nologin;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'worker_role') then
    create role worker_role nologin;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'backoffice_role') then
    -- Back-office reads across tenants; every such read is audited with a reason (FR-ADM-5).
    create role backoffice_role nologin bypassrls;
  end if;
end $$;

create extension if not exists pgcrypto;

-- One schema per module (03_ARCHITECTURE.md section 7).
create schema if not exists ref;
create schema if not exists identity;
create schema if not exists onboarding;
create schema if not exists payments;
create schema if not exists ledger;
create schema if not exists connectors;
create schema if not exists recon;
create schema if not exists events;
create schema if not exists risk;
create schema if not exists invoicing;
create schema if not exists audit;
create schema if not exists http;

grant usage on schema ref, identity, onboarding, payments, ledger, connectors, recon, events,
  risk, invoicing, audit, http to app_role, worker_role, backoffice_role;

-- Time-ordered UUIDs (UUIDv7) for internal keys. PostgreSQL 16 has no built-in.
create or replace function public.uuid_v7() returns uuid
language plpgsql volatile as $$
declare
  ts_ms bigint := floor(extract(epoch from clock_timestamp()) * 1000);
  b bytea := gen_random_bytes(16);
begin
  b := set_byte(b, 0, ((ts_ms >> 40) & 255)::int);
  b := set_byte(b, 1, ((ts_ms >> 32) & 255)::int);
  b := set_byte(b, 2, ((ts_ms >> 24) & 255)::int);
  b := set_byte(b, 3, ((ts_ms >> 16) & 255)::int);
  b := set_byte(b, 4, ((ts_ms >> 8) & 255)::int);
  b := set_byte(b, 5, (ts_ms & 255)::int);
  b := set_byte(b, 6, ((get_byte(b, 6) & 15) | 112));   -- version 7
  b := set_byte(b, 8, ((get_byte(b, 8) & 63) | 128));   -- RFC 4122 variant
  return encode(b, 'hex')::uuid;
end $$;
grant execute on function public.uuid_v7() to app_role, worker_role, backoffice_role;

-- Tenant context helpers used by every row-level security policy.
create or replace function public.current_merchant_id() returns uuid
language sql stable as $$
  select nullif(current_setting('app.merchant_id', true), '')::uuid
$$;
create or replace function public.current_mode() returns text
language sql stable as $$
  select nullif(current_setting('app.mode', true), '')
$$;
grant execute on function public.current_merchant_id(), public.current_mode()
  to app_role, worker_role, backoffice_role;

-- ISO 4217 currencies with minor-unit exponent (FR-LED-3).
create table ref.currencies (
  code     char(3) primary key check (code ~ '^[A-Z]{3}$'),
  exponent smallint not null check (exponent between 0 and 4),
  name     text not null
);
insert into ref.currencies (code, exponent, name) values
  ('PKR', 2, 'Pakistani rupee'),
  ('USD', 2, 'US dollar'),
  ('EUR', 2, 'Euro'),
  ('GBP', 2, 'Pound sterling'),
  ('AED', 2, 'UAE dirham'),
  ('SAR', 2, 'Saudi riyal');
grant select on ref.currencies to app_role, worker_role, backoffice_role;

-- Modes of operation (FR-IAM-7): test and live data never mix.
create domain public.op_mode as text check (value in ('test', 'live'));
