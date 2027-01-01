import type { NextResponse } from 'next/server';
import { relativeRedirect } from '../../../lib/relative-redirect';
import { DEMO_SESSION_COOKIE } from '../../../lib/session';

export async function POST(): Promise<NextResponse> {
  const response = relativeRedirect('/login');
  response.cookies.set(DEMO_SESSION_COOKIE, '', { httpOnly: true, path: '/', maxAge: 0 });
  return response;
}
