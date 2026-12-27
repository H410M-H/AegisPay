import { randomBytes } from 'node:crypto';
import { withTx } from '@aegis/db';
import * as fc from 'fast-check';
import { sql, type Transaction } from 'kysely';
import { afterAll, describe, expect, it } from 'vitest';
import type { Database, LedgerAccountKind, OpMode } from '../../lib/db-types.js';
import { IdPrefix, publicId } from '../../lib/ids.js';
import { testDb } from '../../test/harness.js';
import {
  ensureAccount,
  getAccountBalance,
  listEntryPostings,
  postEntry,
  type PostingInput,
} from './service.js';
import {
  calculatePlatformFeeMinor,
  paymentCapturedPostings,
  postPaymentCaptured,
  postSuspenseReceipt,
  postSuspenseResolution,
  suspenseReceiptPostings,
  suspenseResolutionPostings,
} from './templates.js';

const db = testDb();
afterAll(() => db.destroy());

/**
 * Property runs: 10k by default (CI acceptance for Slice 1 step 2); the
 * nightly workflow raises this to 100000. The DB properties batch runs into
 * chunk-sized transactions: one mega-transaction updating the same balance
 * rows 10k times goes superlinear (row version chains), which says nothing
 * about post_entry in real one-entry-per-transaction use.
 */
const PROPERTY_RUNS = (() => {
  const raw = process.env.PROPERTY_RUNS;
  if (raw === undefined) return 10_000;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error(`PROPERTY_RUNS must be a positive integer, got ${raw}`);
  }
  return parsed;
})();

const PROPERTY_CHUNK = 500;
const PROPERTY_TIMEOUT_MS = Math.max(120_000, PROPERTY_RUNS * 25);

/** Split PROPERTY_RUNS into chunk sizes for batched DB property runs. */
function propertyChunks(): number[] {
  const chunks: number[] = [];
  for (let remaining = PROPERTY_RUNS; remaining > 0; remaining -= PROPERTY_CHUNK) {
    chunks.push(Math.min(PROPERTY_CHUNK, remaining));
  }
  return chunks;
}

const suffix = () => randomBytes(4).toString('hex');
const key = (label: string) => `${label}-${suffix()}-${randomBytes(4).toString('hex')}`;

async function makeMerchant() {
  return db
    .insertInto('identity.merchants')
    .values({
      public_id: publicId(IdPrefix.merchant),
      slug: `ledger-${suffix()}`,
      display_name: 'Ledger Test Merchant',
    })
    .returningAll()
    .executeTakeFirstOrThrow();
}

function tenantTx<T>(
  merchantId: string,
  mode: OpMode,
  fn: (trx: Transaction<Database>) => Promise<T>,
): Promise<T> {
  return withTx(db, fn, { tenant: { merchantId, mode } });
}

/** Mode-only context: the connector/worker shape for unattributed entries. */
function modeTx<T>(mode: OpMode, fn: (trx: Transaction<Database>) => Promise<T>): Promise<T> {
  return withTx(db, fn, { role: 'worker_role', tenant: { mode } });
}

/** Operator read (bypasses RLS): platform balances are shared across tests. */
async function balanceOf(accountId: string): Promise<bigint> {
  const row = await db
    .selectFrom('ledger.balances')
    .select('normal_balance_minor')
    .where('account_id', '=', accountId)
    .executeTakeFirst();
  return row?.normal_balance_minor ?? 0n;
}

async function accountId(
  merchantId: string | null,
  mode: OpMode,
  kind: LedgerAccountKind,
  currency: string,
): Promise<string> {
  const query = db
    .selectFrom('ledger.accounts')
    .select('id')
    .where('mode', '=', mode)
    .where('kind', '=', kind)
    .where('currency', '=', currency);
  const row = await (
    merchantId === null
      ? query.where('merchant_id', 'is', null)
      : query.where('merchant_id', '=', merchantId)
  ).executeTakeFirstOrThrow();
  return row.id;
}

/** Call the DB function directly, bypassing TypeScript validation. */
async function rawPostEntry(
  trx: Transaction<Database>,
  input: {
    merchantId: string | null;
    mode: OpMode;
    idempotencyKey: string;
    postings: PostingInput[];
  },
) {
  const postingsJson = JSON.stringify(
    input.postings.map((p) => ({
      account_id: p.accountId,
      amount_minor: p.amountMinor.toString(),
      currency: p.currency,
    })),
  );
  const { rows } = await sql<{ entry_id: string; replayed: boolean }>`
    select entry_id, replayed from ledger.post_entry(
      ${input.merchantId}::uuid, ${input.mode}::public.op_mode,
      ${input.idempotencyKey}, 'manual_adjustment', null,
      ${postingsJson}::jsonb, null)
  `.execute(trx);
  return rows[0]!;
}

describe('ledger templates (pure)', () => {
  it('fee maths is integer, floored, and never exceeds gross', () => {
    expect(calculatePlatformFeeMinor(545_000n, 20)).toBe(1_090n);
    expect(calculatePlatformFeeMinor(999n, 20)).toBe(1n);
    expect(calculatePlatformFeeMinor(100n, 10_000)).toBe(100n);
    expect(() => calculatePlatformFeeMinor(100n, 10_001)).toThrow();
    expect(() => calculatePlatformFeeMinor(0n, 20)).toThrow();
  });

  it('templates always balance and net the payable to gross - fee (property)', async () => {
    const accounts = {
      partnerClearingId: 'clearing',
      merchantPayableId: 'payable',
      platformFeeId: 'fee',
      suspenseId: 'suspense',
    };
    await fc.assert(
      fc.asyncProperty(
        fc.bigInt({ min: 1n, max: 10n ** 15n }),
        fc.integer({ min: 0, max: 10_000 }),
        async (gross, feeBps) => {
          const fee = calculatePlatformFeeMinor(gross, feeBps);
          expect(fee).toBeGreaterThanOrEqual(0n);
          expect(fee).toBeLessThanOrEqual(gross);
          for (const postings of [
            paymentCapturedPostings({
              accounts,
              grossMinor: gross,
              feeMinor: fee,
              currency: 'PKR',
            }),
            suspenseResolutionPostings({
              accounts,
              amountMinor: gross,
              feeMinor: fee,
              currency: 'PKR',
            }),
            suspenseReceiptPostings({ accounts, amountMinor: gross, currency: 'PKR' }),
          ]) {
            expect(postings.length).toBeGreaterThanOrEqual(2);
            expect(postings.reduce((sum, p) => sum + p.amountMinor, 0n)).toBe(0n);
            expect(postings.every((p) => p.amountMinor !== 0n)).toBe(true);
          }
          const capture = paymentCapturedPostings({
            accounts,
            grossMinor: gross,
            feeMinor: fee,
            currency: 'PKR',
          });
          expect(capture.length).toBe(fee === 0n ? 2 : 4);
          const payableNet = capture
            .filter((p) => p.accountId === 'payable')
            .reduce((sum, p) => sum + p.amountMinor, 0n);
          expect(payableNet).toBe(-(gross - fee));
        },
      ),
      { numRuns: PROPERTY_RUNS, seed: 20_261_227 },
    );
  });
});

describe('ledger acceptance (Slice 1 step 2)', () => {
  it('payment captured with fee: 4 postings, exact balances, replay is a no-op', async () => {
    const merchant = await makeMerchant();
    const idempotencyKey = key('capture');
    const capture = (grossMinor: bigint) =>
      tenantTx(merchant.id, 'test', (trx) =>
        postPaymentCaptured(trx, {
          merchantId: merchant.id,
          mode: 'test',
          currency: 'PKR',
          grossMinor,
          feeMinor: calculatePlatformFeeMinor(grossMinor, 20),
          idempotencyKey,
          reference: 'pi_test_reference',
        }),
      );

    const first = await capture(545_000n);
    expect(first.replayed).toBe(false);

    const payableId = await accountId(merchant.id, 'test', 'merchant_payable', 'PKR');
    const clearingId = await accountId(null, 'test', 'partner_clearing', 'PKR');
    const feeId = await accountId(null, 'test', 'platform_fee', 'PKR');
    expect(await balanceOf(payableId)).toBe(543_910n);
    const clearingAfter = await balanceOf(clearingId);
    const feeAfter = await balanceOf(feeId);

    const postings = await tenantTx(merchant.id, 'test', (trx) =>
      listEntryPostings(trx, first.entryId),
    );
    expect(postings.map((p) => p.amount_minor)).toEqual([545_000n, -545_000n, 1_090n, -1_090n]);

    // Balances are recomputable from postings (FR-LED-5).
    const { rows } = await sql<{ signed: bigint }>`
      select coalesce(sum(amount_minor), 0)::bigint as signed
      from ledger.postings where account_id = ${payableId}
    `.execute(db);
    expect(-rows[0]!.signed).toBe(await balanceOf(payableId));

    // Duplicate post_entry with the same key: same entry, balances unchanged.
    const replay = await capture(545_000n);
    expect(replay).toEqual({ entryId: first.entryId, replayed: true });
    expect(await balanceOf(payableId)).toBe(543_910n);
    expect(await balanceOf(clearingId)).toBe(clearingAfter);
    expect(await balanceOf(feeId)).toBe(feeAfter);

    // Same key, different payload: conflict, never a silent replay.
    await expect(capture(545_001n)).rejects.toMatchObject({
      type: 'idempotency_error',
      code: 'idempotency_key_reused',
    });
    expect(await balanceOf(payableId)).toBe(543_910n);
  });

  it('suspense receipt (unattributed) then resolution with fee', async () => {
    const merchant = await makeMerchant();
    const receipt = await modeTx('test', (trx) =>
      postSuspenseReceipt(trx, {
        mode: 'test',
        currency: 'PKR',
        amountMinor: 200_000n,
        idempotencyKey: key('suspense-receipt'),
        reference: 'unknown-partner-ref',
      }),
    );
    expect(receipt.replayed).toBe(false);
    const suspenseId = await accountId(null, 'test', 'suspense', 'PKR');
    const suspenseAfterReceipt = await balanceOf(suspenseId);

    // A tenant cannot see the unattributed entry.
    const seenByTenant = await tenantTx(merchant.id, 'test', (trx) =>
      trx.selectFrom('ledger.entries').select('id').where('id', '=', receipt.entryId).execute(),
    );
    expect(seenByTenant).toEqual([]);

    const resolution = await tenantTx(merchant.id, 'test', (trx) =>
      postSuspenseResolution(trx, {
        merchantId: merchant.id,
        mode: 'test',
        currency: 'PKR',
        amountMinor: 200_000n,
        feeMinor: 400n,
        idempotencyKey: key('suspense-resolution'),
        reference: 'unknown-partner-ref',
      }),
    );
    expect(resolution.replayed).toBe(false);
    expect(await balanceOf(suspenseId)).toBe(suspenseAfterReceipt - 200_000n);
    const payableId = await accountId(merchant.id, 'test', 'merchant_payable', 'PKR');
    expect(await balanceOf(payableId)).toBe(199_600n);
    // The tenant-visible balance read agrees.
    const visible = await tenantTx(merchant.id, 'test', (trx) => getAccountBalance(trx, payableId));
    expect(visible).toBe(199_600n);
  });

  it('resolving more than the suspense balance is rejected by the database', async () => {
    const merchant = await makeMerchant();
    // AED is untouched by the property tests, so the suspense balance is exact.
    await modeTx('test', (trx) =>
      postSuspenseReceipt(trx, {
        mode: 'test',
        currency: 'AED',
        amountMinor: 1_000n,
        idempotencyKey: key('suspense-aed'),
      }),
    );
    await expect(
      tenantTx(merchant.id, 'test', (trx) =>
        postSuspenseResolution(trx, {
          merchantId: merchant.id,
          mode: 'test',
          currency: 'AED',
          amountMinor: 1_001n,
          feeMinor: 0n,
          idempotencyKey: key('suspense-aed-over'),
        }),
      ),
    ).rejects.toMatchObject({ code: 'insufficient_balance' });
  });

  it('payable can never go negative; debiting it to exactly zero works', async () => {
    const merchant = await makeMerchant();
    await tenantTx(merchant.id, 'test', (trx) =>
      postPaymentCaptured(trx, {
        merchantId: merchant.id,
        mode: 'test',
        currency: 'PKR',
        grossMinor: 1_000n,
        feeMinor: 0n,
        idempotencyKey: key('capture-small'),
      }),
    );
    const payableId = await accountId(merchant.id, 'test', 'merchant_payable', 'PKR');
    const clearingId = await accountId(null, 'test', 'partner_clearing', 'PKR');
    const debitPayable = (amount: bigint) =>
      tenantTx(merchant.id, 'test', (trx) =>
        postEntry(trx, {
          merchantId: merchant.id,
          mode: 'test',
          idempotencyKey: key('payout'),
          template: 'manual_adjustment',
          postings: [
            { accountId: payableId, amountMinor: amount, currency: 'PKR' },
            { accountId: clearingId, amountMinor: -amount, currency: 'PKR' },
          ],
        }),
      );
    await expect(debitPayable(1_001n)).rejects.toMatchObject({ code: 'insufficient_balance' });
    expect(await balanceOf(payableId)).toBe(1_000n);
    await debitPayable(1_000n);
    expect(await balanceOf(payableId)).toBe(0n);
  });

  it('entries/postings are immutable for app_role, worker_role, and the owner', async () => {
    const merchant = await makeMerchant();
    const { entryId } = await tenantTx(merchant.id, 'test', (trx) =>
      postPaymentCaptured(trx, {
        merchantId: merchant.id,
        mode: 'test',
        currency: 'PKR',
        grossMinor: 5_000n,
        feeMinor: 10n,
        idempotencyKey: key('immutable'),
      }),
    );
    const payableId = await accountId(merchant.id, 'test', 'merchant_payable', 'PKR');

    const attempts: Array<() => Promise<unknown>> = [
      () =>
        tenantTx(merchant.id, 'test', (trx) =>
          trx
            .updateTable('ledger.entries')
            .set({ reference: 'tampered' })
            .where('id', '=', entryId)
            .execute(),
        ),
      () =>
        tenantTx(merchant.id, 'test', (trx) =>
          trx.deleteFrom('ledger.postings').where('entry_id', '=', entryId).execute(),
        ),
      () =>
        tenantTx(merchant.id, 'test', (trx) =>
          trx
            .updateTable('ledger.accounts')
            .set({ kind: 'suspense' })
            .where('id', '=', payableId)
            .execute(),
        ),
      () =>
        tenantTx(merchant.id, 'test', (trx) =>
          trx
            .updateTable('ledger.balances')
            .set({ normal_balance_minor: 999_999n })
            .where('account_id', '=', payableId)
            .execute(),
        ),
      () =>
        tenantTx(merchant.id, 'test', (trx) =>
          trx
            .insertInto('ledger.entries')
            .values({
              merchant_id: merchant.id,
              mode: 'test',
              idempotency_key: key('direct-insert'),
              template: 'manual_adjustment',
              reference: null,
              reverses_entry_id: null,
            })
            .execute(),
        ),
      () =>
        withTx(db, (trx) => sql`truncate ledger.postings`.execute(trx), {
          role: 'worker_role',
          tenant: { mode: 'test' },
        }),
      () =>
        withTx(db, (trx) => trx.deleteFrom('ledger.entries').where('id', '=', entryId).execute(), {
          role: 'worker_role',
          tenant: { mode: 'test' },
        }),
      // Even the table owner is stopped by the immutability trigger.
      () =>
        db
          .updateTable('ledger.entries')
          .set({ reference: 'tampered' })
          .where('id', '=', entryId)
          .execute(),
      () => db.deleteFrom('ledger.postings').where('entry_id', '=', entryId).execute(),
    ];
    for (const attempt of attempts) {
      await expect(attempt()).rejects.toThrow(/permission denied|immutable/);
    }
    expect(await balanceOf(payableId)).toBe(4_990n);
  });

  it('the database itself rejects unbalanced, single, zero, and mismatched postings', async () => {
    const merchant = await makeMerchant();
    const other = await makeMerchant();
    const accounts = await tenantTx(merchant.id, 'test', async (trx) => ({
      clearing: await ensureAccount(trx, {
        merchantId: null,
        mode: 'test',
        kind: 'partner_clearing',
        currency: 'PKR',
      }),
      payable: await ensureAccount(trx, {
        merchantId: merchant.id,
        mode: 'test',
        kind: 'merchant_payable',
        currency: 'PKR',
      }),
      payableUsd: await ensureAccount(trx, {
        merchantId: merchant.id,
        mode: 'test',
        kind: 'merchant_payable',
        currency: 'USD',
      }),
    }));
    const otherPayable = await tenantTx(other.id, 'test', (trx) =>
      ensureAccount(trx, {
        merchantId: other.id,
        mode: 'test',
        kind: 'merchant_payable',
        currency: 'PKR',
      }),
    );
    const livePayable = await tenantTx(merchant.id, 'live', (trx) =>
      ensureAccount(trx, {
        merchantId: merchant.id,
        mode: 'live',
        kind: 'merchant_payable',
        currency: 'PKR',
      }),
    );

    const badSets: Array<[string, PostingInput[], RegExp]> = [
      [
        'unbalanced',
        [
          { accountId: accounts.clearing, amountMinor: 100n, currency: 'PKR' },
          { accountId: accounts.payable, amountMinor: -99n, currency: 'PKR' },
        ],
        /unbalanced/,
      ],
      [
        'single posting',
        [{ accountId: accounts.clearing, amountMinor: 100n, currency: 'PKR' }],
        /at least 2/,
      ],
      [
        'zero amount',
        [
          { accountId: accounts.clearing, amountMinor: 0n, currency: 'PKR' },
          { accountId: accounts.payable, amountMinor: 0n, currency: 'PKR' },
        ],
        /non-zero/,
      ],
      [
        'unknown account',
        [
          { accountId: '00000000-0000-7000-8000-000000000000', amountMinor: 100n, currency: 'PKR' },
          { accountId: accounts.payable, amountMinor: -100n, currency: 'PKR' },
        ],
        /unknown account/,
      ],
      [
        'another merchant payable',
        [
          { accountId: accounts.clearing, amountMinor: 100n, currency: 'PKR' },
          { accountId: otherPayable, amountMinor: -100n, currency: 'PKR' },
        ],
        /different merchant/,
      ],
      [
        'live account in a test entry',
        [
          { accountId: accounts.clearing, amountMinor: 100n, currency: 'PKR' },
          { accountId: livePayable, amountMinor: -100n, currency: 'PKR' },
        ],
        /mode\/currency does not match/,
      ],
      [
        'currency does not match the account',
        [
          { accountId: accounts.clearing, amountMinor: 100n, currency: 'PKR' },
          { accountId: accounts.payableUsd, amountMinor: -100n, currency: 'PKR' },
        ],
        /mode\/currency does not match/,
      ],
      [
        'balanced overall but not per currency',
        [
          { accountId: accounts.clearing, amountMinor: 100n, currency: 'PKR' },
          { accountId: accounts.payableUsd, amountMinor: -100n, currency: 'USD' },
        ],
        /unbalanced/,
      ],
    ];
    for (const [label, postings, pattern] of badSets) {
      await expect(
        tenantTx(merchant.id, 'test', (trx) =>
          rawPostEntry(trx, {
            merchantId: merchant.id,
            mode: 'test',
            idempotencyKey: key(`bad-${label}`),
            postings,
          }),
        ),
        label,
      ).rejects.toThrow(pattern);
    }

    // A genuinely multi-currency entry, balanced per currency, posts.
    const clearingUsd = await tenantTx(merchant.id, 'test', (trx) =>
      ensureAccount(trx, {
        merchantId: null,
        mode: 'test',
        kind: 'partner_clearing',
        currency: 'USD',
      }),
    );
    const multi = await tenantTx(merchant.id, 'test', (trx) =>
      postEntry(trx, {
        merchantId: merchant.id,
        mode: 'test',
        idempotencyKey: key('multi-currency'),
        template: 'manual_adjustment',
        postings: [
          { accountId: accounts.clearing, amountMinor: 100n, currency: 'PKR' },
          { accountId: accounts.payable, amountMinor: -100n, currency: 'PKR' },
          { accountId: clearingUsd, amountMinor: 50n, currency: 'USD' },
          { accountId: accounts.payableUsd, amountMinor: -50n, currency: 'USD' },
        ],
      }),
    );
    expect(multi.replayed).toBe(false);
  });

  it('cross-tenant and cross-mode reads are invisible; context mismatch cannot post', async () => {
    const a = await makeMerchant();
    const b = await makeMerchant();
    const { entryId } = await tenantTx(a.id, 'test', (trx) =>
      postPaymentCaptured(trx, {
        merchantId: a.id,
        mode: 'test',
        currency: 'PKR',
        grossMinor: 7_000n,
        feeMinor: 0n,
        idempotencyKey: key('tenant-a'),
      }),
    );
    const payableA = await accountId(a.id, 'test', 'merchant_payable', 'PKR');

    const bView = await tenantTx(b.id, 'test', async (trx) => ({
      entries: await trx
        .selectFrom('ledger.entries')
        .select('id')
        .where('id', '=', entryId)
        .execute(),
      postings: await listEntryPostings(trx, entryId),
      balance: await getAccountBalance(trx, payableA),
    }));
    expect(bView).toEqual({ entries: [], postings: [], balance: null });

    const liveView = await tenantTx(a.id, 'live', (trx) =>
      trx.selectFrom('ledger.entries').select('id').where('id', '=', entryId).execute(),
    );
    expect(liveView).toEqual([]);

    // B's context cannot post an entry for A, and a tenant context cannot
    // post an unattributed (suspense) entry.
    await expect(
      tenantTx(b.id, 'test', (trx) =>
        postPaymentCaptured(trx, {
          merchantId: a.id,
          mode: 'test',
          currency: 'PKR',
          grossMinor: 1n,
          feeMinor: 0n,
          idempotencyKey: key('cross-tenant-post'),
        }),
      ),
    ).rejects.toMatchObject({ code: 'ledger_context_mismatch' });
    await expect(
      tenantTx(a.id, 'test', (trx) =>
        postSuspenseReceipt(trx, {
          mode: 'test',
          currency: 'PKR',
          amountMinor: 1n,
          idempotencyKey: key('tenant-suspense'),
        }),
      ),
    ).rejects.toMatchObject({ code: 'ledger_context_mismatch' });
  });

  it('ensureAccount is idempotent and validates kind/merchant/currency', async () => {
    const merchant = await makeMerchant();
    const [first, second] = await tenantTx(merchant.id, 'test', async (trx) => [
      await ensureAccount(trx, {
        merchantId: merchant.id,
        mode: 'test',
        kind: 'merchant_payable',
        currency: 'EUR',
      }),
      await ensureAccount(trx, {
        merchantId: merchant.id,
        mode: 'test',
        kind: 'merchant_payable',
        currency: 'EUR',
      }),
    ]);
    expect(second).toBe(first);
    await expect(
      tenantTx(merchant.id, 'test', (trx) =>
        ensureAccount(trx, {
          merchantId: null,
          mode: 'test',
          kind: 'merchant_payable',
          currency: 'EUR',
        }),
      ),
    ).rejects.toThrow(/requires merchant_id/);
    await expect(
      tenantTx(merchant.id, 'test', (trx) =>
        ensureAccount(trx, {
          merchantId: merchant.id,
          mode: 'test',
          kind: 'suspense',
          currency: 'EUR',
        }),
      ),
    ).rejects.toThrow(/platform account/);
    await expect(
      tenantTx(merchant.id, 'test', (trx) =>
        ensureAccount(trx, { merchantId: null, mode: 'test', kind: 'suspense', currency: 'XXX' }),
      ),
    ).rejects.toThrow(/unknown currency/);
  });

  it('a reversing entry referencing the original restores balances', async () => {
    const merchant = await makeMerchant();
    // GBP keeps the platform fee/clearing balances exact for this test.
    const capture = await tenantTx(merchant.id, 'test', (trx) =>
      postPaymentCaptured(trx, {
        merchantId: merchant.id,
        mode: 'test',
        currency: 'GBP',
        grossMinor: 10_000n,
        feeMinor: 20n,
        idempotencyKey: key('capture-gbp'),
      }),
    );
    const legs = await tenantTx(merchant.id, 'test', (trx) =>
      listEntryPostings(trx, capture.entryId),
    );
    await tenantTx(merchant.id, 'test', (trx) =>
      postEntry(trx, {
        merchantId: merchant.id,
        mode: 'test',
        idempotencyKey: key('reversal-gbp'),
        template: 'payment_reversal',
        reversesEntryId: capture.entryId,
        postings: legs.map((leg) => ({
          accountId: leg.account_id,
          amountMinor: -leg.amount_minor,
          currency: leg.currency,
        })),
      }),
    );
    const payableId = await accountId(merchant.id, 'test', 'merchant_payable', 'GBP');
    expect(await balanceOf(payableId)).toBe(0n);
  });
});

describe('ledger concurrency', () => {
  it('parallel duplicate posts (x5) create exactly one entry', async () => {
    const merchant = await makeMerchant();
    const idempotencyKey = key('parallel-duplicate');
    const results = await Promise.all(
      Array.from({ length: 5 }, () =>
        tenantTx(merchant.id, 'test', (trx) =>
          postPaymentCaptured(trx, {
            merchantId: merchant.id,
            mode: 'test',
            currency: 'PKR',
            grossMinor: 3_000n,
            feeMinor: 6n,
            idempotencyKey,
          }),
        ),
      ),
    );
    expect(new Set(results.map((r) => r.entryId)).size).toBe(1);
    expect(results.filter((r) => !r.replayed)).toHaveLength(1);
    const payableId = await accountId(merchant.id, 'test', 'merchant_payable', 'PKR');
    expect(await balanceOf(payableId)).toBe(2_994n);
  });

  it('parallel debits against one payable never go negative and never deadlock', async () => {
    const merchant = await makeMerchant();
    await tenantTx(merchant.id, 'test', (trx) =>
      postPaymentCaptured(trx, {
        merchantId: merchant.id,
        mode: 'test',
        currency: 'PKR',
        grossMinor: 10_000n,
        feeMinor: 0n,
        idempotencyKey: key('concurrent-fund'),
      }),
    );
    const payableId = await accountId(merchant.id, 'test', 'merchant_payable', 'PKR');
    const clearingId = await accountId(null, 'test', 'partner_clearing', 'PKR');
    const settled = await Promise.allSettled(
      Array.from({ length: 10 }, () =>
        tenantTx(merchant.id, 'test', (trx) =>
          postEntry(trx, {
            merchantId: merchant.id,
            mode: 'test',
            idempotencyKey: key('concurrent-debit'),
            template: 'manual_adjustment',
            postings: [
              { accountId: payableId, amountMinor: 3_000n, currency: 'PKR' },
              { accountId: clearingId, amountMinor: -3_000n, currency: 'PKR' },
            ],
          }),
        ),
      ),
    );
    const succeeded = settled.filter((s) => s.status === 'fulfilled');
    const rejected = settled.filter((s) => s.status === 'rejected');
    expect(succeeded).toHaveLength(3);
    expect(rejected).toHaveLength(7);
    for (const failure of rejected) {
      expect((failure as PromiseRejectedResult).reason).toMatchObject({
        code: 'insufficient_balance',
      });
    }
    expect(await balanceOf(payableId)).toBe(1_000n);
  });

  it('parallel captures to one account all land exactly once', async () => {
    const merchant = await makeMerchant();
    const amounts = Array.from({ length: 20 }, (_, i) => BigInt(1_000 + i));
    await Promise.all(
      amounts.map((grossMinor) =>
        tenantTx(merchant.id, 'test', (trx) =>
          postPaymentCaptured(trx, {
            merchantId: merchant.id,
            mode: 'test',
            currency: 'PKR',
            grossMinor,
            feeMinor: 0n,
            idempotencyKey: key('parallel-capture'),
          }),
        ),
      ),
    );
    const payableId = await accountId(merchant.id, 'test', 'merchant_payable', 'PKR');
    expect(await balanceOf(payableId)).toBe(amounts.reduce((a, b) => a + b, 0n));
  });
});

describe('ledger property tests (database)', () => {
  const creditLegs = fc.array(
    fc.record({
      kind: fc.constantFrom<LedgerAccountKind>('merchant_payable', 'platform_fee', 'suspense'),
      amount: fc.bigInt({ min: 1n, max: 1_000_000_000_000n }),
    }),
    { minLength: 1, maxLength: 5 },
  );

  it(
    `random balanced sets post, replay as no-ops, balances track (${PROPERTY_RUNS} runs)`,
    async () => {
      // Rotate merchant/mode/currency per chunk: hammering the same four
      // balance rows for 100k entries goes superlinear (dead tuples on hot
      // rows), which measures burst vacuum behaviour, not the invariant.
      // Same-account contention is covered by the concurrency tests.
      const currencies = ['PKR', 'USD', 'EUR', 'GBP', 'AED', 'SAR'];
      const before = new Map<string, bigint>();
      const expectedDelta = new Map<string, bigint>();
      const addDelta = (id: string, delta: bigint) =>
        expectedDelta.set(id, (expectedDelta.get(id) ?? 0n) + delta);

      let run = 0;
      for (const [chunkIndex, chunkRuns] of propertyChunks().entries()) {
        const merchant = await makeMerchant();
        const mode: OpMode = chunkIndex % 2 === 0 ? 'test' : 'live';
        const currency = currencies[chunkIndex % currencies.length]!;
        const accountIds = await tenantTx(merchant.id, mode, async (trx) => ({
          partner_clearing: await ensureAccount(trx, {
            merchantId: null,
            mode,
            kind: 'partner_clearing',
            currency,
          }),
          merchant_payable: await ensureAccount(trx, {
            merchantId: merchant.id,
            mode,
            kind: 'merchant_payable',
            currency,
          }),
          platform_fee: await ensureAccount(trx, {
            merchantId: null,
            mode,
            kind: 'platform_fee',
            currency,
          }),
          suspense: await ensureAccount(trx, {
            merchantId: null,
            mode,
            kind: 'suspense',
            currency,
          }),
        }));
        for (const id of Object.values(accountIds)) {
          if (!before.has(id)) before.set(id, await balanceOf(id));
        }
        await tenantTx(merchant.id, mode, async (trx) => {
          await fc.assert(
            fc.asyncProperty(creditLegs, async (legs) => {
              run += 1;
              const total = legs.reduce((sum, leg) => sum + leg.amount, 0n);
              const postings: PostingInput[] = [
                { accountId: accountIds.partner_clearing, amountMinor: total, currency },
                ...legs.map((leg) => ({
                  accountId: accountIds[leg.kind as keyof typeof accountIds],
                  amountMinor: -leg.amount,
                  currency,
                })),
              ];
              const input = {
                merchantId: merchant.id,
                mode,
                idempotencyKey: `prop-balanced-${run}`,
                template: 'manual_adjustment',
                postings,
              };
              const first = await postEntry(trx, input);
              const replay = await postEntry(trx, input);
              // Plain checks, not expect(): this loop runs PROPERTY_RUNS times.
              if (first.replayed || !replay.replayed || replay.entryId !== first.entryId) {
                throw new Error(
                  `replay mismatch: first=${JSON.stringify(first)} replay=${JSON.stringify(replay)}`,
                );
              }
              addDelta(accountIds.partner_clearing, total);
              for (const leg of legs) {
                addDelta(accountIds[leg.kind as keyof typeof accountIds], leg.amount);
              }
            }),
            { numRuns: chunkRuns, seed: 20_261_227 + chunkIndex },
          );
          // Force the deferred balanced-entry triggers to fire inside the tx.
          await sql`set constraints all immediate`.execute(trx);
        });
      }

      for (const [id, delta] of expectedDelta) {
        expect(await balanceOf(id)).toBe(before.get(id)! + delta);
      }
    },
    PROPERTY_TIMEOUT_MS,
  );

  it(
    `random unbalanced sets are always rejected by the database (${PROPERTY_RUNS} runs)`,
    async () => {
      const merchant = await makeMerchant();
      const accountIds = await tenantTx(merchant.id, 'test', async (trx) => ({
        partner_clearing: await ensureAccount(trx, {
          merchantId: null,
          mode: 'test',
          kind: 'partner_clearing',
          currency: 'PKR',
        }),
        merchant_payable: await ensureAccount(trx, {
          merchantId: merchant.id,
          mode: 'test',
          kind: 'merchant_payable',
          currency: 'PKR',
        }),
        platform_fee: await ensureAccount(trx, {
          merchantId: null,
          mode: 'test',
          kind: 'platform_fee',
          currency: 'PKR',
        }),
        suspense: await ensureAccount(trx, {
          merchantId: null,
          mode: 'test',
          kind: 'suspense',
          currency: 'PKR',
        }),
      }));

      let run = 0;
      for (const [chunkIndex, chunkRuns] of propertyChunks().entries()) {
        await tenantTx(merchant.id, 'test', async (trx) => {
          await fc.assert(
            fc.asyncProperty(
              creditLegs,
              fc.bigInt({ min: 1n, max: 1_000_000_000n }),
              async (legs, perturbation) => {
                run += 1;
                const total = legs.reduce((sum, leg) => sum + leg.amount, 0n);
                const postings: PostingInput[] = [
                  // Perturbed debit: the set no longer sums to zero.
                  {
                    accountId: accountIds.partner_clearing,
                    amountMinor: total + perturbation,
                    currency: 'PKR',
                  },
                  ...legs.map((leg) => ({
                    accountId: accountIds[leg.kind as keyof typeof accountIds],
                    amountMinor: -leg.amount,
                    currency: 'PKR',
                  })),
                ];
                await sql`savepoint prop_unbalanced`.execute(trx);
                try {
                  await rawPostEntry(trx, {
                    merchantId: merchant.id,
                    mode: 'test',
                    idempotencyKey: `prop-unbalanced-${run}`,
                    postings,
                  });
                } catch (err) {
                  await sql`rollback to savepoint prop_unbalanced`.execute(trx);
                  expect(err instanceof Error ? err.message : '').toMatch(/unbalanced/);
                  return;
                }
                await sql`release savepoint prop_unbalanced`.execute(trx);
                throw new Error('unbalanced entry was accepted by the database');
              },
            ),
            { numRuns: chunkRuns, seed: 20_261_228 + chunkIndex },
          );
        });
      }
    },
    PROPERTY_TIMEOUT_MS,
  );
});
