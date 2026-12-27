'use client';

import { formatMoney } from '@aegis/money';
import { useEffect, useState } from 'react';
import type { CheckoutSession } from '../../../lib/api';
import { formatCountdown, isFinalStatus, secondsUntilExpiry } from '../../../lib/checkout';

/**
 * Live checkout card: polls the session through this app's proxy route
 * (the browser never talks to the API directly) every 2s until a final
 * status, and ticks the expiry countdown every second. Polling, not SSE,
 * per the Slice 1 plan.
 */
export function CheckoutClient({
  initialSession,
  qrSvg,
}: {
  initialSession: CheckoutSession;
  qrSvg: string;
}) {
  const [session, setSession] = useState(initialSession);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const tick = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(tick);
  }, []);

  useEffect(() => {
    if (isFinalStatus(session.status)) return;
    let cancelled = false;
    const poll = async () => {
      try {
        const res = await fetch(`/api/checkout/${encodeURIComponent(session.id)}`, {
          cache: 'no-store',
        });
        if (!res.ok || cancelled) return;
        setSession((await res.json()) as CheckoutSession);
      } catch {
        // Transient network failure: keep polling, the countdown still runs.
      }
    };
    const timer = setInterval(() => void poll(), 2000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [session.id, session.status]);

  const remaining = secondsUntilExpiry(session.expires_at, nowMs);
  const amount = formatMoney(session.amount, session.currency);

  return (
    <section className="card" aria-live="polite">
      {!session.livemode && <div className="test-banner">Test mode — simulated payment</div>}
      <p className="merchant">{session.merchant_name}</p>
      <p className="amount">{amount}</p>
      {session.order_reference && <p className="order-ref">Order {session.order_reference}</p>}

      {session.status === 'succeeded' && (
        <>
          <p className="status-icon success" aria-hidden="true">
            ✓
          </p>
          <p className="status-title success">Payment successful</p>
          <p className="status-detail">
            {amount} paid to {session.merchant_name}. You can close this page.
          </p>
        </>
      )}

      {session.status === 'failed' && (
        <>
          <p className="status-icon failed" aria-hidden="true">
            ✕
          </p>
          <p className="status-title failed">Payment failed</p>
          <p className="status-detail">Please return to {session.merchant_name} and try again.</p>
        </>
      )}

      {session.status === 'expired' && (
        <>
          <p className="status-icon" aria-hidden="true">
            ⏱
          </p>
          <p className="status-title">This payment link has expired</p>
          <p className="status-detail">
            Ask {session.merchant_name} for a new link to pay {amount}.
          </p>
        </>
      )}

      {!isFinalStatus(session.status) && (
        <>
          {/* QR encodes the partner reference the partner/simulator pays against. */}
          <div className="qr" dangerouslySetInnerHTML={{ __html: qrSvg }} />
          <p className="reference">{session.partner_reference}</p>
          <p className="countdown">
            {session.status === 'processing' ? (
              'Confirming your payment…'
            ) : (
              <>
                Scan with your banking app to pay · expires in{' '}
                <strong>{formatCountdown(remaining)}</strong>
              </>
            )}
          </p>
          <p className="poll-note">Waiting for payment — this page updates automatically.</p>
        </>
      )}
    </section>
  );
}
