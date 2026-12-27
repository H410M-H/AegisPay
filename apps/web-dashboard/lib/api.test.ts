import { afterEach, describe, expect, it, vi } from 'vitest';
import { DashboardNotConfiguredError, createPayment, listPayments } from './api';

const originalKey = process.env.AEGISPAY_API_KEY;

afterEach(() => {
  vi.unstubAllGlobals();
  if (originalKey === undefined) delete process.env.AEGISPAY_API_KEY;
  else process.env.AEGISPAY_API_KEY = originalKey;
});

function stubFetch(status: number, body: unknown) {
  const fetchMock = vi.fn(async () => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  }));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

describe('dashboard API client', () => {
  it('sends the server-side key as a bearer token and unwraps lists', async () => {
    process.env.AEGISPAY_API_KEY = 'sk_test_dashboard';
    const fetchMock = stubFetch(200, { object: 'list', data: [{ id: 'pi_1' }] });
    await expect(listPayments(10)).resolves.toEqual([{ id: 'pi_1' }]);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain('/v1/payment_intents?limit=10');
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer sk_test_dashboard');
  });

  it('maps API error envelopes onto ApiError with code and status', async () => {
    process.env.AEGISPAY_API_KEY = 'sk_test_dashboard';
    stubFetch(403, {
      error: { code: 'insufficient_scope', message: 'This API key lacks payments:read.' },
    });
    await expect(listPayments()).rejects.toMatchObject({
      name: 'ApiError',
      status: 403,
      code: 'insufficient_scope',
    });
  });

  it('refuses to call the API without a configured key', async () => {
    delete process.env.AEGISPAY_API_KEY;
    stubFetch(200, { data: [] });
    await expect(listPayments()).rejects.toBeInstanceOf(DashboardNotConfiguredError);
  });

  it('sends amounts as exact decimal strings with an idempotency key', async () => {
    process.env.AEGISPAY_API_KEY = 'sk_test_dashboard';
    const fetchMock = stubFetch(201, { id: 'pi_2' });
    await createPayment({
      amountMinor: 9_007_199_254_740_993_00n,
      currency: 'PKR',
      idempotencyKey: 'dash-1',
    });
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(init.body as string)).toEqual({
      amount: '900719925474099300',
      currency: 'PKR',
    });
    expect((init.headers as Record<string, string>)['idempotency-key']).toBe('dash-1');
  });
});
