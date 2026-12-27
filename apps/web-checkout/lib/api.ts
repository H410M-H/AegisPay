/**
 * Server-side client for the public checkout read model
 * (GET /v1/checkout/:id). No API key: the pi_ id in the checkout URL is
 * the capability, and the API returns only checkout-safe fields.
 */

export type CheckoutStatus = 'requires_payment' | 'processing' | 'succeeded' | 'failed' | 'expired';

export interface CheckoutSession {
  id: string;
  object: 'checkout_session';
  status: CheckoutStatus;
  /** Minor units; string only beyond the JS safe-integer range. */
  amount: number | string;
  currency: string;
  merchant_name: string;
  order_reference: string | null;
  partner_reference: string;
  methods: string[];
  livemode: boolean;
  expires_at: string;
  created_at: string;
}

export function apiBaseUrl(): string {
  return (process.env.API_URL ?? 'http://localhost:4000').replace(/\/+$/, '');
}

/** Fetch one checkout session, or null when the id is unknown (API 404). */
export async function fetchCheckoutSession(id: string): Promise<CheckoutSession | null> {
  const res = await fetch(`${apiBaseUrl()}/v1/checkout/${encodeURIComponent(id)}`, {
    cache: 'no-store',
    headers: { accept: 'application/json' },
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Checkout lookup failed with HTTP ${res.status}.`);
  return (await res.json()) as CheckoutSession;
}
