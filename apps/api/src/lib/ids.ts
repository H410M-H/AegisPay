import { randomBytes } from 'node:crypto';

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** 26-character ULID: 48-bit millisecond time + 80 bits of randomness, lexicographically sortable. */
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

/** Public object prefixes (02_SRS.md section 7.1). */
export const IdPrefix = {
  paymentIntent: 'pi',
  paymentLink: 'pl',
  refund: 're',
  event: 'evt',
  webhookEndpoint: 'we',
  webhookDelivery: 'whd',
  settlement: 'st',
  invoice: 'inv',
  request: 'req',
  merchant: 'mer',
  apiKey: 'key',
  customer: 'cus',
  breakItem: 'brk',
  kyb: 'kyb',
  case: 'case',
  approval: 'apr',
} as const;
export type IdPrefix = (typeof IdPrefix)[keyof typeof IdPrefix];

export const publicId = (prefix: IdPrefix): string => `${prefix}_${ulid()}`;
