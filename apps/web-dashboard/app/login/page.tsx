import { DEMO_USER_EMAIL } from '../../lib/session';

/**
 * Demo login stub (Slice 1 step 6): the seeded demo user, any password.
 * Real authentication (Keycloak) is Phase 1 -- labelled in the UI so
 * nobody mistakes this for a security boundary.
 */
export default function LoginPage() {
  return (
    <section className="card login-card">
      <h1>Sign in</h1>
      <p className="muted">
        Demo login for the seeded demo merchant. Real authentication (Keycloak) arrives in Phase 1;
        deployed dashboards require the operator-set demo password.
      </p>
      <form method="post" action="/api/login">
        <label className="field">
          Email
          <input type="email" name="email" defaultValue={DEMO_USER_EMAIL} required />
        </label>
        <label className="field">
          Password
          <input type="password" name="password" placeholder="Demo password" required />
        </label>
        <button type="submit" className="primary">
          Sign in as demo merchant
        </button>
      </form>
    </section>
  );
}
