import { afterAll, describe, expect, it } from 'vitest';
import { testApp, testDb, testDeps } from '../test/harness.js';

const db = testDb();
afterAll(() => db.destroy());

describe('http foundation', () => {
  it('answers health and readiness', async () => {
    const app = await testApp(testDeps(db));
    expect((await app.inject('/healthz')).json()).toEqual({ status: 'ok' });
    expect((await app.inject('/readyz')).json()).toEqual({ status: 'ready' });
  });

  it('returns the standard error envelope with a request id', async () => {
    const app = await testApp(testDeps(db));
    const res = await app.inject('/v1/nothing-here');
    expect(res.statusCode).toBe(404);
    const body = res.json();
    expect(body.error.type).toBe('not_found');
    expect(body.error.code).toBe('route_not_found');
    expect(body.error.request_id).toMatch(/^req_[0-9A-Z]{26}$/);
    expect(res.headers['request-id']).toBe(body.error.request_id);
  });
});
