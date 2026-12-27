import { randomBytes } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { signCallback } from '@aegis/simulator';
import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../lib/clock.js';
import type { OpMode } from '../../lib/db-types.js';
import { IdPrefix, publicId } from '../../lib/ids.js';
import { testApp, testDb, testDeps } from '../../test/harness.js';
import { createApiKey } from '../identity/index.js';
import { insertOutboxEvent } from './service.js';
import { createExampleWebhookReceiver, type ReceivedWebhookEvent } from './receiver.js';
import { backoffDelayMs, runWebhookWorkerOnce, webhookEventBody } from './relay.js';
import { decryptWebhookSecret, encryptWebhookSecret, generateWebhookSecret } from './secret.js';
import {
  WEBHOOK_SIGNATURE_HEADER,
  signWebhookPayload,
  verifyWebhookSignature,
} from './signature.js';
import { SsrfBlockedError, isBlockedIp, resolveWebhookHost, validateWebhookUrl } from './ssrf.js';
import { createPinnedTransport } from './transport.js';

/**
 * Slice 1 step 5 acceptance: outbox relay + signed webhooks.
 *   1. kill worker mid-delivery -> redelivery, receiver dedupes by event id
 *   2. bad endpoint -> retries with backoff, then dead-letters (API-visible)
 *   3. signature tamper -> receiver rejects, handler never runs
 * Plus endpoint CRUD + scopes + tenant/mode isolation, SSRF guard (create
 * and delivery/DNS), secret encryption at rest, SKIP LOCKED concurrency,
 * and the full simulator-payment -> webhook path.
 */

const db = testDb();
afterAll(() => db.destroy());

const suffix = () => randomBytes(4).toString('hex');

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- test JSON bodies
type JsonBody = Record<string, any>;
const openApps: FastifyInstance[] = [];
const openServers: Server[] = [];
afterEach(async () => {
  while (openApps.length) await openApps.pop()!.close();
  while (openServers.length) {
    const server = openServers.pop()!;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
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
      slug: `wh-${suffix()}`,
      display_name: 'Webhooks Test Merchant',
      platform_fee_bps: 20,
    })
    .returningAll()
    .executeTakeFirstOrThrow();
  const makeKey = (mode: OpMode = 'test', scopes: string[] = ['*'], merchantId = merchant.id) =>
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
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  url: string,
  opts: { apiKey?: string | null; payload?: Record<string, unknown> } = {},
) {
  const res = await s.app.inject({
    method,
    url,
    headers: {
      ...(opts.apiKey === null
        ? {}
        : { authorization: `Bearer ${opts.apiKey ?? s.key.plaintext}` }),
    },
    ...(opts.payload ? { payload: opts.payload } : {}),
  });
  return { status: res.statusCode, body: res.json() as JsonBody };
}

async function createEndpoint(
  s: Setup,
  url: string,
  opts: { enabledEvents?: string[]; apiKey?: string } = {},
) {
  const res = await api(s, 'POST', '/v1/webhook_endpoints', {
    ...(opts.apiKey ? { apiKey: opts.apiKey } : {}),
    payload: {
      url,
      ...(opts.enabledEvents ? { enabled_events: opts.enabledEvents } : {}),
    },
  });
  expect(res.status).toBe(201);
  return res.body as { id: string; secret: string; secret_prefix: string; status: string };
}

/** Example receiver on an ephemeral loopback port, clock-synced with the API. */
async function startReceiver(s: Setup, secret: string) {
  const handled: ReceivedWebhookEvent[] = [];
  const receiver = createExampleWebhookReceiver({
    secret,
    now: () => s.clock.now(),
    onEvent: (event) => {
      handled.push(event);
    },
  });
  openServers.push(receiver.server);
  const address = await receiver.listen(0);
  return { receiver, handled, url: `${address}/webhooks` };
}

/** Plain HTTP server with a fixed response; counts hits. */
async function startStub(status: number) {
  let hits = 0;
  const server = createServer((_req, res) => {
    hits += 1;
    res.writeHead(status, { 'content-type': 'text/plain' });
    res.end(status >= 400 ? 'boom' : 'ok');
  });
  openServers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  return { url: `http://127.0.0.1:${port}/webhooks`, hits: () => hits };
}

async function insertEvent(
  s: Setup,
  opts: { eventType?: string; merchantId?: string | null; payload?: Record<string, unknown> } = {},
) {
  return db.transaction().execute((trx) =>
    insertOutboxEvent(trx, {
      merchantId: opts.merchantId === undefined ? s.merchant.id : opts.merchantId,
      mode: 'test',
      aggregateType: 'payment_intent',
      aggregateId: publicId(IdPrefix.paymentIntent),
      eventType: opts.eventType ?? 'payment_intent.succeeded',
      payload: opts.payload ?? { amount: 545_000, currency: 'PKR' },
      now: s.clock.now(),
    }),
  );
}

/** Worker pass with deterministic, test-scale retry timing. */
function runWorker(s: Setup, opts: Parameters<typeof runWebhookWorkerOnce>[1] = {}) {
  return runWebhookWorkerOnce(s.deps, {
    modes: ['test'],
    batchSize: 1000,
    baseDelayMs: 1000,
    random: () => 0,
    ...opts,
  });
}

async function deliveryRow(eventPublicId: string) {
  return db
    .selectFrom('events.webhook_deliveries')
    .innerJoin('events.outbox', 'events.outbox.id', 'events.webhook_deliveries.outbox_event_id')
    .selectAll('events.webhook_deliveries')
    .where('events.outbox.public_id', '=', eventPublicId)
    .executeTakeFirst();
}

describe('signing, secrets, backoff, SSRF primitives', () => {
  it('signs timestamp.body and rejects tampering, wrong secret and stale timestamps', () => {
    const secret = generateWebhookSecret().plaintext;
    const now = new Date('2027-02-01T10:00:00Z');
    const body = '{"id":"evt_x","type":"payment_intent.succeeded"}';
    const header = signWebhookPayload(secret, body, Math.floor(now.getTime() / 1000));
    expect(verifyWebhookSignature({ header, rawBody: body, secret, now })).toMatchObject({
      ok: true,
    });
    expect(
      verifyWebhookSignature({ header, rawBody: body.replace('evt_x', 'evt_y'), secret, now }),
    ).toEqual({ ok: false, reason: 'mismatch' });
    expect(
      verifyWebhookSignature({
        header,
        rawBody: body,
        secret: generateWebhookSecret().plaintext,
        now,
      }),
    ).toEqual({ ok: false, reason: 'mismatch' });
    expect(
      verifyWebhookSignature({
        header,
        rawBody: body,
        secret,
        now: new Date(now.getTime() + 301_000),
      }),
    ).toEqual({ ok: false, reason: 'timestamp_outside_window' });
    expect(verifyWebhookSignature({ header: undefined, rawBody: body, secret, now })).toEqual({
      ok: false,
      reason: 'missing',
    });
    expect(verifyWebhookSignature({ header: 'garbage', rawBody: body, secret, now })).toEqual({
      ok: false,
      reason: 'malformed',
    });
  });

  it('encrypts endpoint secrets at rest, bound to the endpoint id', () => {
    const { plaintext, prefix } = generateWebhookSecret();
    expect(plaintext).toMatch(/^whsec_[0-9a-f]{48}$/);
    expect(prefix).toBe(plaintext.slice(0, 12));
    const dataKey = 'ab'.repeat(32);
    const encrypted = encryptWebhookSecret(plaintext, dataKey, 'we_AAAAAAAAAAAAAAAAAAAAAAAAAA');
    expect(encrypted).toMatch(/^v1:/);
    expect(encrypted).not.toContain(plaintext);
    expect(decryptWebhookSecret(encrypted, dataKey, 'we_AAAAAAAAAAAAAAAAAAAAAAAAAA')).toBe(
      plaintext,
    );
    expect(() =>
      decryptWebhookSecret(encrypted, dataKey, 'we_BBBBBBBBBBBBBBBBBBBBBBBBBB'),
    ).toThrow();
    expect(() =>
      decryptWebhookSecret(encrypted, 'cd'.repeat(32), 'we_AAAAAAAAAAAAAAAAAAAAAAAAAA'),
    ).toThrow();
  });

  it('backoff doubles, caps, and jitters within [half, full]', () => {
    const noJitter = { baseDelayMs: 1000, maxDelayMs: 10_000, random: () => 0 };
    expect(backoffDelayMs(1, noJitter)).toBe(500);
    expect(backoffDelayMs(2, noJitter)).toBe(1000);
    expect(backoffDelayMs(3, noJitter)).toBe(2000);
    expect(backoffDelayMs(20, noJitter)).toBe(5000);
    expect(backoffDelayMs(1, { ...noJitter, random: () => 1 })).toBe(1000);
  });

  it('SSRF: live needs public https; test allows loopback http only', () => {
    expect(validateWebhookUrl('https://hooks.example.com/x', 'live').hostname).toBe(
      'hooks.example.com',
    );
    expect(validateWebhookUrl('http://localhost:4020/webhooks', 'test').hostname).toBe('localhost');
    expect(validateWebhookUrl('http://127.0.0.1:4020/webhooks', 'test').hostname).toBe('127.0.0.1');
    const blocked: Array<[string, OpMode]> = [
      ['http://hooks.example.com/x', 'live'],
      ['https://localhost/x', 'live'],
      ['https://127.0.0.1/x', 'live'],
      ['https://10.0.0.5/x', 'live'],
      ['https://192.168.1.10/x', 'test'],
      ['http://192.168.1.10/x', 'test'],
      ['https://169.254.169.254/latest/meta-data', 'live'],
      ['https://[::1]/x', 'live'],
      ['https://[fe80::1]/x', 'live'],
      ['https://metadata.google.internal/x', 'live'],
      ['https://postgres/x', 'live'],
      ['https://user:pass@hooks.example.com/x', 'live'],
      ['https://hooks.example.com/x#frag', 'live'],
      ['ftp://hooks.example.com/x', 'live'],
    ];
    for (const [url, mode] of blocked) {
      expect(() => validateWebhookUrl(url, mode), url).toThrow(SsrfBlockedError);
    }
    for (const ip of ['10.1.2.3', '172.16.0.1', '100.64.0.1', '::ffff:127.0.0.1', 'fd00::1']) {
      expect(isBlockedIp(ip), ip).toBe(true);
    }
    expect(isBlockedIp('8.8.8.8')).toBe(false);
  });

  it('SSRF: DNS answers are re-checked at delivery time', async () => {
    const url = new URL('https://hooks.example.com/webhooks');
    await expect(
      resolveWebhookHost(url, 'live', async () => [{ address: '93.184.216.34' }]),
    ).resolves.toEqual(['93.184.216.34']);
    await expect(
      resolveWebhookHost(url, 'live', async () => [
        { address: '93.184.216.34' },
        { address: '10.0.0.1' },
      ]),
    ).rejects.toThrow(SsrfBlockedError);
    await expect(
      resolveWebhookHost(new URL('http://localhost:4020/'), 'test', async () => [
        { address: '127.0.0.1' },
      ]),
    ).resolves.toEqual(['127.0.0.1']);
  });
});

describe('endpoint CRUD API', () => {
  it('creates, reads, updates, rotates and soft-deletes; secret shown once', async () => {
    const s = await setup();
    const created = await createEndpoint(s, 'http://localhost:4020/webhooks', {
      enabledEvents: ['payment_intent.succeeded'],
    });
    expect(created.secret).toMatch(/^whsec_[0-9a-f]{48}$/);
    expect(created.secret_prefix).toBe(created.secret.slice(0, 12));

    // Stored encrypted, never plaintext.
    const row = await db
      .selectFrom('events.webhook_endpoints')
      .selectAll()
      .where('public_id', '=', created.id)
      .executeTakeFirstOrThrow();
    expect(row.secret_encrypted).toMatch(/^v1:/);
    expect(row.secret_encrypted).not.toContain(created.secret);

    const got = await api(s, 'GET', `/v1/webhook_endpoints/${created.id}`);
    expect(got.status).toBe(200);
    expect(got.body).toMatchObject({
      id: created.id,
      object: 'webhook_endpoint',
      status: 'enabled',
      livemode: false,
      enabled_events: ['payment_intent.succeeded'],
    });
    expect(got.body.secret).toBeUndefined();

    const list = await api(s, 'GET', '/v1/webhook_endpoints');
    expect(list.body.data.map((e: JsonBody) => e.id)).toContain(created.id);

    const patched = await api(s, 'PATCH', `/v1/webhook_endpoints/${created.id}`, {
      payload: { description: 'demo', enabled_events: ['*'], status: 'disabled' },
    });
    expect(patched.status).toBe(200);
    expect(patched.body).toMatchObject({ description: 'demo', status: 'disabled' });

    const rotated = await api(s, 'POST', `/v1/webhook_endpoints/${created.id}/rotate_secret`);
    expect(rotated.status).toBe(200);
    expect(rotated.body.secret).toMatch(/^whsec_/);
    expect(rotated.body.secret).not.toBe(created.secret);

    const deleted = await api(s, 'DELETE', `/v1/webhook_endpoints/${created.id}`);
    expect(deleted.body).toEqual({ id: created.id, object: 'webhook_endpoint', deleted: true });
    expect((await api(s, 'GET', `/v1/webhook_endpoints/${created.id}`)).status).toBe(404);
    const afterDelete = await api(s, 'GET', '/v1/webhook_endpoints');
    expect(afterDelete.body.data.map((e: JsonBody) => e.id)).not.toContain(created.id);
  });

  it('enforces auth, scopes, tenant and mode isolation', async () => {
    const s = await setup();
    const created = await createEndpoint(s, 'https://hooks.example.com/webhooks');

    expect((await api(s, 'GET', '/v1/webhook_endpoints', { apiKey: null })).status).toBe(401);

    const readOnly = await s.makeKey('test', ['webhooks:read']);
    expect(
      (
        await api(s, 'POST', '/v1/webhook_endpoints', {
          apiKey: readOnly.plaintext,
          payload: { url: 'https://hooks.example.com/x' },
        })
      ).status,
    ).toBe(403);
    expect(
      (await api(s, 'GET', `/v1/webhook_endpoints/${created.id}`, { apiKey: readOnly.plaintext }))
        .status,
    ).toBe(200);

    const writeOnly = await s.makeKey('test', ['webhooks:write']);
    expect(
      (await api(s, 'GET', '/v1/webhook_endpoints', { apiKey: writeOnly.plaintext })).status,
    ).toBe(403);

    // Cross-tenant and cross-mode ids are the same 404 as unknown.
    const otherMerchant = await db
      .insertInto('identity.merchants')
      .values({
        public_id: publicId(IdPrefix.merchant),
        slug: `wh-other-${suffix()}`,
        display_name: 'Other Merchant',
      })
      .returningAll()
      .executeTakeFirstOrThrow();
    const otherKey = await s.makeKey('test', ['*'], otherMerchant.id);
    expect(
      (await api(s, 'GET', `/v1/webhook_endpoints/${created.id}`, { apiKey: otherKey.plaintext }))
        .status,
    ).toBe(404);
    const liveKey = await s.makeKey('live');
    expect(
      (await api(s, 'GET', `/v1/webhook_endpoints/${created.id}`, { apiKey: liveKey.plaintext }))
        .status,
    ).toBe(404);
  });

  it('rejects SSRF-prone URLs at create, by mode', async () => {
    const s = await setup();
    const liveKey = await s.makeKey('live');
    for (const [url, apiKey] of [
      ['http://localhost:4020/webhooks', liveKey.plaintext],
      ['https://127.0.0.1/webhooks', liveKey.plaintext],
      ['https://169.254.169.254/', liveKey.plaintext],
      ['http://192.168.1.5/webhooks', s.key.plaintext],
      ['https://10.0.0.1/webhooks', s.key.plaintext],
    ] as const) {
      const res = await api(s, 'POST', '/v1/webhook_endpoints', {
        apiKey,
        payload: { url },
      });
      expect(res.status, url).toBe(400);
      expect(res.body.error.code).toBe('webhook_url_invalid');
    }
    // Live https public and test localhost http are fine.
    await createEndpoint(s, 'https://hooks.example.com/webhooks', {
      apiKey: liveKey.plaintext,
    });
    await createEndpoint(s, 'http://localhost:4020/webhooks');
  });
});

describe('relay + delivery', () => {
  it('fans out to subscribed endpoints only and delivers a signed event', async () => {
    const s = await setup();
    // Need the secret before the receiver URL exists: create with a
    // placeholder loopback URL, then patch to the receiver's real port.
    const created = await createEndpoint(s, 'http://127.0.0.1:4020/webhooks', {
      enabledEvents: ['payment_intent.succeeded'],
    });
    const { handled, url } = await startReceiver(s, created.secret);
    await api(s, 'PATCH', `/v1/webhook_endpoints/${created.id}`, { payload: { url } });

    const unmatched = await insertEvent(s, { eventType: 'payment.suspense_received' });
    const matched = await insertEvent(s);
    const opsEvent = await insertEvent(s, { merchantId: null });

    const stats = await runWorker(s);
    expect(stats.succeeded).toBe(1);
    expect(handled).toHaveLength(1);
    expect(handled[0]).toMatchObject({
      id: matched.public_id,
      type: 'payment_intent.succeeded',
      livemode: false,
      data: { amount: 545_000, currency: 'PKR' },
    });

    expect(await deliveryRow(unmatched.public_id)).toBeUndefined();
    expect(await deliveryRow(opsEvent.public_id)).toBeUndefined();
    const delivery = await deliveryRow(matched.public_id);
    expect(delivery).toMatchObject({ status: 'succeeded', attempts: 1, response_status: 200 });
    expect(delivery!.delivered_at).not.toBeNull();

    const outbox = await db
      .selectFrom('events.outbox')
      .select(['public_id', 'published_at'])
      .where('public_id', 'in', [matched.public_id, unmatched.public_id, opsEvent.public_id])
      .execute();
    expect(outbox.every((row) => row.published_at !== null)).toBe(true);

    // Delivery history is API-visible (dashboard step 6 reads this).
    const deliveries = await api(s, 'GET', `/v1/webhook_endpoints/${created.id}/deliveries`);
    expect(deliveries.status).toBe(200);
    expect(deliveries.body.data[0]).toMatchObject({
      object: 'webhook_delivery',
      event_id: matched.public_id,
      status: 'succeeded',
      attempts: 1,
    });

    // A second pass is a no-op: published events are not re-fanned-out.
    const again = await runWorker(s);
    expect(again.attempted).toBe(0);
    expect(handled).toHaveLength(1);
  });

  it('kill mid-delivery: lease expiry redelivers, receiver dedupes by event id', async () => {
    const s = await setup();
    const created = await createEndpoint(s, 'http://127.0.0.1:4020/webhooks');
    const { handled, url } = await startReceiver(s, created.secret);
    await api(s, 'PATCH', `/v1/webhook_endpoints/${created.id}`, { payload: { url } });
    const event = await insertEvent(s);

    // Fan out (the transport throws, so this pass only creates the
    // delivery row), then reproduce the exact state a worker killed after
    // the receiver processed the event but before the ack landed leaves
    // behind: event handled once, delivery still pending under a lease.
    await runWorker(s, {
      transport: async () => {
        throw new Error('simulated crash before ack');
      },
      maxAttempts: 5,
    });
    const delivery = await deliveryRow(event.public_id);
    expect(delivery).toBeDefined();
    const body = webhookEventBody({
      publicId: event.public_id,
      eventType: 'payment_intent.succeeded',
      mode: 'test',
      createdAt: event.created_at,
      payload: { amount: 545_000, currency: 'PKR' },
    });
    const first = await fetch(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        [WEBHOOK_SIGNATURE_HEADER]: signWebhookPayload(
          created.secret,
          body,
          Math.floor(s.clock.now().getTime() / 1000),
        ),
      },
      body,
    });
    expect(first.status).toBe(200);
    expect(await first.json()).toMatchObject({ duplicate: false });
    expect(handled).toHaveLength(1);

    await db
      .updateTable('events.webhook_deliveries')
      .set({
        status: 'pending',
        attempts: 1,
        next_attempt_at: s.clock.now(),
        claim_token: 'killed-worker-claim',
        claimed_until: new Date(s.clock.now().getTime() + 60_000),
        delivered_at: null,
        response_status: null,
        last_error: null,
      })
      .where('id', '=', delivery!.id)
      .execute();

    // Lease still held: no worker may touch it.
    const duringLease = await runWorker(s);
    expect(duringLease.attempted).toBe(0);
    expect(handled).toHaveLength(1);

    // Lease expires (worker is dead): redelivery with the same event id,
    // receiver dedupes -- handler still ran exactly once.
    s.clock.advance(61_000);
    const afterLease = await runWorker(s);
    expect(afterLease.succeeded).toBe(1);
    expect(handled).toHaveLength(1);
    const final = await deliveryRow(event.public_id);
    expect(final).toMatchObject({ status: 'succeeded', attempts: 2, response_status: 200 });
  });

  it('bad endpoint retries with backoff, then dead-letters', async () => {
    const s = await setup();
    const stub = await startStub(500);
    const created = await createEndpoint(s, stub.url);
    const event = await insertEvent(s);

    const first = await runWorker(s, { maxAttempts: 3 });
    expect(first.failed).toBe(1);
    expect(stub.hits()).toBe(1);
    let delivery = await deliveryRow(event.public_id);
    expect(delivery).toMatchObject({ status: 'pending', attempts: 1, response_status: 500 });
    // base 1000ms, jitter random=0 -> exactly half: next attempt in 500ms.
    expect(delivery!.next_attempt_at.getTime() - s.clock.now().getTime()).toBe(500);
    expect(delivery!.last_error).toContain('500');

    // Not due yet.
    s.clock.advance(499);
    expect((await runWorker(s, { maxAttempts: 3 })).attempted).toBe(0);
    s.clock.advance(1);
    expect((await runWorker(s, { maxAttempts: 3 })).failed).toBe(1);
    delivery = await deliveryRow(event.public_id);
    expect(delivery!.attempts).toBe(2);
    // Backoff doubled: 1000ms at random=0.
    expect(delivery!.next_attempt_at.getTime() - s.clock.now().getTime()).toBe(1000);

    s.clock.advance(1000);
    const third = await runWorker(s, { maxAttempts: 3 });
    expect(third.deadLettered).toBe(1);
    expect(stub.hits()).toBe(3);
    delivery = await deliveryRow(event.public_id);
    expect(delivery).toMatchObject({ status: 'dead_letter', attempts: 3, response_status: 500 });

    // Dead letters are terminal and visible via the API.
    s.clock.advance(86_400_000);
    expect((await runWorker(s, { maxAttempts: 3 })).attempted).toBe(0);
    const deliveries = await api(s, 'GET', `/v1/webhook_endpoints/${created.id}/deliveries`);
    expect(deliveries.body.data[0]).toMatchObject({ status: 'dead_letter', attempts: 3 });
  });

  it('tampered or forged deliveries are rejected by the receiver', async () => {
    const s = await setup();
    const created = await createEndpoint(s, 'http://127.0.0.1:4020/webhooks');
    const { handled, url } = await startReceiver(s, created.secret);
    const body = webhookEventBody({
      publicId: 'evt_01ARZ3NDEKTSV4RRFFQ69G5FAV',
      eventType: 'payment_intent.succeeded',
      mode: 'test',
      createdAt: s.clock.now(),
      payload: { amount: 100 },
    });
    const timestamp = Math.floor(s.clock.now().getTime() / 1000);
    const post = (rawBody: string, header?: string) =>
      fetch(url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(header ? { [WEBHOOK_SIGNATURE_HEADER]: header } : {}),
        },
        body: rawBody,
      });

    // Body tampered after signing.
    const goodHeader = signWebhookPayload(created.secret, body, timestamp);
    const tampered = await post(body.replace('"amount":100', '"amount":999999'), goodHeader);
    expect(tampered.status).toBe(400);
    // Forged with an attacker's secret.
    const forged = await post(
      body,
      signWebhookPayload(generateWebhookSecret().plaintext, body, timestamp),
    );
    expect(forged.status).toBe(400);
    // No signature at all.
    expect((await post(body)).status).toBe(400);
    expect(handled).toHaveLength(0);

    // The genuine delivery still lands.
    expect((await post(body, goodHeader)).status).toBe(200);
    expect(handled).toHaveLength(1);
  });

  it('DNS rebinding to a private address dead-letters without connecting', async () => {
    const s = await setup();
    await createEndpoint(s, 'https://hooks.example.com/webhooks');
    const event = await insertEvent(s);
    const stats = await runWorker(s, {
      transport: createPinnedTransport(async () => [{ address: '10.0.0.1' }]),
    });
    expect(stats.deadLettered).toBe(1);
    const delivery = await deliveryRow(event.public_id);
    expect(delivery).toMatchObject({ status: 'dead_letter', attempts: 1 });
    expect(delivery!.last_error).toContain('non-public');
  });

  it('concurrent workers claim a delivery exactly once (SKIP LOCKED + lease)', async () => {
    const s = await setup();
    await createEndpoint(s, 'https://hooks.example.com/webhooks');
    const event = await insertEvent(s);
    let transportCalls = 0;
    const slowTransport = async () => {
      transportCalls += 1;
      await new Promise((resolve) => setTimeout(resolve, 50));
      return { status: 200, body: 'ok' };
    };
    const [a, b] = await Promise.all([
      runWorker(s, { transport: slowTransport }),
      runWorker(s, { transport: slowTransport }),
    ]);
    expect(transportCalls).toBe(1);
    expect(a.succeeded + b.succeeded).toBe(1);
    expect((await deliveryRow(event.public_id))!.status).toBe('succeeded');
  });

  it('simulator payment end to end: intent -> callback -> outbox -> webhook', async () => {
    const s = await setup();
    const created = await createEndpoint(s, 'http://127.0.0.1:4020/webhooks');
    const { handled, url } = await startReceiver(s, created.secret);
    await api(s, 'PATCH', `/v1/webhook_endpoints/${created.id}`, { payload: { url } });

    const intentRes = await s.app.inject({
      method: 'POST',
      url: '/v1/payment_intents',
      headers: {
        authorization: `Bearer ${s.key.plaintext}`,
        'idempotency-key': `wh-e2e-${suffix()}`,
      },
      payload: { amount: 545_000, currency: 'PKR' },
    });
    expect(intentRes.statusCode).toBe(201);
    const intent = intentRes.json() as { id: string; partner_reference: string };

    const rawBody = JSON.stringify({
      id: `sim_evt_${suffix()}${suffix()}`,
      type: 'payment.succeeded',
      mode: 'test',
      partner_reference: intent.partner_reference,
      amount: 545_000,
      currency: 'PKR',
    });
    const callback = await s.app.inject({
      method: 'POST',
      url: '/v1/connectors/simulator/notifications',
      headers: {
        'content-type': 'application/json',
        'x-partner-signature': signCallback(
          s.deps.config.SIMULATOR_SIGNING_SECRET,
          rawBody,
          Math.floor(s.clock.now().getTime() / 1000),
        ),
      },
      payload: rawBody,
    });
    expect(callback.statusCode).toBe(200);

    const stats = await runWorker(s);
    expect(stats.succeeded).toBe(1);
    expect(handled).toHaveLength(1);
    expect(handled[0]).toMatchObject({
      type: 'payment_intent.succeeded',
      data: { payment_intent_id: intent.id, amount: 545_000, currency: 'PKR' },
    });
  });
});
