# ADR-8: Public API is REST with OpenAPI; tRPC only internal

- **Status:** Accepted
- **Date:** 2026-12-01

## Context

Merchants need a language-neutral, versioned contract.

## Decision

/v1 REST with JSON. The OpenAPI 3.1 document is generated from the Zod route schemas and published in packages/api-contract.

## Consequences

SDKs are generated. Breaking changes need a new version.
