export default function HomePage() {
  return (
    <section className="card">
      <p className="status-title">AegisPay Checkout</p>
      <p className="status-detail">
        Hosted checkout pages live at <code>/pay/&lt;payment_intent_id&gt;</code> — open the
        checkout_url from a payment intent (or the link in the merchant dashboard) to pay.
      </p>
    </section>
  );
}
