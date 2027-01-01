/** Liveness probe for the hosting platform (Syncbay health check). */
export function GET(): Response {
  return Response.json({ status: 'ok' });
}
