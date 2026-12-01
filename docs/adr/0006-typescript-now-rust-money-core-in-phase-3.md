# ADR-6: TypeScript now, Rust money core in Phase 3

- **Status:** Accepted
- **Date:** 2026-12-01

## Context

The team's strength is TypeScript. Rust hiring in Pakistan is scarce.

## Decision

TypeScript (Fastify, Next.js) for Phases 1-2. Extract the ledger service, payment engine and connectors to Rust (Axum, tokio, sqlx) when the criteria in 05 section 5 are met.

## Consequences

Velocity now. The SQL ledger rules and language-neutral contracts make the extraction a strangler migration.
