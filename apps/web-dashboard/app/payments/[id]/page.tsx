import { formatMoney } from '@aegis/money';
import Link from 'next/link';
import { simulatePaymentAction } from '../../actions';
import {
  ApiError,
  DashboardNotConfiguredError,
  getPayment,
  listLedgerEntries,
  listWebhookDeliveries,
} from '../../../lib/api';
import { requireDemoSession } from '../../../lib/session';
import { NotConfiguredNotice, StatusBadge, formatDateTime } from '../../../components/ui';

export const dynamic = 'force-dynamic';

/**
 * Payment detail (step 6): status, hosted-checkout link, "simulate
 * payment" button (calls the simulator, which delivers the signed
 * partner callback), the ledger postings behind the payment, and its
 * webhook delivery attempts. Everything is read through the API.
 */
export default async function PaymentDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string; simulated?: string }>;
}) {
  await requireDemoSession();
  const { id } = await params;
  const { error, simulated } = await searchParams;

  let data;
  try {
    const payment = await getPayment(id);
    const [entries, deliveries] = await Promise.all([
      listLedgerEntries(id),
      listWebhookDeliveries(id),
    ]);
    data = { payment, entries, deliveries };
  } catch (err) {
    if (err instanceof DashboardNotConfiguredError) return <NotConfiguredNotice />;
    if (err instanceof ApiError && err.status === 404) {
      return (
        <section className="card">
          <h2>Payment not found</h2>
          <p className="muted">
            No payment <span className="mono">{id}</span> for this merchant in test mode.{' '}
            <Link href="/">Back to payments</Link>
          </p>
        </section>
      );
    }
    throw err;
  }
  const { payment, entries, deliveries } = data;
  const payable = payment.status === 'requires_payment' || payment.status === 'processing';

  return (
    <>
      <p>
        <Link href="/">← Payments</Link>
      </p>
      <h1>
        {formatMoney(payment.amount, payment.currency)} <StatusBadge status={payment.status} />
      </h1>
      {error && <div className="notice error-notice">{error}</div>}
      {simulated && (
        <div className="notice">
          Simulator delivered the signed payment callback. Status, ledger postings and webhook
          attempts below are re-read from the API.
        </div>
      )}

      <section className="card">
        <div className="detail-grid">
          <div>
            <div className="label">Payment intent</div>
            <div className="value mono">{payment.id}</div>
          </div>
          <div>
            <div className="label">Partner reference</div>
            <div className="value mono">{payment.partner_reference}</div>
          </div>
          <div>
            <div className="label">Order reference</div>
            <div className="value">{payment.order_reference ?? '—'}</div>
          </div>
          <div>
            <div className="label">Created</div>
            <div className="value">{formatDateTime(payment.created_at)}</div>
          </div>
          <div>
            <div className="label">Expires</div>
            <div className="value">{formatDateTime(payment.expires_at)}</div>
          </div>
          <div>
            <div className="label">Mode</div>
            <div className="value">{payment.livemode ? 'Live' : 'Test'}</div>
          </div>
        </div>

        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
          <a href={payment.checkout_url} target="_blank" rel="noreferrer">
            <button type="button" className="secondary">
              Open hosted checkout
            </button>
          </a>
          {payable && (
            <form action={simulatePaymentAction.bind(null, payment.id)}>
              <button type="submit" className="primary">
                Simulate payment
              </button>
            </form>
          )}
        </div>
        {payable && (
          <p className="muted">
            “Simulate payment” asks the simulator (the stand-in partner) to pay this intent; it
            delivers the signed callback to the API, which posts the ledger entry and queues the
            webhook.
          </p>
        )}
      </section>

      <section className="card">
        <h2>Ledger postings</h2>
        {entries.length === 0 ? (
          <p className="muted">No ledger entry yet — postings appear once the payment succeeds.</p>
        ) : (
          entries.map((entry) => (
            <div key={entry.id}>
              <p className="muted">
                <span className="mono">{entry.template}</span> · reference{' '}
                <span className="mono">{entry.reference ?? '—'}</span> ·{' '}
                {formatDateTime(entry.created_at)}
              </p>
              <table>
                <thead>
                  <tr>
                    <th>Account</th>
                    <th>Debit / (credit)</th>
                    <th>Currency</th>
                  </tr>
                </thead>
                <tbody>
                  {entry.postings.map((posting) => (
                    <tr key={posting.id}>
                      <td>{(posting.account_kind ?? 'platform').replaceAll('_', ' ')}</td>
                      <td>{formatMoney(posting.amount, posting.currency)}</td>
                      <td>{posting.currency}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))
        )}
      </section>

      <section className="card">
        <h2>Webhook attempts</h2>
        {deliveries.length === 0 ? (
          <p className="muted">
            No webhook deliveries for this payment. Deliveries appear after success if a webhook
            endpoint is registered (via the API) and the worker is running.
          </p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Event</th>
                <th>Endpoint</th>
                <th>Status</th>
                <th>Attempts</th>
                <th>Response</th>
                <th>Delivered</th>
              </tr>
            </thead>
            <tbody>
              {deliveries.map((delivery) => (
                <tr key={delivery.id}>
                  <td className="mono">{delivery.event_type}</td>
                  <td className="mono">{delivery.endpoint_id}</td>
                  <td>
                    <StatusBadge status={delivery.status} />
                  </td>
                  <td>{delivery.attempts}</td>
                  <td>
                    {delivery.response_status ?? '—'}
                    {delivery.last_error && <div className="muted">{delivery.last_error}</div>}
                  </td>
                  <td>{formatDateTime(delivery.delivered_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </>
  );
}
