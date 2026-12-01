# AegisPay — Walkthrough: From Empty Laptop to Live Pilot Payment

| Field | Value |
| --- | --- |
| Document ID | AEGIS-WALK-002 |
| Version | 2.0 |
| Date | 16 November 2026 |
| Audience | The founding engineering team |

> **Read this first.** No AegisPay code exists yet. The commands, file names and API calls below describe the system **as designed** in `02_SRS.md` to `04_IMPLEMENTATION_PLAN.md`. Treat them as the target developer experience and the order of work, and adjust names as you build.

## 1. The journey

**Figure 1 - Stages of the walkthrough**

```mermaid
flowchart TD
  A["1. Set up tools"] --> B["2. Bootstrap the repo"]
  B --> C["3. Run the local stack"]
  C --> D["4. Build the ledger first"]
  D --> E["5. Build the simulator"]
  E --> F["6. First test payment"]
  F --> G["7. Webhooks and reconciliation"]
  G --> H["8. Dashboard, checkout, plugin"]
  H --> I["9. Partner sandbox"]
  I --> J["10. Pilot go-live"]
  J --> K["11. Operate and grow"]
```

## 2. Stage 1 - Set up tools

Install on every developer machine:

| Tool | Purpose |
| --- | --- |
| Git, and a GitHub or self-hosted Forgejo organisation | Source control |
| Node.js (current LTS) and pnpm | TypeScript runtime and package manager |
| Docker with Compose | Local PostgreSQL, Valkey, Keycloak, OpenBao, observability |
| `psql` and a SQL client | Inspect the ledger |
| k6 | Load tests |
| PHP and a local WordPress (later) | WooCommerce plugin |
| Rust toolchain via rustup (Phase 3) | Money core |

Team conventions to agree on day one: trunk-based development with short-lived branches, required reviews (two on money paths), conventional commit messages, and no secrets in the repository (a pre-commit secret scanner enforces this).

## 3. Stage 2 - Bootstrap the repository

```bash
mkdir aegispay && cd aegispay
git init
pnpm init
pnpm add -D turbo typescript vitest eslint prettier
mkdir -p apps/api apps/web-dashboard apps/web-checkout apps/web-backoffice \
         apps/simulator apps/docs packages/sdk-js packages/api-contract \
         plugins/woocommerce db/migrations db/functions infra/compose docs/adr
```

Then:

1. Add `pnpm-workspace.yaml` listing `apps/*`, `packages/*`.
2. Add a strict shared `tsconfig` and ESLint config, including two custom rules: **no floating-point arithmetic on identifiers ending in `amount`** and **module-boundary imports** (see `03_ARCHITECTURE.md` section 5).
3. Write ADR-1 to ADR-10 into `docs/adr/`.
4. Set up CI to run type check, lint, tests, migration dry-run, and secret and dependency scans on every pull request.

## 4. Stage 3 - Run the local stack

Create `infra/compose/docker-compose.yml` with these services:

| Service | Image family | Port | Notes |
| --- | --- | --- | --- |
| `postgres` | PostgreSQL 16+ | 5432 | Two databases: `aegis_dev`, `aegis_test` |
| `valkey` | Valkey | 6379 | Rate limits, idempotency locks |
| `keycloak` | Keycloak | 8080 | Realm `aegispay`, clients for dashboard and back-office |
| `openbao` | OpenBao (dev mode) | 8200 | Local secrets and transit keys |
| `otel-collector`, `prometheus`, `grafana`, `loki`, `tempo` | Observability | 3001 (Grafana) | Dashboards from day one |
| `mailpit` | Local mail catcher | 8025 | Email testing |

```bash
docker compose -f infra/compose/docker-compose.yml up -d
pnpm db:migrate        # applies db/migrations and db/functions
pnpm db:seed           # creates a demo merchant and test keys
```

## 5. Stage 4 - Build the ledger first

Build the ledger before any payment code. Everything else depends on it being right.

1. Write the migration from `02_SRS.md` section 7.3 (tables, balance trigger, immutability triggers, grants).
2. Write `ledger.post_entry` in `db/functions/`.
3. Write the typed templates (`paymentReceived`, `platformFee`, `refundRequested`, `refundConfirmed`, `suspenseReceipt`, `suspenseResolve`, `settlementPaid`).
4. Prove it with tests before moving on.

Try to break it by hand:

```sql
-- This must fail at COMMIT: debits do not equal credits.
BEGIN;
INSERT INTO ledger.journal_entries (idempotency_key, kind, reference_type, reference_id, effective_at)
VALUES ('demo-1', 'payment_received', 'payment_intent', gen_random_uuid(), now())
RETURNING id \gset
INSERT INTO ledger.postings (entry_id, account_id, direction, amount_minor, currency)
VALUES (:'id', :'clearing', 'D', 545000, 'PKR'),
       (:'id', :'payable',  'C', 500000, 'PKR');
COMMIT;   -- ERROR: unbalanced journal entry

-- This must fail immediately: postings are immutable.
UPDATE ledger.postings SET amount_minor = 1 WHERE id = 1;   -- ERROR: ledger rows are immutable
```

Stage exit: property tests in `04_IMPLEMENTATION_PLAN.md` section 4.3 pass.

## 6. Stage 5 - Build the simulator

The simulator pretends to be the partner. It exposes the same operations the connector interface needs and a control API to cause trouble on demand.

```bash
pnpm --filter simulator dev        # http://localhost:4010

# Ask the simulator to behave badly for the next collection:
curl -X POST localhost:4010/_control/next \
  -d '{"scenario":"duplicate_notification","count":5}'
```

Scenarios to implement first: `success`, `duplicate_notification`, `no_notification`, `late`, `amount_mismatch`, `unknown_reference`, `timeout_then_success`, `bad_signature`.

## 7. Stage 6 - First test payment

Start the API and worker:

```bash
pnpm --filter api dev              # http://localhost:4000
pnpm --filter api worker
```

Create a payment intent with the seeded test key:

```bash
curl -X POST http://localhost:4000/v1/payment_intents \
  -H "Authorization: Bearer sk_test_demo" \
  -H "Idempotency-Key: order-10432-attempt-1" \
  -H "Content-Type: application/json" \
  -d '{"amount":545000,"currency":"PKR","order_reference":"ORD-10432",
       "methods":["raast_qr"],"expires_in":900}'
```

You should receive `status: "awaiting_payment"`, a `checkout_url` and a QR payload. Send the same request again: you must get the identical response and no second intent.

Now make the simulated customer pay:

```bash
curl -X POST localhost:4010/_control/pay -d '{"partner_ref":"<from response>"}'
```

Check three things:

```bash
# 1. The intent succeeded.
curl -H "Authorization: Bearer sk_test_demo" localhost:4000/v1/payment_intents/pi_...

# 2. The ledger has one balanced entry.
psql aegis_dev -c "SELECT a.code, p.direction, p.amount_minor
                   FROM ledger.postings p JOIN ledger.accounts a ON a.id = p.account_id
                   ORDER BY p.id DESC LIMIT 4;"

# 3. One outbox event exists.
psql aegis_dev -c "SELECT type, relayed_at FROM events.outbox ORDER BY id DESC LIMIT 1;"
```

**Figure 2 - What just happened**

```mermaid
sequenceDiagram
  participant You as curl
  participant Api as api
  participant Sim as simulator
  participant Db as PostgreSQL
  You->>Api: POST /v1/payment_intents
  Api->>Sim: create collection
  Sim-->>Api: QR payload and reference
  Api-->>You: awaiting_payment
  You->>Sim: _control/pay
  Sim->>Api: signed notification
  Api->>Db: event, transition, ledger entry, outbox (one transaction)
  Api-->>Sim: 200
```

## 8. Stage 7 - Webhooks and reconciliation

Register a webhook endpoint and run a local receiver:

```bash
pnpm --filter sdk-js example:webhook-receiver     # listens on :4020, verifies signatures

curl -X POST localhost:4000/v1/webhook_endpoints \
  -H "Authorization: Bearer sk_test_demo" -H "Idempotency-Key: wh-1" \
  -H "Content-Type: application/json" \
  -d '{"url":"http://localhost:4020/hook","event_types":["payment_intent.succeeded"]}'
```

Pay another intent and watch the receiver log a verified event. Stop the receiver, pay again, restart it, and confirm the retry arrives.

Run reconciliation against a simulated statement:

```bash
curl -X POST localhost:4010/_control/statement \
  -d '{"date":"today","inject":["drop_one_payment","add_unknown_payment"]}'
pnpm --filter api job reconciliation:run --date today
```

Expected: one break of type "missing in file", one of type "missing in ledger", and the settlement stays unreconciled until both are resolved.

## 9. Stage 8 - Dashboard, checkout and plugin

1. **Hosted checkout.** Open the `checkout_url` from Stage 6 on a phone: QR, amount, countdown, Urdu and English toggle, and a success screen that updates without a refresh.
2. **Dashboard.** Log in through Keycloak with TOTP; see payments, settlements, breaks, webhook deliveries; create and revoke an API key; invite a team member with a role.
3. **WooCommerce.** Install the plugin on a local WordPress, paste test keys, place an order, pay through the simulator, and watch the order move to "Processing" by webhook. Close the browser before paying to confirm the order still updates.
4. **Freelancer toolkit.** Create an invoice, share the link, record a receipt, download the income summary.

## 10. Stage 9 - Partner sandbox

Prerequisites: signed partner agreement or sandbox access, credentials stored in OpenBao, fixed egress IP registered with the partner.

1. Implement the `partner_a` adapter behind `RailConnector`.
2. Run the conformance suite: `pnpm --filter api test:conformance --connector partner_a`.
3. Record real request and response samples as fixtures (with personal data removed).
4. Run the fourteen-day clean-reconciliation clock: daily automated payments, refunds and statement imports with zero unexplained breaks.
5. Hold a walkthrough with the partner's operations and compliance teams using the back-office console.

## 11. Stage 10 - Pilot go-live

**Figure 3 - Go-live gate**

```mermaid
flowchart LR
  A["Counsel sign-off on TSP role and marketing wording"] --> G{"All green?"}
  B["Partner production approval and credentials"] --> G
  C["Penetration test: no open critical or high findings"] --> G
  D["In-country hosting live; backup restore tested"] --> G
  E["On-call rota, runbooks, incident drill done"] --> G
  F["Fourteen clean reconciliation days in partner sandbox"] --> G
  G -->|"Yes"| H["Enable live mode for 5 design partners"]
  G -->|"No"| I["Fix and re-check; no exceptions"]
  H --> J["Daily review for 2 weeks, then widen to 20-50 merchants"]
```

First live day checklist:

- One real payment of a small amount by a team member, reconciled next day against the real statement.
- Dashboards watched: notification lag, webhook backlog, error rate.
- Limits set low for every pilot merchant; payouts off.
- A named person at the partner available by phone.

## 12. Stage 11 - Operate and grow

| Rhythm | Activity |
| --- | --- |
| Daily | Reconciliation review; breaks cleared; error-budget check |
| Weekly | Merchant feedback call; risk rule review; dependency updates |
| Monthly | Restore drill or failover drill; access review; cost review |
| Quarterly | Game day; penetration retest of changes; ADR review |

From here the sequence is in `06_ROADMAP.md`: payouts and cards through partners, second partner, in-country hardening, seed round, PSP application, Rust money core.

## 13. Troubleshooting guide for the most likely problems

| Symptom | Likely cause | Where to look | Fix |
| --- | --- | --- | --- |
| Intent stuck in `awaiting_payment` after customer paid | Notification not received or rejected | `partner_events`, API logs for 401, poller job | Check signature key and IP allow-list; poller should recover |
| Two intents for one order | Merchant sent different Idempotency-Keys | Idempotency table | Advise deterministic key per order attempt; plugin does this |
| `serialization_failure` errors under load | Expected with SERIALIZABLE | Retry counter metric | Ensure bounded retry is in place; reduce transaction scope |
| Deadlock in ledger | Balance rows locked in different orders | PostgreSQL logs | Lock by ascending account id |
| Webhooks delayed | Relay or delivery worker down or slow endpoint | Outbox lag, deliveries table | Scale workers; check endpoint timeouts |
| Reconciliation break "amount differs" by small amounts | Partner fee model differs from contract assumption | Statement lines versus fee postings | Correct fee template; resolve with adjusting entry |
| Tenant sees empty lists | `app.merchant_id` not set for the request | Row-level security policy, request context | Fix middleware; never disable RLS |
| Late-night expiry errors | Time-zone mix-up | Timestamps in UTC? | Store UTC; convert only for display and cut-offs |
