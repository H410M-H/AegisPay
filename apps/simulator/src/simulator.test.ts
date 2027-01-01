import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { buildSimulatorApp } from './app.js';
import { loadSimulatorConfig } from './config.js';
import { signCallback } from './signing.js';

const SECRET = 'sim-test-signing-secret-0001';
const CALLBACK = 'http://localhost:4000/v1/connectors/simulator/notifications';
const NOW = new Date('2027-02-01T10:00:00Z');

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- test JSON bodies
type JsonBody = Record<string, any>;

interface CapturedCall {
  url: string;
  headers: Record<string, string>;
  body: string;
}

function stubFetch(opts: { status?: number; delayMs?: number } = {}) {
  const calls: CapturedCall[] = [];
  let inFlight = 0;
  let maxInFlight = 0;
  const fetchFn = (async (url: string, init: RequestInit) => {
    inFlight++;
    maxInFlight = Math.max(maxInFlight, inFlight);
    calls.push({
      url,
      headers: init.headers as Record<string, string>,
      body: init.body as string,
    });
    if (opts.delayMs) await new Promise((r) => setTimeout(r, opts.delayMs));
    inFlight--;
    return new Response(JSON.stringify({ received: true }), {
      status: opts.status ?? 200,
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof fetch;
  return { calls, fetchFn, maxInFlight: () => maxInFlight };
}

async function simulator(fetchFn: typeof fetch) {
  return buildSimulatorApp({
    signingSecret: SECRET,
    callbackUrl: CALLBACK,
    logger: false,
    fetchFn,
    now: () => NOW,
  });
}

async function pay(app: Awaited<ReturnType<typeof simulator>>, payload: Record<string, unknown>) {
  const res = await app.inject({ method: 'POST', url: '/pay', payload });
  return { status: res.statusCode, body: res.json() as JsonBody };
}

describe('simulator POST /pay', () => {
  it('delivers one signed payment.succeeded callback', async () => {
    const stub = stubFetch();
    const app = await simulator(stub.fetchFn);
    const { status, body } = await pay(app, {
      partner_reference: 'pr_01ARZ3NDEKTSV4RRFFQ69G5FAV',
      amount: 545_000,
    });
    expect(status).toBe(200);
    expect(body.deliveries).toEqual([{ status: 200, body: { received: true } }]);
    expect(stub.calls).toHaveLength(1);
    const call = stub.calls[0]!;
    expect(call.url).toBe(CALLBACK);
    const notification = JSON.parse(call.body) as Record<string, unknown>;
    expect(notification).toMatchObject({
      type: 'payment.succeeded',
      mode: 'test',
      partner_reference: 'pr_01ARZ3NDEKTSV4RRFFQ69G5FAV',
      amount: 545_000,
      currency: 'PKR',
    });
    expect(notification.id).toMatch(/^sim_evt_[0-9A-Z]{26}$/);
    // Signature is HMAC over `timestamp.body` with the shared secret.
    const timestamp = Math.floor(NOW.getTime() / 1000);
    const expected = createHmac('sha256', SECRET).update(`${timestamp}.${call.body}`).digest('hex');
    expect(call.headers['x-partner-signature']).toBe(`t=${timestamp},v1=${expected}`);
    expect(call.headers['x-partner-signature']).toBe(signCallback(SECRET, call.body, timestamp));
    await app.close();
  });

  it('duplicate x5 with 2 parallel delivers the same event 5 times, max 2 in flight', async () => {
    const stub = stubFetch({ delayMs: 25 });
    const app = await simulator(stub.fetchFn);
    const { status, body } = await pay(app, {
      reference: 'pr_01ARZ3NDEKTSV4RRFFQ69G5FAV',
      amount: 100_000,
      faults: { duplicate: 5, parallel: 2 },
    });
    expect(status).toBe(200);
    expect(body.deliveries).toHaveLength(5);
    expect(stub.calls).toHaveLength(5);
    expect(stub.maxInFlight()).toBe(2);
    // Same event id and identical body bytes on every retry.
    expect(new Set(stub.calls.map((c) => c.body)).size).toBe(1);
    await app.close();
  });

  it('parallel: true delivers all duplicates concurrently', async () => {
    const stub = stubFetch({ delayMs: 25 });
    const app = await simulator(stub.fetchFn);
    await pay(app, {
      partner_reference: 'pr_01ARZ3NDEKTSV4RRFFQ69G5FAV',
      amount: 100_000,
      faults: { duplicate: 4, parallel: true },
    });
    expect(stub.maxInFlight()).toBe(4);
    await app.close();
  });

  it('forged fault signs with the wrong secret', async () => {
    const stub = stubFetch({ status: 401 });
    const app = await simulator(stub.fetchFn);
    const { status, body } = await pay(app, {
      partner_reference: 'pr_01ARZ3NDEKTSV4RRFFQ69G5FAV',
      amount: 100_000,
      faults: { forged: true },
    });
    // A 401 from the API is a successful simulation, reported per delivery.
    expect(status).toBe(200);
    expect(body.deliveries[0].status).toBe(401);
    const call = stub.calls[0]!;
    const timestamp = Math.floor(NOW.getTime() / 1000);
    expect(call.headers['x-partner-signature']).not.toBe(
      signCallback(SECRET, call.body, timestamp),
    );
    expect(call.headers['x-partner-signature']).toBe(
      signCallback(`${SECRET}-forged`, call.body, timestamp),
    );
    await app.close();
  });

  it('unknown_reference replaces the reference with a fresh pr_ id', async () => {
    const stub = stubFetch();
    const app = await simulator(stub.fetchFn);
    const { body } = await pay(app, {
      amount: 100_000,
      faults: { unknown_reference: true },
    });
    expect(body.partner_reference).toMatch(/^pr_[0-9A-Z]{26}$/);
    const notification = JSON.parse(stub.calls[0]!.body) as Record<string, unknown>;
    expect(notification.partner_reference).toBe(body.partner_reference);
    await app.close();
  });

  it('amount_mismatch adds 100 minor units, or the given delta', async () => {
    const stub = stubFetch();
    const app = await simulator(stub.fetchFn);
    const plus = await pay(app, {
      partner_reference: 'pr_01ARZ3NDEKTSV4RRFFQ69G5FAV',
      amount: 100_000,
      faults: { amount_mismatch: true },
    });
    expect(plus.body.amount).toBe(100_100);
    const minus = await pay(app, {
      partner_reference: 'pr_01ARZ3NDEKTSV4RRFFQ69G5FAV',
      amount: 100_000,
      faults: { amount_mismatch: -50 },
    });
    expect(minus.body.amount).toBe(99_950);
    await app.close();
  });

  it('delay_ms waits before delivering (late callback)', async () => {
    const stub = stubFetch();
    const app = await simulator(stub.fetchFn);
    const started = Date.now();
    await pay(app, {
      partner_reference: 'pr_01ARZ3NDEKTSV4RRFFQ69G5FAV',
      amount: 100_000,
      faults: { delay_ms: 60 },
    });
    expect(Date.now() - started).toBeGreaterThanOrEqual(55);
    expect(stub.calls).toHaveLength(1);
    await app.close();
  });

  it('rejects invalid requests and reports an unreachable API as 502', async () => {
    const stub = stubFetch();
    const app = await simulator(stub.fetchFn);
    expect((await pay(app, { amount: 100_000 })).status).toBe(400);
    expect((await pay(app, { partner_reference: 'pr_x', amount: -1 })).status).toBe(400);
    expect(
      (
        await pay(app, {
          partner_reference: 'pr_x',
          amount: 100,
          faults: { amount_mismatch: -100 },
        })
      ).status,
    ).toBe(400);
    expect(stub.calls).toHaveLength(0);
    await app.close();

    const down = await buildSimulatorApp({
      signingSecret: SECRET,
      callbackUrl: CALLBACK,
      logger: false,
      fetchFn: (async () => {
        throw new Error('connect ECONNREFUSED');
      }) as typeof fetch,
      now: () => NOW,
    });
    const res = await pay(down, {
      partner_reference: 'pr_01ARZ3NDEKTSV4RRFFQ69G5FAV',
      amount: 100_000,
    });
    expect(res.status).toBe(502);
    expect(res.body.deliveries[0]).toMatchObject({ status: 0 });
    await down.close();
  });
});

describe('simulator config', () => {
  it('derives host/port and callback URL, and refuses production', () => {
    const cfg = loadSimulatorConfig({
      SIMULATOR_URL: 'http://localhost:4010',
      API_URL: 'http://localhost:4000/',
    });
    expect(cfg).toMatchObject({ host: 'localhost', port: 4010, callbackUrl: CALLBACK });
    expect(() => loadSimulatorConfig({ NODE_ENV: 'production' })).toThrow(/never run/);
  });

  it('binds 0.0.0.0 on the platform PORT, separate from the public SIMULATOR_URL', () => {
    const cfg = loadSimulatorConfig({
      SIMULATOR_URL: 'https://simulator.example.syncbay.app',
      API_URL: 'https://api.example.syncbay.app',
      PORT: '10001',
    });
    expect(cfg).toMatchObject({ host: '0.0.0.0', port: 10001 });
    const explicit = loadSimulatorConfig({ SIMULATOR_HOST: '127.0.0.1', SIMULATOR_PORT: '4011' });
    expect(explicit).toMatchObject({ host: '127.0.0.1', port: 4011 });
  });
});
