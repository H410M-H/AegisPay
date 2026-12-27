# Contributing to AegisPay

## Prerequisites

- Node.js 22 LTS and pnpm 10 (`corepack enable`)
- PostgreSQL 16, either local or from `infra/compose`
- Docker with Compose, for the full local stack

## First run

```bash
pnpm install
docker compose -f infra/compose/docker-compose.yml up -d   # or use a local PostgreSQL 16
cp .env.example .env
pnpm db:reset          # drop, recreate and migrate aegis_dev
pnpm db:seed           # reference data + demo merchant; prints its test API key once
                       # (re-runs mint nothing; `pnpm db:seed -- --rotate` replaces the key)
pnpm --filter @aegis/api dev
```

## Everyday commands

| Command           | What it does                                                                                 |
| ----------------- | -------------------------------------------------------------------------------------------- |
| `pnpm typecheck`  | Strict TypeScript across the workspace                                                       |
| `pnpm lint`       | ESLint (including money rules) plus module-boundary checks                                   |
| `pnpm test`       | Unit and integration tests against `TEST_DATABASE_URL` (property tests land with the ledger) |
| `pnpm db:migrate` | Apply new migrations and changed repeatable functions                                        |
| `pnpm format`     | Prettier                                                                                     |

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
