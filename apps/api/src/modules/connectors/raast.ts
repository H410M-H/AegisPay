import { createHash } from 'node:crypto';
import { z } from 'zod';
import { verifyPartnerSignature } from './signature.js';

/**
 * Raast sponsor-bank adapter — TEST AUDITING ONLY.
 *
 * There is no public Raast API and SBP does not issue developer keys.
 * Access is via a sponsor bank / licensed PSP (Indirect Participant), or
 * SBP-approved DNSP/PISP participation (docs/raast-application-pack.md).
 * Until a sponsor issues Integration Specifications + credentials, this
 * module is a contract boundary behind the simulator: it defines the
 * request/response/callback shapes we will map to the sponsor's specs,
 * verifies signed callbacks, derives idempotency keys, reconciles
 * sponsor statement lines, and hash-chains an audit log. It performs
 * NO network calls and moves NO money. Live mode is refused unless
 * every approval/credential env var is present (config.ts), and even
 * then no live transport is implemented here — wiring one requires the
 * sponsor's signed specs, not guesswork.
 */

export type RaastMode = 'disabled' | 'test' | 'live';
export type RaastParticipantCategory =
  'indirect_participant' | 'direct_non_settlement' | 'payment_initiation_service_provider';

export interface RaastConfig {
  mode: RaastMode;
  participantCategory?: RaastParticipantCategory;
  sponsorBankName?: string;
  /** Sponsor-issued base URL. Never a guessed SBP endpoint. */
  sponsorBaseUrl?: string;
  clientId?: string;
  clientSecret?: string;
  callbackSigningSecret?: string;
  /** SBP/sponsor approval reference evidencing permission to go live. */
  approvalReference?: string;
  merchantAccountReference?: string;
}

/** Env names only — values come from the secret store, never the repo. */
export const RAAST_ENV_NAMES = [
  'RAAST_MODE',
  'RAAST_PARTICIPANT_CATEGORY',
  'RAAST_SPONSOR_BANK_NAME',
  'RAAST_SPONSOR_BASE_URL',
  'RAAST_CLIENT_ID',
  'RAAST_CLIENT_SECRET',
  'RAAST_CALLBACK_SIGNING_SECRET',
  'RAAST_APPROVAL_REFERENCE',
  'RAAST_MERCHANT_ACCOUNT_REFERENCE',
] as const;

export function assertRaastUsable(cfg: RaastConfig): void {
  if (cfg.mode === 'disabled') throw new Error('Raast adapter is disabled (RAAST_MODE=disabled)');
  if (cfg.mode === 'live') {
    const missing = (
      [
        ['RAAST_PARTICIPANT_CATEGORY', cfg.participantCategory],
        ['RAAST_SPONSOR_BANK_NAME', cfg.sponsorBankName],
        ['RAAST_SPONSOR_BASE_URL', cfg.sponsorBaseUrl],
        ['RAAST_CLIENT_ID', cfg.clientId],
        ['RAAST_CLIENT_SECRET', cfg.clientSecret],
        ['RAAST_CALLBACK_SIGNING_SECRET', cfg.callbackSigningSecret],
        ['RAAST_APPROVAL_REFERENCE', cfg.approvalReference],
      ] as const
    )
      .filter(([, v]) => !v)
      .map(([n]) => n);
    if (missing.length > 0) {
      throw new Error(
        `Raast live mode refused: missing ${missing.join(', ')}. ` +
          'Live money requires sponsor-bank/SBP approval and issued credentials.',
      );
    }
    throw new Error(
      'Raast live transport is not implemented: it must be built against the ' +
        "sponsor bank's signed Integration Specifications, not assumed shapes.",
    );
  }
}

/** Deterministic idempotency key: same intent + operation always replays. */
export function raastIdempotencyKey(input: {
  merchantId: string;
  paymentIntentId: string;
  operation: 'request_to_pay' | 'dynamic_qr' | 'refund' | 'status_inquiry';
}): string {
  const digest = createHash('sha256')
    .update(`${input.merchantId}:${input.paymentIntentId}:${input.operation}`)
    .digest('hex');
  return `aegis_raast_${input.operation}_${digest.slice(0, 40)}`;
}

const AmountMinor = z
  .union([
    z.bigint().positive(),
    z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
    z.string().regex(/^[1-9]\d*$/),
  ])
  .transform((v) => BigInt(v));

export const RaastPaymentRequestSchema = z.strictObject({
  idempotency_key: z.string().min(1).max(255),
  partner_reference: z.string().trim().min(1).max(255),
  amount_minor: AmountMinor,
  currency: z.literal('PKR'),
  payer_alias_type: z.enum(['iban', 'mobile_alias', 'qr', 'request_to_pay']),
  payer_alias: z.string().trim().min(1).max(255),
  description: z.string().max(255).optional(),
  expires_at: z.iso.datetime().optional(),
});
export type RaastPaymentRequest = z.infer<typeof RaastPaymentRequestSchema>;

export const RaastSponsorResponseSchema = z.strictObject({
  sponsor_reference: z.string().min(1).max(255),
  partner_reference: z.string().min(1).max(255),
  status: z.enum(['accepted', 'pending', 'succeeded', 'failed', 'rejected', 'returned']),
  amount_minor: AmountMinor,
  currency: z.literal('PKR'),
  reason_code: z.string().max(64).optional(),
  settled_at: z.iso.datetime().optional(),
});
export type RaastSponsorResponse = z.infer<typeof RaastSponsorResponseSchema>;

export const RaastCallbackSchema = z.strictObject({
  id: z.string().min(1).max(255),
  type: z.enum(['payment.succeeded', 'payment.failed', 'payment.returned']),
  mode: z.enum(['test', 'live']),
  partner_reference: z.string().trim().min(1).max(255),
  sponsor_reference: z.string().min(1).max(255),
  amount_minor: AmountMinor,
  currency: z.literal('PKR'),
  occurred_at: z.iso.datetime(),
});
export type RaastCallback = z.infer<typeof RaastCallbackSchema>;

export interface RaastAdapter {
  createPayment(req: RaastPaymentRequest): Promise<RaastSponsorResponse>;
  inquireStatus(partnerReference: string): Promise<RaastSponsorResponse>;
}

/**
 * Mocked sponsor-bank adapter for contract tests. Records calls, replays
 * the first response for a repeated idempotency key (sponsor behaviour we
 * require in the agreement), and never touches the network.
 */
export class MockSponsorBankAdapter implements RaastAdapter {
  readonly calls: RaastPaymentRequest[] = [];
  readonly #byIdempotencyKey = new Map<string, RaastSponsorResponse>();
  readonly #scripted: RaastSponsorResponse[];

  constructor(scripted: RaastSponsorResponse[] = []) {
    this.#scripted = [...scripted];
  }

  async createPayment(req: RaastPaymentRequest): Promise<RaastSponsorResponse> {
    const parsed = RaastPaymentRequestSchema.parse(req);
    const replay = this.#byIdempotencyKey.get(parsed.idempotency_key);
    if (replay) return replay;
    this.calls.push(parsed);
    const response = RaastSponsorResponseSchema.parse(
      this.#scripted.shift() ?? {
        sponsor_reference: `mock_${parsed.partner_reference}`,
        partner_reference: parsed.partner_reference,
        status: 'succeeded',
        amount_minor: parsed.amount_minor.toString(),
        currency: 'PKR',
      },
    );
    this.#byIdempotencyKey.set(parsed.idempotency_key, response);
    return response;
  }

  async inquireStatus(partnerReference: string): Promise<RaastSponsorResponse> {
    const found = [...this.#byIdempotencyKey.values()].find(
      (r) => r.partner_reference === partnerReference,
    );
    if (!found) throw new Error(`mock sponsor: unknown partner_reference ${partnerReference}`);
    return found;
  }
}

/** Verify + parse a sponsor callback. Test mode only until live is approved. */
export function verifyRaastCallback(input: {
  cfg: RaastConfig;
  rawBody: string;
  signatureHeader: string | undefined;
  now: Date;
}): RaastCallback {
  assertRaastUsable(input.cfg);
  if (!input.cfg.callbackSigningSecret) {
    throw new Error('RAAST_CALLBACK_SIGNING_SECRET is required to verify callbacks');
  }
  const signature = verifyPartnerSignature({
    header: input.signatureHeader,
    rawBody: input.rawBody,
    secret: input.cfg.callbackSigningSecret,
    now: input.now,
  });
  if (!signature.ok) throw new Error(`Raast callback signature failed: ${signature.reason}`);
  const callback = RaastCallbackSchema.parse(JSON.parse(input.rawBody) as unknown);
  if (input.cfg.mode === 'test' && callback.mode !== 'test') {
    throw new Error('Raast test adapter refuses live-mode callbacks');
  }
  return callback;
}

export interface ExpectedPayment {
  partnerReference: string;
  amountMinor: bigint;
  currency: string;
}
export interface SponsorStatementLine {
  sponsorReference: string;
  partnerReference: string;
  amountMinor: bigint;
  currency: string;
  status: 'succeeded' | 'failed' | 'returned';
}
export type ReconciliationOutcome =
  | 'matched'
  | 'missing_from_statement'
  | 'unexpected_statement_line'
  | 'amount_mismatch'
  | 'duplicate_statement_line'
  | 'not_settled';
export interface ReconciliationResult {
  partnerReference: string;
  outcome: ReconciliationOutcome;
  expectedAmountMinor: bigint | null;
  statementAmountMinor: bigint | null;
}

/** Pure reconciliation: every expected payment and statement line is accounted for. */
export function reconcileRaastStatement(
  expected: ExpectedPayment[],
  statement: SponsorStatementLine[],
): ReconciliationResult[] {
  const results: ReconciliationResult[] = [];
  const seen = new Set<string>();
  const byReference = new Map<string, SponsorStatementLine[]>();
  for (const line of statement) {
    const list = byReference.get(line.partnerReference) ?? [];
    list.push(line);
    byReference.set(line.partnerReference, list);
  }
  for (const exp of expected) {
    seen.add(exp.partnerReference);
    const lines = byReference.get(exp.partnerReference) ?? [];
    if (lines.length === 0) {
      results.push({
        partnerReference: exp.partnerReference,
        outcome: 'missing_from_statement',
        expectedAmountMinor: exp.amountMinor,
        statementAmountMinor: null,
      });
    } else if (lines.length > 1) {
      results.push({
        partnerReference: exp.partnerReference,
        outcome: 'duplicate_statement_line',
        expectedAmountMinor: exp.amountMinor,
        statementAmountMinor: lines[0]!.amountMinor,
      });
    } else if (lines[0]!.status !== 'succeeded') {
      results.push({
        partnerReference: exp.partnerReference,
        outcome: 'not_settled',
        expectedAmountMinor: exp.amountMinor,
        statementAmountMinor: lines[0]!.amountMinor,
      });
    } else if (lines[0]!.amountMinor !== exp.amountMinor || lines[0]!.currency !== exp.currency) {
      results.push({
        partnerReference: exp.partnerReference,
        outcome: 'amount_mismatch',
        expectedAmountMinor: exp.amountMinor,
        statementAmountMinor: lines[0]!.amountMinor,
      });
    } else {
      results.push({
        partnerReference: exp.partnerReference,
        outcome: 'matched',
        expectedAmountMinor: exp.amountMinor,
        statementAmountMinor: lines[0]!.amountMinor,
      });
    }
  }
  for (const line of statement) {
    if (!seen.has(line.partnerReference)) {
      results.push({
        partnerReference: line.partnerReference,
        outcome: 'unexpected_statement_line',
        expectedAmountMinor: null,
        statementAmountMinor: line.amountMinor,
      });
    }
  }
  return results;
}

export interface RaastAuditEntry {
  sequence: number;
  recordedAt: string;
  actor: string;
  action: string;
  partnerReference: string | null;
  payloadHash: string;
  previousHash: string;
  entryHash: string;
}

function auditHash(entry: Omit<RaastAuditEntry, 'entryHash'>): string {
  return createHash('sha256')
    .update(
      [
        entry.sequence,
        entry.recordedAt,
        entry.actor,
        entry.action,
        entry.partnerReference ?? '',
        entry.payloadHash,
        entry.previousHash,
      ].join(':'),
    )
    .digest('hex');
}

/** Append-only hash-chained audit log for test auditing; tampering breaks the chain. */
export class RaastAuditLog {
  readonly entries: RaastAuditEntry[] = [];

  append(input: {
    recordedAt: Date;
    actor: string;
    action: string;
    partnerReference?: string;
    payload: unknown;
  }): RaastAuditEntry {
    const previousHash = this.entries.at(-1)?.entryHash ?? '0'.repeat(64);
    const base = {
      sequence: this.entries.length + 1,
      recordedAt: input.recordedAt.toISOString(),
      actor: input.actor,
      action: input.action,
      partnerReference: input.partnerReference ?? null,
      payloadHash: createHash('sha256').update(JSON.stringify(input.payload)).digest('hex'),
      previousHash,
    };
    const entry = { ...base, entryHash: auditHash(base) };
    this.entries.push(entry);
    return entry;
  }

  verify(): boolean {
    let previousHash = '0'.repeat(64);
    for (const [index, entry] of this.entries.entries()) {
      if (entry.sequence !== index + 1 || entry.previousHash !== previousHash) return false;
      const { entryHash, ...base } = entry;
      if (auditHash(base) !== entryHash) return false;
      previousHash = entryHash;
    }
    return true;
  }
}
