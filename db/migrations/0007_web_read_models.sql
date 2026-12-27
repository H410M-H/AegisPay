-- 0007 Web read models (Slice 1 step 6): hosted checkout + dashboard reads.
--
-- Two narrow additions, no new tables:
--
-- 1. payments.checkout_session(public_id, now): the hosted checkout page is
--    a public link (the unguessable pi_ id is the capability, as with every
--    hosted-checkout PSP), so it cannot carry a merchant API key and cannot
--    run under a tenant RLS context. Like identity.authenticate_api_key
--    (0002), a SECURITY DEFINER function is the pre-auth surface: it returns
--    only checkout-safe fields for exactly one intent (never metadata, never
--    other intents), and applies the same lazy expiry the merchant GET does
--    (open + past expires_at -> expired) so the payer never sees a payable
--    QR for a dead intent. The late-success grace in the state machine
--    still honours a partner callback that lands just after expiry.
--
-- 2. A SELECT policy letting a tenant see platform ledger accounts
--    (merchant_id null: partner_clearing / platform_fee / suspense) in its
--    own mode. The dashboard renders every posting leg of the merchant's
--    own entries; without this the platform legs have no account kind.
--    This exposes only that platform accounts of a kind/currency exist --
--    balances stay hidden (balances_tenant_select still requires the
--    account to belong to the tenant) and other tenants' payable accounts
--    stay invisible.

create or replace function payments.checkout_session(p_public_id text, p_now timestamptz)
returns table (
  public_id             text,
  merchant_display_name text,
  amount_minor          bigint,
  currency              text,
  status                text,
  order_reference       text,
  partner_reference     text,
  methods               text[],
  mode                  public.op_mode,
  expires_at            timestamptz,
  created_at            timestamptz
)
language plpgsql
volatile
security definer
set search_path = payments, identity, public, pg_temp
as $$
begin
  -- Lazy expiry, identical rule to the merchant read path
  -- (payments/service.ts getPaymentIntent): open intents at/past expiry
  -- transition to expired. The row lock serializes against a concurrent
  -- partner callback transitioning the same intent.
  update payments.payment_intents pi
     set status = 'expired', updated_at = p_now
   where pi.public_id = p_public_id
     and pi.status in ('requires_payment', 'processing')
     and p_now >= pi.expires_at;

  return query
    select pi.public_id, m.display_name, pi.amount_minor, pi.currency::text,
           pi.status::text, pi.order_reference, pi.partner_reference,
           pi.methods, pi.mode, pi.expires_at, pi.created_at
      from payments.payment_intents pi
      join identity.merchants m on m.id = pi.merchant_id
     where pi.public_id = p_public_id;
end $$;

revoke all on function payments.checkout_session(text, timestamptz) from public;
grant execute on function payments.checkout_session(text, timestamptz) to app_role;

create policy accounts_platform_select on ledger.accounts
  for select to app_role using (
    merchant_id is null and mode = public.current_mode()
  );
