import { randomBytes } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../lib/clock.js';
import type { OpMode } from '../../lib/db-types.js';
import { IdPrefix, publicId } from '../../lib/ids.js';
import { testApp, testDb, testDeps } from '../../test/harness.js';
import { createApiKey } from './index.js';

/**
 * Slice 1 step 6: dashboard API key management -- create (secret shown
 * once), revoke (effective immediately), scope enforcement, and the
 * no-escalation rule for scoped keys minting new keys.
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
      slug: `keys-${suffix()}`,
      display_name: 'Keys Test Merchant',
    })
    .returningAll()
    .executeTakeFirstOrThrow();
  const makeKey = (scopes: string[] = ['*'], mode: OpMode = 'test') =>
    db.transaction().execute((trx) =>
      createApiKey(trx, {
        merchantId: merchant.id,
        mode,
        pepper: deps.config.API_KEY_PEPPER,
        scopes,
      }),
    );
  const key = await makeKey();
  return { clock, deps, app, merchant, key, makeKey };
}

type Setup = Awaited<ReturnType<typeof setup>>;

async function api(
  s: Setup,
  method: 'GET' | 'POST',
  url: string,
  opts: { apiKey?: string; payload?: Record<string, unknown> } = {},
) {
  const res = await s.app.inject({
    method,
    url,
    headers: { authorization: `Bearer ${opts.apiKey ?? s.key.plaintext}` },
    ...(opts.payload ? { payload: opts.payload } : {}),
  });
  return { status: res.statusCode, body: res.json() as JsonBody };
}

describe('api key create/revoke (dashboard)', () => {
  it('creates a key with the secret shown once; the new key authenticates', async () => {
    const s = await setup();
    const created = await api(s, 'POST', '/v1/api_keys', {
      payload: { label: 'Dashboard key', scopes: ['payments:read', 'ledger:read'] },
    });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({
      object: 'api_key',
      label: 'Dashboard key',
      scopes: ['payments:read', 'ledger:read'],
      livemode: false,
      revoked_at: null,
    });
    expect(created.body.secret).toMatch(/^sk_test_[0-9a-f]{60}$/);
    expect(created.body.prefix).toBe(created.body.secret.slice(0, 20));

    // The minted key works, within its scopes only.
    const balances = await api(s, 'GET', '/v1/balances', { apiKey: created.body.secret });
    expect(balances.status).toBe(200);
    const payments = await api(s, 'GET', '/v1/payment_intents', { apiKey: created.body.secret });
    expect(payments.status).toBe(200);
    const keys = await api(s, 'GET', '/v1/api_keys', { apiKey: created.body.secret });
    expect(keys.status).toBe(403);

    // Reads never re-show the secret.
    const fetched = await api(s, 'GET', `/v1/api_keys/${created.body.id}`);
    expect(fetched.status).toBe(200);
    expect(fetched.body).not.toHaveProperty('secret');
  });

  it('defaults to least-privilege read scopes and rejects unknown scopes', async () => {
    const s = await setup();
    const created = await api(s, 'POST', '/v1/api_keys', { payload: {} });
    expect(created.status).toBe(201);
    expect(created.body.scopes).toEqual(['payments:read', 'ledger:read', 'webhooks:read']);

    const bogus = await api(s, 'POST', '/v1/api_keys', { payload: { scopes: ['admin'] } });
    expect(bogus.status).toBe(400);
  });

  it('revoke is idempotent and the revoked key stops working immediately', async () => {
    const s = await setup();
    const created = await api(s, 'POST', '/v1/api_keys', {
      payload: { scopes: ['payments:read'] },
    });
    const secret = created.body.secret as string;
    expect((await api(s, 'GET', '/v1/payment_intents', { apiKey: secret })).status).toBe(200);

    const revoked = await api(s, 'POST', `/v1/api_keys/${created.body.id}/revoke`);
    expect(revoked.status).toBe(200);
    expect(revoked.body.revoked_at).not.toBeNull();

    // Acceptance (step 6): revoked key stops working immediately.
    const after = await api(s, 'GET', '/v1/payment_intents', { apiKey: secret });
    expect(after.status).toBe(401);

    const again = await api(s, 'POST', `/v1/api_keys/${created.body.id}/revoke`);
    expect(again.status).toBe(200);
    expect(again.body.revoked_at).toBe(revoked.body.revoked_at);

    const missing = await api(s, 'POST', '/v1/api_keys/key_01ARZ3NDEKTSV4RRFFQ69G5FAV/revoke');
    expect(missing.status).toBe(404);
  });

  it('scoped keys cannot escalate; api_keys scopes are enforced', async () => {
    const s = await setup();
    const scoped = await s.makeKey(['api_keys:write', 'payments:read']);
    const escalate = await api(s, 'POST', '/v1/api_keys', {
      apiKey: scoped.plaintext,
      payload: { scopes: ['*'] },
    });
    expect(escalate.status).toBe(403);
    expect(escalate.body.error.code).toBe('scope_escalation');

    const withinScope = await api(s, 'POST', '/v1/api_keys', {
      apiKey: scoped.plaintext,
      payload: { scopes: ['payments:read'] },
    });
    expect(withinScope.status).toBe(201);

    const readOnly = await s.makeKey(['api_keys:read']);
    expect((await api(s, 'GET', '/v1/api_keys', { apiKey: readOnly.plaintext })).status).toBe(200);
    const cannotCreate = await api(s, 'POST', '/v1/api_keys', {
      apiKey: readOnly.plaintext,
      payload: {},
    });
    expect(cannotCreate.status).toBe(403);
    expect(cannotCreate.body.error.code).toBe('insufficient_scope');
  });
});
