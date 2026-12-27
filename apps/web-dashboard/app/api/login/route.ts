import { NextResponse } from 'next/server';
import { DEMO_SESSION_COOKIE } from '../../../lib/session';

/**
 * Demo login stub: accepts the seeded demo user with any password and
 * sets the session cookie. Not authentication -- see lib/session.ts.
 */
export async function POST(request: Request): Promise<NextResponse> {
  const form = await request.formData().catch(() => null);
  const email = String(form?.get('email') ?? '').trim();
  const password = String(form?.get('password') ?? '');
  if (!email || !password) {
    return NextResponse.redirect(new URL('/login', request.url), 303);
  }
  const response = NextResponse.redirect(new URL('/', request.url), 303);
  response.cookies.set(DEMO_SESSION_COOKIE, 'demo', {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    maxAge: 60 * 60 * 8,
  });
  return response;
}
