import { createHash, timingSafeEqual } from 'node:crypto';

/**
 * Access gate for the publicly deployed demo dashboard.
 *
 * The dashboard holds the demo merchant API key server-side and can create
 * and revoke keys, so the Slice 1 "any password" login stub must not be the
 * only thing in front of it once it has a public URL. When
 * DASHBOARD_DEMO_PASSWORD is set, login requires that exact password and the
 * session cookie carries a hash of it (never the password itself). In
 * production with no password configured the dashboard fails closed: nobody
 * can sign in. Local development keeps the labelled any-password stub.
 */

export function demoPassword(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const value = env.DASHBOARD_DEMO_PASSWORD;
  return value && value.length >= 12 ? value : undefined;
}

/** True when signing in is possible at all in this environment. */
export function demoLoginEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return demoPassword(env) !== undefined || env.NODE_ENV !== 'production';
}

/** Cookie value proving the holder entered the configured demo password. */
export function demoSessionToken(password: string): string {
  return createHash('sha256').update(`aegis-demo-session:${password}`).digest('hex');
}

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

/** Whether a submitted password may sign in. Fails closed in production. */
export function isValidDemoPassword(
  submitted: string,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  const expected = demoPassword(env);
  if (expected !== undefined) return safeEqual(submitted, expected);
  // No password configured: local stub only, never in production.
  return env.NODE_ENV !== 'production' && submitted.length > 0;
}

/** Whether a session cookie value is currently valid. */
export function isValidDemoSession(
  cookieValue: string | undefined,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  if (!cookieValue) return false;
  const expected = demoPassword(env);
  if (expected !== undefined) return safeEqual(cookieValue, demoSessionToken(expected));
  return env.NODE_ENV !== 'production' && cookieValue === 'demo';
}
