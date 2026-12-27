import { randomBytes } from 'node:crypto';
import { buildSimulatorApp, signCallback } from '@aegis/simulator';
import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../lib/clock.js';
import type { OpMode } from '../../lib/db-types.js';
import { IdPrefix, publicId } from '../../lib/ids.js';
import { testApp, testDb, testDeps } from '../../test/harness.js';
import { createApiKey } from '../identity/index.js';
import { verifyPartnerSignature } from './signature.js';

/**
 * Slice 1 step 4 acceptance: the four safety scenarios as automated tests
 * against real Postgres, driven both by hand-signed callbacks and by the
 * real simulator app over HTTP.
 *   1. duplicate notification x5 (2 parallel) -> one entry, one event
 *   2. forged signature -> 401, database row counts unchanged
 *   3. unknown reference -> suspense, no intent touched
 *   4. amount mismatch -> suspense + flagged, never auto-succeed
 * (Scenario "idempotent intent replay" is step 3's suite.)
 * Plus: happy-path fee template, late success grace, terminal re-payment,
 * event-id payload conflict, and test-mode-only enforcement.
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

async function setup(opts: { feeBps?: number } = {}) {
  const clock = new FakeClock();
  const deps = testDeps(db, clock);
  const app = await testApp(deps);
  openApps.push(app);
  const merchant = await db
    .insertInto('identity.merchants')
    .values({
      public_id: publicId(IdPrefix.merchant),
      slug: `conn-${suffix()}`,
      display_name: 'Connectors Test Merchant',
      platform_fee_bps: opts.feeBps ?? 20,
    })
    .returningAll()
    .executeTakeFirstOrThrow();
  const makeKey = (mode: OpMode = 'test') =>
    db
      .transaction()
      .execute((trx) =>
        createApiKey(trx, { merchantId: merchant.id, mode, pepper: deps.config.API_KEY_PEPPER }),
      );
  const key = await makeKey();
  return { clock, deps, app, merchant, key, makeKey };
}

type Setup = Awaited<ReturnType<typeof setup>>;

async function createIntent(
  s: Setup,
  opts: { amount?: number; expiresIn?: number; apiKey?: string } = {},
) {
  const res = await s.app.inject({
    method: 'POST',
    url: '/v1/payment_intents',
    headers: {
      authorization: `Bearer ${opts.apiKey ?? s.key.plaintext}`,
      'idempotency-key': `conn-${suffix()}`,
    },
    payload: {
      amount: opts.amount ?? 545_000,
      currency: 'PKR',
      ...(opts.expiresIn ? { expires_in: opts.expiresIn } : {}),
    },
  });
  expect(res.statusCode).toBe(201);
  return res.json() as {
    id: string;
    partner_reference: string;
    amount: number;
    status: string;
  };
}

function notificationBody(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    id: `sim_evt_${suffix()}${suffix()}`,
    type: 'payment.succeeded',
    mode: 'test',
    partner_reference: 'pr_01ARZ3NDEKTSV4RRFFQ69G5FAV',
    amount: 545_000,
    currency: 'PKR',
    ...overrides,
  });
}

/** Deliver a hand-signed callback through the API app (inject). */
async function deliver(
  s: Setup,
  rawBody: string,
  opts: { secret?: string; timestampSeconds?: number; header?: string | null } = {},
) {
  const timestamp = opts.timestampSeconds ?? Math.floor(s.clock.now().getTime() / 1000);
  const header =
    opts.header === null
      ? undefined
      : (opts.header ??
        signCallback(opts.secret ?? s.deps.config.SIMULATOR_SIGNING_SECRET, rawBody, timestamp));
  const res = await s.app.inject({
    method: 'POST',
    url: '/v1/connectors/simulator/notifications',
    headers: {
      'content-type': 'application/json',
      ...(header ? { 'x-partner-signature': header } : {}),
    },
    payload: rawBody,
  });
  return { status: res.statusCode, body: res.json() as JsonBody };
}

/** Start API + simulator on ephemeral ports; pay through the simulator. */
async function payViaSimulator(s: Setup, payload: Record<string, unknown>) {
  const apiAddress = await s.app.listen({ port: 0, host: '127.0.0.1' });
  const simulator = await buildSimulatorApp({
    signingSecret: s.deps.config.SIMULATOR_SIGNING_SECRET,
    callbackUrl: `${apiAddress}/v1/connectors/simulator/notifications`,
    logger: false,
    // Sign with the API's injected clock so the timestamp window agrees.
    now: () => s.clock.now(),
  });
  openApps.push(simulator);
  const simAddress = await simulator.listen({ port: 0, host: '127.0.0.1' });
  const res = await fetch(`${simAddress}/pay`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return { status: res.status, body: (await res.json()) as JsonBody };
}

async function rowCounts() {
  const [intents, notifications, outbox, entries, postings, accounts] = await Promise.all([
    db.selectFrom('payments.payment_intents').select('id').execute(),
    db.selectFrom('connectors.partner_notifications').select('id').execute(),
    db.selectFrom('events.outbox').select('id').execute(),
    db.selectFrom('ledger.entries').select('id').execute(),
    db.selectFrom('ledger.postings').select('id').execute(),
    db.selectFrom('ledger.accounts').select('id').execute(),
  ]);
  return {
    intents: intents.length,
    notifications: notifications.length,
    outbox: outbox.length,
    entries: entries.length,
    postings: postings.length,
    accounts: accounts.length,
  };
}

async function intentRow(publicIdValue: string) {
  return db
    .selectFrom('payments.payment_intents')
    .selectAll()
    .where('public_id', '=', publicIdValue)
    .executeTakeFirstOrThrow();
}

async function entriesFor(reference: string) {
  return db
    .selectFrom('ledger.entries')
    .selectAll()
    .where('reference', '=', reference)
    .orderBy('created_at')
    .execute();
}

async function postingsOf(entryId: string) {
  return db
    .selectFrom('ledger.postings')
    .innerJoin('ledger.accounts', 'ledger.accounts.id', 'ledger.postings.account_id')
    .select([
      'ledger.accounts.kind as kind',
      'ledger.postings.amount_minor as amount_minor',
      'ledger.postings.currency as currency',
    ])
    .where('ledger.postings.entry_id', '=', entryId)
    .orderBy('ledger.postings.id')
    .execute();
}

async function payableBalance(merchantId: string): Promise<bigint> {
  const row = await db
    .selectFrom('ledger.accounts')
    .innerJoin('ledger.balances', 'ledger.balances.account_id', 'ledger.accounts.id')
    .select('ledger.balances.normal_balance_minor as balance')
    .where('ledger.accounts.merchant_id', '=', merchantId)
    .where('ledger.accounts.kind', '=', 'merchant_payable')
    .executeTakeFirst();
  return row?.balance ?? 0n;
}

async function outboxFor(aggregateId: string) {
  return db
    .selectFrom('events.outbox')
    .selectAll()
    .where('aggregate_id', '=', aggregateId)
    .orderBy('created_at')
    .execute();
}

describe('happy path: signed callback succeeds the intent', () => {
  it('transitions, posts the fee template and inserts the outbox event in one tx', async () => {
    const s = await setup({ feeBps: 20 });
    const intent = await createIntent(s, { amount: 545_000 });

    const res = await deliver(
      s,
      notificationBody({ partner_reference: intent.partner_reference, amount: 545_000 }),
    );
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      received: true,
      duplicate: false,
      disposition: 'applied',
      flagged: false,
      payment_intent_id: intent.id,
    });
    expect(res.body.event_id).toMatch(/^evt_[0-9A-Z]{26}$/);

    expect((await intentRow(intent.id)).status).toBe('succeeded');

    const entries = await entriesFor(intent.partner_reference);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      template: 'payment_captured',
      merchant_id: s.merchant.id,
      mode: 'test',
    });
    // 20 bps of 545000 = 1090 fee; 4 postings, balanced.
    const postings = await postingsOf(entries[0]!.id);
    expect(postings.map((p) => [p.kind, p.amount_minor])).toEqual([
      ['partner_clearing', 545_000n],
      ['merchant_payable', -545_000n],
      ['merchant_payable', 1_090n],
      ['platform_fee', -1_090n],
    ]);
    expect(await payableBalance(s.merchant.id)).toBe(543_910n);

    const events = await outboxFor(intent.id);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      event_type: 'payment_intent.succeeded',
      merchant_id: s.merchant.id,
      mode: 'test',
      published_at: null,
    });
    expect(events[0]!.payload).toMatchObject({
      payment_intent_id: intent.id,
      amount: 545_000,
      fee_amount: 1_090,
      currency: 'PKR',
      livemode: false,
    });
  });
});

describe('safety 1: duplicate notification x5, 2 parallel', () => {
  it('one entry, one event, one notification; 4 duplicates replay the outcome', async () => {
    const s = await setup();
    const intent = await createIntent(s, { amount: 200_000 });

    const res = await payViaSimulator(s, {
      partner_reference: intent.partner_reference,
      amount: 200_000,
      faults: { duplicate: 5, parallel: 2 },
    });
    expect(res.status).toBe(200);
    expect(res.body.deliveries).toHaveLength(5);
    const bodies = res.body.deliveries.map((d: JsonBody) => d.body);
    expect(res.body.deliveries.every((d: JsonBody) => d.status === 200)).toBe(true);
    expect(bodies.filter((b: JsonBody) => b.duplicate === false)).toHaveLength(1);
    expect(bodies.filter((b: JsonBody) => b.duplicate === true)).toHaveLength(4);
    expect(bodies.every((b: JsonBody) => b.disposition === 'applied')).toBe(true);
    // Every delivery reports the same outbox event.
    expect(new Set(bodies.map((b: JsonBody) => b.event_id)).size).toBe(1);

    expect((await intentRow(intent.id)).status).toBe('succeeded');
    expect(await entriesFor(intent.partner_reference)).toHaveLength(1);
    expect(await outboxFor(intent.id)).toHaveLength(1);
    const notifications = await db
      .selectFrom('connectors.partner_notifications')
      .selectAll()
      .where('partner_reference', '=', intent.partner_reference)
      .execute();
    expect(notifications).toHaveLength(1);
    // Credited exactly once: 200000 - 20bps (400).
    expect(await payableBalance(s.merchant.id)).toBe(199_600n);
  });
});

describe('safety 2: forged signature', () => {
  it('401 and the database is unchanged (row counts + intent row)', async () => {
    const s = await setup();
    const intent = await createIntent(s);
    const before = await rowCounts();
    const intentBefore = await intentRow(intent.id);
    const body = notificationBody({
      id: 'sim_evt_forged_then_valid',
      partner_reference: intent.partner_reference,
    });

    const forged = await deliver(s, body, { secret: 'attacker-controlled-secret' });
    expect(forged.status).toBe(401);
    expect(forged.body.error.code).toBe('invalid_signature');

    // Tampered body under a signature made for different bytes.
    const signedForOther = signCallback(
      s.deps.config.SIMULATOR_SIGNING_SECRET,
      notificationBody({ partner_reference: intent.partner_reference, amount: 1 }),
      Math.floor(s.clock.now().getTime() / 1000),
    );
    expect((await deliver(s, body, { header: signedForOther })).status).toBe(401);

    // Stale timestamp, correctly signed: outside the replay window.
    const stale = await deliver(s, body, {
      timestampSeconds: Math.floor(s.clock.now().getTime() / 1000) - 301,
    });
    expect(stale.status).toBe(401);

    // Missing and malformed headers.
    expect((await deliver(s, body, { header: null })).status).toBe(401);
    expect((await deliver(s, body, { header: 't=abc,v1=xyz' })).status).toBe(401);

    expect(await rowCounts()).toEqual(before);
    const intentAfter = await intentRow(intent.id);
    expect(intentAfter.status).toBe('requires_payment');
    expect(intentAfter.updated_at.getTime()).toBe(intentBefore.updated_at.getTime());

    // The forged attempts did not burn the event id: the genuine
    // delivery of the same event still applies.
    const valid = await deliver(s, body);
    expect(valid.status).toBe(200);
    expect(valid.body.disposition).toBe('applied');
  });

  it('simulator forged fault is rejected 401 end to end', async () => {
    const s = await setup();
    const intent = await createIntent(s);
    const before = await rowCounts();
    const res = await payViaSimulator(s, {
      partner_reference: intent.partner_reference,
      amount: intent.amount,
      faults: { forged: true },
    });
    expect(res.body.deliveries[0].status).toBe(401);
    expect(await rowCounts()).toEqual(before);
    expect((await intentRow(intent.id)).status).toBe('requires_payment');
  });
});

describe('safety 3: unknown reference', () => {
  it('suspense posting + flagged event, no intent touched', async () => {
    const s = await setup();
    const intent = await createIntent(s);

    const res = await payViaSimulator(s, {
      amount: 123_400,
      faults: { unknown_reference: true },
    });
    const delivery = res.body.deliveries[0];
    expect(delivery.status).toBe(200);
    expect(delivery.body).toMatchObject({
      duplicate: false,
      disposition: 'suspense_unknown_reference',
      flagged: true,
      payment_intent_id: null,
    });

    const reference = res.body.partner_reference as string;
    const entries = await entriesFor(reference);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ template: 'suspense_receipt', merchant_id: null });
    expect((await postingsOf(entries[0]!.id)).map((p) => [p.kind, p.amount_minor])).toEqual([
      ['partner_clearing', 123_400n],
      ['suspense', -123_400n],
    ]);

    const events = await outboxFor(reference);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      event_type: 'payment.suspense_received',
      merchant_id: null,
    });
    expect(events[0]!.payload).toMatchObject({ flagged: true, flag_reason: 'unknown_reference' });

    // The real intent is untouched and the merchant was not credited.
    expect((await intentRow(intent.id)).status).toBe('requires_payment');
    expect(await payableBalance(s.merchant.id)).toBe(0n);
  });
});

describe('safety 4: amount mismatch', () => {
  it('suspense + flagged event, intent never auto-succeeds, correct payment still lands', async () => {
    const s = await setup();
    const intent = await createIntent(s, { amount: 300_000 });

    const res = await payViaSimulator(s, {
      partner_reference: intent.partner_reference,
      amount: 300_000,
      faults: { amount_mismatch: true },
    });
    const delivery = res.body.deliveries[0];
    expect(delivery.status).toBe(200);
    expect(delivery.body).toMatchObject({
      disposition: 'suspense_amount_mismatch',
      flagged: true,
      payment_intent_id: intent.id,
    });
    expect((await intentRow(intent.id)).status).toBe('requires_payment');
    expect(await payableBalance(s.merchant.id)).toBe(0n);

    const entries = await entriesFor(intent.partner_reference);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ template: 'suspense_receipt', merchant_id: null });
    expect((await postingsOf(entries[0]!.id)).map((p) => p.amount_minor)).toEqual([
      300_100n,
      -300_100n,
    ]);

    const events = await outboxFor(intent.id);
    expect(events).toHaveLength(1);
    expect(events[0]!.payload).toMatchObject({
      flagged: true,
      flag_reason: 'amount_mismatch',
      amount: 300_100,
      expected_amount: 300_000,
    });

    // The correct payment under a new event id still succeeds the intent.
    const correct = await deliver(
      s,
      notificationBody({ partner_reference: intent.partner_reference, amount: 300_000 }),
    );
    expect(correct.body.disposition).toBe('applied');
    expect((await intentRow(intent.id)).status).toBe('succeeded');
    expect(await payableBalance(s.merchant.id)).toBe(299_400n);
  });

  it('currency mismatch is also suspense, never a success', async () => {
    const s = await setup();
    const intent = await createIntent(s, { amount: 100_000 });
    const res = await deliver(
      s,
      notificationBody({
        partner_reference: intent.partner_reference,
        amount: 100_000,
        currency: 'USD',
      }),
    );
    expect(res.body.disposition).toBe('suspense_amount_mismatch');
    expect((await intentRow(intent.id)).status).toBe('requires_payment');
  });
});

describe('connector edge cases', () => {
  it('same event id with a different payload is a 409 and writes nothing', async () => {
    const s = await setup();
    const intent = await createIntent(s, { amount: 100_000 });
    const first = await deliver(
      s,
      notificationBody({
        id: 'sim_evt_conflict',
        partner_reference: intent.partner_reference,
        amount: 100_000,
      }),
    );
    expect(first.body.disposition).toBe('applied');
    const before = await rowCounts();
    const conflict = await deliver(
      s,
      notificationBody({
        id: 'sim_evt_conflict',
        partner_reference: intent.partner_reference,
        amount: 999_999,
      }),
    );
    expect(conflict.status).toBe(409);
    expect(conflict.body.error.code).toBe('partner_event_conflict');
    expect(await rowCounts()).toEqual(before);
  });

  it('a second payment (new event id) for a succeeded intent goes to suspense', async () => {
    const s = await setup();
    const intent = await createIntent(s, { amount: 100_000 });
    const body = () =>
      notificationBody({ partner_reference: intent.partner_reference, amount: 100_000 });
    expect((await deliver(s, body())).body.disposition).toBe('applied');
    const balanceAfterFirst = await payableBalance(s.merchant.id);

    const second = await deliver(s, body());
    expect(second.body).toMatchObject({
      disposition: 'suspense_intent_terminal',
      flagged: true,
    });
    const entries = await entriesFor(intent.partner_reference);
    expect(entries.map((e) => e.template)).toEqual(['payment_captured', 'suspense_receipt']);
    expect(await payableBalance(s.merchant.id)).toBe(balanceAfterFirst);
  });

  it('late success within the grace window succeeds; beyond it, suspense', async () => {
    const s = await setup();
    const withinGrace = await createIntent(s, { amount: 100_000, expiresIn: 60 });
    const beyondGrace = await createIntent(s, { amount: 100_000, expiresIn: 60 });

    s.clock.advance(5 * 60_000); // 4 minutes past expiry, inside 15m grace
    const late = await deliver(
      s,
      notificationBody({
        partner_reference: withinGrace.partner_reference,
        amount: 100_000,
      }),
    );
    expect(late.body.disposition).toBe('applied');
    expect((await intentRow(withinGrace.id)).status).toBe('succeeded');

    s.clock.advance(20 * 60_000); // now well past expiry + grace
    const tooLate = await deliver(
      s,
      notificationBody({
        partner_reference: beyondGrace.partner_reference,
        amount: 100_000,
      }),
    );
    expect(tooLate.body).toMatchObject({
      disposition: 'suspense_late_beyond_grace',
      flagged: true,
    });
    expect((await intentRow(beyondGrace.id)).status).toBe('expired');
    const entries = await entriesFor(beyondGrace.partner_reference);
    expect(entries.map((e) => e.template)).toEqual(['suspense_receipt']);
  });

  it('live-mode notifications are refused and live intents are invisible', async () => {
    const s = await setup();
    const liveKey = await s.makeKey('live');
    const liveIntent = await createIntent(s, { amount: 100_000, apiKey: liveKey.plaintext });
    const before = await rowCounts();

    const liveMode = await deliver(
      s,
      notificationBody({
        mode: 'live',
        partner_reference: liveIntent.partner_reference,
        amount: 100_000,
      }),
    );
    expect(liveMode.status).toBe(400);
    expect(liveMode.body.error.code).toBe('simulator_test_mode_only');
    expect(await rowCounts()).toEqual(before);

    // A test-mode callback naming a live intent reads as unknown: the
    // money is suspensed in test mode and the live intent is untouched.
    const testMode = await deliver(
      s,
      notificationBody({ partner_reference: liveIntent.partner_reference, amount: 100_000 }),
    );
    expect(testMode.body.disposition).toBe('suspense_unknown_reference');
    expect((await intentRow(liveIntent.id)).status).toBe('requires_payment');
  });

  it('signed but invalid payloads are 400 and do not burn the event id', async () => {
    const s = await setup();
    const intent = await createIntent(s, { amount: 100_000 });
    const before = await rowCounts();

    const badCurrency = await deliver(
      s,
      notificationBody({
        id: 'sim_evt_retryable',
        partner_reference: intent.partner_reference,
        amount: 100_000,
        currency: 'XXX',
      }),
    );
    expect(badCurrency.status).toBe(400);
    expect(badCurrency.body.error.code).toBe('currency_unsupported');

    const badShape = await deliver(s, JSON.stringify({ id: 'x', type: 'payment.failed' }));
    expect(badShape.status).toBe(400);
    expect(await rowCounts()).toEqual(before);

    const corrected = await deliver(
      s,
      notificationBody({
        id: 'sim_evt_retryable',
        partner_reference: intent.partner_reference,
        amount: 100_000,
      }),
    );
    expect(corrected.body.disposition).toBe('applied');
  });
});

describe('signature verification (unit)', () => {
  const secret = 'unit-test-secret-0123456789';
  const now = new Date('2027-02-01T10:00:00Z');
  const ts = Math.floor(now.getTime() / 1000);

  it('accepts within +/-300s and rejects outside, malformed and mismatched', () => {
    const body = '{"id":"evt_1"}';
    for (const delta of [-300, 0, 300]) {
      expect(
        verifyPartnerSignature({
          header: signCallback(secret, body, ts + delta),
          rawBody: body,
          secret,
          now,
        }).ok,
      ).toBe(true);
    }
    for (const delta of [-301, 301]) {
      expect(
        verifyPartnerSignature({
          header: signCallback(secret, body, ts + delta),
          rawBody: body,
          secret,
          now,
        }),
      ).toEqual({ ok: false, reason: 'timestamp_outside_window' });
    }
    expect(verifyPartnerSignature({ header: undefined, rawBody: body, secret, now })).toEqual({
      ok: false,
      reason: 'missing',
    });
    expect(verifyPartnerSignature({ header: 'v1=abc', rawBody: body, secret, now }).ok).toBe(false);
    expect(
      verifyPartnerSignature({
        header: signCallback(secret, body, ts),
        rawBody: '{"id":"evt_2"}',
        secret,
        now,
      }),
    ).toEqual({ ok: false, reason: 'mismatch' });
  });
});
