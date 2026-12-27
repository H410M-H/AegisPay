import { NextResponse } from 'next/server';
import { DEMO_SESSION_COOKIE } from '../../../lib/session';

export async function POST(request: Request): Promise<NextResponse> {
  const response = NextResponse.redirect(new URL('/login', request.url), 303);
  response.cookies.set(DEMO_SESSION_COOKIE, '', { httpOnly: true, path: '/', maxAge: 0 });
  return response;
}
