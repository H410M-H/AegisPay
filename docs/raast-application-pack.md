# Raast application pack — AegisPay

Status: **preparation pack only. No application has been submitted, no
credentials exist, no live money can move.** Prepared 2027-01-02 from
official SBP sources below. Not legal advice; qualified Pakistani counsel
must confirm before filing, signing, marketing, or moving money.

## The exact route (official)

There is **no public Raast API and SBP does not issue developer keys**.
Raast is owned/operated by SBP or its subsidiary, built on ISO 20022, for
bulk, P2P, P2M and Payment Initiation Service transactions
([Raast Participation Criteria, PSP&OD Circular No. 01 of 2025](https://www.sbp.org.pk/assets/documents/circulars/PSPOD-2025-C1-raast-Annex.pdf)).

Eligible applicants include banks/MFBs, SBP/SECP-regulated non-bank
financial institutions, government bodies, corporates/SMEs, business
platforms, payment aggregators, educational institutions, incubators and
fintechs, plus entities under SBP licensing with valid in-principle
approval. Access is in four categories:

| Category                                   | Who                                                                                                                        | Settlement                                                      | AegisPay fit                      |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- | --------------------------------- |
| Direct Settlement Participant (DSP)        | Banks/MFBs, regulated NBFIs, government only; own SBP-BSC/PRISM accounts, pre-funded                                       | Self                                                            | **Not eligible**                  |
| Direct Non-Settlement Participant (DNSP)   | Eligible entities incl. fintechs/aggregators; direct technical connection                                                  | Sponsoring bank under a legally binding Sponsorship Arrangement | Later, after sponsor + scale      |
| Payment Initiation Service Provider (PISP) | SBP-authorised; sends payment orders directly to Raast                                                                     | Does not settle                                                 | Later, SBP authorisation required |
| Indirect Participant (IP)                  | Entities meeting none of the direct conditions; technical/legal/operational arrangement with a regulated Raast participant | Regulated participant processes/clears/settles                  | **Recommended first route**       |

### Recommended sequence for AegisPay

1. **Indirect Participant via a sponsor bank or licensed PSP/aggregator**
   (technical-service-provider model: partner holds/moves money, AegisPay
   provides QR/RTP orchestration, webhooks, reconciliation software).
   IPs approach regulated DSP/DNSP participants directly — there is no SBP
   portal application for IP status. The regulated participant must run
   due diligence (business use case, risk, consumer protection, compliance),
   sign a legally binding agreement segregating roles/liability for loss,
   fraud and disputes, ensure security/privacy, report IPs quarterly to
   SBP, and may be required by SBP to push the IP to DNSP/licensing based
   on volumes/value.
2. **In parallel, DNSP/PISP enquiry to SBP** only once a sponsor bank is
   identified: DSP/DNSP/PISP applicants email **Raast@sbp.org.pk**; SBP
   then requires a signed NDA before sharing Integration Specifications
   and assigning a Relationship Officer; participant agreement within 10
   working days of reviewing specs; detailed integration project plan;
   technical integration + report; conditional pilot approval; commercial
   go-live only after successful pilot. Onboarding an unregulated entity
   does **not** make it SBP-regulated.
3. **PSO/PSP licensing only with capital + traction.** SBP's payment-systems
   page states PSO/PSP authorisation is three-stage (in-principle, pilot,
   commercial), capital at least **PKR 200 million**, company-registered,
   and PSOs/PSPs must not custody consumer money or perform banking
   functions ([SBP payment systems](https://www.sbp.org.pk/our-operations/payment-systems)).
   Confirm current handbook/fees/deposit with counsel.
4. **Regulatory Sandbox:** Cohort 2 (Innovations in Payments theme)
   applications closed **30 November 2026**
   ([SBP press release, 2 Oct 2026](https://www.sbp.org.pk/assets/documents/press-release/PR-02-Oct-2026.pdf));
   evaluation Dec 2026-Jan 2027, testing Feb-Jul 2027. Watch for the next
   cohort; do not claim sandbox participation.

All participants must comply with the Payment Systems and Electronic Fund
Transfers Act 2007, AML Act 2010 and SBP instructions; keep transactions/
data secure and confidential; accept liability for control failures;
report risk incidents to SBP immediately (direct participants); maintain
resilient secure technology and continuous operational monitoring.

## What is configured in code today (test auditing)

`apps/api/src/modules/connectors/raast.ts`, behind the simulator:

- Adapter interface (`createPayment`, `inquireStatus`) + strict Zod
  request/response/callback contracts (PKR, minor units, partner/sponsor
  references). Shapes are **our contract boundary**, to be mapped to the
  sponsor's Integration Specifications once received under NDA.
- `MockSponsorBankAdapter`: contract tests with mocked sponsor responses,
  idempotency-key replay (required sponsor behaviour), status inquiry.
- Deterministic idempotency keys per merchant/intent/operation.
- Signed callback verification (HMAC-SHA256 + timestamp window, same
  scheme as simulator) and test-mode refusal of live callbacks.
- Pure reconciliation: matched / missing / amount-mismatch / duplicate /
  not-settled / unexpected statement lines.
- Append-only hash-chained audit log with tamper detection.
- Env config names only (`.env.example`): `RAAST_MODE` (default
  `disabled`), `RAAST_PARTICIPANT_CATEGORY`, `RAAST_SPONSOR_BANK_NAME`,
  `RAAST_SPONSOR_BASE_URL`, `RAAST_CLIENT_ID`, `RAAST_CLIENT_SECRET`,
  `RAAST_CALLBACK_SIGNING_SECRET`, `RAAST_APPROVAL_REFERENCE`,
  `RAAST_MERCHANT_ACCOUNT_REFERENCE`. Test mode requires the callback
  secret; live mode is refused at start-up without every
  approval/credential var, and the live transport is intentionally
  unimplemented until signed specs exist. **No network calls, no money.**

## Documents / facts needed from Hassaan (gaps — nothing invented)

Do not submit anything until each item is evidenced or explicitly marked
not-applicable by counsel:

- [ ] Legal entity: SECP incorporation certificate, memorandum/articles,
      registered office, directors, shareholding + ultimate beneficial
      owners (company name/registration currently **unknown** in repo)
- [ ] NTN / tax registration and tax filing status
- [ ] Business bank account (bank, account title; IBAN only via secure
      channel to the sponsor, never in repo/chat)
- [ ] Paid-up capital evidence and source of funds; sponsor/owner net
      worth if PSO/PSP route is pursued (PKR 200m threshold above)
- [ ] Fit-and-proper material for sponsors/directors/CEO/key executives
- [ ] Business plan: target merchants, volumes/value forecast, pricing,
      settlement-account flow diagram showing AegisPay never custodies funds
- [ ] AML/CFT, KYC/merchant due-diligence, fraud, dispute/refund,
      consumer-protection and complaints policies
- [ ] Information-security policy, technology/risk framework, BCP/DR,
      incident-response, VAPT/penetration-test evidence, outsourcing list
- [ ] Audited financials (years available) and management accounts
- [ ] Existing licences/approvals, if any (none recorded in repo)
- [ ] Sponsor bank / licensed PSP shortlist and introductions; settlement
      account + Sponsorship Arrangement term sheet (DNSP) or IP agreement
- [ ] Counsel opinion letter on category (IP vs DNSP vs PISP vs PSO/PSP)
- [ ] Board authorisation to apply/sign NDA and participant agreements

## Draft enquiry — sponsor bank / licensed PSP (IP route)

> Subject: Indirect Participant / technical-service-provider enquiry — Raast P2M
>
> Dear [Bank/PSP partnerships team],
>
> AegisPay is a merchant-payments software platform (dynamic QR,
> Request-to-Pay, signed webhooks, automatic reconciliation) currently in
> simulator/test mode with no live money movement. We seek an Indirect
> Participant arrangement under SBP's Raast Participation Criteria
> (PSP&OD Circular No. 01 of 2025), with [Bank/PSP] as regulated
> participant responsible for processing, clearing and settlement.
>
> Please advise your IP onboarding policy, due-diligence checklist,
> commercial terms, settlement-account requirements, Integration
> Specifications process under NDA, testing/certification steps, and
> dispute/fraud liability allocation. Company documents available on
> request: [SECP/NTN/bank/capital items from checklist above].
>
> [Name, title, company, phone] — placeholders until evidenced.

## Draft enquiry — SBP (DNSP/PISP route, only with sponsor identified)

> To: Raast@sbp.org.pk
> Subject: Raast participation enquiry — [DNSP/PISP] — [legal entity name]
>
> [Legal entity], a [SECP-registered company / fintech], requests guidance
> on applying as a [Direct Non-Settlement Participant with sponsorship by
> (bank) / Payment Initiation Service Provider] under the Raast
> Participation Criteria. Business use case: [P2M QR/RTP for merchants].
> We are ready to sign SBP's NDA to receive Integration Specifications.
> Please confirm current application contents and Relationship Officer
> assignment process. [Authorised signatory placeholders.]

## Cannot complete without external approval

- Any Raast credentials, Integration Specifications, participant
  agreement, pilot or go-live: requires SBP (DNSP/PISP) or a regulated
  sponsor participant (IP) to approve and issue them.
- Live transport code: must be built to the sponsor's signed specs
  (message formats, signing, certificates, limits, reason codes) — not
  guessed here.
- Settlement, refunds/returns, dispute handling on real funds: sponsor
  bank/PSP responsibility under signed agreement.
- PSO/PSP licence: capital, fit-and-proper, pilot and SBP approval.
