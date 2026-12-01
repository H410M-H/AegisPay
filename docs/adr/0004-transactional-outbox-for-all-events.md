# ADR-4: Transactional outbox for all events

- **Status:** Accepted
- **Date:** 2026-12-01

## Context

Writing to the database and publishing to a queue separately causes dual-write bugs.

## Decision

Every domain event is inserted into events.outbox in the same transaction as the state change. A relay publishes it later.

## Consequences

At-least-once delivery. Consumers de-duplicate by event id.
