import { randomBytes } from 'node:crypto';
import { withTx } from '@aegis/db';
import { afterAll, describe, expect, it } from 'vitest';
import { FakeClock } from '../../lib/clock.js';
import type { OpMode, PaymentIntentStatus } from '../../lib/db-types.js';
import { IdPrefix, publicId } from '../../lib/ids.js';
import { testApp, testDb, testDeps } from '../../test/harness.js';
import { createApiKey, type CreatedApiKey } from '../identity/index.js';
import { transitionPaymentIntent } from './service.js';
import {
  LATE_SUCCESS_GRACE_MS,
  PAYMENT_INTENT_STATUSES,
  canTransition,
  isTerminal,
} from './state-machine.js';

const db = testDb();
afterAll(() => db.destroy());

const suffix = () => randomBytes(4).toString('hex');
const bearer = (key: string) => ({ authorization: `Bearer ${key}` });

async function makeMerchant() {
  return db
    .insertInto('identity.merchants')
    .values({
      public_id: publicId(IdPrefix.merchant),
      slug: `pay-${suffix()}`,
      display_name: 'Payments Test Merchant',
    })
    .returningAll()
    .executeTakeFirstOrThrow();
}

async function makeKey(
  merchantId: string,
  mode: OpMode = 'test',
  scopes?: string[],
): Promise<CreatedApiKey> {
  const deps = testDeps(db);
  return db.transaction().execute((trx) =>
    createApiKey(trx, {
      merchantId,
      mode,
      pepper: deps.config.API_KEY_PEPPER,
      ...(scopes ? { scopes } : {}),
    }),
  );
}

const VALID_BODY = { amount: 545_000, currency: 'PKR', order_reference: 'ORD-10432' };

async function createIntent(
  app: Awaited<ReturnType<typeof testApp>>,
  key: string,
  idempotencyKey: string,
  body: Record<string, unknown> = VALID_BODY,
) {
  return app.inject({
    method: 'POST',
    url: '/v1/payment_intents',
    headers: { ...bearer(key), 'idempotency-key': idempotencyKey },
    payload: body,
  });
}

async function intentCount(merchantId: string): Promise<number> {
  const rows = await db
    .selectFrom('payments.payment_intents')
    .select('id')
    .where('merchant_id', '=', merchantId)
    .execute();
  return rows.length;
}

describe('payment intent state machine (table-driven)', () => {
  const LEGAL: Array<[PaymentIntentStatus, PaymentIntentStatus]> = [
    ['requires_payment', 'processing'],
    ['requires_payment', 'expired'],
    ['processing', 'succeeded'],
    ['processing', 'failed'],
    ['processing', 'expired'],
    // expired -> succeeded is legal only with grace context; covered below.
  ];

  it('allows exactly the legal transitions and rejects every other pair', () => {
    for (const from of PAYMENT_INTENT_STATUSES) {
      for (const to of PAYMENT_INTENT_STATUSES) {
        const expected = LEGAL.some(([f, t]) => f === from && t === to);
        expect(canTransition(from, to), `${from} -> ${to}`).toBe(expected);
      }
    }
    expect(isTerminal('succeeded')).toBe(true);
    expect(isTerminal('failed')).toBe(true);
    expect(isTerminal('requires_payment')).toBe(false);
    expect(isTerminal('processing')).toBe(false);
    expect(isTerminal('expired')).toBe(false);
  });

  it('expired -> succeeded only within the late-success grace window', () => {
    const expiresAt = new Date('2027-02-01T10:15:00Z');
    const at = (ms: number) => ({ now: new Date(expiresAt.getTime() + ms), expiresAt });
    expect(canTransition('expired', 'succeeded', at(0))).toBe(true);
    expect(canTransition('expired', 'succeeded', at(LATE_SUCCESS_GRACE_MS))).toBe(true);
    expect(canTransition('expired', 'succeeded', at(LATE_SUCCESS_GRACE_MS + 1))).toBe(false);
    // No timestamps, no late success: the safe answer is no.
    expect(canTransition('expired', 'succeeded')).toBe(false);
    expect(canTransition('expired', 'succeeded', { now: new Date() })).toBe(false);
    // Grace never resurrects into anything but succeeded.
    expect(canTransition('expired', 'processing', at(0))).toBe(false);
    expect(canTransition('expired', 'failed', at(0))).toBe(false);
  });
});

describe('payment intents + idempotency (Slice 1 step 3 acceptance)', () => {
  it('creates an intent: pi_ id, bigint amount, partner reference, injected-clock expiry', async () => {
    const merchant = await makeMerchant();
    const key = await makeKey(merchant.id);
    const clock = new FakeClock('2027-02-01T10:00:00Z');
    const app = await testApp(testDeps(db, clock));

    const res = await createIntent(app, key.plaintext, `create-${suffix()}`);
    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body.id).toMatch(/^pi_[0-9A-Z]{26}$/);
    expect(body.object).toBe('payment_intent');
    expect(body.status).toBe('requires_payment');
    expect(body.amount).toBe(545_000);
    expect(body.currency).toBe('PKR');
    expect(body.order_reference).toBe('ORD-10432');
    expect(body.partner_reference).toMatch(/^pr_[0-9A-Z]{26}$/);
    expect(body.methods).toEqual(['raast_qr']);
    expect(body.livemode).toBe(false);
    expect(body.created_at).toBe('2027-02-01T10:00:00.000Z');
    expect(body.expires_at).toBe('2027-02-01T10:15:00.000Z'); // default 900s
    expect(body.checkout_url).toContain(`/pay/${body.id}`);

    const row = await db
      .selectFrom('payments.payment_intents')
      .selectAll()
      .where('public_id', '=', body.id)
      .executeTakeFirstOrThrow();
    expect(row.amount_minor).toBe(545_000n);
    expect(row.merchant_id).toBe(merchant.id);
    expect(row.mode).toBe('test');
  });

  it('requires authentication and an Idempotency-Key', async () => {
    const merchant = await makeMerchant();
    const key = await makeKey(merchant.id);
    const app = await testApp(testDeps(db));

    const unauth = await app.inject({
      method: 'POST',
      url: '/v1/payment_intents',
      headers: { 'idempotency-key': 'x' },
      payload: VALID_BODY,
    });
    expect(unauth.statusCode).toBe(401);

    const noKey = await app.inject({
      method: 'POST',
      url: '/v1/payment_intents',
      headers: bearer(key.plaintext),
      payload: VALID_BODY,
    });
    expect(noKey.statusCode).toBe(400);
    expect(noKey.json().error.code).toBe('idempotency_key_required');
    expect(await intentCount(merchant.id)).toBe(0);
  });

  it('replay returns the stored response byte-identical and creates one intent', async () => {
    const merchant = await makeMerchant();
    const key = await makeKey(merchant.id);
    const app = await testApp(testDeps(db));
    const idem = `replay-${suffix()}`;

    const first = await createIntent(app, key.plaintext, idem);
    const second = await createIntent(app, key.plaintext, idem);
    expect(first.statusCode).toBe(201);
    expect(second.statusCode).toBe(201);
    expect(second.body).toBe(first.body); // byte-identical, not just equal JSON
    expect(second.headers['idempotent-replayed']).toBe('true');
    expect(await intentCount(merchant.id)).toBe(1);

    // Semantically equal body (amount as string, keys reordered) also replays.
    const third = await createIntent(app, key.plaintext, idem, {
      order_reference: 'ORD-10432',
      currency: 'PKR',
      amount: '545000',
    });
    expect(third.statusCode).toBe(201);
    expect(third.body).toBe(first.body);
    expect(await intentCount(merchant.id)).toBe(1);
  });

  it('same key with a different body is 409 and creates nothing', async () => {
    const merchant = await makeMerchant();
    const key = await makeKey(merchant.id);
    const app = await testApp(testDeps(db));
    const idem = `conflict-${suffix()}`;

    expect((await createIntent(app, key.plaintext, idem)).statusCode).toBe(201);
    const conflict = await createIntent(app, key.plaintext, idem, {
      ...VALID_BODY,
      amount: 100_000,
    });
    expect(conflict.statusCode).toBe(409);
    expect(conflict.json().error.type).toBe('idempotency_error');
    expect(conflict.json().error.code).toBe('idempotency_key_reuse');
    expect(await intentCount(merchant.id)).toBe(1);
  });

  it('concurrent duplicates x5 execute once and all replay the same bytes', async () => {
    const merchant = await makeMerchant();
    const key = await makeKey(merchant.id);
    const app = await testApp(testDeps(db));
    const idem = `parallel-${suffix()}`;

    const results = await Promise.all(
      Array.from({ length: 5 }, () => createIntent(app, key.plaintext, idem)),
    );
    for (const res of results) {
      expect(res.statusCode).toBe(201);
      expect(res.body).toBe(results[0]!.body);
    }
    expect(await intentCount(merchant.id)).toBe(1);
  });

  it('idempotency keys are scoped per merchant and per mode', async () => {
    const a = await makeMerchant();
    const b = await makeMerchant();
    const keyA = await makeKey(a.id);
    const keyB = await makeKey(b.id);
    const liveKeyA = await makeKey(a.id, 'live');
    const app = await testApp(testDeps(db));
    const idem = `scoped-${suffix()}`;

    const first = await createIntent(app, keyA.plaintext, idem);
    const otherTenant = await createIntent(app, keyB.plaintext, idem, {
      ...VALID_BODY,
      amount: 200_000,
    });
    const otherMode = await createIntent(app, liveKeyA.plaintext, idem, {
      ...VALID_BODY,
      amount: 300_000,
    });
    expect(first.statusCode).toBe(201);
    expect(otherTenant.statusCode).toBe(201);
    expect(otherMode.statusCode).toBe(201);
    expect(otherMode.json().livemode).toBe(true);
    expect(new Set([first, otherTenant, otherMode].map((r) => r.json().id)).size).toBe(3);
  });

  it('validates currency and amount against ref.currencies exponent', async () => {
    const merchant = await makeMerchant();
    const key = await makeKey(merchant.id);
    const app = await testApp(testDeps(db));

    // Unknown currency: stored under the key and replayed byte-identical.
    const idem = `currency-${suffix()}`;
    const unknown = await createIntent(app, key.plaintext, idem, {
      amount: 10_000,
      currency: 'XXX',
    });
    expect(unknown.statusCode).toBe(400);
    expect(unknown.json().error.code).toBe('currency_unsupported');
    expect(unknown.json().error.param).toBe('currency');
    const unknownReplay = await createIntent(app, key.plaintext, idem, {
      amount: 10_000,
      currency: 'XXX',
    });
    expect(unknownReplay.body).toBe(unknown.body);
    const reuseAfterError = await createIntent(app, key.plaintext, idem, VALID_BODY);
    expect(reuseAfterError.statusCode).toBe(409);

    // PKR exponent 2: minimum is 100 paisa.
    const below = await createIntent(app, key.plaintext, `min-${suffix()}`, {
      amount: 99,
      currency: 'PKR',
    });
    expect(below.statusCode).toBe(400);
    expect(below.json().error.code).toBe('amount_below_minimum');
    expect(below.json().error.param).toBe('amount');
    const atMinimum = await createIntent(app, key.plaintext, `min-ok-${suffix()}`, {
      amount: 100,
      currency: 'PKR',
    });
    expect(atMinimum.statusCode).toBe(201);

    // Zero-exponent currency: minimum is 1 minor unit.
    await db
      .insertInto('ref.currencies')
      .values({ code: 'JPY', exponent: 0, name: 'Japanese yen' })
      .onConflict((oc) => oc.column('code').doNothing())
      .execute();
    const yen = await createIntent(app, key.plaintext, `jpy-${suffix()}`, {
      amount: 1,
      currency: 'JPY',
    });
    expect(yen.statusCode).toBe(201);
    expect(yen.json().amount).toBe(1);
  });

  it('rejects malformed bodies with the 400 envelope and burns no key', async () => {
    const merchant = await makeMerchant();
    const key = await makeKey(merchant.id);
    const app = await testApp(testDeps(db));
    const idem = `shape-${suffix()}`;

    for (const payload of [
      { amount: 10.5, currency: 'PKR' }, // float money
      { amount: -100, currency: 'PKR' },
      { amount: 0, currency: 'PKR' },
      { amount: 10_000, currency: 'pkr' },
      { amount: 10_000, currency: 'PKR', surprise: true },
      { amount: 10_000, currency: 'PKR', expires_in: 30 },
      { currency: 'PKR' },
    ]) {
      const res = await createIntent(app, key.plaintext, idem, payload);
      expect(res.statusCode, JSON.stringify(payload)).toBe(400);
      expect(res.json().error.type).toBe('invalid_request');
    }
    expect(await intentCount(merchant.id)).toBe(0);
    // Shape failures happen before the claim: the key is still usable.
    expect((await createIntent(app, key.plaintext, idem)).statusCode).toBe(201);
  });

  it('GET returns the intent; cross-tenant, cross-mode and unknown ids are 404', async () => {
    const a = await makeMerchant();
    const b = await makeMerchant();
    const keyA = await makeKey(a.id);
    const keyB = await makeKey(b.id);
    const liveKeyA = await makeKey(a.id, 'live');
    const app = await testApp(testDeps(db));

    const created = await createIntent(app, keyA.plaintext, `get-${suffix()}`);
    const id = created.json().id as string;

    const own = await app.inject({
      url: `/v1/payment_intents/${id}`,
      headers: bearer(keyA.plaintext),
    });
    expect(own.statusCode).toBe(200);
    expect(own.json()).toMatchObject({ id, status: 'requires_payment', amount: 545_000 });

    for (const [label, headers, url] of [
      ['cross-tenant', bearer(keyB.plaintext), `/v1/payment_intents/${id}`],
      ['cross-mode', bearer(liveKeyA.plaintext), `/v1/payment_intents/${id}`],
      ['unknown', bearer(keyA.plaintext), `/v1/payment_intents/pi_${'0'.repeat(26)}`],
      ['malformed', bearer(keyA.plaintext), '/v1/payment_intents/not-an-intent'],
    ] as const) {
      const res = await app.inject({ url, headers });
      expect(res.statusCode, label).toBe(404);
      expect(res.json().error.code).toBe('resource_missing');
    }
  });

  it('expiry with the injected clock: GET at/past expires_at returns expired', async () => {
    const merchant = await makeMerchant();
    const key = await makeKey(merchant.id);
    const clock = new FakeClock('2027-02-01T10:00:00Z');
    const app = await testApp(testDeps(db, clock));

    const created = await createIntent(app, key.plaintext, `expiry-${suffix()}`, {
      ...VALID_BODY,
      expires_in: 60,
    });
    const id = created.json().id as string;
    const get = () =>
      app.inject({ url: `/v1/payment_intents/${id}`, headers: bearer(key.plaintext) });

    clock.advance(59_000);
    expect((await get()).json().status).toBe('requires_payment');

    clock.advance(1_000); // exactly at expires_at
    const expired = await get();
    expect(expired.statusCode).toBe(200);
    expect(expired.json().status).toBe('expired');

    const row = await db
      .selectFrom('payments.payment_intents')
      .select('status')
      .where('public_id', '=', id)
      .executeTakeFirstOrThrow();
    expect(row.status).toBe('expired');
  });

  it('state machine is enforced on persisted transitions, incl. late success', async () => {
    const merchant = await makeMerchant();
    const key = await makeKey(merchant.id);
    const clock = new FakeClock('2027-02-01T10:00:00Z');
    const deps = testDeps(db, clock);
    const app = await testApp(deps);
    const tenant = { merchantId: merchant.id, mode: 'test' as const };
    const transition = (id: string, to: PaymentIntentStatus) =>
      withTx(db, (trx) => transitionPaymentIntent(trx, id, to, clock.now()), { tenant });

    const created = await createIntent(app, key.plaintext, `sm-${suffix()}`, {
      ...VALID_BODY,
      expires_in: 60,
    });
    const id = created.json().id as string;

    // requires_payment cannot skip processing straight to succeeded.
    await expect(transition(id, 'succeeded')).rejects.toMatchObject({
      status: 409,
      code: 'invalid_state_transition',
    });
    await transition(id, 'processing');
    const done = await transition(id, 'succeeded');
    expect(done.status).toBe('succeeded');
    await expect(transition(id, 'processing')).rejects.toMatchObject({ status: 409 });
    await expect(transition(id, 'expired')).rejects.toMatchObject({ status: 409 });

    // Late success inside grace succeeds; after grace it is rejected.
    const late = await createIntent(app, key.plaintext, `late-${suffix()}`, {
      ...VALID_BODY,
      expires_in: 60,
    });
    const lateId = late.json().id as string;
    clock.advance(61_000);
    const getLate = await app.inject({
      url: `/v1/payment_intents/${lateId}`,
      headers: bearer(key.plaintext),
    });
    expect(getLate.json().status).toBe('expired');
    const lateDone = await transition(lateId, 'succeeded');
    expect(lateDone.status).toBe('succeeded');

    const tooLate = await createIntent(app, key.plaintext, `toolate-${suffix()}`, {
      ...VALID_BODY,
      expires_in: 60,
    });
    const tooLateId = tooLate.json().id as string;
    clock.advance(60_000 + LATE_SUCCESS_GRACE_MS + 1_000);
    await app.inject({
      url: `/v1/payment_intents/${tooLateId}`,
      headers: bearer(key.plaintext),
    });
    await expect(transition(tooLateId, 'succeeded')).rejects.toMatchObject({ status: 409 });
  });

  it('an expired idempotency key (past retention) may be reused', async () => {
    const merchant = await makeMerchant();
    const key = await makeKey(merchant.id);
    const clock = new FakeClock('2027-02-01T10:00:00Z');
    const app = await testApp(testDeps(db, clock));
    const idem = `retention-${suffix()}`;

    const first = await createIntent(app, key.plaintext, idem);
    expect(first.statusCode).toBe(201);

    clock.advance(73 * 60 * 60 * 1000); // past the 72h retention
    const reused = await createIntent(app, key.plaintext, idem, {
      ...VALID_BODY,
      amount: 222_000,
    });
    expect(reused.statusCode).toBe(201);
    expect(reused.json().id).not.toBe(first.json().id);
    expect(await intentCount(merchant.id)).toBe(2);
  });

  it('enforces payments scopes', async () => {
    const merchant = await makeMerchant();
    const readOnly = await makeKey(merchant.id, 'test', ['payments:read']);
    const writeOnly = await makeKey(merchant.id, 'test', ['payments:write']);
    const app = await testApp(testDeps(db));

    const denied = await createIntent(app, readOnly.plaintext, `scope-${suffix()}`);
    expect(denied.statusCode).toBe(403);
    expect(denied.json().error.code).toBe('insufficient_scope');

    const created = await createIntent(app, writeOnly.plaintext, `scope2-${suffix()}`);
    expect(created.statusCode).toBe(201);
    const deniedGet = await app.inject({
      url: `/v1/payment_intents/${created.json().id}`,
      headers: bearer(writeOnly.plaintext),
    });
    expect(deniedGet.statusCode).toBe(403);
  });

  it('RLS hides intents and idempotency keys without a tenant context', async () => {
    const merchant = await makeMerchant();
    const key = await makeKey(merchant.id);
    const app = await testApp(testDeps(db));
    await createIntent(app, key.plaintext, `rls-${suffix()}`);

    const visible = await withTx(db, async (trx) => ({
      intents: await trx.selectFrom('payments.payment_intents').select('id').execute(),
      keys: await trx.selectFrom('http.idempotency_keys').select('id').execute(),
    }));
    expect(visible.intents).toEqual([]);
    expect(visible.keys).toEqual([]);
  });
});
