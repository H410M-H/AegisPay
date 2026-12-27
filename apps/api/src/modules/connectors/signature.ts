import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Partner callback signatures (Slice 1 step 4).
 *
 * Header:  x-partner-signature: t=<unix seconds>,v1=<hex HMAC-SHA256>
 * Signed:  `${timestamp}.${rawBody}` with SIMULATOR_SIGNING_SECRET.
 *
 * Verification runs over the exact request bytes BEFORE any JSON parsing
 * or database access, so a forged callback is a 401 that leaves the
 * database byte-identical. The timestamp window bounds replay of a
 * captured callback; partner-event-id dedupe (service.ts) makes a replay
 * inside the window a no-op anyway. Comparison is constant-time.
 */

/** Accepted clock skew / replay window, in seconds (either direction). */
export const SIGNATURE_TOLERANCE_SECONDS = 300;

export const PARTNER_SIGNATURE_HEADER = 'x-partner-signature';

export type SignatureFailure = 'missing' | 'malformed' | 'timestamp_outside_window' | 'mismatch';

export type SignatureResult =
  { ok: true; timestamp: number } | { ok: false; reason: SignatureFailure };

export function verifyPartnerSignature(input: {
  header: string | undefined;
  rawBody: string;
  secret: string;
  now: Date;
  toleranceSeconds?: number;
}): SignatureResult {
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
    // Unknown keys are ignored so the scheme can grow (v2=...) without
    // breaking verification of the v1 signature we understand.
  }
  if (
    timestampText === undefined ||
    signatureHex === undefined ||
    !/^\d{1,12}$/.test(timestampText) ||
    !/^[0-9a-f]{64}$/.test(signatureHex)
  ) {
    return { ok: false, reason: 'malformed' };
  }

  const timestamp = JSON.parse(timestampText) as number;
  const tolerance = input.toleranceSeconds ?? SIGNATURE_TOLERANCE_SECONDS;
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
