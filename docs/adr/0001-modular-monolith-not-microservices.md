# ADR-1: Modular monolith, not microservices

- **Status:** Accepted
- **Date:** 2026-12-01

## Context

Small team (three to six engineers); money movement needs one transaction boundary.

## Decision

Build one deployable API process plus a worker, with strictly separated modules (identity, onboarding, payments, ledger, connectors, reconciliation, events, risk, invoicing, audit). Module boundaries are enforced by dependency-cruiser in CI.

## Consequences

Fewer failure modes and faster delivery. Module boundaries become service boundaries later (see ADR-6). Discipline is needed to stop modules reading each other's tables.
