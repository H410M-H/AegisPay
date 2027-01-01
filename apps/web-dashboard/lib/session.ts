import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { isValidDemoSession } from './demo-auth';

/**
 * Demo login stub (Slice 1 step 6). There is no real user auth yet --
 * Keycloak wiring is Phase 1, and the UI says so in the footer. Signing
 * in as the seeded demo user just sets this cookie; the merchant API key
 * stays server-side (lib/api.ts). Do not mistake this for authentication.
 * Deployed dashboards must set DASHBOARD_DEMO_PASSWORD (see lib/demo-auth.ts):
 * login then requires it, and production without it fails closed.
 */
export const DEMO_SESSION_COOKIE = 'aegis_demo_session';
export const DEMO_USER_EMAIL = 'demo@demo-store.example';

export async function hasDemoSession(): Promise<boolean> {
  const store = await cookies();
  return isValidDemoSession(store.get(DEMO_SESSION_COOKIE)?.value);
}

/** Redirect to /login unless the demo session cookie is present. */
export async function requireDemoSession(): Promise<void> {
  if (!(await hasDemoSession())) redirect('/login');
}
