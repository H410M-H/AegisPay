import { NextResponse } from 'next/server';
import { DEMO_SESSION_COOKIE } from '../../../lib/session';
import { demoPassword, demoSessionToken, isValidDemoPassword } from '../../../lib/demo-auth';

/**
 * Demo login: accepts the seeded demo user. Locally any password works
 * (labelled stub); deployed dashboards require DASHBOARD_DEMO_PASSWORD and
 * production without one fails closed -- see lib/demo-auth.ts.
 */
export async function POST(request: Request): Promise<NextResponse> {
  const form = await request.formData().catch(() => null);
  const email = String(form?.get('email') ?? '').trim();
  const password = String(form?.get('password') ?? '');
  if (!email || !isValidDemoPassword(password)) {
    return NextResponse.redirect(new URL('/login?error=1', request.url), 303);
  }
  const response = NextResponse.redirect(new URL('/', request.url), 303);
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
