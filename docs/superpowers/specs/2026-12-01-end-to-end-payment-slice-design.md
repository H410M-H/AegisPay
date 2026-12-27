# Slice 1: End-to-End Payment — Design

| Field     | Value                                                                                                                           |
| --------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Date      | 1 December 2026                                                                                                                 |
| Status    | Draft for founder approval                                                                                                      |
| Builds on | `docs/planning/02_SRS.md`, `03_ARCHITECTURE.md`, `04_IMPLEMENTATION_PLAN.md`, `07_WALKTHROUGH.md`; foundation already on `main` |

## 1. Intent

AegisPay has to convince four audiences at once:

- **Partner banks:** it is a safe technology partner.
- **Investors:** the product is real.
- **SBP:** the controls exist.
- **Early merchants:** they can take payments with it.

None of them has a fixed date. All of them will ask to see a payment move.

The first thing to build is therefore **one real payment, end to end**:

1. A merchant creates a payment.
2. A customer sees a QR code on a hosted checkout page and "pays" through the partner simulator.
3. The ledger records it with balanced entries.
4. The merchant's server receives a signed webhook.
5. The dashboard shows all of it.

This is production code, not a mock-up. Everything built here stays and is widened in later slices.

**Target:** usable in partner and investor meetings by **22 December 2026**.

## 2. Goals, non-goals, anti-goals

**Goals**

1. Walkthrough stages 6–7 work, run by one demo script against a local stack:
   - Create an intent through the API with an `Idempotency-Key`; a replay returns the identical response.
   - Open the checkout page and see the QR, amount, merchant name and countdown.
   - Simulator pays; the checkout page flips to success without a reload.
   - Exactly one balanced ledger entry exists (4 postings, including the platform fee).
   - Exactly one outbox event exists, delivered and signature-verified at an example receiver.
2. The demo can also show the safety story:
   - The same notification sent five times (two in parallel) still produces one entry and one event.
   - A forged signature is rejected with 401 and changes nothing.
   - An unknown reference lands in suspense, nothing lost.
   - An expired intent is shown as expired.
3. A merchant dashboard where an owner logs in and can:
   - see payments, each with its ledger postings and webhook attempts;
   - create a test payment with one button;
   - create and revoke test API keys.
4. Every money invariant that will hold in production holds now: DB-enforced ledger, row-level security, idempotency, signed callbacks, transactional outbox.

**Non-goals for this slice** (each goes to a later slice):

- Refunds.
- Reconciliation and settlements.
- Payment links.
- KYB onboarding and screening.
- Risk limits and rules.
- Back-office console.
- Feature-flag gating.
- Freelancer invoicing.
- WooCommerce plugin.
- Docs portal.
- Full JS SDK. This slice ships only the webhook-verification helper.
- Rate limiting.
- Live mode.
- Hosted public deployment.

**Anti-goals** (failure even if the demo works):

- Any shortcut that would have to be rebuilt before real merchants: floats, a ledger kept in application memory, unsigned callbacks, demo-only code paths in the API.
- Claiming or implying a licence or a partner that does not exist. The UI says "Test mode — simulated partner".
- Faking a step in the demo. Every screen reads real data from the database.

## 3. Constraints

From the planning set, unchanged:

- TypeScript modular monolith: Fastify API, plus a worker on PostgreSQL 16.
- Kysely, with forward-only SQL migrations in `db/migrations` and repeatable functions in `db/functions`.
- Next.js for the web apps.
- Amounts are `bigint` minor units. PKR only in this slice.
- Ledger invariants live in SQL. All writes go through `ledger.post_entry` (SRS 7.3).
- Each module has its own schema. Modules talk through `index.ts` only, enforced by dependency-cruiser.
- Application transactions run as `app_role`, with `app.merchant_id` and `app.mode` set for row-level security (`packages/db/src/tx.ts`).
- Error envelope, request IDs and public ID prefixes are as already built in `apps/api/src/lib`.
- Test mode only. No live mode, live keys or live connectors.

## 4. Approaches considered

| Approach                                                                                                                        | Trade-off                                                                                                                                                | Decision                               |
| ------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| **A. Thin real slice**: build only what one payment touches, through every layer, to production standard; widen in later slices | Earliest credible demo. Each module starts small, so later slices extend tables and code instead of only adding modules                                  | **Chosen** by the founder (1 Dec 2026) |
| B. Layer by layer, as in `04` §6.2 (ledger, identity, simulator, payments, then webhooks, then checkout)                        | Fewer revisits per module, but the first showable payment arrives around sprint 4–5. Too late for four audiences with no demo                            | Rejected                               |
| C. Clickable mock-up for demos, real build in parallel                                                                          | Fastest pictures, but it is throwaway work. Partners would see something that is not the product, which breaks the "real data on every screen" anti-goal | Rejected                               |

## 5. Design

### 5.1 What gets built, by module

| Module / app         | In this slice                                                                                                                                                                                                                                                                                                                 | Deferred                                                                                     |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `ledger` (DB + TS)   | SRS 7.3 schema; `post_entry` (idempotent, balanced, immutable, ordered locking, non-negative); chart-of-accounts accounts created per merchant on first use; templates `paymentReceived`, `platformFee`, `suspenseReceipt`; invariant-verify job; property tests (a)–(d) from `04` §4.3                                       | Refund, settlement and suspense-resolve templates; hot-account sharding                      |
| `identity`           | `merchants` (with `platform_fee_bps`, `display_name`); `users` and `memberships` (roles owner, admin, developer, viewer); `api_keys` (secret and publishable, test mode); auth plugin (API key → tenant context; OIDC token → user → membership); RLS on every tenant table                                                   | Maker-checker approvals; restricted keys; live keys; key rotation overlap                    |
| `audit`              | Hash-chained `audit.events`; `record(tx, …)`; verify-chain job. Called on key create/revoke, intent create/cancel and every transition                                                                                                                                                                                        | Anchoring to object storage                                                                  |
| `connectors`         | `RailConnector` interface (`03` §5.1, minus payout and statement); simulator adapter; HTTP client with timeout and bounded retry                                                                                                                                                                                              | Partner A adapter; circuit breaker; conformance suite against real partners                  |
| `apps/simulator`     | Collections (QR payload and partner reference); status query; signed notifications (`t=…,v1=hmac`); control API `POST /_control/pay`, `POST /_control/next`. Scenarios: `success`, `duplicate_notification`, `no_notification`, `bad_signature`, `unknown_reference`, `amount_mismatch`                                       | Statements; `timeout_then_success`; `late`; `decline`                                        |
| `payments`           | Intents create/retrieve/list/cancel; the full state-transition table from SRS 8.1 (so later slices only add triggers); callback route implementing SRS 8.3 completely (verify → store raw, de-dupe → match → mismatch/flag, late/flag, unknown/suspense, success); expiry timer; status-poll job when no notification arrives | Ops accept/reject of flagged intents; payment links; refunds                                 |
| `events`             | Transactional outbox; relay (`FOR UPDATE SKIP LOCKED`); webhook endpoints (create, list, delete, rotate secret); deliveries with HMAC signature, exponential backoff with jitter to 72 h, 10 s timeout, SSRF guard; events API (list, retrieve)                                                                               | Delivery replay from the dashboard; two-secret overlap window                                |
| `http`               | `Idempotency-Key` on every POST (`03` Fig. 5); cursor pagination; `/v1/payment_intents`, `/v1/webhook_endpoints`, `/v1/events`, `/v1/balance`; checkout read endpoint scoped by client secret; status stream (SSE)                                                                                                            | Rate limits; generated OpenAPI publishing (schemas are written so it can be generated later) |
| Worker               | Graphile Worker jobs: `outbox:relay`, `webhook:deliver`, `intent:expire`, `intent:poll-status`, `ledger:verify`, `audit:verify`                                                                                                                                                                                               | Reconciliation jobs                                                                          |
| `apps/web-checkout`  | `/c/:intentId?cs=<client secret>`: QR rendered from the payload, amount, merchant name, countdown, live status (SSE with polling fallback), English and Urdu (RTL) toggle, clear expired, failed and success states, "Test mode — simulated partner" banner                                                                   | RTP option UI (shown as "coming soon" only if the simulator supports it)                     |
| `apps/web-dashboard` | OIDC login (Keycloak in local compose); payments list and detail (state history, ledger postings, webhook deliveries); "Create test payment" button; API keys page (create, reveal once, revoke); webhook endpoints page                                                                                                      | Team invites; settlements; onboarding                                                        |
| `packages/sdk-js`    | `verifyWebhook(payload, header, secret, toleranceSec)` plus the example receiver on :4020                                                                                                                                                                                                                                     | Generated client                                                                             |
| `scripts/demo.sh`    | Runs the goals in §2 end to end against the local stack and prints a readable story                                                                                                                                                                                                                                           | —                                                                                            |
| Seed                 | Demo merchant "Demo Store", owner user, `sk_test_demo` / `pk_test_demo`, fee 20 bps                                                                                                                                                                                                                                           | —                                                                                            |

### 5.2 Key decisions

1. **Platform fee.** It is posted at payment time as a separate balanced pair (SRS 7.4 example). The rate is `merchants.platform_fee_bps`, an integer. The fee is rounded half-up to whole paisa with integer arithmetic. For the demo, 20 bps on PKR 5,450.00 gives 1,090 paisa.
2. **Suspense.** Unknown references and amount mismatches post `partner_clearing` D / `suspense` C. This follows FR-PAY-6/7/8: no received money is ever dropped. The intent (if any) moves to `flagged` with reason `amount_mismatch` or `late`. Resolving suspense is deferred.
3. **Notification authenticity.** The signature is HMAC-SHA256 over `t.rawBody`, with a ±300 s replay window and a constant-time compare. Verification happens before anything is stored. Raw events are stored with `unique(partner_id, partner_event_id)`.
4. **One transaction for money.** Each transaction covers the transition, ledger entry, outbox event and audit record together. It runs SERIALIZABLE with bounded retry (`withSerializableTx`). The callback returns 2xx only after commit.
5. **Checkout access.** Every intent has a random 32-byte `client_secret`. The checkout URL carries it. The public checkout endpoint returns only display fields: amount, currency, merchant display name, status, QR payload and expiry.
6. **Dashboard identity.** Login uses OIDC through Auth.js. Keycloak runs in local compose. The OIDC `sub` maps to `identity.users`, and access is per merchant through memberships. Automated end-to-end tests use an in-process test OIDC issuer, so CI does not need Keycloak.
7. **Webhook signature header.** `AegisPay-Signature: t=<unix>,v1=<hex>`. The payload is the event JSON: `{ id: evt_…, type, created_at, data: { object } }`.
8. **Ports.** API :4000, simulator :4010, example receiver :4020, dashboard :3000, checkout :3002.

### 5.3 Verification

**Unit tests:**

- Fee arithmetic.
- Signature helpers.
- SSRF guard.
- State-transition table: every legal and illegal pair.

**Property tests:** ledger (a)–(d). 1,000 runs per PR; 100,000 nightly.

**Integration tests** (against real PostgreSQL, through `app.inject`):

- Idempotency: replay, 409 on body mismatch, concurrent same key.
- Tenant isolation: merchant A's key cannot read merchant B's intents, events or endpoints.
- Callback flows: success; duplicate ×5 with 2 parallel; bad signature; unknown reference; amount mismatch; expiry; status poll.
- Outbox delivery with a failing receiver that recovers.
- Audit-chain tamper detection.

**End-to-end:** Playwright drives this path:

1. Log in to the dashboard (test OIDC issuer).
2. Create a test payment.
3. Open checkout.
4. Simulator pays.
5. Checkout shows success; the dashboard shows the postings and a delivered webhook.

**Demo script:** `scripts/demo.sh` exits 0 and prints each step's evidence.

**Quality gates:** CI stays green. That covers typecheck, lint (money rules and module boundaries), formatting, migrations dry-run, tests, audit and gitleaks.

## 6. Decided by the builder's judgement (my calls, open to correction)

- Exact table columns beyond those named in SRS 7 and here.
- Internal file layout inside each module.
- Job retry counts other than those stated.
- CSS and visual design. Clean and plain, with no brand work yet.
- Choice of QR rendering library.
- Status poll back-off schedule.
- **QR payload.** The simulator issues an EMVCo-style TLV payload that is clearly marked as test. It is **not** a scannable real Raast QR, because scanning one in a real bank app could move real money. The checkout banner says so.
- **Expiry and grace.** `expires_in` defaults to 900 s, with an allowed range of 60–86,400 s. `merchants.late_grace_seconds` defaults to 600. A late payment within grace succeeds and is marked late. A late payment outside grace goes to `flagged` with suspense postings (SRS 8.1).
- **Merchants.** Only the seeded demo merchant, plus a CLI (`pnpm --filter @aegis/api merchant:create`) to add more. Self-service sign-up arrives with onboarding in Slice 3.
- **Languages.** The dashboard is English-only in this slice. The checkout page is English and Urdu.

## 7. After this slice (proposed order)

1. **Slice 2 — partner readiness:** refunds, statements and reconciliation, settlement report, connector conformance suite, partner A adapter skeleton.
2. **Slice 3 — sandbox and controls:** KYB onboarding, screening, risk limits, maker-checker, back-office, regulated-feature flags.
3. **Slice 4 — merchants:** payment links, WooCommerce plugin, full SDK, docs portal, rate limits.
4. **Slice 5:** freelancer toolkit.
5. **Slice 6:** hardening and the pilot gate.

Each slice gets its own design check and plan.
