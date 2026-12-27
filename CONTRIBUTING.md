# Contributing to AegisPay

## Prerequisites

- Node.js 22 LTS and pnpm 10 (`corepack enable`)
- PostgreSQL 16 — via Docker Compose (`infra/compose`), a local install, or any
  reachable instance you point `DATABASE_URL` at. Docker is optional.

## One-command demo (Slice 1)

```bash
pnpm demo          # scripted payment + 4 safety scenarios, then services stay up
pnpm demo:check    # same, but exits afterwards (0 = all pass) — for CI/scripts
```

`pnpm demo` (`scripts/demo.mjs`) works from a clean clone: it installs
dependencies if `node_modules` is missing, builds, brings up Postgres,
resets/migrates/seeds the demo database, starts the API (:4000), webhook
worker, simulator (:4010), checkout (:3002) and dashboard (:3000), registers
a webhook endpoint against its own signature-verifying receiver (:4020),
then runs one scripted payment end to end plus the four safety scenarios —
duplicate notification ×5 (2 parallel) → one ledger entry/event, forged
signature → 401 with no state change, unknown reference → suspense, and
idempotent intent replay → byte-identical response — printing PASS/FAIL per
scenario, then the URLs and the seeded test key. Ctrl-C stops the services.
**Simulator only:** no partner, no Raast, no real money.

Postgres selection, in order:

1. `DATABASE_URL` set in the shell or `.env` → used as-is, Docker skipped.
2. Docker available → `docker compose up -d postgres` (Postgres only, not
   the full stack). The container is left running afterwards;
   `docker compose -f infra/compose/docker-compose.yml down` stops it.
3. Otherwise → the local PostgreSQL from `.env.example` defaults. If none
   is reachable the demo stops and prints these options instead of failing
   obscurely: install Docker, start a local PostgreSQL 16 matching
   `.env.example`, or set `DATABASE_URL` to a reachable instance.

Safety rails: the demo refuses `NODE_ENV=production`, refuses to reset a
database whose name does not contain `dev`/`demo`/`test` (override with
`DEMO_ALLOW_RESET=1`), and refuses to start if any of its ports is already
in use (override with `API_PORT`, `SIMULATOR_URL`, `CHECKOUT_PORT`,
`DASHBOARD_PORT`, `WEBHOOK_RECEIVER_PORT`).

## First run (manual)

```bash
pnpm install
docker compose -f infra/compose/docker-compose.yml up -d   # or use a local PostgreSQL 16
cp .env.example .env
pnpm db:reset          # drop, recreate and migrate aegis_dev
pnpm db:seed           # reference data + demo merchant; prints its test API key once
                       # (re-runs mint nothing; `pnpm db:seed -- --rotate` replaces the key)
pnpm --filter @aegis/api dev
```

### Clickable Slice 1 demo (checkout + dashboard)

With Postgres migrated and seeded as above, run each in its own terminal
(the dashboard key is the test key `pnpm db:seed` printed):

```bash
pnpm --filter @aegis/api dev                                   # API :4000
pnpm --filter @aegis/api worker                                # webhook relay
pnpm --filter @aegis/simulator dev                             # stand-in partner :4010
pnpm --filter @aegis/web-checkout dev                          # hosted checkout :3002
AEGISPAY_API_KEY=sk_test_... pnpm --filter @aegis/web-dashboard dev   # dashboard :3000
```

Open http://localhost:3000, sign in with the demo login stub (any
password; real auth is Phase 1), create a payment, then either open its
hosted checkout link or press **Simulate payment** and watch the status,
ledger postings and webhook attempts update. `API_URL` / `SIMULATOR_URL`
override the default service URLs for the web apps.

## Everyday commands

| Command           | What it does                                                                |
| ----------------- | --------------------------------------------------------------------------- |
| `pnpm typecheck`  | Strict TypeScript across the workspace                                      |
| `pnpm lint`       | ESLint (including money rules) plus module-boundary checks                  |
| `pnpm demo`       | One-command Slice 1 demo: scripted payment + 4 safety scenarios (see above) |
| `pnpm demo:check` | Same demo, exits after the scenarios with a pass/fail code                  |
| `pnpm test`       | Unit, property and integration tests against `TEST_DATABASE_URL`            |
| `pnpm db:migrate` | Apply new migrations and changed repeatable functions                       |
| `pnpm format`     | Prettier                                                                    |

## Ground rules (from `docs/planning/04_IMPLEMENTATION_PLAN.md`)

1. Money code is boring code. Amounts are `bigint` minor units, and floats are banned by lint.
2. The database is the last line of defence. Every money invariant has a constraint or trigger.
3. Every mutation is idempotent.
4. Nothing is deleted. Changes are new rows or status transitions.
5. If it is not tested against the simulator, it does not ship.
6. Changes under `ledger/`, `payments/`, `connectors/` or `db/migrations/` need two reviewers.

## Migrations

- `db/migrations/NNNN_name.sql` files are forward-only and never edited once merged. Use expand-and-contract for destructive changes.
- `db/functions/*.sql` files are repeatable (`CREATE OR REPLACE`) and re-applied when changed.
- Application transactions run as `app_role`, `worker_role` or `backoffice_role` (see `packages/db/src/tx.ts`). Grant each new table explicitly.

## Commits

Use Conventional Commits (`feat(ledger): ...`, `fix(payments): ...`). Enable the secret-scan hook with `git config core.hooksPath .githooks`.
