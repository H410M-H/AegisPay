import { NextResponse } from 'next/server';
import { fetchCheckoutSession } from '../../../../lib/api';

/**
 * Polling proxy: the browser polls this route, the server reads the API.
 * Keeps API_URL server-side and avoids CORS on the API.
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  const { id } = await params;
  const session = await fetchCheckoutSession(id);
  if (!session) {
    return NextResponse.json(
      { error: { code: 'resource_missing', message: 'No such checkout_session.' } },
      { status: 404, headers: { 'cache-control': 'no-store' } },
    );
  }
  return NextResponse.json(session, { headers: { 'cache-control': 'no-store' } });
}
