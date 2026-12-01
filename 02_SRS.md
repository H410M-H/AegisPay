# AegisPay — Software Requirements Specification v2.0

| Field | Value |
| --- | --- |
| Document ID | AEGIS-SRS-002 |
| Version | 2.0 (supersedes AEGIS-SRS-001 v1.0) |
| Date | 16 November 2026 |
| Status | Draft for engineering, security, compliance and partner review |
| Structure | Follows ISO/IEC/IEEE 29148 |
| Companion documents | `01_PRD.md`, `03_ARCHITECTURE.md`, `04_IMPLEMENTATION_PLAN.md` |

## 1. Introduction

### 1.1 Purpose

This document defines the functional, non-functional, interface, data and compliance requirements for AegisPay. Requirement identifiers are stable and are used for traceability to tests.

### 1.2 Scope

AegisPay is a merchant and exporter platform built on licensed payment partners.

- **In scope, Phase 1 (MVP):** merchant onboarding and KYB capture, payment intents, dynamic Raast QR and Request-to-Pay through a partner, hosted checkout, payment links, webhooks, dashboard, shadow ledger, reconciliation, refunds, WooCommerce plugin, JavaScript SDK, freelancer invoicing toolkit, sandbox with rail simulator, audit log.
- **In scope, Phase 2:** payouts through partner, cards and wallets through a partner PSP, risk rules and case management, counter mode, second partner, Flutter SDK.
- **Deferred and licence-gated:** direct Raast participation (Phase 3), closed-loop wallets (Phase 4), bank-partnered FX (Phase 4-5), virtual assets (Phase 5, optional).
- **Out of scope:** FX dealing on own books, float investment, card switching, consumer lending.

### 1.3 Definitions

See Appendix B. Key terms: **partner** (the licensed bank or PSP that holds and moves funds), **rail connector** (the software adapter to a partner), **shadow ledger** (AegisPay's double-entry record of money held at the partner), **break** (a reconciliation mismatch).

### 1.4 References

- SBP Annual Payment Systems Review FY26; PSP&OD Circular No. 01 of 2025 (Raast Participation Criteria); PSP&OD Circular No. 03 of 2025 (Raast P2M subsidy); EPD Circular Letter No. 07 of 2026; SBP Licensing Handbook 2026 (BPRD Circular No. 03 of 2026); SBP Framework on Outsourcing to Cloud Service Providers (2023). Status of each is in `11_MARKET_REGULATORY_FACTCHECK.md`.
- Standards: ISO 20022 (pacs.008, pacs.002, pain.013, pain.014, camt.053, camt.054), EMVCo merchant-presented QR, PCI DSS v4.0.1, OWASP ASVS, TLS 1.3, RFC 9457 (problem details).

### 1.5 Requirement conventions

Priority: **M** = must (phase stated), **S** = should, **C** = could. "Shall" marks a testable requirement. The phase column shows the first phase in which the requirement applies.

## 2. Overall description

### 2.1 Product perspective

**Figure 1 - System context**

```mermaid
flowchart LR
  subgraph Users
    MER["Merchant staff"]
    DEV["Merchant developer"]
    CUS["Paying customer"]
    FRE["Freelancer or exporter"]
    OPS["AegisPay ops and compliance"]
  end
  AEG["AegisPay platform<br/>API, dashboard, checkout, ledger, reconciliation"]
  subgraph External
    PAR["Licensed partner<br/>bank or PSP"]
    RAA["Raast<br/>operated by RPP"]
    SCR["Sanctions and PEP data"]
    MSG["SMS, email, WhatsApp providers"]
    ECO["WooCommerce and other store platforms"]
  end
  MER --> AEG
  DEV --> AEG
  FRE --> AEG
  OPS --> AEG
  CUS -->|"pays in own bank app"| RAA
  AEG <-->|"QR, RTP, notifications, statements"| PAR
  PAR <--> RAA
  AEG --> SCR
  AEG --> MSG
  ECO <--> AEG
```

### 2.2 Product functions

| Capability | Summary | Phase |
| --- | --- | --- |
| Onboarding and KYB | Business data capture, screening, review, partner hand-off | 1 |
| Payments | Payment intents, dynamic QR, RTP, hosted checkout, links | 1 |
| Ledger | Double-entry shadow ledger with database-enforced invariants | 1 |
| Reconciliation | Import partner files, match, manage breaks | 1 |
| Webhooks and events | Outbox-driven, signed, retried, replayable | 1 |
| Developer platform | Keys, sandbox, simulator, SDK, plugin, docs | 1 |
| Freelancer toolkit | Invoices, cost calculator, compliance pack | 1 |
| Refunds and disputes | Full and partial refunds through partner | 1-2 |
| Payouts | Single and bulk payouts through partner | 2 |
| Risk and compliance | Rules, screening, cases, audit | 1-2 |
| Cards and wallets | Through partner PSP using an orchestration layer | 2 |
| Wallets, FX | Licence-gated | 4+ |

### 2.3 User classes

| Class | Description | Key needs |
| --- | --- | --- |
| Merchant owner or admin | Controls the account | Payments, settlements, team, keys |
| Merchant operator | Cashier or support agent | Create payment, see status, refund within limits |
| Accountant | External, read-only across clients | Reports and exports |
| Developer | Integrates the API | Docs, sandbox, logs |
| Freelancer or exporter | Uses the toolkit | Invoices, records |
| AegisPay support | First-line help | Read access, replay webhooks |
| AegisPay compliance | Reviews and decides | Cases, screening, audit |
| AegisPay finance and ops | Reconciliation and settlement oversight | Breaks queue, ledger views |
| Partner or regulator | Oversight | Evidence, reports |

### 2.4 Operating environment

- Application: TypeScript on Node.js (current LTS), Fastify for the public API, Next.js for dashboard and hosted checkout. Phase 3 introduces a Rust money-core service (see `05_TECH_STACK_RUST_COMPARISON.md`).
- Data: PostgreSQL 16 or later (primary with synchronous standby from pilot), Valkey for caching and rate limits, object storage for files.
- Hosting: offshore for development and synthetic data only; in-country hosting for anything containing real customer or transaction data from pilot onward (see `08_INFRA_DEPLOYMENT.md`).

### 2.5 Constraints

- **CON-1** AegisPay shall not hold, pool or convert customer funds before the relevant licence exists.
- **CON-2** Customers shall not be charged for Raast payments (SBP direction).
- **CON-3** Production personal data and transaction data shall be stored in Pakistan from pilot onward unless SBP or counsel confirms otherwise.
- **CON-4** No card number (PAN) shall enter AegisPay systems; cards are captured on the partner's or orchestration vault's hosted fields.
- **CON-5** At most two backend languages.

### 2.6 Assumptions and dependencies

- **ASM-1** At least one licensed partner provides API access for dynamic Raast QR and/or RTP, signed payment notifications and settlement statements. **Unverified until a partner signs.**
- **ASM-2** The partner performs regulated merchant onboarding; AegisPay collects data and supports it.
- **ASM-3** Counsel confirms the TSP model and the software-fee structure.
- **ASM-4** Partner message formats may differ from ISO 20022; the connector layer isolates this.

## 3. System overview

Architecture is detailed in `03_ARCHITECTURE.md`. The system is a **modular monolith**: one deployable API process with strictly separated modules, one PostgreSQL database with a schema per module, a background worker process, and the Next.js web applications.

**Figure 2 - Logical modules**

```mermaid
flowchart TB
  subgraph Web["Web applications (Next.js)"]
    DASH["Merchant dashboard"]
    CHK["Hosted checkout and links"]
    BO["Back-office console"]
  end
  subgraph API["API process: Fastify modular monolith"]
    IAM["identity<br/>tenants, users, keys, RBAC"]
    ONB["onboarding<br/>KYB, screening"]
    PAY["payments<br/>intents, refunds, state machine"]
    LED["ledger<br/>accounts, entries, postings"]
    CON["connectors<br/>partner adapters"]
    REC["reconciliation"]
    EVT["events<br/>outbox, webhooks"]
    RSK["risk<br/>rules, cases"]
    INV["invoicing<br/>freelancer toolkit"]
    AUD["audit<br/>hash-chained log"]
  end
  IAM ~~~ REC
  ONB ~~~ EVT
  PAY ~~~ RSK
  LED ~~~ INV
  CON ~~~ AUD
  subgraph Jobs["Worker process"]
    W1["outbox relay"]
    W2["webhook delivery"]
    W3["expiry and reconciliation jobs"]
  end
  DB[("PostgreSQL")]
  VK[("Valkey")]
  EXT["Partner APIs"]
  Web --> API
  API --> DB
  API --> VK
  Jobs --> DB
  API --> EXT
```

## 4. Functional requirements

### 4.1 Identity, tenancy and access (FR-IAM)

| ID | Requirement | Pri | Phase |
| --- | --- | --- | --- |
| FR-IAM-1 | The system shall isolate every merchant's data by `merchant_id`, enforced by PostgreSQL row-level security as well as application checks. | M | 1 |
| FR-IAM-2 | The system shall support roles: owner, admin, operator, developer, accountant (read-only), plus internal roles support, compliance, finance, superadmin. | M | 1 |
| FR-IAM-3 | Staff and merchant users shall authenticate with password plus a second factor (TOTP); internal users shall always require a second factor. | M | 1 |
| FR-IAM-4 | The system shall issue API keys per merchant and per mode (test, live): a publishable key for client use and secret keys for servers. Secret keys shall be shown once and stored only as a hash. | M | 1 |
| FR-IAM-5 | Secret keys shall be revocable and rotatable with an overlap period. Restricted keys with scoped permissions shall be supported. | S | 2 |
| FR-IAM-6 | Sensitive actions (refund above limit, payout approval, bank-account change, limit change, rule change) shall require maker-checker approval by two different users. | M | 1 |
| FR-IAM-7 | Test mode and live mode shall be fully separated: different keys, data and connector endpoints. | M | 1 |

### 4.2 Onboarding and KYB (FR-ONB)

| ID | Requirement | Pri | Phase |
| --- | --- | --- | --- |
| FR-ONB-1 | The system shall let a merchant use test mode immediately after email and phone verification. | M | 1 |
| FR-ONB-2 | The system shall collect KYB data: legal name, business type, registration or NTN, beneficial owners, address, settlement bank account (IBAN), website or store, expected volumes, and supporting documents. | M | 1 |
| FR-ONB-3 | The system shall screen the business and its owners against sanctions, PEP and domestic proscribed-person lists at onboarding and on list updates. | M | 1 |
| FR-ONB-4 | Screening hits and low-confidence data shall create a compliance case; a decision shall record reviewer, reason and timestamp. | M | 1 |
| FR-ONB-5 | The system shall export the onboarding pack to the partner in the partner's required format and track partner status. | M | 1 |
| FR-ONB-6 | The system shall assign a limit tier (per-payment, daily, monthly) and enforce it when payments are created. | M | 1 |
| FR-ONB-7 | Individual identity verification through NADRA shall be integrated when an approved access route exists. | S | 2-3 |

### 4.3 Payments (FR-PAY)

| ID | Requirement | Pri | Phase |
| --- | --- | --- | --- |
| FR-PAY-1 | The system shall create a payment intent with amount, currency (PKR), merchant order reference, description, expiry, allowed methods and metadata. | M | 1 |
| FR-PAY-2 | For Raast, the system shall obtain from the partner a dynamic, amount-bound QR payload and/or a Request-to-Pay, and shall store the partner reference. | M | 1 |
| FR-PAY-3 | The system shall expose a hosted checkout page per payment intent, localised in Urdu and English, that shows the QR, RTP option, amount, merchant name and countdown. | M | 1 |
| FR-PAY-4 | Payment intents shall follow the state machine in section 8.1; every transition shall be validated, atomic and audited. | M | 1 |
| FR-PAY-5 | Partner notifications shall be authenticated (signature or mutual TLS and allow-listed source), de-duplicated by partner event identifier, and processed idempotently. | M | 1 |
| FR-PAY-6 | A payment received after the intent expired shall be recorded, flagged `late`, and auto-accepted within a configurable grace window or routed to refund review. No received payment shall be discarded. | M | 1 |
| FR-PAY-7 | A payment whose amount differs from the intent shall be recorded and flagged `amount_mismatch` for review; it shall not mark the intent succeeded. | M | 1 |
| FR-PAY-8 | A payment with an unknown reference shall be posted to a suspense account and raised to operations. | M | 1 |
| FR-PAY-9 | If no notification arrives, the system shall poll the partner status API with backoff until the intent reaches a final state or expiry plus grace. | M | 1 |
| FR-PAY-10 | The system shall support payment links: single-use or reusable, optional expiry and maximum uses. | M | 1 |
| FR-PAY-11 | The system shall support full and partial refunds through the partner; the sum of refunds shall never exceed the captured amount. | S | 1 |
| FR-PAY-12 | The system shall support card and wallet methods through a partner PSP using hosted fields, without handling PAN. | S | 2 |
| FR-PAY-13 | The system shall support recurring Request-to-Pay schedules. | C | 2 |

### 4.4 Ledger (FR-LED)

| ID | Requirement | Pri | Phase |
| --- | --- | --- | --- |
| FR-LED-1 | Every money event shall be recorded as a journal entry with two or more postings whose debits equal credits per currency. The database shall reject an unbalanced entry. | M | 1 |
| FR-LED-2 | Postings shall be append-only. Update and delete shall be impossible for application roles. Corrections shall be reversing entries that reference the original. | M | 1 |
| FR-LED-3 | Amounts shall be stored as 64-bit integers in minor units with an ISO 4217 currency code. Floating-point types shall not be used for money anywhere. | M | 1 |
| FR-LED-4 | Each journal entry shall carry a unique idempotency key; re-posting the same key shall return the original entry. | M | 1 |
| FR-LED-5 | Account balances shall be projections maintained in the same transaction as the postings and shall be recomputable from postings. | M | 1 |
| FR-LED-6 | Accounts that must not go negative shall be protected by a database check. | M | 1 |
| FR-LED-7 | In Phases 1-3 the ledger is a shadow ledger: it mirrors funds held at the partner. The chart of accounts shall be designed so the same ledger becomes the system of record under an EMI licence without schema change. | M | 1 |
| FR-LED-8 | Pending amounts (holds) shall be modelled as entries against pending accounts, not as mutable flags. | M | 2 |
| FR-LED-9 | A nightly job shall verify: all entries balance, balances equal the sum of postings, and no posting was altered (hash check). Any failure shall page on-call. | M | 1 |

### 4.5 Reconciliation and settlement (FR-REC)

| ID | Requirement | Pri | Phase |
| --- | --- | --- | --- |
| FR-REC-1 | The system shall import partner settlement files or statement API data at least daily, and store the raw file immutably. | M | 1 |
| FR-REC-2 | The system shall match partner lines to ledger entries by partner reference, amount and date, with deterministic rules first and tolerance rules second. | M | 1 |
| FR-REC-3 | Unmatched or differing items shall create break records typed as: missing in ledger, missing in file, amount differs, duplicate, fee differs. | M | 1 |
| FR-REC-4 | Operations shall resolve breaks through explicit actions (link, adjust with reversing entry, escalate to partner); each action is audited. | M | 1 |
| FR-REC-5 | The system shall produce a settlement report per merchant per settlement: gross, fees, refunds, net, and constituent payments, exportable as CSV. | M | 1 |
| FR-REC-6 | A settlement shall not be marked reconciled while it has open breaks. | M | 1 |
| FR-REC-7 | Intraday reconciliation shall be supported where the partner provides intraday data. | S | 2 |

### 4.6 Events and webhooks (FR-EVT)

| ID | Requirement | Pri | Phase |
| --- | --- | --- | --- |
| FR-EVT-1 | Domain events shall be written to an outbox table in the same database transaction as the state change they describe. | M | 1 |
| FR-EVT-2 | Merchants shall register webhook endpoints (HTTPS only) and choose event types. | M | 1 |
| FR-EVT-3 | Each delivery shall be signed with HMAC-SHA256 over `timestamp.body` using a per-endpoint secret; the timestamp shall be included to prevent replay. | M | 1 |
| FR-EVT-4 | Failed deliveries shall be retried with exponential backoff and jitter for 72 hours, then marked failed and surfaced in the dashboard. | M | 1 |
| FR-EVT-5 | Merchants shall be able to view delivery attempts and replay any event. An events API shall allow polling as a fallback. | M | 1 |
| FR-EVT-6 | Event delivery is at-least-once; every event shall carry a unique identifier so consumers can de-duplicate. | M | 1 |
| FR-EVT-7 | Webhook targets shall be validated to prevent server-side request forgery (no private, loopback or link-local addresses; re-check after DNS resolution). | M | 1 |

### 4.7 Public API and developer platform (FR-DEV)

| ID | Requirement | Pri | Phase |
| --- | --- | --- | --- |
| FR-DEV-1 | Every mutating endpoint shall accept an `Idempotency-Key` header. Replays with the same key and same body shall return the stored response; the same key with a different body shall return HTTP 409. Keys are retained for at least 24 hours. | M | 1 |
| FR-DEV-2 | The API shall be REST over HTTPS, JSON, versioned by path (`/v1`), described by an OpenAPI 3.1 document generated from code. | M | 1 |
| FR-DEV-3 | Errors shall use a stable machine-readable structure (type, code, message, parameter, request identifier). | M | 1 |
| FR-DEV-4 | List endpoints shall use cursor pagination. | M | 1 |
| FR-DEV-5 | Rate limits shall apply per key, with standard headers and HTTP 429 on excess. | M | 1 |
| FR-DEV-6 | A sandbox shall be available with test keys and a rail simulator that can produce success, decline, timeout, duplicate notification, late payment and amount mismatch on demand. | M | 1 |
| FR-DEV-7 | The platform shall ship a JavaScript/TypeScript SDK and a WooCommerce plugin. | M | 1 |
| FR-DEV-8 | The platform shall ship a Flutter SDK and further plugins as demand shows. | S | 2 |
| FR-DEV-9 | Request logs (without secrets or personal data beyond what is necessary) shall be visible to the merchant developer for 30 days. | S | 1 |

### 4.8 Risk and compliance (FR-RSK)

| ID | Requirement | Pri | Phase |
| --- | --- | --- | --- |
| FR-RSK-1 | The system shall evaluate configurable rules on payment creation and on payout: per-payment and cumulative limits, velocity, new-merchant ramp, unusual hours, repeated failures. | M | 1 |
| FR-RSK-2 | A rule outcome shall be allow, review or block, with reason codes stored against the decision. | M | 1 |
| FR-RSK-3 | The system shall provide case management: queue, assignment, notes, attachments, decision with maker-checker. | M | 2 |
| FR-RSK-4 | Rule changes shall require maker-checker and shall be versioned. | M | 2 |
| FR-RSK-5 | Payout beneficiaries shall be screened before the first payout and on list updates. | M | 2 |
| FR-RSK-6 | The system shall export data needed by the partner for suspicious-transaction and currency-transaction reporting. Direct goAML submission is required only once AegisPay is itself a reporting entity. | S | 2-3 |
| FR-RSK-7 | Risk decision latency shall be under 100 ms at p95 in Phases 1-2. | M | 1 |
| FR-RSK-8 | Machine-learning scoring and graph analysis for mule detection shall be added only when labelled data exists. | C | 3 |

### 4.9 Payouts (FR-PO)

| ID | Requirement | Pri | Phase |
| --- | --- | --- | --- |
| FR-PO-1 | The system shall create single and bulk payouts executed by the partner, with file upload and validation. | M | 2 |
| FR-PO-2 | The system shall perform a beneficiary title fetch where the partner supports it and show the result before approval. | M | 2 |
| FR-PO-3 | Payouts above a configurable amount, and all bulk files, shall require a second approver. | M | 2 |
| FR-PO-4 | New merchants shall have payout delay and limits that relax with history. | M | 2 |
| FR-PO-5 | Payout states and ledger entries shall follow section 8.2. | M | 2 |

### 4.10 Freelancer toolkit (FR-INV)

| ID | Requirement | Pri | Phase |
| --- | --- | --- | --- |
| FR-INV-1 | The system shall create, send and track invoices in foreign currency with a shareable link and PDF. | M | 1 |
| FR-INV-2 | The system shall record receipts entered by the user with supporting documents. It shall not receive the funds. | M | 1 |
| FR-INV-3 | The cost calculator shall compare routes using rates and fees supplied by the user or by published sources, each shown with its source and date. No savings claim shall be shown without a source. | M | 1 |
| FR-INV-4 | The system shall produce an income summary by period and client for the user's tax adviser. | M | 1 |
| FR-INV-5 | The compliance pack shall present guidance and a checklist for the bank's one-time declaration and ESFCA retention, linking to the SBP instruments. Purpose or scheme codes shall be those supplied by the user's bank; the system shall not invent codes. | M | 1 |

### 4.11 Administration, audit and reporting (FR-ADM)

| ID | Requirement | Pri | Phase |
| --- | --- | --- | --- |
| FR-ADM-1 | Every administrative and money-affecting action shall be written to a tamper-evident audit log in which each record contains the hash of the previous record. | M | 1 |
| FR-ADM-2 | The back-office shall show operational health: payment success rate, notification lag, webhook backlog, reconciliation breaks, job failures. | M | 1 |
| FR-ADM-3 | Capabilities that require an authorisation (payouts, cards, wallets, FX, virtual assets) shall be controlled by feature flags that cannot be enabled in live mode without a recorded authorisation reference and maker-checker approval. | M | 1 |
| FR-ADM-4 | The system shall generate partner and regulator reports from ledger data as required by agreements. | S | 2 |
| FR-ADM-5 | Internal access to merchant data shall be logged with reason. | M | 1 |

### 4.12 Licence-gated capabilities (specified at outline level)

| ID | Requirement | Gate |
| --- | --- | --- |
| FR-WAL-1 | Closed-loop wallets with instant internal transfers on the same ledger. | EMI licence |
| FR-RAA-1 | Direct Raast connectivity as PISP or indirect participant using ISO 20022 messages with signed payloads. | SBP participation approval |
| FR-FX-1 | Locked FX quote (30-60 seconds) sourced from the partner bank; AegisPay displays all-in cost and never holds an FX position. | Bank agreement; counsel sign-off |
| FR-VA-1 | Virtual-asset conversion. | PVARA licence |

## 5. External interface requirements

### 5.1 Partner and third-party interfaces

| ID | Interface | Protocol | Requirement |
| --- | --- | --- | --- |
| INT-1 | Partner payments API | HTTPS REST, mutual TLS where offered | Create QR and RTP, query status, refund; idempotent on our reference |
| INT-2 | Partner notifications | HTTPS callback | Verify signature or client certificate; allow-list source; respond 2xx only after durable write |
| INT-3 | Partner statements | SFTP file or API (CSV, camt.053 or proprietary) | Daily at minimum; checksum and immutable storage |
| INT-4 | Sanctions and PEP data | Self-hosted screening service | Scheduled list refresh; versioned lists |
| INT-5 | Messaging | SMS, email, WhatsApp provider APIs | Delivery status tracked; no sensitive data in messages |
| INT-6 | Store platforms | Plugin APIs and webhooks | WooCommerce first |
| INT-7 | Card and wallet orchestration (Phase 2) | Open-source orchestrator API | Hosted fields; tokens only |
| INT-8 | Raast direct (Phase 3) | ISO 20022 over secured channel | Specifications available only after SBP NDA |

### 5.2 Public API

Authentication is `Authorization: Bearer <secret key>`. Core resources:

| Resource | Main operations |
| --- | --- |
| `/v1/payment_intents` | create, retrieve, list, cancel |
| `/v1/payment_links` | create, retrieve, list, deactivate |
| `/v1/refunds` | create, retrieve, list |
| `/v1/payouts` (Phase 2) | create, retrieve, list, cancel |
| `/v1/customers` | create, retrieve, update, list |
| `/v1/settlements` | retrieve, list, download report |
| `/v1/balance` | retrieve (shadow balance at partner) |
| `/v1/events` | retrieve, list |
| `/v1/webhook_endpoints` | create, update, delete, list, rotate secret |
| `/v1/invoices` | create, send, retrieve, list, record receipt |

Example request and response:

```http
POST /v1/payment_intents
Authorization: Bearer sk_test_...
Idempotency-Key: 6f1c2a3e-order-10432
Content-Type: application/json

{
  "amount": 545000,
  "currency": "PKR",
  "order_reference": "ORD-10432",
  "methods": ["raast_qr", "raast_rtp"],
  "expires_in": 900,
  "metadata": { "cart_id": "c_981" }
}
```

```json
{
  "id": "pi_01JCE7Q8ZK3W",
  "object": "payment_intent",
  "status": "awaiting_payment",
  "amount": 545000,
  "currency": "PKR",
  "order_reference": "ORD-10432",
  "checkout_url": "https://pay.example/c/pi_01JCE7Q8ZK3W",
  "raast": { "qr_payload": "0002010102...", "expires_at": "2027-02-01T10:15:00Z" },
  "livemode": false,
  "created_at": "2027-02-01T10:00:00Z"
}
```

`amount` is in minor units (paisa): 545000 means PKR 5,450.00.

Error format:

```json
{
  "error": {
    "type": "invalid_request",
    "code": "amount_below_minimum",
    "message": "Amount must be at least 100 (PKR 1.00).",
    "param": "amount",
    "request_id": "req_01JCE7R2M9"
  }
}
```

Retry rules: 4xx responses are not retried except 409 (in-progress idempotent request) and 429; 5xx and timeouts are safe to retry with the same Idempotency-Key.

Webhook event types (Phase 1): `payment_intent.succeeded`, `payment_intent.failed`, `payment_intent.expired`, `payment_intent.flagged`, `refund.succeeded`, `refund.failed`, `settlement.reconciled`, `merchant.status_changed`.

### 5.3 User interfaces

- Merchant dashboard (responsive web), hosted checkout (mobile-first, loads under 2 seconds on a 3G-class connection), counter mode (installable PWA), back-office console.
- Urdu and English at launch; right-to-left layout for Urdu; WCAG 2.1 AA target.

## 6. Non-functional requirements

| ID | Category | Requirement | Phase 1-2 target | Licensed target (Phase 3+) |
| --- | --- | --- | --- | --- |
| NFR-1 | Availability | API and checkout availability, measured monthly | 99.9% | 99.95% rising to 99.99% |
| NFR-2 | Throughput | Sustained and burst payment-creation rate | 50 TPS sustained, 200 TPS burst | 500 TPS sustained |
| NFR-3 | Latency | API p95 excluding partner time | Under 300 ms | Under 150 ms |
| NFR-4 | Notification lag | Partner notification to merchant webhook, p95 | Under 2 s | Under 1 s |
| NFR-5 | Durability | Loss of committed ledger data | Zero; RPO under 5 minutes via WAL archiving | RPO zero with synchronous standby |
| NFR-6 | Recovery | Time to restore service after primary loss | RTO under 4 hours | RTO under 15 minutes |
| NFR-7 | Consistency | Ledger postings | SERIALIZABLE isolation with retry on serialization failure | Same |
| NFR-8 | Scalability | Growth without redesign | 10 times launch volume on one database | Read replicas, partitioning |
| NFR-9 | Observability | Traces, metrics, structured logs, SLO alerts | OpenTelemetry on all services | Same plus synthetic monitoring |
| NFR-10 | Auditability | Retention of audit log and financial records | 10 years unless counsel advises otherwise | Same |
| NFR-11 | Usability | Time to first test payment | Under 10 minutes | Under 5 minutes |
| NFR-12 | Maintainability | Deployments | Zero-downtime; expand-and-contract migrations | Same |
| NFR-13 | Data residency | Live personal and transaction data | Pakistan from pilot | Pakistan |
| NFR-14 | Testability | Automated coverage of money paths | 100% of ledger and state-machine transitions covered by tests | Same |

**Why these numbers.** In FY26 the whole of Raast averaged about 87 transactions per second and Raast P2M about 6. A 50 TPS sustained target is roughly eight times the national P2M average and is ample for an MVP.

### 6.1 Security requirements

| ID | Requirement |
| --- | --- |
| SEC-1 | All external traffic shall use TLS 1.2 or later (1.3 preferred); internal service traffic shall be encrypted from pilot onward. |
| SEC-2 | Secrets shall be held in a secrets manager, never in code or images; database credentials shall be short-lived where supported. |
| SEC-3 | Sensitive fields (identity numbers, IBANs, documents) shall be encrypted at field level with keys held in a key-management service; keys shall rotate at least annually. |
| SEC-4 | Signing keys for partner and (later) Raast messages shall be held in a hardware security module from the licensed phase; a software HSM is acceptable only in development. |
| SEC-5 | Internal privileged access shall require MFA, be time-limited and be logged. |
| SEC-6 | Dependencies and container images shall be scanned in CI; critical findings block release and are fixed within 7 days. |
| SEC-7 | An independent penetration test shall pass with no open critical or high findings before pilot go-live and annually after. |
| SEC-8 | The application shall meet OWASP ASVS Level 2 for the dashboard and API. |
| SEC-9 | The system shall stay out of PCI DSS cardholder-data scope by never receiving PAN (hosted fields or redirect only). |
| SEC-10 | An incident-response plan with partner and regulator notification timelines shall exist and be exercised twice a year. |
| SEC-11 | Backups shall be encrypted, stored in a separate location and restore-tested quarterly. |

## 7. Data requirements

### 7.1 Principles

- Money is `BIGINT` minor units plus a currency code. PKR, USD and others use the ISO 4217 exponent from a reference table.
- The ledger is the only place balances change. Other modules request postings; they never write balances.
- Identifiers exposed publicly are prefixed, sortable strings (for example `pi_`, `re_`, `po_`); internal keys are UUIDs.
- Each module owns its schema. Cross-module access goes through module interfaces, not table joins, except read models built for reporting.

### 7.2 Entity model

**Figure 3 - Core entities**

```mermaid
erDiagram
  direction LR
  MERCHANT ||--o{ USER_MEMBERSHIP : has
  MERCHANT ||--o{ API_KEY : owns
  MERCHANT ||--o{ PAYMENT_INTENT : creates
  MERCHANT ||--o{ LEDGER_ACCOUNT : holds
  MERCHANT ||--o{ WEBHOOK_ENDPOINT : registers
  PAYMENT_INTENT ||--o{ PAYMENT_ATTEMPT : has
  PAYMENT_INTENT ||--o{ REFUND : has
  PAYMENT_ATTEMPT ||--o{ PARTNER_EVENT : receives
  JOURNAL_ENTRY ||--|{ POSTING : contains
  LEDGER_ACCOUNT ||--o{ POSTING : receives
  LEDGER_ACCOUNT ||--|| ACCOUNT_BALANCE : projects
  PAYMENT_INTENT ||--o{ JOURNAL_ENTRY : produces
  SETTLEMENT ||--o{ SETTLEMENT_LINE : contains
  SETTLEMENT_LINE ||--o| RECON_BREAK : raises
  OUTBOX_EVENT ||--o{ WEBHOOK_DELIVERY : triggers
  WEBHOOK_ENDPOINT ||--o{ WEBHOOK_DELIVERY : receives
  MERCHANT {
    uuid id PK
    text legal_name
    text status
    text limit_tier
  }
  PAYMENT_INTENT {
    uuid id PK
    uuid merchant_id FK
    bigint amount_minor
    text currency
    text status
    text order_reference
    timestamptz expires_at
  }
  JOURNAL_ENTRY {
    uuid id PK
    text idempotency_key UK
    text kind
    uuid reverses_entry_id
  }
  POSTING {
    bigint id PK
    uuid entry_id FK
    uuid account_id FK
    text direction
    bigint amount_minor
  }
```

### 7.3 Reference ledger schema (Proposed)

This is a reference design to be reviewed and tested; it is not yet production code.

```sql
CREATE SCHEMA ledger;

CREATE TYPE ledger.account_type AS ENUM
  ('ASSET','LIABILITY','REVENUE','EXPENSE','EQUITY');

CREATE TABLE ledger.accounts (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_id    UUID,                       -- NULL for platform accounts
  code           TEXT NOT NULL,              -- e.g. 'merchant_payable'
  type           ledger.account_type NOT NULL,
  currency       CHAR(3) NOT NULL,
  allow_negative BOOLEAN NOT NULL DEFAULT FALSE,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE NULLS NOT DISTINCT (merchant_id, code, currency)
);

CREATE TABLE ledger.journal_entries (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  idempotency_key   TEXT NOT NULL UNIQUE,
  kind              TEXT NOT NULL,           -- payment_received, refund, fee, ...
  reference_type    TEXT NOT NULL,
  reference_id      UUID NOT NULL,
  reverses_entry_id UUID REFERENCES ledger.journal_entries(id),
  effective_at      TIMESTAMPTZ NOT NULL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE ledger.postings (
  id           BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  entry_id     UUID NOT NULL REFERENCES ledger.journal_entries(id),
  account_id   UUID NOT NULL REFERENCES ledger.accounts(id),
  direction    CHAR(1) NOT NULL CHECK (direction IN ('D','C')),
  amount_minor BIGINT NOT NULL CHECK (amount_minor > 0),
  currency     CHAR(3) NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE ledger.balances (
  account_id   UUID PRIMARY KEY REFERENCES ledger.accounts(id),
  posted_minor BIGINT NOT NULL DEFAULT 0,   -- signed, in the account's normal direction
  version      BIGINT NOT NULL DEFAULT 0
);

-- Invariant 1: every entry balances per currency (checked at commit).
CREATE FUNCTION ledger.assert_balanced() RETURNS trigger AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM ledger.postings
    WHERE entry_id = NEW.entry_id
    GROUP BY currency
    HAVING SUM(CASE direction WHEN 'D' THEN amount_minor
                              ELSE -amount_minor END) <> 0
  ) THEN
    RAISE EXCEPTION 'unbalanced journal entry %', NEW.entry_id;
  END IF;
  RETURN NULL;
END $$ LANGUAGE plpgsql;

CREATE CONSTRAINT TRIGGER postings_balanced
  AFTER INSERT ON ledger.postings
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION ledger.assert_balanced();

-- Invariant 2: postings and entries are append-only.
CREATE FUNCTION ledger.forbid_change() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'ledger rows are immutable';
END $$ LANGUAGE plpgsql;

CREATE TRIGGER postings_immutable BEFORE UPDATE OR DELETE ON ledger.postings
  FOR EACH ROW EXECUTE FUNCTION ledger.forbid_change();
CREATE TRIGGER entries_immutable  BEFORE UPDATE OR DELETE ON ledger.journal_entries
  FOR EACH ROW EXECUTE FUNCTION ledger.forbid_change();

REVOKE UPDATE, DELETE, TRUNCATE ON ledger.postings, ledger.journal_entries FROM app_role;
```

All writes go through one database function, `ledger.post_entry(...)`, which inserts the entry and postings, updates balances with the non-negative check, and returns the existing entry if the idempotency key was already used. Because the rules live in the database, they hold whether the caller is TypeScript today or Rust later.

### 7.4 Chart of accounts for the shadow-ledger phase

| Account code | Type | Meaning |
| --- | --- | --- |
| `partner_clearing` (per partner) | Asset | Funds collected for merchants and held at the partner |
| `merchant_payable` (per merchant) | Liability | What the partner owes the merchant, as mirrored by AegisPay |
| `partner_settled` (per partner) | Asset contra | Amounts the partner has paid out to merchants |
| `platform_fee_receivable` | Asset | Software fees owed to AegisPay |
| `platform_fee_revenue` | Revenue | Software fees earned |
| `refund_clearing` | Liability | Refunds requested, not yet confirmed by partner |
| `suspense` | Liability | Receipts that could not be attributed |

Example: a PKR 5,450.00 Raast payment with a 0.20% platform fee (PKR 10.90):

| Leg | Account | Direction | Amount (minor units) |
| --- | --- | --- | --- |
| 1 | `partner_clearing` | Debit | 545000 |
| 2 | `merchant_payable` | Credit | 545000 |
| 3 | `platform_fee_receivable` | Debit | 1090 |
| 4 | `platform_fee_revenue` | Credit | 1090 |

Whether the fee is deducted at settlement or invoiced monthly depends on the partner contract; the fee is posted as a separate balanced pair so either model works.

### 7.5 Data classification and retention

| Class | Examples | Storage rule |
| --- | --- | --- |
| Restricted | Identity numbers, KYB documents, signing keys | Field-level encryption or HSM; access logged; in Pakistan |
| Confidential | IBANs, transaction details, contact data | Encrypted at rest; in Pakistan from pilot |
| Internal | Risk features, operational metrics | Pseudonymised for analytics |
| Public | API docs, status page | Unrestricted |

Retention periods are set with counsel; the default assumption is 10 years for financial and audit records.

## 8. State models and workflows

### 8.1 Payment intent state machine

**Figure 4 - Payment intent states**

```mermaid
stateDiagram-v2
  [*] --> created
  created --> awaiting_payment: partner QR or RTP issued
  created --> failed: partner rejects request
  awaiting_payment --> processing: customer approval seen
  awaiting_payment --> succeeded: credit notification verified
  processing --> succeeded: credit notification verified
  processing --> failed: partner reports failure
  awaiting_payment --> expired: expiry reached
  awaiting_payment --> canceled: merchant cancels
  expired --> succeeded: late payment within grace
  expired --> flagged: late payment outside grace
  awaiting_payment --> flagged: amount mismatch
  flagged --> succeeded: ops accepts
  flagged --> refund_pending: ops rejects
  succeeded --> [*]
  failed --> [*]
  canceled --> [*]
```

| From | To | Trigger | Ledger effect |
| --- | --- | --- | --- |
| created | awaiting_payment | Partner returns QR or RTP | None |
| awaiting_payment / processing | succeeded | Verified credit notification or positive status poll | Payment entry posted (one transaction with outbox event) |
| awaiting_payment | expired | Timer | None |
| expired | succeeded | Late payment inside grace window | Payment entry posted; event marked late |
| any open state | flagged | Mismatch or late outside grace | Receipt posted to `suspense` |
| flagged | succeeded | Ops accepts | Reclassify from `suspense` to merchant |
| flagged | refund_pending | Ops rejects | Refund requested through partner |

Refunds are child objects with their own states: `pending → succeeded | failed`.

### 8.2 Payout state machine (Phase 2)

**Figure 5 - Payout states**

```mermaid
stateDiagram-v2
  [*] --> draft
  draft --> pending_approval: submitted
  pending_approval --> approved: second user approves
  pending_approval --> rejected: second user rejects
  approved --> screening: beneficiary checks
  screening --> held: screening hit
  screening --> sent: instruction accepted by partner
  held --> sent: compliance releases
  held --> rejected: compliance rejects
  sent --> paid: partner confirms
  sent --> returned: beneficiary bank returns
  paid --> [*]
  returned --> [*]
  rejected --> [*]
```

### 8.3 Notification handling

**Figure 6 - Processing a partner notification**

```mermaid
flowchart TD
  A["Receive callback"] --> B{"Signature and source valid?"}
  B -->|"No"| X["Reject 401, log, alert"]
  B -->|"Yes"| C["Store raw event<br/>unique on partner event id"]
  C --> D{"Already stored?"}
  D -->|"Yes"| OK["Return 200, no further action"]
  D -->|"No"| E["Find payment attempt by partner reference"]
  E --> F{"Found?"}
  F -->|"No"| S["Post to suspense, alert ops"]
  F -->|"Yes"| G{"Amount equals intent?"}
  G -->|"No"| H["Flag amount_mismatch"]
  G -->|"Yes"| I{"Intent open or in grace?"}
  I -->|"No"| J["Flag late"]
  I -->|"Yes"| K["One transaction:<br/>state to succeeded, ledger entry, outbox event"]
  K --> OK
  S --> OK
  H --> OK
  J --> OK
```

### 8.4 Webhook delivery

**Figure 7 - Outbox to webhook**

```mermaid
sequenceDiagram
  participant Tx as Transaction
  participant Ob as Outbox
  participant Rl as Relay
  participant Dl as Delivery
  participant Ep as Merchant
  Tx->>Ob: Insert event (same txn)
  Rl->>Ob: Claim events (SKIP LOCKED)
  Rl->>Dl: Delivery per endpoint
  Dl->>Ep: POST signed payload
  alt 2xx response
    Ep-->>Dl: OK
    Dl->>Ob: Mark delivered
  else error or timeout
    Dl->>Dl: Retry with backoff
  end
```

## 9. Regulatory and compliance requirements

| ID | Requirement | Basis (status) |
| --- | --- | --- |
| REG-1 | No live payment capability shall be enabled without a signed partner agreement and counsel's written confirmation that AegisPay's role is permitted. | PS&EFT Act 2007 perimeter (verified that PSOs, PSPs and EMIs are licensed under it) |
| REG-2 | AegisPay shall not receive customer funds into its own accounts in Phases 0-3. | Licensing perimeter |
| REG-3 | AegisPay shall not describe itself as licensed, regulated or authorised until it is; partner names shall be shown accurately. | PVARA "holding out" rule (verified); general prudence |
| REG-4 | Customers shall not be charged for Raast payments. | SBP P2M direction (verified) |
| REG-5 | Live personal and transaction data shall be hosted in Pakistan unless approval for an offshore provider is obtained. | SBP Cloud Outsourcing Framework 2023 (verified instrument; applies to regulated entities and flows down through partner contracts) |
| REG-6 | Screening, case decisions and audit evidence shall be retained and exportable to the partner on request. | AMLA 2010; partner agreement |
| REG-7 | Virtual-asset features shall remain disabled until a PVARA licence is recorded. | Virtual Assets Act 2026 (verified that licensing is required) |
| REG-8 | FX conversion shall be performed only by an authorised dealer bank or licensed exchange company. | Foreign Exchange Regulation Act 1947 (verified in SBP Licensing Handbook 2026) |
| REG-9 | Before applying as PSP or EMI, capital, deposit, governance and fit-and-proper requirements shall be met. | SBP Licensing Handbook 2026: PKR 200M, 10% deposit (verified) |

## 10. Verification and acceptance

| Area | Method | Acceptance criterion |
| --- | --- | --- |
| Ledger integrity | Property-based tests generating random valid and invalid entries; nightly invariant job | No unbalanced entry can commit; balances always equal sum of postings |
| Idempotency | Replay tests with concurrent duplicates and network-fault injection | One effect, identical response, 409 on body mismatch |
| State machine | Table-driven tests of every transition and every illegal transition | All legal transitions pass; all illegal transitions rejected |
| Partner edge cases | Simulator scenarios: duplicate, late, mismatch, unknown reference, timeout then success | Each ends in the documented state with correct ledger entries |
| Reconciliation | Golden files with seeded breaks | Every seeded break detected and typed correctly; clean file gives zero breaks |
| Webhooks | Fault-injecting receiver | At-least-once delivery; signature verifies; replay works |
| Performance | Load test at 10 times expected peak | NFR-2 and NFR-3 met with error rate under 0.1% |
| Recovery | Restore drill and failover drill | NFR-5 and NFR-6 met |
| Security | Static analysis, dependency scan, penetration test | No open critical or high findings |
| Usability | Five external developers integrate from docs only | Median under 10 minutes to first test payment |
| Compliance | Partner walkthrough and counsel review | Written sign-off |

## 11. Risks, assumptions and open issues

The live list is `12_RISK_REGISTER_OPEN_QUESTIONS.md`. Issues that directly affect requirements:

- Partner message formats and notification guarantees are unknown until a partner is signed (ASM-1). The connector interface in `04_IMPLEMENTATION_PLAN.md` isolates this.
- Refund capability on Raast through the partner is assumed; if unavailable, refunds become payouts in Phase 2.
- Retention periods and reporting duties as a TSP need counsel confirmation.

## Appendix A: Requirement traceability

| Business need (PRD) | Requirements | Verification |
| --- | --- | --- |
| Programmable Raast acceptance | FR-PAY-1 to 10, FR-DEV-1 to 7 | Simulator scenarios; developer usability test |
| Never lose or double-count money | FR-LED-1 to 9, FR-PAY-5 to 9, NFR-5, NFR-7 | Property tests; nightly invariants |
| Books that tie to the bank | FR-REC-1 to 6 | Golden-file reconciliation tests |
| Reliable notifications | FR-EVT-1 to 7, NFR-4 | Fault-injection tests |
| Stay inside the legal perimeter | CON-1 to 4, REG-1 to 9, FR-ADM-3 | Counsel and partner sign-off; flag tests |
| Trustworthy operations | FR-IAM-6, FR-ADM-1, SEC-1 to 11 | Audit-chain verification; penetration test |
| Freelancer records | FR-INV-1 to 5 | Acceptance tests with five freelancers |

## Appendix B: Glossary

| Term | Meaning |
| --- | --- |
| Break | A mismatch between partner records and the ledger |
| Idempotency key | A client-supplied identifier that makes a retried request safe |
| Maker-checker | One user proposes, a different user approves |
| Outbox | A table of events written in the same transaction as the business change, later published by a worker |
| Posting | One debit or credit line of a journal entry |
| RLS | Row-level security in PostgreSQL |
| RPO / RTO | Recovery point objective / recovery time objective |
| Shadow ledger | AegisPay's record of funds that are physically held by the partner |
| Suspense account | A holding account for receipts that cannot yet be attributed |
