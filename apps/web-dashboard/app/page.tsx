import { formatMoney } from '@aegis/money';
import Link from 'next/link';
import { createPaymentAction } from './actions';
import { DashboardNotConfiguredError, getMerchant, listBalances, listPayments } from '../lib/api';
import { requireDemoSession } from '../lib/session';
import { NotConfiguredNotice, StatusBadge, formatDateTime } from '../components/ui';

export const dynamic = 'force-dynamic';

/**
 * Payments home (step 6): balances straight from the ledger read model,
 * the payments list, and a minimal "new payment" form so the whole flow
 * is clickable without curl. All reads go through the API.
 */
export default async function HomePage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  await requireDemoSession();
  const { error } = await searchParams;

  let data;
  try {
    const [merchant, balances, payments] = await Promise.all([
      getMerchant(),
      listBalances(),
      listPayments(),
    ]);
    data = { merchant, balances, payments };
  } catch (err) {
    if (err instanceof DashboardNotConfiguredError) return <NotConfiguredNotice />;
    throw err;
  }
  const { merchant, balances, payments } = data;

  return (
    <>
      <h1>{merchant.display_name}</h1>
      {error && <div className="notice error-notice">{error}</div>}

      <div className="balance-row" style={{ marginBottom: 20 }}>
        {balances.length === 0 && (
          <div className="balance-card">
            <div className="label">Merchant payable balance</div>
            <div className="value">PKR 0.00</div>
            <div className="muted">No captured payments yet.</div>
          </div>
        )}
        {balances.map((balance) => (
          <div className="balance-card" key={`${balance.account_kind}-${balance.currency}`}>
            <div className="label">{balance.account_kind.replaceAll('_', ' ')} balance</div>
            <div className="value">{formatMoney(balance.amount, balance.currency)}</div>
            <div className="muted">Ledger balance, test mode.</div>
          </div>
        ))}
      </div>

      <section className="card">
        <h2>New payment</h2>
        <form action={createPaymentAction} className="inline-form">
          <label className="field">
            Amount (PKR)
            <input type="text" name="amount" inputMode="decimal" placeholder="5450.00" required />
          </label>
          <label className="field">
            Order reference (optional)
            <input type="text" name="order_reference" placeholder="ORD-10432" />
          </label>
          <button type="submit" className="primary">
            Create payment
          </button>
        </form>
        <p className="muted">
          Creates a test-mode payment intent and opens its detail page, where you can open the
          hosted checkout or simulate the payment.
        </p>
      </section>

      <section className="card">
        <h2>Payments</h2>
        {payments.length === 0 ? (
          <p className="muted">No payments yet. Create one above.</p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Payment</th>
                <th>Amount</th>
                <th>Status</th>
                <th>Order</th>
                <th>Created</th>
              </tr>
            </thead>
            <tbody>
              {payments.map((payment) => (
                <tr key={payment.id}>
                  <td>
                    <Link href={`/payments/${payment.id}`} className="mono">
                      {payment.id}
                    </Link>
                  </td>
                  <td>{formatMoney(payment.amount, payment.currency)}</td>
                  <td>
                    <StatusBadge status={payment.status} />
                  </td>
                  <td>{payment.order_reference ?? '—'}</td>
                  <td>{formatDateTime(payment.created_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </>
  );
}
