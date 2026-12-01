# ADR-5: PostgreSQL-backed jobs in Phases 1-2

- **Status:** Accepted
- **Date:** 2026-12-01

## Context

Kafka and its operations are unjustified at about 6 P2M TPS nationally.

## Decision

Use Graphile Worker for timers and jobs. The outbox relay claims rows with FOR UPDATE SKIP LOCKED. NATS JetStream is added only when a trigger in 03 section 10 fires.

## Consequences

One fewer system to run. Throughput is bounded by PostgreSQL, which is ample here.
