# ADR-7: Reuse open-source orchestration (Hyperswitch) for cards

- **Status:** Accepted
- **Date:** 2026-12-01

## Context

Building a switch and a card vault would pull us into PCI DSS scope.

## Decision

Cards and wallets go through a partner PSP via Juspay Hyperswitch hosted fields (Phase 2). PAN never enters AegisPay.

## Consequences

We stay out of cardholder-data scope (SEC-9).
