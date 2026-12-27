/**
 * Server-side API client for the merchant dashboard (Slice 1 step 6).
 *
 * Read models come from the API only -- never direct DB. The demo merchant
 * API key lives in the server environment (AEGISPAY_API_KEY, a test-mode
 * sk_test_ key from `pnpm db:seed`) and is never sent to the browser;
 * pages and server actions call this module on the server.
 */

export interface Merchant {
  id: string;
  display_name: string;
  slug: string;
  platform_fee_bps: number;
  livemode: boolean;
}

export type PaymentStatus = 'requires_payment' | 'processing' | 'succeeded' | 'failed' | 'expired';

export interface PaymentIntent {
  id: string;
  status: PaymentStatus;
  amount: number | string;
  currency: string;
  order_reference: string | null;
  partner_reference: string;
  checkout_url: string;
  livemode: boolean;
  expires_at: string;
  created_at: string;
}

export interface Balance {
  account_kind: string;
  currency: string;
  amount: number | string;
  livemode: boolean;
}

export interface LedgerPosting {
  id: string;
  account_id: string;
  account_kind: string | null;
  /** Signed minor units: debit positive, credit negative. */
  amount: number | string;
  currency: string;
  created_at: string;
}

export interface LedgerEntry {
  id: string;
  template: string;
  reference: string | null;
  created_at: string;
  postings: LedgerPosting[];
}

export interface WebhookDelivery {
  id: string;
  endpoint_id: string;
  event_id: string;
  event_type: string;
  status: 'pending' | 'succeeded' | 'dead_letter';
  attempts: number;
  response_status: number | null;
  last_error: string | null;
  delivered_at: string | null;
  created_at: string;
}

export interface ApiKey {
  id: string;
  prefix: string;
  livemode: boolean;
  scopes: string[];
  label: string | null;
  last_used_at: string | null;
  revoked_at: string | null;
  created_at: string;
  /** Present only in the create response, shown once. */
  secret?: string;
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

/** Thrown when the dashboard has no demo API key configured yet. */
export class DashboardNotConfiguredError extends Error {
  constructor() {
    super('AEGISPAY_API_KEY is not set for the dashboard server.');
    this.name = 'DashboardNotConfiguredError';
  }
}

export function apiBaseUrl(): string {
  return (process.env.API_URL ?? 'http://localhost:4000').replace(/\/+$/, '');
}

export function simulatorBaseUrl(): string {
  return (process.env.SIMULATOR_URL ?? 'http://localhost:4010').replace(/\/+$/, '');
}

function apiKey(): string {
  const key = process.env.AEGISPAY_API_KEY;
  if (!key) throw new DashboardNotConfiguredError();
  return key;
}

async function apiFetch<T>(
  path: string,
  init: { method?: string; body?: unknown; headers?: Record<string, string> } = {},
): Promise<T> {
  const res = await fetch(`${apiBaseUrl()}${path}`, {
    method: init.method ?? 'GET',
    cache: 'no-store',
    headers: {
      accept: 'application/json',
      authorization: `Bearer ${apiKey()}`,
      ...(init.body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...init.headers,
    },
    ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
  });
  const data = (await res.json().catch(() => null)) as
    { error?: { code?: string; message?: string } } | T | null;
  if (!res.ok) {
    const error = (data as { error?: { code?: string; message?: string } } | null)?.error;
    throw new ApiError(
      res.status,
      error?.code ?? 'api_error',
      error?.message ?? `API request failed with HTTP ${res.status}.`,
    );
  }
  return data as T;
}

export const getMerchant = () => apiFetch<Merchant>('/v1/merchant');

export async function listPayments(limit = 50): Promise<PaymentIntent[]> {
  const res = await apiFetch<{ data: PaymentIntent[] }>(`/v1/payment_intents?limit=${limit}`);
  return res.data;
}

export const getPayment = (id: string) =>
  apiFetch<PaymentIntent>(`/v1/payment_intents/${encodeURIComponent(id)}`);

export async function createPayment(input: {
  amountMinor: bigint;
  currency: string;
  orderReference?: string;
  idempotencyKey: string;
}): Promise<PaymentIntent> {
  return apiFetch<PaymentIntent>('/v1/payment_intents', {
    method: 'POST',
    headers: { 'idempotency-key': input.idempotencyKey },
    body: {
      // Decimal string: exact for any bigint, accepted by the API schema.
      amount: input.amountMinor.toString(),
      currency: input.currency,
      ...(input.orderReference ? { order_reference: input.orderReference } : {}),
    },
  });
}

export async function listBalances(): Promise<Balance[]> {
  const res = await apiFetch<{ data: Balance[] }>('/v1/balances');
  return res.data;
}

export async function listLedgerEntries(paymentIntentId: string): Promise<LedgerEntry[]> {
  const res = await apiFetch<{ data: LedgerEntry[] }>(
    `/v1/payment_intents/${encodeURIComponent(paymentIntentId)}/ledger_postings`,
  );
  return res.data;
}

export async function listWebhookDeliveries(paymentIntentId: string): Promise<WebhookDelivery[]> {
  const res = await apiFetch<{ data: WebhookDelivery[] }>(
    `/v1/payment_intents/${encodeURIComponent(paymentIntentId)}/webhook_deliveries`,
  );
  return res.data;
}

export async function listApiKeys(): Promise<ApiKey[]> {
  const res = await apiFetch<{ data: ApiKey[] }>('/v1/api_keys');
  return res.data;
}

export const createApiKey = (input: { label?: string; scopes: string[] }) =>
  apiFetch<ApiKey>('/v1/api_keys', { method: 'POST', body: input });

export const revokeApiKey = (id: string) =>
  apiFetch<ApiKey>(`/v1/api_keys/${encodeURIComponent(id)}/revoke`, { method: 'POST' });

/**
 * "Simulate payment" (step 6): ask the simulator -- the stand-in partner --
 * to pay this intent. It delivers the signed callback to the API exactly
 * like a real partner notification; the dashboard then re-reads state.
 */
export async function simulatePayment(intent: PaymentIntent): Promise<void> {
  const res = await fetch(`${simulatorBaseUrl()}/pay`, {
    method: 'POST',
    cache: 'no-store',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      partner_reference: intent.partner_reference,
      amount: intent.amount,
      currency: intent.currency,
      mode: intent.livemode ? 'live' : 'test',
    }),
  });
  if (!res.ok) {
    throw new Error(
      `Simulator returned HTTP ${res.status}. Is it running on ${simulatorBaseUrl()}?`,
    );
  }
}
