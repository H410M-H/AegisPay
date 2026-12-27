import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Webhook delivery signatures (Slice 1 step 5, FR-EVT-3).
 *
 * Header:  aegispay-signature: t=<unix seconds>,v1=<hex HMAC-SHA256>
 * Signed:  `${timestamp}.${rawBody}` with the per-endpoint whsec_ secret.
 *
 * Same scheme as the partner callback signatures in
 * modules/connectors/signature.ts, so one verification recipe serves both
 * directions. Receivers must verify over the exact request bytes BEFORE
 * parsing JSON, reject timestamps outside the tolerance window (replay
 * bound), and dedupe by the event id in the body / aegispay-event-id header
 * (delivery is at-least-once). The published receiver helper in receiver.ts
 * implements exactly this.
 */

export const WEBHOOK_SIGNATURE_HEADER = 'aegispay-signature';
export const WEBHOOK_EVENT_ID_HEADER = 'aegispay-event-id';
export const WEBHOOK_DELIVERY_ID_HEADER = 'aegispay-delivery-id';

/** Accepted clock skew / replay window, in seconds (either direction). */
export const WEBHOOK_SIGNATURE_TOLERANCE_SECONDS = 300;

export function signWebhookPayload(
  secret: string,
  rawBody: string,
  timestampSeconds: number,
): string {
  const signature = createHmac('sha256', secret)
    .update(`${timestampSeconds}.${rawBody}`)
    .digest('hex');
  return `t=${timestampSeconds},v1=${signature}`;
}

export type WebhookSignatureFailure =
  'missing' | 'malformed' | 'timestamp_outside_window' | 'mismatch';

export type WebhookSignatureResult =
  { ok: true; timestamp: number } | { ok: false; reason: WebhookSignatureFailure };

export function verifyWebhookSignature(input: {
  header: string | undefined;
  rawBody: string;
  secret: string;
  now: Date;
  toleranceSeconds?: number;
}): WebhookSignatureResult {
  const { header, rawBody, secret, now } = input;
  if (!header) return { ok: false, reason: 'missing' };

  let timestampText: string | undefined;
  let signatureHex: string | undefined;
  for (const part of header.split(',')) {
    const eq = part.indexOf('=');
    if (eq <= 0) return { ok: false, reason: 'malformed' };
    const key = part.slice(0, eq).trim();
    const value = part.slice(eq + 1).trim();
    if (key === 't') timestampText = value;
    else if (key === 'v1') signatureHex = value;
    // Unknown keys ignored so the scheme can grow (v2=...) without breaking v1.
  }
  if (
    timestampText === undefined ||
    signatureHex === undefined ||
    !/^\d{1,12}$/.test(timestampText) ||
    !/^[0-9a-f]{64}$/.test(signatureHex)
  ) {
    return { ok: false, reason: 'malformed' };
  }

  const timestamp = Number(timestampText);
  const tolerance = input.toleranceSeconds ?? WEBHOOK_SIGNATURE_TOLERANCE_SECONDS;
  const nowSeconds = Math.floor(now.getTime() / 1000);
  if (Math.abs(nowSeconds - timestamp) > tolerance) {
    return { ok: false, reason: 'timestamp_outside_window' };
  }

  const expected = createHmac('sha256', secret).update(`${timestampText}.${rawBody}`).digest();
  const presented = Buffer.from(signatureHex, 'hex');
  if (presented.length !== expected.length || !timingSafeEqual(presented, expected)) {
    return { ok: false, reason: 'mismatch' };
  }
  return { ok: true, timestamp };
}
