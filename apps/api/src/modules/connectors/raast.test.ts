import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  MockSponsorBankAdapter,
  RaastAuditLog,
  assertRaastUsable,
  raastIdempotencyKey,
  reconcileRaastStatement,
  verifyRaastCallback,
  type RaastConfig,
} from './raast.js';

const testCfg: RaastConfig = {
  mode: 'test',
  participantCategory: 'indirect_participant',
  callbackSigningSecret: 'test-callback-secret-value',
};
const now = new Date('2027-01-02T00:00:00.000Z');

function signed(body: unknown, secret = testCfg.callbackSigningSecret!) {
  const rawBody = JSON.stringify(body);
  const t = Math.floor(now.getTime() / 1000);
  const v1 = createHmac('sha256', secret).update(`${t}.${rawBody}`).digest('hex');
  return { rawBody, header: `t=${t},v1=${v1}` };
}

describe('Raast mode guards', () => {
  it('refuses disabled and incompletely approved live mode', () => {
    expect(() => assertRaastUsable({ mode: 'disabled' })).toThrow(/disabled/);
    expect(() => assertRaastUsable({ mode: 'live' })).toThrow(/RAAST_APPROVAL_REFERENCE/);
    expect(() => assertRaastUsable(testCfg)).not.toThrow();
  });

  it('refuses live transport even with every credential present (no signed specs)', () => {
    expect(() =>
      assertRaastUsable({
        mode: 'live',
        participantCategory: 'indirect_participant',
        sponsorBankName: 'Example Bank',
        sponsorBaseUrl: 'https://sponsor.example',
        clientId: 'id',
        clientSecret: 'secret',
        callbackSigningSecret: 'cb',
        approvalReference: 'APPROVAL-1',
      }),
    ).toThrow(/not implemented/);
  });
});

describe('Raast idempotency + mocked sponsor contract', () => {
  it('derives stable keys per merchant/intent/operation', () => {
    const a = raastIdempotencyKey({
      merchantId: 'm1',
      paymentIntentId: 'pi_1',
      operation: 'request_to_pay',
    });
    expect(a).toBe(
      raastIdempotencyKey({
        merchantId: 'm1',
        paymentIntentId: 'pi_1',
        operation: 'request_to_pay',
      }),
    );
    expect(a).not.toBe(
      raastIdempotencyKey({ merchantId: 'm1', paymentIntentId: 'pi_1', operation: 'refund' }),
    );
  });

  it('replays the first sponsor response for a repeated idempotency key', async () => {
    const adapter = new MockSponsorBankAdapter();
    const req = {
      idempotency_key: 'k1',
      partner_reference: 'ref_1',
      amount_minor: 12500n,
      currency: 'PKR' as const,
      payer_alias_type: 'request_to_pay' as const,
      payer_alias: '03000000000',
    };
    const first = await adapter.createPayment(req);
    const second = await adapter.createPayment(req);
    expect(second).toEqual(first);
    expect(adapter.calls).toHaveLength(1);
    await expect(adapter.inquireStatus('ref_1')).resolves.toEqual(first);
    await expect(adapter.inquireStatus('unknown')).rejects.toThrow(/unknown/);
  });

  it('validates scripted sponsor failure responses', async () => {
    const adapter = new MockSponsorBankAdapter([
      {
        sponsor_reference: 's1',
        partner_reference: 'ref_2',
        status: 'rejected',
        amount_minor: 500n,
        currency: 'PKR',
        reason_code: 'LIMIT_EXCEEDED',
      },
    ]);
    const res = await adapter.createPayment({
      idempotency_key: 'k2',
      partner_reference: 'ref_2',
      amount_minor: 500n,
      currency: 'PKR',
      payer_alias_type: 'iban',
      payer_alias: 'PK00EXAMPLE',
    });
    expect(res.status).toBe('rejected');
    expect(res.reason_code).toBe('LIMIT_EXCEEDED');
  });
});

describe('Raast signed callbacks', () => {
  const body = {
    id: 'evt_1',
    type: 'payment.succeeded',
    mode: 'test',
    partner_reference: 'ref_1',
    sponsor_reference: 's1',
    amount_minor: '12500',
    currency: 'PKR',
    occurred_at: now.toISOString(),
  };

  it('accepts a correctly signed test callback', () => {
    const { rawBody, header } = signed(body);
    const cb = verifyRaastCallback({ cfg: testCfg, rawBody, signatureHeader: header, now });
    expect(cb.amount_minor).toBe(12500n);
  });

  it('rejects forged signatures and live callbacks in test mode', () => {
    const forged = signed(body, 'wrong-secret');
    expect(() =>
      verifyRaastCallback({
        cfg: testCfg,
        rawBody: forged.rawBody,
        signatureHeader: forged.header,
        now,
      }),
    ).toThrow(/signature failed/);
    const live = signed({ ...body, mode: 'live' });
    expect(() =>
      verifyRaastCallback({
        cfg: testCfg,
        rawBody: live.rawBody,
        signatureHeader: live.header,
        now,
      }),
    ).toThrow(/refuses live-mode/);
  });
});

describe('Raast reconciliation + audit chain', () => {
  it('classifies matched, missing, mismatch, duplicate, unsettled and unexpected lines', () => {
    const results = reconcileRaastStatement(
      [
        { partnerReference: 'a', amountMinor: 100n, currency: 'PKR' },
        { partnerReference: 'b', amountMinor: 200n, currency: 'PKR' },
        { partnerReference: 'c', amountMinor: 300n, currency: 'PKR' },
        { partnerReference: 'd', amountMinor: 400n, currency: 'PKR' },
        { partnerReference: 'e', amountMinor: 500n, currency: 'PKR' },
      ],
      [
        {
          sponsorReference: 's-a',
          partnerReference: 'a',
          amountMinor: 100n,
          currency: 'PKR',
          status: 'succeeded',
        },
        {
          sponsorReference: 's-c',
          partnerReference: 'c',
          amountMinor: 301n,
          currency: 'PKR',
          status: 'succeeded',
        },
        {
          sponsorReference: 's-d1',
          partnerReference: 'd',
          amountMinor: 400n,
          currency: 'PKR',
          status: 'succeeded',
        },
        {
          sponsorReference: 's-d2',
          partnerReference: 'd',
          amountMinor: 400n,
          currency: 'PKR',
          status: 'succeeded',
        },
        {
          sponsorReference: 's-e',
          partnerReference: 'e',
          amountMinor: 500n,
          currency: 'PKR',
          status: 'returned',
        },
        {
          sponsorReference: 's-x',
          partnerReference: 'x',
          amountMinor: 900n,
          currency: 'PKR',
          status: 'succeeded',
        },
      ],
    );
    expect(results.map((r) => [r.partnerReference, r.outcome])).toEqual([
      ['a', 'matched'],
      ['b', 'missing_from_statement'],
      ['c', 'amount_mismatch'],
      ['d', 'duplicate_statement_line'],
      ['e', 'not_settled'],
      ['x', 'unexpected_statement_line'],
    ]);
  });

  it('hash-chains audit entries and detects tampering', () => {
    const log = new RaastAuditLog();
    log.append({
      recordedAt: now,
      actor: 'system',
      action: 'raast.request.created',
      partnerReference: 'a',
      payload: { amount: '100' },
    });
    log.append({
      recordedAt: now,
      actor: 'sponsor',
      action: 'raast.callback.received',
      partnerReference: 'a',
      payload: { status: 'succeeded' },
    });
    expect(log.verify()).toBe(true);
    log.entries[0]!.action = 'raast.request.tampered';
    expect(log.verify()).toBe(false);
  });
});
