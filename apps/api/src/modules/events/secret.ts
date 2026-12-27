import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

/**
 * Webhook endpoint secrets (Slice 1 step 5).
 *
 * Format: `whsec_<48 hex>` (24 random bytes), shown to the merchant exactly
 * once at creation/rotation. Unlike API keys the secret cannot be stored as
 * a hash -- the worker needs it to compute the HMAC signature -- so it is
 * encrypted at rest with AES-256-GCM under DATA_KEY (config.ts already
 * refuses the all-zero development key in production). The AAD binds the
 * ciphertext to one endpoint row, so ciphertexts cannot be swapped between
 * endpoints. Stored form: `v1:<iv b64>:<tag b64>:<ciphertext b64>`.
 */

const SECRET_PATTERN = /^whsec_[0-9a-f]{48}$/;

export interface GeneratedWebhookSecret {
  /** Full secret. Shown once; never stored or logged in plaintext. */
  plaintext: string;
  /** `whsec_` + first 6 hex chars; safe to store and display. */
  prefix: string;
}

export function generateWebhookSecret(): GeneratedWebhookSecret {
  const body = randomBytes(24).toString('hex');
  return { plaintext: `whsec_${body}`, prefix: `whsec_${body.slice(0, 6)}` };
}

export function isWebhookSecret(value: string): boolean {
  return SECRET_PATTERN.test(value);
}

function dataKeyBytes(dataKeyHex: string): Buffer {
  const key = Buffer.from(dataKeyHex, 'hex');
  if (key.length !== 32) throw new Error('DATA_KEY must be 32 bytes hex');
  return key;
}

export function encryptWebhookSecret(
  plaintext: string,
  dataKeyHex: string,
  endpointPublicId: string,
): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', dataKeyBytes(dataKeyHex), iv);
  cipher.setAAD(Buffer.from(endpointPublicId, 'utf8'));
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('base64')}:${tag.toString('base64')}:${ciphertext.toString('base64')}`;
}

/** Throws on wrong key, wrong endpoint, or tampered ciphertext (GCM tag). */
export function decryptWebhookSecret(
  encrypted: string,
  dataKeyHex: string,
  endpointPublicId: string,
): string {
  const parts = encrypted.split(':');
  if (parts.length !== 4 || parts[0] !== 'v1') {
    throw new Error('Unsupported webhook secret ciphertext format');
  }
  const [, ivB64, tagB64, ciphertextB64] = parts as [string, string, string, string];
  const decipher = createDecipheriv(
    'aes-256-gcm',
    dataKeyBytes(dataKeyHex),
    Buffer.from(ivB64, 'base64'),
  );
  decipher.setAAD(Buffer.from(endpointPublicId, 'utf8'));
  decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
  return Buffer.concat([
    decipher.update(Buffer.from(ciphertextB64, 'base64')),
    decipher.final(),
  ]).toString('utf8');
}
