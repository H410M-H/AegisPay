import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { OpMode } from '../../lib/db-types.js';

/**
 * API key format: `sk_test_<60 hex>` / `sk_live_<60 hex>` (30 random bytes).
 * The stored lookup prefix is `sk_<mode>_` plus the first 12 hex chars; the
 * rest of the body is the secret. Only HMAC-SHA256(pepper, plaintext) is
 * persisted, so a database leak alone does not yield usable keys.
 */
const KEY_PATTERN = /^sk_(test|live)_([0-9a-f]{60})$/;
const PREFIX_HEX_CHARS = 12;

export interface GeneratedApiKey {
  /** Full secret. Shown to the merchant once; never stored or logged. */
  plaintext: string;
  /** `sk_test_…` lookup/display prefix (safe to store and show). */
  prefix: string;
  mode: OpMode;
}

export function generateApiKey(mode: OpMode): GeneratedApiKey {
  const body = randomBytes(30).toString('hex');
  return {
    plaintext: `sk_${mode}_${body}`,
    prefix: `sk_${mode}_${body.slice(0, PREFIX_HEX_CHARS)}`,
    mode,
  };
}

/** Parse a presented key into its lookup prefix and claimed mode, or null. */
export function parseApiKey(value: string): { prefix: string; mode: OpMode } | null {
  const match = KEY_PATTERN.exec(value);
  if (!match) return null;
  const mode = match[1] as OpMode;
  return { prefix: `sk_${mode}_${match[2]!.slice(0, PREFIX_HEX_CHARS)}`, mode };
}

/** Peppered hash stored in identity.api_keys.secret_hash. */
export function hashApiKey(plaintext: string, pepper: string): string {
  return createHmac('sha256', pepper).update(plaintext).digest('hex');
}

/** Constant-time comparison of a presented key against its stored hash. */
export function verifyApiKey(plaintext: string, pepper: string, storedHashHex: string): boolean {
  const candidate = Buffer.from(hashApiKey(plaintext, pepper), 'hex');
  const stored = Buffer.from(storedHashHex, 'hex');
  if (candidate.length !== stored.length) return false;
  return timingSafeEqual(candidate, stored);
}

/** `*` grants everything; otherwise the exact scope must be present. */
export function hasScope(scopes: readonly string[], required: string): boolean {
  return scopes.includes('*') || scopes.includes(required);
}

/**
 * Every scope the API understands. Key creation rejects anything outside
 * this list so a typo can never mint a silently-useless (or, worse,
 * silently-powerful) key. `*` is the full-access scope the demo seed uses.
 */
export const API_KEY_SCOPES = [
  '*',
  'payments:read',
  'payments:write',
  'ledger:read',
  'webhooks:read',
  'webhooks:write',
  'api_keys:read',
  'api_keys:write',
] as const;

export type ApiKeyScope = (typeof API_KEY_SCOPES)[number];

/** Least-privilege default when key creation does not name scopes. */
export const DEFAULT_API_KEY_SCOPES: readonly string[] = [
  'payments:read',
  'ledger:read',
  'webhooks:read',
];
