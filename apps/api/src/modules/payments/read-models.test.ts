import { randomBytes } from 'node:crypto';
import { signCallback } from '@aegis/simulator';
import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../lib/clock.js';
import type { OpMode } from '../../lib/db-types.js';
import { IdPrefix, publicId } from '../../lib/ids.js';
import { testApp, testDb, testDeps } from '../../test/harness.js';
import { createApiKey } from '../identity/index.js';

/**
 * Slice 1 step 6 API read models: payments list, public checkout session,
 * ledger postings by intent, balances, webhook deliveries by intent.
 * The money figures are checked against the real capture flow (signed
 * simulator callback -> ledger entry) and against SQL, per the step 6
 * acceptance rule that dashboard numbers match SQL balances exactly.
 */

const db = testDb();
afterAll(() => db.destroy());

const suffix = () => randomBytes(4).toString('hex');

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- test JSON bodies
type JsonBody = Record<string, any>;
const openApps: FastifyInstance[] = [];
afterEach(async () => {
  while (openApps.length) await openApps.pop()!.close();
});

async function setup() {
  const clock = new FakeClock();
  const deps = testDeps(db, clock);
  const app = await testApp(deps);
  openApps.push(app);
  const merchant = await db
    .insertInto('identity.merchants')
    .values({
      public_id: publicId(IdPrefix.merchant),
      slug: `web-${suffix()}`,
      display_name: 'Web Read Model Store',
      platform_fee_bps: 20,
    })
    .returningAll()
    .executeTakeFirstOrThrow();
  const makeKey = (scopes: string[] = ['*'], mode: OpMode = 'test', merchantId = merchant.id) =>
    db
      .transaction()
      .execute((trx) =>
        createApiKey(trx, { merchantId, mode, pepper: deps.config.API_KEY_PEPPER, scopes }),
      );
  const key = await makeKey();
  return { clock, deps, app, merchant, key, makeKey };
}

type Setup = Awaited<ReturnType<typeof setup>>;

async function api(
  s: Setup,
  method: 'GET' | 'POST',
  url: string,
  opts: {
    apiKey?: string | null;
    payload?: Record<string, unknown>;
    headers?: Record<string, string>;
  } = {},
) {
  const res = await s.app.inject({
    method,
    url,
    headers: {
      ...(opts.apiKey === null
        ? {}
        : { authorization: `Bearer ${opts.apiKey ?? s.key.plaintext}` }),
      ...opts.headers,
    },
    ...(opts.payload ? { payload: opts.payload } : {}),
  });
  return { status: res.statusCode, body: res.json() as JsonBody, headers: res.headers };
}

async function createIntent(s: Setup, amount = 545_000, expiresIn?: number) {
  const res = await api(s, 'POST', '/v1/payment_intents', {
    headers: { 'idempotency-key': `web-${suffix()}` },
    payload: {
      amount,
      currency: 'PKR',
      order_reference: 'ORD-WEB-1',
      ...(expiresIn ? { expires_in: expiresIn } : {}),
    },
  });
  expect(res.status).toBe(201);
  return res.body as { id: string; partner_reference: string; amount: number; status: string };
}

/** Pay an intent through the real signed-callback path (step 4). */
async function payIntent(s: Setup, intent: { partner_reference: string; amount: number }) {
  const rawBody = JSON.stringify({
    id: `sim_evt_${suffix()}${suffix()}`,
    type: 'payment.succeeded',
    mode: 'test',
    partner_reference: intent.partner_reference,
    amount: intent.amount,
    currency: 'PKR',
  });
  const timestamp = Math.floor(s.clock.now().getTime() / 1000);
  const res = await s.app.inject({
    method: 'POST',
    url: '/v1/connectors/simulator/notifications',
    headers: {
      'content-type': 'application/json',
      'x-partner-signature': signCallback(
        s.deps.config.SIMULATOR_SIGNING_SECRET,
        rawBody,
        timestamp,
      ),
    },
    payload: rawBody,
  });
  expect(res.statusCode).toBe(200);
}

describe('payments list (dashboard)', () => {
  it('lists newest first, filters by status, honours limit, requires payments:read', async () => {
    const s = await setup();
    const first = await createIntent(s, 100_000);
    s.clock.advance(1000);
    const second = await createIntent(s, 200_000);
    await payIntent(s, second);

    const list = await api(s, 'GET', '/v1/payment_intents');
    expect(list.status).toBe(200);
    expect(list.body.object).toBe('list');
    const ids = (list.body.data as JsonBody[]).map((d) => d.id);
    expect(ids.slice(0, 2)).toEqual([second.id, first.id]);

    const succeeded = await api(s, 'GET', '/v1/payment_intents?status=succeeded');
    expect((succeeded.body.data as JsonBody[]).map((d) => d.id)).toEqual([second.id]);

    const limited = await api(s, 'GET', '/v1/payment_intents?limit=1');
    expect(limited.body.data).toHaveLength(1);

    const badLimit = await api(s, 'GET', '/v1/payment_intents?limit=0');
    expect(badLimit.status).toBe(400);

    const noScope = await s.makeKey(['ledger:read']);
    const forbidden = await api(s, 'GET', '/v1/payment_intents', { apiKey: noScope.plaintext });
    expect(forbidden.status).toBe(403);
    expect(forbidden.body.error.code).toBe('insufficient_scope');

    const unauthenticated = await api(s, 'GET', '/v1/payment_intents', { apiKey: null });
    expect(unauthenticated.status).toBe(401);
  });

  it('bulk-expires open intents past expiry and never lists another tenant', async () => {
    const s = await setup();
    const expiring = await createIntent(s, 100_000, 60);
    s.clock.advance(61_000);
    const list = await api(s, 'GET', '/v1/payment_intents?status=expired');
    expect((list.body.data as JsonBody[]).map((d) => d.id)).toContain(expiring.id);
    expect(list.body.data[0].status).toBe('expired');

    const otherMerchant = await db
      .insertInto('identity.merchants')
      .values({
        public_id: publicId(IdPrefix.merchant),
        slug: `web-other-${suffix()}`,
        display_name: 'Other Store',
      })
      .returningAll()
      .executeTakeFirstOrThrow();
    const otherKey = await s.makeKey(['*'], 'test', otherMerchant.id);
    const otherList = await api(s, 'GET', '/v1/payment_intents', { apiKey: otherKey.plaintext });
    expect(otherList.body.data).toEqual([]);
  });
});

describe('public checkout session', () => {
  it('serves checkout-safe fields without auth and 404s unknown ids', async () => {
    const s = await setup();
    const intent = await createIntent(s);
    const res = await api(s, 'GET', `/v1/checkout/${intent.id}`, { apiKey: null });
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body).toMatchObject({
      id: intent.id,
      object: 'checkout_session',
      status: 'requires_payment',
      amount: 545_000,
      currency: 'PKR',
      merchant_name: 'Web Read Model Store',
      order_reference: 'ORD-WEB-1',
      partner_reference: intent.partner_reference,
      livemode: false,
    });
    // Nothing merchant-internal leaks to the payer.
    expect(res.body).not.toHaveProperty('metadata');
    expect(res.body).not.toHaveProperty('checkout_url');

    const missing = await api(s, 'GET', '/v1/checkout/pi_01ARZ3NDEKTSV4RRFFQ69G5FAV', {
      apiKey: null,
    });
    expect(missing.status).toBe(404);
  });

  it('reflects success after payment and lazily expires an unpaid intent', async () => {
    const s = await setup();
    const paid = await createIntent(s);
    await payIntent(s, paid);
    const afterPay = await api(s, 'GET', `/v1/checkout/${paid.id}`, { apiKey: null });
    expect(afterPay.body.status).toBe('succeeded');

    const expiring = await createIntent(s, 100_000, 60);
    s.clock.advance(61_000);
    const expired = await api(s, 'GET', `/v1/checkout/${expiring.id}`, { apiKey: null });
    expect(expired.body.status).toBe('expired');
    // The expiry is persisted, not just displayed.
    const row = await db
      .selectFrom('payments.payment_intents')
      .select('status')
      .where('public_id', '=', expiring.id)
      .executeTakeFirstOrThrow();
    expect(row.status).toBe('expired');
  });
});

describe('ledger postings + balances (dashboard detail)', () => {
  it('returns the balanced capture legs with account kinds; balances match SQL', async () => {
    const s = await setup();
    const intent = await createIntent(s, 545_000);
    await payIntent(s, intent);

    const res = await api(s, 'GET', `/v1/payment_intents/${intent.id}/ledger_postings`);
    expect(res.status).toBe(200);
    expect(res.body.payment_intent_id).toBe(intent.id);
    expect(res.body.data).toHaveLength(1);
    const entry = res.body.data[0];
    expect(entry.template).toBe('payment_captured');
    expect(entry.reference).toBe(intent.partner_reference);
    // 20 bps of 545,000 = 1,090 fee; four legs, sum zero.
    const legs = entry.postings as JsonBody[];
    expect(legs).toHaveLength(4);
    expect(legs.reduce((sum, leg) => sum + (leg.amount as number), 0)).toBe(0);
    expect(legs.map((leg) => [leg.account_kind, leg.amount])).toEqual([
      ['partner_clearing', 545_000],
      ['merchant_payable', -545_000],
      ['merchant_payable', 1_090],
      ['platform_fee', -1_090],
    ]);

    const balances = await api(s, 'GET', '/v1/balances');
    expect(balances.status).toBe(200);
    expect(balances.body.data).toEqual([
      {
        object: 'balance',
        account_kind: 'merchant_payable',
        currency: 'PKR',
        amount: 545_000 - 1_090,
        livemode: false,
      },
    ]);
    // Acceptance: the API number is the SQL number.
    const sqlBalance = await db
      .selectFrom('ledger.balances')
      .innerJoin('ledger.accounts', 'ledger.accounts.id', 'ledger.balances.account_id')
      .select('ledger.balances.normal_balance_minor as amount')
      .where('ledger.accounts.merchant_id', '=', s.merchant.id)
      .where('ledger.accounts.mode', '=', 'test')
      .executeTakeFirstOrThrow();
    expect(BigInt(balances.body.data[0].amount)).toBe(sqlBalance.amount);
  });

  it('unpaid intent has no entries; unknown intent 404s; scopes enforced', async () => {
    const s = await setup();
    const intent = await createIntent(s);
    const empty = await api(s, 'GET', `/v1/payment_intents/${intent.id}/ledger_postings`);
    expect(empty.status).toBe(200);
    expect(empty.body.data).toEqual([]);

    const missing = await api(
      s,
      'GET',
      '/v1/payment_intents/pi_01ARZ3NDEKTSV4RRFFQ69G5FAV/ledger_postings',
    );
    expect(missing.status).toBe(404);

    const noLedgerScope = await s.makeKey(['payments:read']);
    const forbidden = await api(s, 'GET', '/v1/balances', { apiKey: noLedgerScope.plaintext });
    expect(forbidden.status).toBe(403);
  });
});

describe('webhook deliveries by intent', () => {
  it('lists attempts for the intent aggregate; 404 unknown; webhooks:read required', async () => {
    const s = await setup();
    const intent = await createIntent(s);
    const endpoint = await api(s, 'POST', '/v1/webhook_endpoints', {
      payload: { url: 'http://localhost:4999/webhooks' },
    });
    expect(endpoint.status).toBe(201);
    await payIntent(s, intent);

    // Fabricate the delivery row the relay would create (relay itself is
    // step 5's suite); this test is about the read model.
    const outbox = await db
      .selectFrom('events.outbox')
      .selectAll()
      .where('aggregate_id', '=', intent.id)
      .executeTakeFirstOrThrow();
    const endpointRow = await db
      .selectFrom('events.webhook_endpoints')
      .selectAll()
      .where('public_id', '=', endpoint.body.id)
      .executeTakeFirstOrThrow();
    await db
      .insertInto('events.webhook_deliveries')
      .values({
        public_id: publicId(IdPrefix.webhookDelivery),
        outbox_event_id: outbox.id,
        endpoint_id: endpointRow.id,
        merchant_id: s.merchant.id,
        mode: 'test',
        event_type: 'payment_intent.succeeded',
        status: 'succeeded',
        attempts: 2,
        response_status: 200,
        delivered_at: s.clock.now(),
      })
      .execute();

    const res = await api(s, 'GET', `/v1/payment_intents/${intent.id}/webhook_deliveries`);
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0]).toMatchObject({
      object: 'webhook_delivery',
      endpoint_id: endpoint.body.id,
      event_type: 'payment_intent.succeeded',
      status: 'succeeded',
      attempts: 2,
      response_status: 200,
    });

    const missing = await api(
      s,
      'GET',
      '/v1/payment_intents/pi_01ARZ3NDEKTSV4RRFFQ69G5FAV/webhook_deliveries',
    );
    expect(missing.status).toBe(404);

    const noScope = await s.makeKey(['payments:read']);
    const forbidden = await api(s, 'GET', `/v1/payment_intents/${intent.id}/webhook_deliveries`, {
      apiKey: noScope.plaintext,
    });
    expect(forbidden.status).toBe(403);
  });
});
