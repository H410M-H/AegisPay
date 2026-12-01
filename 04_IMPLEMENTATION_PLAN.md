# AegisPay — Implementation Plan v2.0

| Field | Value |
| --- | --- |
| Document ID | AEGIS-IMPL-002 |
| Version | 2.0 |
| Date | 16 November 2026 |
| Status | Draft for engineering review |
| Scope | How each module is built, tested and shipped in Phases 0-2, with the path to Phase 3 |

## 1. Engineering ground rules

1. **Money code is boring code.** No cleverness in ledger, payments or reconciliation. Prefer explicit tables and state machines.
2. **The database is the last line of defence.** Every money invariant has a constraint or trigger.
3. **Every mutation is idempotent.** API requests, partner notifications, jobs and ledger postings each carry a unique key.
4. **Nothing is deleted.** State changes are new rows or status transitions with history.
5. **If it is not tested against the simulator, it does not ship.**
6. **Two reviewers on any change under `ledger/`, `payments/`, `connectors/` or `migrations/`.**

## 2. Repository layout (monorepo)

```text
aegispay/
  apps/
    api/                 Fastify API and worker entrypoints
      src/modules/
        identity/  onboarding/  payments/  ledger/  connectors/
        reconciliation/  events/  risk/  invoicing/  audit/
      src/http/          routes, auth, idempotency, error mapping
      src/jobs/          job handlers
    web-dashboard/       Next.js merchant dashboard
    web-checkout/        Next.js hosted checkout and payment links
    web-backoffice/      Next.js internal console
    docs/                Docusaurus developer portal
    simulator/           Rail simulator with fault injection
  packages/
    sdk-js/              Public JavaScript/TypeScript SDK
    api-contract/        OpenAPI document and generated types
    ui/                  Shared components
    config/              ESLint, TypeScript, test presets
  plugins/
    woocommerce/         PHP plugin
  db/
    migrations/          Forward-only SQL
    functions/           ledger.post_entry and friends
  infra/
    compose/             Local stack
    tofu/                OpenTofu modules
    ansible/             Host configuration
  crates/                (Phase 3) Rust workspace: ledger, payment-engine, connectors
  docs/
    adr/                 Architecture decision records
    runbooks/
```

Tooling: pnpm workspaces and Turborepo; TypeScript in strict mode; Zod schemas as the single source for validation and OpenAPI generation; Vitest; Playwright for end-to-end tests; k6 for load tests.

**Data access rule.** Use Prisma for migrations bookkeeping and ordinary CRUD in non-money modules. All ledger writes call the SQL function `ledger.post_entry` inside an explicit SERIALIZABLE transaction. Payment state transitions use hand-written SQL with `SELECT ... FOR UPDATE`. This keeps locking and isolation under your control.

## 3. Defect-prevention strategy

No plan eliminates debugging. This one removes the bug classes that hurt most in payments and makes the rest quick to find.

| Bug class | Prevention | Detection |
| --- | --- | --- |
| Unbalanced or altered ledger | Deferred balance trigger; immutability triggers; revoked grants | Nightly invariant job |
| Double processing | Unique keys on idempotency, partner event id, journal entry key | Duplicate-injection tests |
| Lost payment | Durable store before 2xx; status polling; suspense account | Reconciliation breaks |
| Illegal state | Transition table; transitions only through one function | Table-driven tests of all pairs |
| Cross-tenant leak | Row-level security; per-request tenant setting | Automated isolation tests |
| Dual-write inconsistency | Transactional outbox | Outbox lag metric |
| Rounding and currency errors | Integer minor units; currency exponent table; no floats (lint rule) | Property tests |
| Race conditions | SERIALIZABLE with bounded retry; row locks | Concurrency tests firing parallel duplicates |
| Bad deploys | Expand-and-contract migrations; canary; automatic rollback on error budget burn | SLO alerts |
| Partner surprises | Connector conformance suite; recorded fixtures of real partner messages | Contract tests in CI, daily against partner sandbox |
| Time bugs | All timestamps UTC `timestamptz`; clock injected in code | Tests with a fake clock for expiry and grace |

### 3.1 Test pyramid

**Figure 1 - Test layers**

```mermaid
flowchart TB
  E2E["End-to-end: Playwright through dashboard, checkout and simulator<br/>about 30 scenarios"]
  CON["Contract and conformance: connectors, OpenAPI, webhook signatures"]
  INT["Integration: modules against real PostgreSQL in containers"]
  PROP["Property-based: ledger, state machine, reconciliation matching"]
  UNIT["Unit: pure functions, validation, mapping"]
  E2E --> CON --> INT --> PROP --> UNIT
```

Minimum gates in CI for a merge: type check, lint (including module-boundary and no-float rules), unit, property, integration and contract tests, migration dry-run on a copy of the schema, dependency and secret scans.

### 3.2 Simulator scenarios that must pass before pilot

| # | Scenario | Expected outcome |
| --- | --- | --- |
| 1 | Normal payment | Intent succeeded; one entry; one event |
| 2 | Same notification delivered five times, two in parallel | One entry; one event |
| 3 | Notification never arrives; status poll finds success | Succeeded through poll |
| 4 | Notification arrives after expiry, inside grace | Succeeded, marked late |
| 5 | Notification arrives after expiry, outside grace | Flagged; funds in suspense |
| 6 | Amount lower or higher than intent | Flagged amount mismatch |
| 7 | Unknown partner reference | Suspense; ops alert |
| 8 | Partner timeout on create, then succeeds on retry | One collection at partner (idempotent reference) |
| 9 | Invalid signature | 401; no state change; security alert |
| 10 | Refund twice with same key; refund exceeding balance | One refund; second rejected |
| 11 | Statement missing a payment; statement with an extra payment | Correctly typed breaks |
| 12 | Merchant endpoint down for six hours | Retries; delivery succeeds; order preserved per object |
| 13 | API killed between commit and response | Retry returns stored response |
| 14 | Database failover during load | No lost committed entries; errors bounded |

## 4. Module-by-module implementation

Each module lists purpose, main tables, key logic, edge cases, tests and a definition of done.

### 4.1 identity

- **Purpose.** Tenants, users, memberships, roles, API keys, maker-checker approvals.
- **Tables.** `merchants`, `users`, `memberships`, `api_keys(hash, prefix, mode, scopes, last_used_at, revoked_at)`, `approvals(action, payload_hash, maker_id, checker_id, status)`.
- **Key logic.** Human login through Keycloak (OIDC); the API validates tokens and maps roles. API keys are random 256-bit values shown once; store an Argon2id or SHA-256-with-pepper hash plus a short prefix for lookup. Each request sets `app.merchant_id` and `app.mode` for row-level security.
- **Edge cases.** Key rotation overlap; a user in several merchants; accountant access across clients; a checker may never equal the maker.
- **Tests.** Tenant isolation suite that tries every endpoint with another tenant's identifiers.
- **Done when.** Isolation suite is green; keys never appear in logs; approvals work end to end.

### 4.2 onboarding

- **Purpose.** KYB capture, screening, review, partner hand-off, limits.
- **Tables.** `kyb_applications`, `beneficial_owners`, `documents`, `screening_results`, `limit_tiers`.
- **Key logic.** Stepwise form with server-side validation (IBAN checksum, NTN format, phone). Documents go to encrypted object storage with malware scanning. Screening calls the self-hosted service; anything above the match threshold opens a case. Export the pack in the partner's format.
- **Edge cases.** Name transliteration between Urdu and English; sole proprietors without registration; changed bank account (maker-checker plus cooling-off before first settlement).
- **Done when.** A merchant can go from sign-up to "with partner" without staff typing anything twice.

### 4.3 ledger

- **Purpose.** The only writer of money records.
- **Tables.** As in `02_SRS.md` section 7.3.
- **Key logic.** `ledger.post_entry(idempotency_key, kind, reference, effective_at, postings[])`:
  1. Insert the journal entry; on unique violation return the existing entry.
  2. Insert postings.
  3. For each affected account, lock its balance row in a fixed order (by account id) to avoid deadlocks, apply the delta, check the non-negative rule.
  4. The deferred trigger checks balance at commit.
- **Templates.** Callers never hand-build postings. They call typed templates such as `paymentReceived`, `platformFee`, `refundRequested`, `refundConfirmed`, `suspenseReceipt`, `suspenseResolve`, `settlementPaid`. Each template has a documented T-account diagram and tests.
- **Edge cases.** Reversal of a reversal is forbidden; zero-amount postings are rejected; currency of posting must equal currency of account.
- **Tests.** Property tests: for any random sequence of template calls, (a) every entry balances, (b) each balance equals the sum of its postings, (c) replaying any call changes nothing, (d) total assets minus liabilities minus revenue is zero. Concurrency tests with 50 parallel writers on the same account.
- **Done when.** All properties hold over at least 100,000 generated cases in CI nightly, and direct `UPDATE` or `DELETE` fails for the application role.

### 4.4 payments

- **Purpose.** Payment intents, attempts, refunds, links, the state machine.
- **Tables.** `payment_intents`, `payment_attempts(partner_id, partner_ref)`, `partner_events(partner_event_id unique, raw, verified_at)`, `refunds`, `payment_links`, `intent_transitions`.
- **Key logic.** A single function `transition(intentId, event)` reads the allowed-transition table, locks the row, applies the change, calls the ledger template, writes the outbox event, all in one transaction. Timers (expiry, grace, polling) are jobs scheduled at creation.
- **Edge cases.** All of section 3.2; reusable payment links creating many intents; merchant cancels while the customer is approving (late-payment rule applies).
- **Done when.** Every legal and illegal transition pair is covered by a test, and simulator scenarios 1-10 pass.

### 4.5 connectors

- **Purpose.** Isolate partner specifics.
- **Key logic.** The `RailConnector` interface in `03_ARCHITECTURE.md` section 5.1. Each adapter maps partner payloads to normalised types, signs requests, verifies notifications, and uses **our** reference as the partner-side idempotency reference where the partner supports it. Outbound calls have timeouts, bounded retries with jitter, and a circuit breaker.
- **Edge cases.** Partner returns success with a different amount or currency; partner changes field formats; clock skew in signatures.
- **Tests.** Conformance suite; recorded-fixture tests; a nightly job that runs the suite against the partner sandbox and alerts on drift.
- **Done when.** Simulator and partner A both pass conformance.

### 4.6 reconciliation

- **Purpose.** Prove the ledger agrees with the partner.
- **Tables.** `statement_files(checksum, stored_at)`, `statement_lines`, `settlements`, `matches`, `breaks(type, status, resolution)`.
- **Key logic.** Two matching passes (exact, then tolerant), then totals check. Break resolution is a set of explicit commands, each producing ledger entries where needed. A settlement cannot close with open breaks.
- **Edge cases.** File delivered twice; file delivered late; payment straddling the cut-off; partner fee different from contract; refund netted in a later settlement.
- **Tests.** Golden files with seeded breaks; property test that shuffling line order does not change the result.
- **Done when.** Fourteen consecutive clean days in the partner sandbox.

### 4.7 events

- **Purpose.** Outbox, webhook endpoints, deliveries, events API.
- **Tables.** `outbox(id, type, payload, object_id, created_at, relayed_at)`, `webhook_endpoints(url, secret_enc, event_types)`, `deliveries(attempt, status, next_at, response_code, latency_ms)`.
- **Key logic.** Relay claims rows with `FOR UPDATE SKIP LOCKED` in id order. Deliveries are per endpoint; retry schedule doubles from 30 seconds to a cap, with jitter, for 72 hours. Signature header: `t=<unix>,v1=<hex hmac>`. SSRF guard resolves DNS and rejects private ranges at send time.
- **Edge cases.** Endpoint returns 2xx slowly (timeout at 10 seconds counts as failure); endpoint secret rotation with two valid secrets for 24 hours; ordering is per object, not global.
- **Done when.** Simulator scenario 12 passes and the SDK's verification helper round-trips.

### 4.8 risk

- **Purpose.** Rules, limits, screening orchestration, cases.
- **Tables.** `rules(version, expression, action)`, `decisions(subject, outcome, reason_codes, rule_versions)`, `cases`, `case_events`.
- **Key logic.** Start with a small typed rule set evaluated in-process (limits, velocity counters in PostgreSQL or Valkey, new-merchant ramp). Record every decision with the rule versions used. Evaluate an open-source decision engine (Marble, Jube, Tazama) in Phase 2 rather than building a general rule language.
- **Edge cases.** Counter resets at day boundary in Pakistan time; rule change during an in-flight payment (decision records the version).
- **Done when.** Limits cannot be exceeded under concurrent creation, proved by test.

### 4.9 invoicing (freelancer toolkit)

- **Purpose.** Invoices, receipts log, cost calculator, compliance pack.
- **Tables.** `clients`, `invoices`, `invoice_items`, `receipts`, `rate_quotes(source, as_of)`.
- **Key logic.** PDF generation on the server; share links with unguessable tokens; calculator formulas are transparent and show the source and date of every rate.
- **Edge cases.** Partial payments; multi-currency totals; no implied savings claims without a source.
- **Done when.** Five freelancers complete an invoice-to-records cycle without help.

### 4.10 audit

- **Purpose.** Tamper-evident log.
- **Key logic.** Single insert function computing the chained hash under an advisory lock; daily verification job; periodic anchoring of the head hash to write-once storage.
- **Done when.** Altering any row in a test database is detected by the verifier.

### 4.11 Web applications

- **Dashboard.** Next.js App Router. Server components fetch through an internal typed client (tRPC is fine here). No money logic in the front end. Tables are cursor-paginated; exports are generated as jobs.
- **Checkout.** Minimal JavaScript, fast first paint, polling plus server-sent events for status, Urdu and English, clear failure states.
- **Back-office.** Reachable only through VPN; every view of merchant data logs a reason.

### 4.12 SDK, plugin and docs

- **SDK.** Thin, generated from OpenAPI, with hand-written helpers for idempotency keys and webhook verification.
- **WooCommerce plugin.** Creates an intent at order placement, redirects to hosted checkout or renders QR inline, marks the order paid on webhook, supports refunds, and never trusts the browser redirect as proof of payment.
- **Docs.** Quick start under 10 minutes, API reference from OpenAPI, simulator guide, recipes (WhatsApp links, counter mode), changelog.

### 4.13 Simulator

- **Purpose.** Stand in for a partner in test mode and CI.
- **Features.** Deterministic responses by magic amounts or headers; a control API to trigger each scenario in section 3.2; statement generation with configurable breaks; signed notifications using test keys.
- **Why it matters.** It is the main tool that keeps debugging out of production.

## 5. Cross-cutting implementation

| Topic | Approach |
| --- | --- |
| Configuration | Typed config loaded once; secrets from OpenBao; no feature decided by environment name |
| Feature flags | Unleash or a small table; regulated flags need an authorisation record and approval |
| Errors | One error taxonomy mapped to HTTP and to SDK exceptions |
| Logging | Structured JSON; request id and merchant id on every line; automatic redaction of secrets and personal data |
| Tracing | OpenTelemetry spans across API, database, partner calls and jobs |
| Time | UTC in storage; Asia/Karachi for business cut-offs; injected clock |
| Localisation | Message catalogues for English and Urdu from the first screen |
| Jobs | pg-boss or Graphile Worker; every job idempotent; dead-letter queue watched |

## 6. Delivery plan

### 6.1 Work breakdown

**Figure 2 - Build order and dependencies**

```mermaid
flowchart TD
  F["Foundation: repo, CI, compose stack, auth"] --> L["Ledger with property tests"]
  F --> S["Simulator"]
  L --> P["Payments and state machine"]
  S --> P
  P --> E["Outbox and webhooks"]
  P --> C["Hosted checkout and links"]
  E --> D["Dashboard"]
  P --> R["Reconciliation"]
  S --> R
  D --> O["Onboarding and KYB"]
  C --> W["WooCommerce plugin and SDK"]
  O --> X["Partner A connector"]
  R --> X
  X --> G["Pilot go-live gate"]
  F --> I["Freelancer toolkit"]
```

### 6.2 Sprint plan (two-week sprints, team of three to five)

| Sprint | Dates (indicative) | Deliverables | Exit check |
| --- | --- | --- | --- |
| 0 | 17-30 Nov 2026 | Sandbox application submitted; repo, CI, local stack; ADRs 1-10 | Application sent before 30 Nov |
| 1 | 1-14 Dec | Identity, tenancy, API keys, row-level security; ledger schema and `post_entry` | Isolation and ledger property tests green |
| 2 | 15-28 Dec | Simulator v1; payment intents and state machine | Scenarios 1-3 pass |
| 3 | 29 Dec - 11 Jan 2027 | Outbox, webhooks, idempotency layer; OpenAPI and SDK generation | Scenarios 12-13 pass |
| 4 | 12-25 Jan | Hosted checkout, payment links; dashboard payments view | First end-to-end test payment through UI |
| 5 | 26 Jan - 8 Feb | Late, mismatch and suspense handling; refunds | Scenarios 4-10 pass |
| 6 | 9-22 Feb | Reconciliation engine; settlement reports | Scenario 11 passes |
| 7 | 23 Feb - 8 Mar | Onboarding and KYB, screening, audit chain | Merchant can self-onboard in test mode |
| 8 | 9-22 Mar | WooCommerce plugin; docs portal; freelancer toolkit v1 | Developer usability test |
| 9 | 23 Mar - 5 Apr | Partner A connector against partner sandbox; conformance | Fourteen-day clean-reconciliation clock starts |
| 10 | 6-19 Apr | Hardening, load test, penetration test fixes, runbooks | Pilot go-live gate |

Partner integration (sprint 9) depends on a signed partner; if the partner is late, sprints 8 and 10 swap in and the team keeps hardening against the simulator.

### 6.3 Team and ownership

| Role | Count at MVP | Owns |
| --- | --- | --- |
| Tech lead and money core | 1 | Ledger, payments, connectors, reviews |
| Backend engineer | 1-2 | Reconciliation, events, risk, onboarding |
| Front-end engineer | 1 | Dashboard, checkout, back-office |
| Founder as product and partnerships | 1 | Partner, sandbox, design partners |
| Compliance lead (part-time, then full-time before pilot) | 1 | Policies, screening decisions, partner liaison |
| Fractional: counsel, security tester, designer | as needed | Opinions, penetration test, UX |

## 7. Definition of done (every story)

- Acceptance criteria met and demonstrated against the simulator.
- Tests at the right layers; no reduction in coverage on money paths.
- Migrations reversible by a forward fix; expand-and-contract respected.
- Logs, metrics and traces added; dashboards and alerts updated.
- Docs and changelog updated; OpenAPI regenerated.
- Security checklist ticked (input validation, authorisation, tenant scope, secrets).

## 8. Path to the Rust money core (Phase 3)

1. **Freeze the contract.** The ledger function, state-transition table and connector interface are already language-neutral.
2. **Shadow mode.** Build the Rust payment engine and ledger service; run them against a copy of production events and compare outputs with the TypeScript implementation for at least four weeks.
3. **Strangle by route.** Move payment creation and notification handling to the Rust service behind the gateway, one merchant cohort at a time, with instant rollback.
4. **Retire.** Remove the TypeScript money path once a full reconciliation cycle is clean.

Entry criteria are in `05_TECH_STACK_RUST_COMPARISON.md` section 5.
