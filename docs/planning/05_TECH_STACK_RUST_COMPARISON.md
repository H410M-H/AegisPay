# AegisPay — Technology Stack, Rust Comparison and Open-Source Bill of Materials v2.0

| Field | Value |
| --- | --- |
| Document ID | AEGIS-TECH-002 |
| Version | 2.0 |
| Date | 16 November 2026 |
| Status | Draft for engineering review |

> **Version and licence caution.** Open-source licences and release numbers change. Research for this document did not verify late-2026 crate versions or every licence. Before adopting any component, check its current licence file and pin exact versions in the lockfile.

## 1. Short answer: can the backend be Rust?

**Yes. Rust is an excellent fit for the money core, and one production payments orchestrator (Juspay Hyperswitch) is written in it. It is not the right language for the whole backend of a small TypeScript team on day one.**

| Option | Verdict | Reason |
| --- | --- | --- |
| A. Everything in Rust from day one | Not recommended | Slow start for a TypeScript team; Rust hiring in Pakistan is scarce; dashboards and CRUD gain little |
| B. Rust + Go + TypeScript (v1.0 plan) | Rejected | Three toolchains, three hiring pools, three sets of libraries |
| **C. TypeScript monolith now, Rust money core in Phase 3** | **Recommended default** | Fastest to a legal MVP; database-enforced invariants give safety now; clean extraction later |
| D. Rust money core now + TypeScript everything else | Recommended **only if** one engineer has shipped production Rust | Best long-term shape; risky without a reviewer who knows the language |

## 2. Language comparison for payment systems

| Criterion | Rust | Go | Java / Kotlin | TypeScript (Node.js) | Elixir | C# / .NET |
| --- | --- | --- | --- | --- | --- | --- |
| Correctness and safety | Strongest: ownership, no nulls, exhaustive matching | Good, simple | Good, mature | Weakest at runtime; mitigate with strict mode and schema validation | Good fault tolerance | Good |
| Performance | Excellent, predictable (no GC pauses) | Very good | Very good | Adequate below about 1,000 TPS | Good | Very good |
| ISO 8583 and ISO 20022 libraries | Thin; write or wrap | Strong (Moov libraries) | Best in class (jPOS, Prowide) | Thin | Thin | Some, partly commercial |
| HSM / PKCS#11 | `cryptoki` crate | Available | Most mature | Weak | Weak | Good |
| Hiring in Pakistan | Scarce | Moderate | Abundant (banking sector) | Abundant | Very scarce | Moderate |
| Velocity for this team | Slow at first | Medium | Medium | Fastest | Slow | Medium |
| Operational footprint | Small static binaries | Small static binaries | JVM tuning | Simple | BEAM runtime | Runtime required |
| Known users in payments | Juspay Hyperswitch | Monzo, Moov | Wise, most banks | Mojaloop | Some fintechs | Banks, processors |

**How to read this.** Language choice matters much less than ledger design, idempotency and reconciliation. AegisPay's Phase 1 load is tiny compared with any of these runtimes' limits. Choose for correctness tools and team skill, not for raw speed.

### 2.1 Where each language is used in AegisPay

| Layer | Phases 1-2 | Phase 3 onward |
| --- | --- | --- |
| Dashboards, checkout, back-office | TypeScript (Next.js) | Same |
| Public API, onboarding, invoicing, webhooks, reporting | TypeScript (Fastify) | Same |
| Ledger rules | SQL in PostgreSQL | Same SQL, called from Rust |
| Payment engine, connectors | TypeScript | Rust |
| Card orchestration | Hyperswitch (Rust, run as a service) | Same, extended with own connectors |
| Plugins | PHP (WooCommerce) | Same |
| Mobile SDK | Dart (Flutter) | Same |

## 3. Rust framework comparison

| Framework | Model | Strengths | Weaknesses | Fit for AegisPay |
| --- | --- | --- | --- | --- |
| **Axum** | tokio and tower | Largest community, tower middleware ecosystem, maintained by the tokio team, simple extractors | Fewer batteries included | **Default choice** |
| Actix Web | Own actor-based runtime on tokio | Very fast, mature | Separate ecosystem from tower | Fine, but no reason to prefer |
| Rocket | Macro-driven | Pleasant ergonomics | Slower release pace | Not recommended |
| Poem | tokio | Built-in OpenAPI | Smaller community | Reasonable alternative |
| Salvo | tokio | Feature-rich | Smaller community | Not needed |
| Loco | Rails-like layer over Axum | Fast CRUD scaffolding | Opinionated ORM path | Unnecessary for a ledger service |

### 3.1 Recommended Rust toolkit for the money core

| Need | Choice | Note |
| --- | --- | --- |
| HTTP | `axum` with `tower` and `tower-http` | Timeouts, tracing, rate limits as middleware |
| Async runtime | `tokio` | Standard |
| Internal RPC | `tonic` (gRPC) | Between platform (TypeScript) and core |
| Database | `sqlx` | Compile-time-checked SQL; avoid ORMs for postings |
| Alternatives | Diesel (strong typing, synchronous core), SeaORM (ActiveRecord style) | Use only for non-money CRUD if at all |
| Money | Integer minor units; `rust_decimal` only for rates | No floats |
| Serialisation | `serde` | |
| OpenAPI | `utoipa` | Generated from handlers |
| Messaging | `async-nats` (JetStream) or `rdkafka` | NATS first |
| HSM | `cryptoki` | PKCS#11 |
| Errors and telemetry | `thiserror`, `tracing`, `opentelemetry` | |
| Testing | `proptest`, `cargo-nextest`, `testcontainers`, `loom`, `turmoil` or `madsim` | Property, integration, concurrency, deterministic network simulation |
| Supply chain | `cargo-audit`, `cargo-deny` | In CI |

## 4. TypeScript backend choices (Phases 1-2)

| Concern | Choice | Alternatives considered |
| --- | --- | --- |
| HTTP framework | **Fastify** with Zod type provider | NestJS (heavier, more ceremony), Hono (lighter, smaller ecosystem) |
| Internal web-to-API calls | tRPC inside the web apps | Plain REST |
| Public API | REST with OpenAPI 3.1 generated from Zod | tRPC (rejected: not language-neutral) |
| ORM and SQL | Prisma for CRUD; raw SQL and database functions for money | Drizzle, Kysely (both fine; pick one) |
| Jobs | pg-boss or Graphile Worker (PostgreSQL-backed) | BullMQ (needs Redis-compatible store as a queue) |
| Validation | Zod | Valibot, TypeBox |
| Tests | Vitest, fast-check (property), Testcontainers, Playwright | Jest |

## 5. Criteria for starting the Rust extraction

Start when **all** are true:

1. At least two engineers can review Rust; one has production experience.
2. The TypeScript MVP has run a full month with clean reconciliation, so the behaviour to preserve is known.
3. One of: PSP authorisation is within six months; p95 latency of the money path is a problem; or direct Raast connectivity (signing, ISO 20022) is being built.

Do not start because Rust is attractive. The ledger rules already live in SQL, so correctness does not wait for it.

## 6. Open-source bill of materials

### 6.1 Core platform

| Module | Pick | Licence (verify) | Phase | Notes |
| --- | --- | --- | --- | --- |
| Database | PostgreSQL 16+ | PostgreSQL | 1 | Patroni for high availability at pilot |
| Ledger | Own schema on PostgreSQL | n/a | 1 | TigerBeetle (Apache-2.0) only if write volume demands it; Formance Ledger and Blnk worth reading for ideas |
| Cache and rate limiting | Valkey | BSD | 1 | Avoids licence churn of Redis forks |
| Jobs | pg-boss or Graphile Worker | MIT | 1 | |
| Events (later) | NATS JetStream | Apache-2.0 | 3 | Kafka (Apache-2.0) only at much larger scale; Redpanda is BSL |
| Workflows (later) | Temporal | MIT | 3 | Only if sagas outgrow the state machine |
| Object storage | S3-compatible store from the hosting provider, or self-hosted | varies | 1 | Check current licence of any self-hosted option |
| Distributed SQL (if ever) | YugabyteDB or plain PostgreSQL with Patroni | Apache-2.0 / PostgreSQL | 4+ | **Avoid CockroachDB** for an open-source plan: its free core edition was retired in November 2024 |

### 6.2 Payments

| Module | Pick | Licence (verify) | Phase | Notes |
| --- | --- | --- | --- | --- |
| Card and wallet orchestration, vault | **Juspay Hyperswitch** | Apache-2.0 (core) | 2 | Rust, PostgreSQL, Redis-compatible store; write Pakistani connectors instead of building a switch |
| ISO 20022 messages | Hand-written types for the few messages needed, validated against XSD | n/a | 3 | Prowide (Java) is the mature library if a JVM sidecar is acceptable |
| ISO 8583 (only if ever needed) | Moov `iso8583` (Go) or jPOS (Java; check licence terms) | Apache-2.0 / AGPL or commercial | not planned | |
| QR | EMVCo merchant-presented QR per Raast specification | n/a | 1-3 | Payload comes from the partner in Phases 1-2 |

### 6.3 Identity, security and secrets

| Module | Pick | Licence (verify) | Phase | Notes |
| --- | --- | --- | --- | --- |
| Identity provider | Keycloak | Apache-2.0 | 1 | Ory Kratos and Hydra (Apache-2.0) are lighter alternatives; Zitadel reportedly moved to AGPL |
| Authorisation policies | In-code roles first; OpenFGA or Cedar later | Apache-2.0 | 1 / 3 | |
| Secrets and transit encryption | **OpenBao** | MPL-2.0 | 1 | HashiCorp Vault has been under BSL since 2023 |
| HSM for development | SoftHSM | BSD | 3 | Development only |
| API gateway | Envoy, APISIX or Kong OSS | Apache-2.0 | 2-3 | A reverse proxy (Caddy or Nginx) is enough in Phase 1 |
| Scanning | Trivy, Semgrep CE, gitleaks, OWASP ZAP | Open source | 1 | Plus `cargo-audit` and `cargo-deny` in Phase 3 |

### 6.4 Risk and compliance

| Module | Pick | Licence (verify) | Phase | Notes |
| --- | --- | --- | --- | --- |
| Sanctions matching | Moov Watchman and/or yente | Apache-2.0 / MIT | 1 | **OpenSanctions data needs a commercial licence for business use**; add UN, NACTA proscribed lists and lists required by the partner |
| Rules and case management | Evaluate Marble, Jube, Tazama | verify each | 2 | Start with in-code rules |
| Graph analysis | Apache AGE inside PostgreSQL | Apache-2.0 | 3 | Neo4j Community is GPLv3; Memgraph is BSL |
| Feature flags | Unleash or OpenFeature with a simple provider | Apache-2.0 | 1 | |

### 6.5 Operations

| Module | Pick | Licence (verify) | Phase | Notes |
| --- | --- | --- | --- | --- |
| Telemetry | OpenTelemetry | Apache-2.0 | 1 | |
| Metrics, logs, traces | Prometheus, Grafana, Loki, Tempo, or SigNoz | Apache-2.0 / AGPL | 1 | AGPL is fine for internal use; confirm with counsel if distributing |
| Runtime | Docker Compose, then k3s or Talos | Apache-2.0 / MPL | 1 / 3 | |
| Infrastructure as code | OpenTofu and Ansible | MPL-2.0 / GPL | 1 | Terraform is BSL |
| Delivery | GitHub Actions or self-hosted Forgejo and Woodpecker; Argo CD with Kubernetes | varies | 1 / 3 | |
| Analytics | Metabase or Superset on a replica; ClickHouse later | AGPL / Apache-2.0 | 2 / 3 | |
| Docs | Docusaurus with Scalar or Redoc | MIT | 1 | |
| Status page | A self-hosted open-source status page | varies | 2 | |
| Load testing | k6 | AGPL | 1 | |

## 7. What cannot be free

| Item | Why | When | Cost guidance |
| --- | --- | --- | --- |
| Legal counsel (Pakistan) | Perimeter opinions, partner contracts, licence applications | Now | **Unverified**; obtain quotes |
| Partner or sponsor fees | Integration, per-transaction or revenue share | Phase 1 | Negotiated |
| Penetration test | Release gate and partner requirement | Before pilot, then yearly | **Unverified** |
| Commercial sanctions data | Licence terms for business use | Phase 1-2 | **Unverified** |
| Identity verification (NADRA) | Per-check fees through an approved route | Phase 2-3 | **Unverified** |
| In-country hosting | Data residency | Phase 2 | Estimate USD 1,500-5,000 per month at pilot |
| HSM hardware | Key custody for signing | Phase 3 | Capital expense; **Unverified** |
| PCI DSS assessment | Only if card data scope cannot be avoided | Avoid by design | n/a |
| Regulatory capital and deposit | PSP or EMI licence | Phase 3-4 | PKR 200M paid-up plus 10% security deposit (verified) |
| Audit and company secretarial | Statutory | Ongoing | **Unverified** |
| Chain analytics | Only for virtual assets | Phase 5 | **Unverified** |

## 8. Stack summary diagram

**Figure 1 - Stack by layer and phase**

```mermaid
flowchart TB
  subgraph Client["Client layer"]
    N["Next.js web apps"]
    S["JS SDK, WooCommerce plugin, Flutter SDK"]
  end
  subgraph App["Application layer"]
    T["TypeScript: Fastify API and worker"]
    R["Rust: money core (Phase 3)"]
    H["Hyperswitch: card orchestration (Phase 2)"]
  end
  subgraph Data["Data layer"]
    P["PostgreSQL with ledger functions"]
    V["Valkey"]
    O["Object storage"]
    J["NATS JetStream (Phase 3)"]
  end
  subgraph Sec["Security layer"]
    K["Keycloak"]
    B["OpenBao"]
    M["HSM (Phase 3)"]
  end
  subgraph Ops["Operations layer"]
    OT["OpenTelemetry, Prometheus, Grafana"]
    IaC["OpenTofu, Ansible, CI/CD"]
  end
  Client --> App
  App --> Data
  App --> Sec
  App --> Ops
```
