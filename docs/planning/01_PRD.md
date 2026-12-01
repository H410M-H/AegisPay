# AegisPay — Product Requirements Document v2.0

| Field | Value |
| --- | --- |
| Document ID | AEGIS-PRD-002 |
| Version | 2.0 (supersedes AEGIS-PRD-001 v1.0) |
| Date | 16 November 2026 |
| Status | Draft for review by founders, counsel and partner |
| Primary market | Pakistan (Phases 0-4); GCC corridor (Phase 5); wider expansion after |
| Companion documents | `02_SRS.md`, `03_ARCHITECTURE.md`, `06_ROADMAP.md`, `11_MARKET_REGULATORY_FACTCHECK.md` |

> Labels used throughout: **Verified**, **Estimate**, **Proposed**, **Unverified**. Definitions are in `00_README_EXECUTIVE_VERDICT.md`.

## 1. Summary

AegisPay is the **Raast-native operating system for Pakistani merchants and exporters**. Merchants get a developer-friendly way to accept Raast payments (dynamic QR, Request-to-Pay links, payment links over WhatsApp), with instant webhooks, automatic reconciliation and one dashboard. Freelancers and IT exporters get invoicing, a true-cost calculator and a compliance document pack that makes bank paperwork painless.

In Phases 0-2 AegisPay is a **technical service provider**: licensed partners (a bank or an SBP-authorised PSP) hold and move the money, and AegisPay provides the software. This keeps the company legal, cheap to run and fast to ship. Regulated capabilities (wallets, payouts on own account, bank-partnered FX) arrive only as licences are obtained.

### 1.1 What changed from v1.0

| Area | v1.0 | v2.0 |
| --- | --- | --- |
| Positioning | "Near-zero-fee payment network" | "Raast-native merchant and exporter operating system" |
| Revenue | FX netting spread, float yield | SaaS subscription, platform fee, payouts, partner revenue share; bank-partnered FX later |
| Money custody | AegisPay wallets from day one | None until EMI licence; partner holds funds |
| Tier 3 FX netting pool | Core engine | Removed (requires authorised-dealer status) |
| Virtual-asset bridge | Phase 1.5 | Phase 5, optional, licence-gated |
| Card acquiring | Own ISO 8583 switch with stand-in processing | Cards through partner PSP using open-source orchestration |
| Availability target | 99.999% | 99.9% MVP, 99.95-99.99% licensed |
| Throughput target | 10,000 TPS | 50 TPS sustained, 200 TPS burst (MVP) |
| First release | Ledger, wallet, switch, risk engine, FX | Checkout, dashboard, API, reconciliation, invoicing |

## 2. Problem and opportunity

### 2.1 Problems

| Pain | Who feels it | Today |
| --- | --- | --- |
| Raast acceptance is "a sticker on the counter" | Online and omnichannel merchants | Static QR from the bank; no per-order QR, no API, no webhook; staff check payments by looking at SMS alerts |
| Reconciliation is manual | Merchants, accountants | Bank statements matched to orders by hand in spreadsheets |
| Gateways are costly and slow to settle | E-commerce merchants | Card and wallet gateways advertise roughly 2-2.5% MDR with T+1 or later settlement (marketing figures, **Unverified**) |
| Cash on delivery dominates | E-commerce merchants | High return rates and cash-handling cost |
| Getting paid from abroad is confusing | Freelancers, small IT exporters | Unclear real cost across banks, Payoneer and informal channels; paperwork for banks; tax records scattered |
| Informal USD/USDT conversion is risky | Retail users | Account freezes after disputes with unknown counterparties |

### 2.2 Market evidence (verified unless marked)

| Metric | Figure | Period |
| --- | --- | --- |
| Raast total | 2,755.2M transactions, PKR 80.05 trillion | FY26 (provisional) |
| Raast P2M | 182.5M transactions, PKR 994.4 billion (FY25: 4.9M, PKR 14.9 billion) | FY26 |
| Average P2M ticket | About PKR 5,450 (derived) | FY26 |
| QR-enabled merchants | 3,836,522 (FY25: 1,092,044) | FY26 |
| Retail payments that are digital | 92% of 14.3 billion | FY26 |
| Payment cards | 66.7M, of which 87% debit and 5% credit | Q2 FY26 |
| Freelancer remittances | USD 1.76 billion (+78%) | FY26 |
| IT/ITeS exports | USD 4.6 billion (+21%) | FY26 |

**Reading the numbers.** Pakistan is an account-to-account country, not a card country. P2M growth was helped by an SBP subsidy; whether it holds without a formally renewed subsidy is the main market uncertainty. Fees on the rail itself are capped and thin, so the product must earn from software value.

### 2.3 Why now

- Raast P2M adoption has created millions of QR merchants who have no software around the payment.
- SBP's April 2026 reforms replaced per-transaction Form R filing with a one-time declaration for IT firms and freelancers and raised the Form R threshold to above USD 25,000 (verified; obligations sit with the bank).
- SBP Regulatory Sandbox Cohort 2 is open until 30 November 2026.
- Stripe and PayPal are still not available to Pakistani businesses (verified October 2026).

## 3. Vision, goals and non-goals

**Vision.** Every Pakistani business can accept, track and reconcile digital payments as easily as a business in London or Singapore, and every exporter knows exactly what they earned and what it cost.

**Mission for Phases 0-2.** Make Raast acceptance programmable and self-reconciling, without AegisPay ever touching customer funds.

### 3.1 Goals and success metrics

| Goal | Metric | Phase 1 target (Proposed) | Phase 2 target (Proposed) |
| --- | --- | --- | --- |
| Easy | Median time from sign-up to first sandbox payment | Under 10 minutes | Under 5 minutes |
| Fast | Time from customer approval to merchant webhook | Under 5 s p95 (partner-dependent) | Under 3 s p95 |
| Accurate | Auto-reconciliation match rate | 98% or higher | 99.5% or higher |
| Reliable | API availability | 99.9% | 99.9% |
| Safe | Unexplained ledger breaks | Zero | Zero |
| Adopted | Live merchants; monthly payment volume | 20-50 merchants | 300 merchants; PKR 300M per month |
| Loved | Merchant NPS; support tickets per 1,000 payments | NPS 40+ | NPS 50+; under 5 tickets |
| Sustainable | Paying merchants; MRR | 10 paying | MRR covers infrastructure and support |

Volume targets must be reset once the sandbox or partner sets pilot limits.

### 3.2 Non-goals (until the stated phase)

- Holding customer funds or issuing wallets (Phase 4, EMI licence).
- Any foreign-exchange dealing on AegisPay's own books (never; partner bank only).
- Earning yield on customer balances (not planned).
- Building a card switch, ISO 8583 processing or stand-in authorisation (not planned before year 3).
- Virtual-asset services (Phase 5, optional, PVARA licence).
- Consumer lending. Working capital is offered through bank or NBFC partners only.

## 4. Personas and jobs to be done

| Persona | Job to be done | Success looks like | Must-have features |
| --- | --- | --- | --- |
| **Sana**, D2C store owner (WooCommerce) | Offer Raast at checkout and cut COD | Customer pays by QR; order marks itself paid; settlement matches orders | Woo plugin, dynamic QR, webhooks, reconciliation |
| **Bilal**, SaaS founder selling in PKR | Collect recurring and one-off invoices | Payment links and RTP that confirm automatically; clean exports | API, payment links, RTP, CSV and accounting export |
| **Imran**, retail and restaurant owner | Know which table or order paid | Per-order QR on a counter screen; cashier sees a green tick | Counter mode (PWA), dynamic QR, daily summary |
| **Amna**, freelance developer | Invoice a US client and keep clean records | Professional invoice, real cost comparison, documents her bank accepts | Invoicing, true-cost calculator, compliance pack |
| **Zara**, developer at an agency | Integrate in an afternoon | Clear docs, test keys, simulator, sample code | Sandbox, SDK, idempotent API, signed webhooks |
| **Farhan**, accountant | Close the books monthly for clients | Settlement reports that tie to the bank statement | Reconciliation reports, exports, multi-merchant access |
| **Compliance lead** (internal) | Prove control to partner and regulator | Clean audit trail, screening evidence, case history | KYB workflow, screening, audit log, case management |

## 5. Product concept

### 5.1 How the money actually moves (Phases 0-2)

**Figure 1 - Who does what in the technical-service-provider model**

```mermaid
flowchart TD
  C["Customer<br/>bank or wallet app"] -->|"Raast payment (PKR)"| PB["Licensed partner<br/>bank or PSP<br/>holds merchant funds"]
  PB -->|"Settlement to merchant account"| MB["Merchant's bank account"]
  M["Merchant site or counter"] -->|"Create payment (API)"| A["AegisPay<br/>software only"]
  A -->|"Request QR or RTP"| PB
  PB -->|"Signed payment notification"| A
  A -->|"Webhook, dashboard, reconciliation"| M
```

AegisPay sends instructions and receives notifications. The partner holds and settles the money. This is what makes the MVP legally shippable.

### 5.2 Cost tiers, restated honestly

| Tier | v2.0 meaning | Available |
| --- | --- | --- |
| A. Raast A2A through partner | Customer pays by Raast; no fee to the customer (SBP rule). Merchant pays the partner's Raast fee, if any, plus AegisPay's software fee. | Phase 1 |
| B. Cards and wallets through partner PSP | Passed through at the partner's rate plus a small platform fee; merchants are nudged to Raast. | Phase 2 |
| C. Closed-loop wallet | Internal transfers at zero marginal cost. Requires an EMI licence. | Phase 4 |
| D. Cross-border collection | Partner bank or licensed corridor operator converts; AegisPay shows the locked all-in cost. | Phase 4-5 |

### 5.3 What we borrow, and from whom

| Reference | We borrow | We do not copy |
| --- | --- | --- |
| Stripe | Developer experience, idempotent API, payment intents, signed webhooks | Card-centric economics |
| Razorpay and other UPI-era companies | Software and services on a free rail | Loss-making consumer incentives |
| Visa and Mastercard | Reliability discipline, dispute process thinking | Building a switch |
| Institutional treasury systems | Daily reconciliation and exposure reporting | A trading book |

## 6. Scope and feature roadmap

| Feature | Phase 1 (MVP) | Phase 2 (Pilot) | Phase 3 (PSP) | Phase 4 (EMI) | Phase 5 |
| --- | --- | --- | --- | --- | --- |
| Merchant sign-up, KYB data capture, partner onboarding hand-off | Must | Improve | | | |
| Payment intents, dynamic Raast QR, Request-to-Pay | Must | | Direct participant | | |
| Hosted checkout page and payment links | Must | Branding | | | |
| Signed webhooks with retry and replay | Must | | | | |
| Dashboard: payments, settlements, team roles, API keys | Must | Analytics | | | |
| Shadow ledger and automatic reconciliation | Must | Intraday | | Real wallet ledger | |
| Refunds (through partner) | Should | Must | | | |
| WooCommerce plugin, JS SDK | Must | Flutter SDK, more plugins | | | |
| Freelancer invoicing, true-cost calculator, compliance pack | Must | Bank integrations | | Collection accounts | |
| Counter mode (PWA) for in-store dynamic QR | Could | Must | | | |
| Payouts and bulk disbursement | | Must (via partner) | Own rails | | |
| Cards and wallets through partner PSP | | Should | Must | | |
| Risk rules, sanctions screening, case management | Basic | Must | ML scoring | | |
| Subscriptions and recurring RTP | | Should | Must | | |
| Working-capital offers (partner lender) | | | Should | Must | |
| Closed-loop wallets | | | | Must | |
| Bank-partnered FX for exporters | | | | Should | Must |
| GCC inbound corridor through partners | | | | | Must |
| Virtual-asset on-ramp or off-ramp | | | | | Optional, licence-gated |

**Explicitly out of scope for the MVP:** wallets, custody, FX, cards, lending, virtual assets, own data-centre footprint.

## 7. Key user journeys

### 7.1 Merchant onboarding

**Figure 2 - Merchant onboarding**

```mermaid
flowchart TD
  A["Sign up with email and phone"] --> B["Test mode is live at once<br/>test API keys issued"]
  B --> C["Enter business details<br/>legal name, NTN, owners, bank account"]
  C --> D["Automated checks<br/>sanctions and PEP screening, data validation"]
  D --> E{"Checks clear?"}
  E -->|"No or uncertain"| F["Manual review by compliance"]
  F --> E
  E -->|"Yes"| G["Hand-off to partner for merchant onboarding"]
  G --> H{"Partner approves?"}
  H -->|"No"| I["Explain reason and next steps"]
  H -->|"Yes"| J["Live keys issued<br/>limits set by tier"]
```

### 7.2 Online checkout with dynamic Raast QR

**Figure 3 - Checkout sequence**

```mermaid
sequenceDiagram
  participant Cu as Customer
  participant Me as Merchant site
  participant Ae as AegisPay API
  participant Pa as Partner bank or PSP
  Me->>Ae: Create payment intent with Idempotency-Key
  Ae->>Pa: Request dynamic QR or RTP
  Pa-->>Ae: QR payload and partner reference
  Ae-->>Me: Payment intent with hosted checkout URL
  Me->>Cu: Show QR or send RTP
  Cu->>Pa: Approve in own banking app
  Pa-->>Ae: Signed credit notification
  Ae->>Ae: Verify, post ledger entry, write outbox event
  Ae-->>Me: Webhook payment_intent.succeeded
  Me-->>Cu: Order confirmed
```

### 7.3 Settlement and reconciliation

**Figure 4 - Daily reconciliation**

```mermaid
flowchart TD
  S["Partner settlement file or statement API"] --> I["Import and normalise"]
  I --> M["Match to ledger entries<br/>by reference, amount, date"]
  M --> R{"All matched?"}
  R -->|"Yes"| OK["Mark settlement reconciled<br/>merchant report ready"]
  R -->|"No"| B["Create break record<br/>missing, extra, or amount differs"]
  B --> Q["Ops queue with suggested fix"]
  Q --> OK
```

### 7.4 Freelancer invoicing (software only)

**Figure 5 - Freelancer flow**

```mermaid
flowchart TD
  A["Create invoice in USD"] --> B["Choose how the client pays<br/>own bank account, existing provider"]
  B --> C["True-cost calculator<br/>compares routes using the user's own quotes"]
  C --> D["Send invoice link to client"]
  D --> E["User marks paid or uploads bank advice"]
  E --> F["Records: income log, export-proceeds evidence, tax summary"]
  F --> G["Compliance pack to share with the bank"]
```

AegisPay does not receive or convert the money in this journey. That changes only in Phase 4-5 with a bank partner.

## 8. Feature specifications

Each feature lists a user story and acceptance criteria. Detailed requirements are in `02_SRS.md`.

### F1 Merchant onboarding and KYB

**Story.** As a merchant, I can test immediately and go live after one verification.

- Test keys work within 60 seconds of sign-up.
- KYB form saves progress; missing items are listed in plain language.
- Screening result and reviewer decision are recorded with a reason.
- Status is always visible: draft, submitted, in review, with partner, live, rejected.

### F2 Payment intents and dynamic Raast QR

**Story.** As a merchant, I create a payment for an exact amount and get a QR that can only pay that order.

- QR is amount-bound and expires at the merchant's chosen time (default 15 minutes).
- The same Idempotency-Key always returns the same payment intent.
- A payment that arrives after expiry is never lost: it is flagged and either accepted within a grace window or queued for refund review.

### F3 Request-to-Pay and payment links

**Story.** As a merchant, I send a link by WhatsApp or SMS and the customer pays from their banking app.

- Link opens a hosted page in Urdu or English with QR and RTP option.
- Link can be single-use or reusable, with optional expiry.

### F4 Webhooks

**Story.** As a developer, I am told about every state change once, reliably.

- HMAC-SHA256 signature over timestamp and body.
- Retries with exponential backoff for 72 hours; manual replay from the dashboard.
- Delivery log shows request, response code and latency.

### F5 Dashboard

**Story.** As an owner, I see what was paid, what settled and what is missing.

- Payments, refunds, settlements, reconciliation status, webhooks, API keys, team roles.
- Export to CSV; accountant role with read-only access across client merchants.

### F6 Reconciliation

**Story.** As an accountant, the settlement report ties to the bank statement without spreadsheets.

- Each settlement shows gross, fees, refunds, net and the list of payments.
- Breaks are categorised (missing in ledger, missing in file, amount differs, duplicate).

### F7 Refunds

**Story.** As a merchant, I refund fully or partly and the customer and my books reflect it.

- Refund never exceeds the captured amount minus prior refunds.
- Ledger uses compensating entries; originals are never edited.

### F8 Plugins and SDKs

**Story.** As a store owner, I install a plugin, paste two keys and accept Raast.

- WooCommerce plugin: order status updates by webhook; refund from the order screen.
- JavaScript SDK and a copy-paste checkout snippet.

### F9 Freelancer toolkit

**Story.** As a freelancer, I invoice professionally and keep records my bank and tax adviser accept.

- Invoice templates, client directory, income log.
- True-cost calculator fed by the user's own quotes and receipts (no unverified savings claims).
- Compliance pack: guidance and document checklist for the bank's one-time declaration and ESFCA retention, with sources.

### F10 Risk and compliance console (internal)

**Story.** As compliance, I can show who was screened, what was flagged and who decided.

- Sanctions and PEP screening at onboarding and on any payout beneficiary.
- Rules for velocity, amount and new-merchant behaviour; cases with maker-checker.
- Tamper-evident audit log.

### F11 Payouts (Phase 2)

**Story.** As a merchant, I pay suppliers or staff in bulk from a file.

- Beneficiary title-fetch before sending; dual approval above a threshold.
- Executed by the partner; AegisPay orchestrates and reconciles.

## 9. Pricing and monetisation (Proposed; validate with 20 design partners)

| Plan | Monthly price | Included | Platform fee per successful payment |
| --- | --- | --- | --- |
| Starter | Free | 100 payments, 1 user, payment links, basic dashboard | None |
| Growth | PKR 4,900 | 2,000 payments, plugins, webhooks, reconciliation, 5 users | 0.20%, capped at PKR 50 |
| Scale | PKR 19,900 | 15,000 payments, payouts, accountant access, priority support | 0.15%, capped at PKR 40 |
| Enterprise | Custom | Volume, SLA, dedicated onboarding | Negotiated |
| Freelancer toolkit | Free; Pro at PKR 990 | Invoices, calculator; Pro adds unlimited clients and tax summaries | None |

Notes:

- SBP's subsidy circular let regulated entities charge merchants up to 0.25% on top of the subsidy. AegisPay is not a regulated entity in Phases 0-2, so its charge is a **software fee billed by AegisPay**, separate from any fee the partner charges. Counsel and the partner must confirm the structure.
- Customers are never charged for paying by Raast.
- Later revenue lines: payout fees, partner revenue share on cards, referral fees from partner lenders, bank-partnered FX share.

### 9.1 Honest unit economics

At the FY26 average P2M ticket of about PKR 5,450, a 0.20% platform fee is about PKR 11 per payment. A merchant doing 2,000 payments a month yields roughly PKR 4,900 subscription plus PKR 21,800 in fees, about PKR 26,700 (around USD 95). Three hundred such merchants is about USD 28,500 a month. **The business works on subscriptions and services, not on rail fees.** This is consistent with what happened in India after UPI went zero-MDR.

## 10. Regulatory dependencies by phase

| Phase | AegisPay's legal role | What must exist first |
| --- | --- | --- |
| 0-1 | Software vendor to merchants; technical service provider to a licensed partner | SECP company; partner agreement; counsel opinion on the TSP model |
| 2 | Same, within SBP sandbox if admitted | Sandbox admission terms; second partner |
| 3 | SBP-authorised PSP | PKR 200M paid-up capital, 10% security deposit, fit-and-proper approvals (verified figures) |
| 4 | EMI | PKR 200M start-up capital scaling with outstanding e-money; in-principle, pilot, commercial stages |
| 5 | Optional VASP | PVARA licence; capital by category (Broker-Dealer PKR 75M; Transfer and Settlement PKR 200M; Exchange PKR 500M) |

Feature flags in the product enforce this table: a capability cannot be switched on in production unless its authorisation record exists.

## 11. Go-to-market summary

Design partners first (20 merchants, 50 freelancers), then WooCommerce agencies and accountants as channels, then developer-led growth. Positioning against "free Raast from my bank": per-order QR, links, webhooks, reconciliation and one dashboard. Full plan in `10_GTM_MARKETING.md`.

## 12. Release criteria

| Gate | Criteria |
| --- | --- |
| Alpha (internal) | Ledger invariants pass property tests; simulator covers success, timeout, duplicate and late-payment cases; API contract frozen |
| Design-partner beta | Partner agreement signed; counsel sign-off; 5 merchants in test mode; reconciliation clean for 14 consecutive days in partner sandbox |
| Pilot go-live | Partner production approval; penetration test with no open critical or high findings; on-call rota; incident runbook rehearsed; backup restore tested |
| General availability | 99.9% availability over 60 days; match rate at or above 99%; support SLAs published; pricing validated |
| Phase 3 entry | Capital committed for PSP application; in-country production hosting contracted; unit economics positive per merchant |

## 13. Risks and open questions (summary)

| Risk or question | Severity | Plan |
| --- | --- | --- |
| No partner gives API access to dynamic Raast QR and RTP on workable terms | Critical | Approach several partners in parallel; sandbox application; fall back to payment links on a partner's hosted page |
| Operating outside the legal perimeter | Critical | TSP model; counsel sign-off per feature; feature flags tied to authorisations |
| P2M growth slows if the subsidy is not renewed | High | Price on software value; diversify with freelancer toolkit and payouts |
| Banks improve their own merchant tools | Medium | Multi-bank dashboard, plugins and developer experience as the moat |
| Thin revenue per merchant | High | Subscriptions, payouts, partner lending referrals |
| Team stretched across too many features | High | Strict MVP; one wedge at a time |

The full register and the questions for counsel are in `12_RISK_REGISTER_OPEN_QUESTIONS.md`.

## Appendix A: Competitive landscape

| Player | Model | Verified points | Wedge for AegisPay |
| --- | --- | --- | --- |
| PayFast | SBP-approved PSP gateway | Commercial approval May 2021; early on Raast P2M | Better developer experience and reconciliation; possible partner |
| Safepay | PSP gateway | Commercial approval April 2025; listed as a Shopify provider | Possible partner; WooCommerce and Raast-first focus |
| Bank gateways and bank Raast QR | Acquirers | Bank Alfalah publishes 0% MDR on Raast QR with T+1 settlement | Software layer across banks |
| JazzCash, Easypaisa | Wallet and digital bank | Easypaisa holds a digital retail bank licence | Distribution giants; integrate as payment methods later |
| NayaPay, SadaPay | EMIs | SadaPay acquired by Papara in 2024 | Shows difficulty of consumer EMI economics |
| Haball | B2B payments and financing | USD 52M pre-Series A, mostly strategic financing from Meezan Bank | Bank-as-strategic-investor template |
| Stripe, PayPal | Global | Not available to Pakistani businesses | Gap persists for local-currency acceptance |

## Appendix B: Glossary

| Term | Meaning |
| --- | --- |
| A2A | Account-to-account payment |
| P2M | Person-to-merchant payment |
| RTP | Request-to-Pay: the merchant sends a request the customer approves in their own app |
| TSP | Technical service provider: supplies software to a licensed institution and does not hold funds |
| PSP / PSO | Payment service provider / payment system operator, authorised by SBP |
| EMI | Electronic money institution, licensed by SBP |
| ESFCA | Exporters' Special Foreign Currency Account |
| AD | Authorised dealer (a bank authorised to deal in foreign exchange) |
| PVARA | Pakistan Virtual Assets Regulatory Authority |
| KYB | Know your business (merchant due diligence) |
