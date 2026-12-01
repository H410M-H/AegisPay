# ADR-3: Ledger invariants enforced in the database

- **Status:** Accepted
- **Date:** 2026-12-01

## Context

Correctness must not depend on the application language, which will change (ADR-6).

## Decision

Balanced entries (deferred constraint trigger), immutability (triggers and revoked grants), idempotency (unique key) and non-negative balances are enforced in SQL. All writes go through ledger.post_entry.

## Consequences

No application bug can commit an unbalanced or altered entry. The rules survive the Rust extraction unchanged.
