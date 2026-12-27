# AegisPay — Next-Steps Execution Checklist

Date: 25 December 2026. Sandbox Cohort 2 not submitted. TSP model only; licensed partner holds/moves money.

## Week 1 (25 Dec–1 Jan)

- [x] README status updated: foundation code exists
- [ ] One-page partner brief PDF
- [ ] Shortlist 3 fintech counsel firms; send counsel questions; fixed-fee written TSP opinion
- [ ] Partner target list with public contact routes (see partner-outreach.md)
- [ ] Merchant interview list: 20 (see merchant-interviews.md)
- [ ] Sandbox watch monthly

## Week 2 (2–8 Jan)

- [ ] Send partner outreach to 8–10 targets (approval per recipient)
- [ ] Run first 10 merchant pricing interviews
- [x] Payment simulator + fault injection demo (`pnpm demo`, Slice 1 step 7 — simulator only, no partner/Raast)
- [x] Ledger/idempotency property tests green (Slice 1 steps 2–3; nightly runs the ledger property suite)
- [ ] Entity basics per counsel/accountant
- [ ] Gate review: partner replies, counsel engaged, interview signal

## Gates

- 31 Jan 2027 partner interest: ≥2 calls + 1 sandbox/LOI path, else software-only pivot
- 31 Jan 2027 counsel opinion in writing
- 15 Feb 2027 merchant signal: ≥6 pilot commitments, ≥30% pay intent
- Apr 2027 pilot quality: ≥99% reconciliation match, security review

Do not build money movement, hold funds, market a wallet/account, or promise Raast access before partner + counsel.
