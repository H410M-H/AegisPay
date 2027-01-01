import { NextResponse } from 'next/server';

/**
 * 303 redirect with a relative Location. Building an absolute URL from
 * request.url behind the Syncbay proxy produced http://0.0.0.0:3000
 * (the container bind address), breaking post-login navigation. A
 * relative Location resolves against the public origin in the browser.
 */
export function relativeRedirect(path: string): NextResponse {
  if (!path.startsWith('/') || path.startsWith('//')) {
    throw new Error(`relativeRedirect requires a same-origin path, got: ${path}`);
  }
  return new NextResponse(null, { status: 303, headers: { location: path } });
}
