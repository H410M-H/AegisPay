import type { NextResponse } from 'next/server';
import { demoPassword, demoSessionToken, isValidDemoPassword } from '../../../lib/demo-auth';
import { relativeRedirect } from '../../../lib/relative-redirect';
import { DEMO_SESSION_COOKIE } from '../../../lib/session';

/**
 * Demo login: accepts the seeded demo user. Locally any password works
 * (labelled stub); deployed dashboards require DASHBOARD_DEMO_PASSWORD and
 * production without one fails closed -- see lib/demo-auth.ts.
 */
export async function POST(request: Request): Promise<NextResponse> {
  // Redirects are relative: request.url is the container bind address
  // (http://0.0.0.0:3000) behind the Syncbay proxy.
  const form = await request.formData().catch(() => null);
  const email = String(form?.get('email') ?? '').trim();
  const password = String(form?.get('password') ?? '');
  if (!email || !isValidDemoPassword(password)) {
    return relativeRedirect('/login?error=1');
  }
  const response = relativeRedirect('/');
  const configured = demoPassword();
  response.cookies.set(DEMO_SESSION_COOKIE, configured ? demoSessionToken(configured) : 'demo', {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: 60 * 60 * 8,
  });
  return response;
}
