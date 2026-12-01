# ADR-2: PostgreSQL as the only system of record

- **Status:** Accepted
- **Date:** 2026-12-01

## Context

We need SERIALIZABLE transactions, constraints, triggers and row-level security, and the team already knows PostgreSQL.

## Decision

PostgreSQL 16+ holds all durable state, with one schema per module. Valkey is used only for ephemeral data (rate limits, short caches).

## Consequences

One backup and recovery story. Vertical scaling first, then read replicas, then partitioning.
