-- Repeatable: ledger.ensure_account + ledger.post_entry (Slice 1 step 2).
-- Re-applied by the migration runner whenever this file changes; both
-- functions are CREATE OR REPLACE and the grants are idempotent.
--
-- These SECURITY DEFINER functions are the ONLY write path into the ledger
-- schema: app_role/worker_role hold SELECT only on the tables (0003), so no
-- application code -- buggy or otherwise -- can insert, update, or delete a
-- posting directly. Because SECURITY DEFINER bypasses RLS, each function
-- validates the tenant context (app.merchant_id / app.mode, set by withTx)
-- itself: a transaction may only create/post for its own merchant and mode.
-- Unattributed entries (merchant_id null, e.g. suspense receipts) require a
-- mode-only context with no merchant set, which is the connector/worker
-- context -- a tenant transaction cannot post unattributed entries.
--
-- Sign convention (0003): amount_minor signed, debit positive, credit
-- negative. partner_clearing is debit-normal; merchant_payable,
-- platform_fee and suspense are credit-normal. Balances are kept in the
-- normal direction and may never go negative.

create or replace function ledger.ensure_account(
  p_merchant_id uuid,
  p_mode public.op_mode,
  p_kind text,
  p_currency char(3)
) returns uuid
language plpgsql
security definer
set search_path = ledger, identity, ref, public, pg_temp
as $$
declare
  v_account_id uuid;
begin
  if p_kind not in ('merchant_payable', 'platform_fee', 'partner_clearing', 'suspense') then
    raise exception 'unknown ledger account kind %', p_kind using errcode = '23514';
  end if;
  if (p_kind = 'merchant_payable') <> (p_merchant_id is not null) then
    raise exception 'ledger account kind % requires merchant_id %',
      p_kind, case when p_kind = 'merchant_payable' then 'to be set' else 'to be null (platform account)' end
      using errcode = '23514';
  end if;
  if public.current_mode() is distinct from p_mode::text then
    raise exception 'ledger tenant context mode mismatch: context is %, account mode is %',
      coalesce(public.current_mode(), '<unset>'), p_mode using errcode = '42501';
  end if;
  if p_merchant_id is not null
     and public.current_merchant_id() is distinct from p_merchant_id then
    raise exception 'ledger tenant context merchant mismatch' using errcode = '42501';
  end if;
  if p_merchant_id is not null
     and not exists (select 1 from identity.merchants m where m.id = p_merchant_id) then
    raise exception 'unknown merchant %', p_merchant_id using errcode = '23503';
  end if;
  if not exists (select 1 from ref.currencies c where c.code = p_currency) then
    raise exception 'unknown currency %', p_currency using errcode = '23503';
  end if;

  -- Serialize get-or-create per account identity; the lock is held to commit,
  -- so a concurrent ensure waits and then sees the committed row.
  perform pg_advisory_xact_lock(hashtextextended(
    'ledger:account:' || coalesce(p_merchant_id::text, '') || ':' || p_mode::text
      || ':' || p_kind || ':' || p_currency, 0));

  select a.id into v_account_id
  from ledger.accounts a
  where a.merchant_id is not distinct from p_merchant_id
    and a.mode = p_mode and a.kind = p_kind and a.currency = p_currency;
  if v_account_id is not null then
    return v_account_id;
  end if;

  insert into ledger.accounts (merchant_id, mode, kind, currency)
  values (p_merchant_id, p_mode, p_kind, p_currency)
  returning id into v_account_id;
  insert into ledger.balances (account_id) values (v_account_id)
  on conflict (account_id) do nothing;
  return v_account_id;
end $$;

-- Post one balanced entry atomically, or return the existing entry on an
-- idempotency-key replay with an identical payload. The same key with a
-- different payload is a conflict (23505), never a silent replay.
--
-- p_postings: jsonb array of
--   {"account_id": uuid, "amount_minor": "<signed bigint as string>",
--    "currency": "PKR"}
-- amount_minor travels as a string so values beyond 2^53 stay exact.
-- The same account may appear in several postings (the fee template debits
-- merchant_payable for the fee after crediting it gross); balance checks
-- apply to the net per account.
create or replace function ledger.post_entry(
  p_merchant_id uuid,
  p_mode public.op_mode,
  p_idempotency_key text,
  p_template text,
  p_reference text,
  p_postings jsonb,
  p_reverses_entry_id uuid default null
) returns table (entry_id uuid, replayed boolean)
language plpgsql
security definer
set search_path = ledger, identity, ref, public, pg_temp
as $$
declare
  v_existing ledger.entries%rowtype;
  v_entry_id uuid;
  v_bad text;
begin
  -- Tenant context: mode always; merchant exactly (null means unattributed).
  if public.current_mode() is distinct from p_mode::text then
    raise exception 'ledger tenant context mode mismatch: context is %, entry mode is %',
      coalesce(public.current_mode(), '<unset>'), p_mode using errcode = '42501';
  end if;
  if public.current_merchant_id() is distinct from p_merchant_id then
    raise exception 'ledger tenant context merchant mismatch' using errcode = '42501';
  end if;
  if p_merchant_id is not null
     and not exists (select 1 from identity.merchants m where m.id = p_merchant_id) then
    raise exception 'unknown merchant %', p_merchant_id using errcode = '23503';
  end if;
  if p_idempotency_key is null or length(p_idempotency_key) not between 1 and 255 then
    raise exception 'ledger idempotency key must be 1..255 characters' using errcode = '23514';
  end if;
  if p_template is null or p_template !~ '^[a-z][a-z0-9_]*$' then
    raise exception 'invalid ledger template %', coalesce(p_template, '<null>')
      using errcode = '23514';
  end if;
  if p_reference is not null and length(trim(p_reference)) = 0 then
    raise exception 'ledger reference must be non-empty when present' using errcode = '23514';
  end if;
  if p_postings is null or jsonb_typeof(p_postings) <> 'array'
     or jsonb_array_length(p_postings) < 2 then
    raise exception 'ledger entry requires at least 2 postings' using errcode = '23514';
  end if;

  -- Posting shape: integer minor units, non-zero, uuid account, ISO currency.
  select 'posting must have a uuid account_id, a non-zero integer amount_minor, '
         || 'and a 3-letter currency'
    into v_bad
  from jsonb_array_elements(p_postings) as e(elem)
  where coalesce(e.elem ->> 'account_id', '')
          !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
     or coalesce(e.elem ->> 'amount_minor', '') !~ '^-?[0-9]+$'
     or coalesce(e.elem ->> 'amount_minor', '') ~ '^-?0+$'
     or coalesce(e.elem ->> 'currency', '') !~ '^[A-Z]{3}$'
  limit 1;
  if v_bad is not null then
    raise exception '%', v_bad using errcode = '23514';
  end if;

  -- Balanced per currency (the deferred trigger re-checks at commit).
  if exists (
    select 1
    from jsonb_array_elements(p_postings) as e(elem)
    group by e.elem ->> 'currency'
    having sum((e.elem ->> 'amount_minor')::bigint) <> 0
  ) then
    raise exception 'unbalanced ledger entry: postings do not sum to zero per currency'
      using errcode = '23514';
  end if;

  -- Serialize concurrent posts of the same idempotency key so a parallel
  -- duplicate waits and replays instead of dying on the unique index
  -- (which would abort the caller's whole transaction).
  perform pg_advisory_xact_lock(hashtextextended(
    'ledger:entry:' || coalesce(p_merchant_id::text, '') || ':' || p_mode::text
      || ':' || p_idempotency_key, 0));

  select e.* into v_existing
  from ledger.entries e
  where e.merchant_id is not distinct from p_merchant_id
    and e.mode = p_mode
    and e.idempotency_key = p_idempotency_key;
  if found then
    if v_existing.template is distinct from p_template
       or v_existing.reference is distinct from p_reference
       or v_existing.reverses_entry_id is distinct from p_reverses_entry_id
       or (
         select array_agg(x order by x) from (
           select p.account_id::text || '|' || p.amount_minor::text || '|' || p.currency as x
           from ledger.postings p where p.entry_id = v_existing.id
         ) s
       ) is distinct from (
         select array_agg(x order by x) from (
           select (e.elem ->> 'account_id') || '|'
                  || (e.elem ->> 'amount_minor')::bigint::text || '|'
                  || (e.elem ->> 'currency') as x
           from jsonb_array_elements(p_postings) as e(elem)
         ) s
       ) then
      raise exception 'ledger idempotency key % already used with a different payload',
        p_idempotency_key using errcode = '23505';
    end if;
    return query select v_existing.id, true;
    return;
  end if;

  if p_reverses_entry_id is not null and not exists (
    select 1 from ledger.entries e
    where e.id = p_reverses_entry_id
      and e.merchant_id is not distinct from p_merchant_id
      and e.mode = p_mode
  ) then
    raise exception 'reversed entry % does not exist for this merchant/mode',
      p_reverses_entry_id using errcode = '23503';
  end if;

  -- Lock every touched account in id order: concurrent entries touching the
  -- same accounts serialize in the same order and cannot deadlock.
  perform a.id
  from ledger.accounts a
  where a.id in (
    select distinct (e.elem ->> 'account_id')::uuid
    from jsonb_array_elements(p_postings) as e(elem)
  )
  order by a.id
  for update;

  if exists (
    select 1
    from jsonb_array_elements(p_postings) as e(elem)
    left join ledger.accounts a on a.id = (e.elem ->> 'account_id')::uuid
    where a.id is null
  ) then
    raise exception 'ledger posting references an unknown account' using errcode = '23503';
  end if;
  if exists (
    select 1
    from jsonb_array_elements(p_postings) as e(elem)
    join ledger.accounts a on a.id = (e.elem ->> 'account_id')::uuid
    where a.mode <> p_mode or a.currency <> (e.elem ->> 'currency')::char(3)
  ) then
    raise exception 'ledger posting account mode/currency does not match the entry'
      using errcode = '23514';
  end if;
  if exists (
    select 1
    from jsonb_array_elements(p_postings) as e(elem)
    join ledger.accounts a on a.id = (e.elem ->> 'account_id')::uuid
    where a.merchant_id is not null
      and a.merchant_id is distinct from p_merchant_id
  ) then
    raise exception 'ledger posting account belongs to a different merchant'
      using errcode = '23514';
  end if;

  -- Balance projection rows (ensure_account creates them; this also covers
  -- accounts created directly by an operator), locked in account-id order.
  insert into ledger.balances (account_id)
  select distinct (e.elem ->> 'account_id')::uuid
  from jsonb_array_elements(p_postings) as e(elem)
  on conflict (account_id) do nothing;
  perform b.account_id
  from ledger.balances b
  where b.account_id in (
    select distinct (e.elem ->> 'account_id')::uuid
    from jsonb_array_elements(p_postings) as e(elem)
  )
  order by b.account_id
  for update;

  -- Non-negative normal balance per account, on the net delta. This is what
  -- stops an over-refund / over-resolution / fee larger than the payable.
  select a.kind into v_bad
  from (
    select (e.elem ->> 'account_id')::uuid as account_id,
           sum((e.elem ->> 'amount_minor')::bigint) as delta_minor
    from jsonb_array_elements(p_postings) as e(elem)
    group by 1
  ) d
  join ledger.accounts a on a.id = d.account_id
  join ledger.balances b on b.account_id = a.id
  where b.normal_balance_minor
        + case when a.kind = 'partner_clearing' then d.delta_minor else -d.delta_minor end
        < 0
  limit 1;
  if v_bad is not null then
    raise exception 'insufficient % balance for ledger entry', v_bad using errcode = '23514';
  end if;

  insert into ledger.entries
    (merchant_id, mode, idempotency_key, template, reference, reverses_entry_id)
  values
    (p_merchant_id, p_mode, p_idempotency_key, p_template, p_reference, p_reverses_entry_id)
  returning id into v_entry_id;

  insert into ledger.postings (entry_id, account_id, merchant_id, mode, amount_minor, currency)
  select v_entry_id,
         (e.elem ->> 'account_id')::uuid,
         p_merchant_id,
         p_mode,
         (e.elem ->> 'amount_minor')::bigint,
         (e.elem ->> 'currency')::char(3)
  from jsonb_array_elements(p_postings) with ordinality as e(elem, ord)
  order by e.ord;

  update ledger.balances b
  set normal_balance_minor = b.normal_balance_minor
        + case when a.kind = 'partner_clearing' then d.delta_minor else -d.delta_minor end,
      version = b.version + 1,
      updated_at = now()
  from (
    select (e.elem ->> 'account_id')::uuid as account_id,
           sum((e.elem ->> 'amount_minor')::bigint) as delta_minor
    from jsonb_array_elements(p_postings) as e(elem)
    group by 1
  ) d
  join ledger.accounts a on a.id = d.account_id
  where b.account_id = d.account_id;

  return query select v_entry_id, false;
end $$;

revoke all on function ledger.ensure_account(uuid, public.op_mode, text, char(3)) from public;
revoke all on function
  ledger.post_entry(uuid, public.op_mode, text, text, text, jsonb, uuid) from public;
grant execute on function ledger.ensure_account(uuid, public.op_mode, text, char(3))
  to app_role, worker_role;
grant execute on function
  ledger.post_entry(uuid, public.op_mode, text, text, text, jsonb, uuid)
  to app_role, worker_role;
