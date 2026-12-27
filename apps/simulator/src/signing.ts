import { createHmac, randomBytes } from 'node:crypto';

/**
 * Callback signing, mirroring the API verifier
 * (apps/api/src/modules/connectors/signature.ts):
 *   x-partner-signature: t=<unix seconds>,v1=<hex HMAC-SHA256>
 *   signed payload: `${timestamp}.${rawBody}` with SIMULATOR_SIGNING_SECRET.
 * The two implementations are deliberately independent (the simulator is
 * a separate partner process); the API acceptance tests drive this app
 * over real HTTP so any drift between them fails loudly.
 */
export function signCallback(secret: string, rawBody: string, timestampSeconds: number): string {
  const signature = createHmac('sha256', secret)
    .update(`${timestampSeconds}.${rawBody}`)
    .digest('hex');
  return `t=${timestampSeconds},v1=${signature}`;
}

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** 26-character ULID, same shape as the API's ids (pr_…, sim_evt_…). */
export function ulid(now: number = Date.now()): string {
  let time = '';
  let t = now;
  for (let i = 0; i < 10; i++) {
    time = CROCKFORD[t % 32] + time;
    t = Math.floor(t / 32);
  }
  const rnd = randomBytes(16);
  let rand = '';
  for (let i = 0; i < 16; i++) rand += CROCKFORD[rnd[i]! % 32];
  return time + rand;
}
