import QRCode from 'qrcode';
import { fetchCheckoutSession } from '../../../lib/api';
import { CheckoutClient } from './checkout-client';

export const dynamic = 'force-dynamic';

/**
 * Hosted checkout page /pay/:id (Slice 1 step 6): amount, merchant, QR
 * encoding the partner reference, expiry countdown, live status polling
 * and the success state. The session is read through the API's public
 * checkout endpoint -- this app never touches the database.
 */
export default async function PayPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await fetchCheckoutSession(id);

  if (!session) {
    return (
      <section className="card">
        <p className="status-icon" aria-hidden="true">
          ?
        </p>
        <p className="status-title">Payment link not found</p>
        <p className="status-detail">
          This checkout link is invalid. Please check the link or ask the merchant for a new one.
        </p>
      </section>
    );
  }

  const qrSvg = await QRCode.toString(session.partner_reference, {
    type: 'svg',
    margin: 1,
    errorCorrectionLevel: 'M',
  });

  return <CheckoutClient initialSession={session} qrSvg={qrSvg} />;
}
