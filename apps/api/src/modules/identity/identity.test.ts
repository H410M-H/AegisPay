import { randomBytes } from 'node:crypto';
import { withTx } from '@aegis/db';
import { afterAll, describe, expect, it } from 'vitest';
import type { OpMode } from '../../lib/db-types.js';
import { IdPrefix, publicId } from '../../lib/ids.js';
import { testApp, testDb, testDeps } from '../../test/harness.js';
import { generateApiKey, hashApiKey, hasScope, parseApiKey, verifyApiKey } from './keys.js';
import { createApiKey, seedDemoMerchant, type CreatedApiKey } from './service.js';

const db = testDb();
const deps = testDeps(db);
afterAll(() => db.destroy());

const suffix = () => randomBytes(4).toString('hex');

async function makeMerchant(displayName = 'Test Merchant') {
  return db
    .insertInto('identity.merchants')
    .values({
      public_id: publicId(IdPrefix.merchant),
      slug: `test-${suffix()}`,
      display_name: displayName,
    })
    .returningAll()
    .executeTakeFirstOrThrow();
}

async function makeKey(merchantId: string, mode: OpMode = 'test'): Promise<CreatedApiKey> {
  return db
    .transaction()
    .execute((trx) => createApiKey(trx, { merchantId, mode, pepper: deps.config.API_KEY_PEPPER }));
}

const bearer = (key: string) => ({ authorization: `Bearer ${key}` });

describe('api key primitives', () => {
  it('generates sk_test_ keys with a lookup prefix and verifies by peppered hash', () => {
    const key = generateApiKey('test');
    expect(key.plaintext).toMatch(/^sk_test_[0-9a-f]{60}$/);
    expect(key.prefix).toMatch(/^sk_test_[0-9a-f]{12}$/);
    expect(key.plaintext.startsWith(key.prefix)).toBe(true);
    expect(parseApiKey(key.plaintext)).toEqual({ prefix: key.prefix, mode: 'test' });

    const hash = hashApiKey(key.plaintext, 'pepper-one');
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(verifyApiKey(key.plaintext, 'pepper-one', hash)).toBe(true);
    expect(verifyApiKey(key.plaintext, 'pepper-two', hash)).toBe(false);
    expect(verifyApiKey(generateApiKey('test').plaintext, 'pepper-one', hash)).toBe(false);
  });

  it('rejects malformed keys and honours scopes', () => {
    expect(parseApiKey('sk_test_demo')).toBeNull();
    expect(parseApiKey('not-a-key')).toBeNull();
    expect(parseApiKey(`pk_test_${'a'.repeat(60)}`)).toBeNull();
    expect(hasScope(['*'], 'payments:write')).toBe(true);
    expect(hasScope(['payments:read'], 'payments:write')).toBe(false);
  });
});

describe('identity auth (Slice 1 step 1 acceptance)', () => {
  it('unauthenticated requests get the 401 error envelope', async () => {
    const app = await testApp(deps);
    for (const headers of [{}, bearer('sk_test_demo'), bearer('garbage')]) {
      const res = await app.inject({ url: '/v1/merchant', headers });
      expect(res.statusCode).toBe(401);
      const body = res.json();
      expect(body.error.type).toBe('authentication_error');
      expect(body.error.code).toBe('invalid_api_key');
      expect(body.error.request_id).toMatch(/^req_[0-9A-Z]{26}$/);
    }
  });

  it('a valid test key resolves its merchant in test mode; a wrong secret is 401', async () => {
    const merchant = await makeMerchant('Acme Test Store');
    const key = await makeKey(merchant.id);
    const app = await testApp(deps);

    const res = await app.inject({ url: '/v1/merchant', headers: bearer(key.plaintext) });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      id: merchant.public_id,
      object: 'merchant',
      display_name: 'Acme Test Store',
      livemode: false,
    });

    // Same prefix, different secret body: lookup hits, hash compare fails.
    const forged = key.prefix + '0'.repeat(48);
    const forgedRes = await app.inject({ url: '/v1/merchant', headers: bearer(forged) });
    expect(forgedRes.statusCode).toBe(401);
  });

  it('cross-tenant reads return 404, never 403 or data', async () => {
    const a = await makeMerchant('Tenant A');
    const b = await makeMerchant('Tenant B');
    const keyA = await makeKey(a.id);
    const keyB = await makeKey(b.id);
    const app = await testApp(deps);

    const res = await app.inject({
      url: `/v1/api_keys/${keyB.id}`,
      headers: bearer(keyA.plaintext),
    });
    expect(res.statusCode).toBe(404);
    expect(res.json().error.type).toBe('not_found');
    expect(res.json().error.code).toBe('resource_missing');

    const list = await app.inject({ url: '/v1/api_keys', headers: bearer(keyA.plaintext) });
    expect(list.statusCode).toBe(200);
    const ids = (list.json().data as Array<{ id: string }>).map((k) => k.id);
    expect(ids).toContain(keyA.id);
    expect(ids).not.toContain(keyB.id);
    // The secret hash is never exposed.
    expect(list.body).not.toContain('secret_hash');
  });

  it('a test key cannot read live-mode rows of its own merchant', async () => {
    const merchant = await makeMerchant('Mode Isolation');
    const testKey = await makeKey(merchant.id, 'test');
    const liveKey = await makeKey(merchant.id, 'live');
    const app = await testApp(deps);

    const res = await app.inject({
      url: `/v1/api_keys/${liveKey.id}`,
      headers: bearer(testKey.plaintext),
    });
    expect(res.statusCode).toBe(404);

    const list = await app.inject({ url: '/v1/api_keys', headers: bearer(testKey.plaintext) });
    const ids = (list.json().data as Array<{ id: string }>).map((k) => k.id);
    expect(ids).toEqual([testKey.id]);

    // The live key itself resolves in live mode.
    const live = await app.inject({ url: '/v1/merchant', headers: bearer(liveKey.plaintext) });
    expect(live.statusCode).toBe(200);
    expect(live.json().livemode).toBe(true);
  });

  it('a revoked key gets 401', async () => {
    const merchant = await makeMerchant('Revocation');
    const key = await makeKey(merchant.id);
    const app = await testApp(deps);
    expect(
      (await app.inject({ url: '/v1/merchant', headers: bearer(key.plaintext) })).statusCode,
    ).toBe(200);

    await db
      .updateTable('identity.api_keys')
      .set({ revoked_at: new Date() })
      .where('public_id', '=', key.id)
      .execute();

    const res = await app.inject({ url: '/v1/merchant', headers: bearer(key.plaintext) });
    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe('invalid_api_key');
  });

  it('RLS hides rows without a tenant context and blocks cross-tenant inserts', async () => {
    const a = await makeMerchant('RLS A');
    const b = await makeMerchant('RLS B');
    await makeKey(a.id);

    const noContext = await withTx(db, (trx) =>
      trx.selectFrom('identity.api_keys').select('public_id').execute(),
    );
    expect(noContext).toEqual([]);

    await expect(
      withTx(
        db,
        (trx) =>
          createApiKey(trx, {
            merchantId: b.id,
            mode: 'test',
            pepper: deps.config.API_KEY_PEPPER,
          }),
        { tenant: { merchantId: a.id, mode: 'test' } },
      ),
    ).rejects.toThrow();
  });

  it('seed twice yields the same merchant and one active key; --rotate replaces it', async () => {
    const first = await seedDemoMerchant(db, deps.config.API_KEY_PEPPER);
    expect(first.apiKeyPlaintext).toMatch(/^sk_test_[0-9a-f]{60}$/);

    const second = await seedDemoMerchant(db, deps.config.API_KEY_PEPPER);
    expect(second.merchantPublicId).toBe(first.merchantPublicId);
    expect(second.apiKeyPlaintext).toBeNull();

    const activeCount = async () => {
      const rows = await db
        .selectFrom('identity.api_keys')
        .innerJoin('identity.merchants', 'identity.merchants.id', 'identity.api_keys.merchant_id')
        .select('identity.api_keys.public_id')
        .where('identity.merchants.slug', '=', first.slug)
        .where('identity.api_keys.mode', '=', 'test')
        .where('identity.api_keys.revoked_at', 'is', null)
        .execute();
      return rows.length;
    };
    expect(await activeCount()).toBe(1);

    const app = await testApp(deps);
    const ok = await app.inject({
      url: '/v1/merchant',
      headers: bearer(first.apiKeyPlaintext!),
    });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().id).toBe(first.merchantPublicId);

    const rotated = await seedDemoMerchant(db, deps.config.API_KEY_PEPPER, { rotate: true });
    expect(rotated.rotated).toBe(true);
    expect(rotated.apiKeyPlaintext).toMatch(/^sk_test_[0-9a-f]{60}$/);
    expect(rotated.apiKeyPlaintext).not.toBe(first.apiKeyPlaintext);
    expect(await activeCount()).toBe(1);

    const oldKey = await app.inject({
      url: '/v1/merchant',
      headers: bearer(first.apiKeyPlaintext!),
    });
    expect(oldKey.statusCode).toBe(401);
    const newKey = await app.inject({
      url: '/v1/merchant',
      headers: bearer(rotated.apiKeyPlaintext!),
    });
    expect(newKey.statusCode).toBe(200);
  });

  it('bootstrap seed replaces a mismatched active key and is idempotent when matching', async () => {
    const first = await seedDemoMerchant(db, deps.config.API_KEY_PEPPER);
    const bootstrapKey = `sk_test_${'b'.repeat(60)}`;
    const bootstrapped = await seedDemoMerchant(db, deps.config.API_KEY_PEPPER, { bootstrapKey });
    expect(bootstrapped.merchantPublicId).toBe(first.merchantPublicId);
    expect(bootstrapped.rotated).toBe(true);
    expect(bootstrapped.apiKeyPlaintext).toBeNull();

    const app = await testApp(deps);
    const ok = await app.inject({ url: '/v1/merchant', headers: bearer(bootstrapKey) });
    expect(ok.statusCode).toBe(200);

    const again = await seedDemoMerchant(db, deps.config.API_KEY_PEPPER, { bootstrapKey });
    expect(again.rotated).toBe(false);
  });
});
