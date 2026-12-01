# AegisPay — Architecture v2.0

| Field | Value |
| --- | --- |
| Document ID | AEGIS-ARCH-002 |
| Version | 2.0 |
| Date | 16 November 2026 |
| Status | Draft for engineering review |
| Companion documents | `02_SRS.md`, `04_IMPLEMENTATION_PLAN.md`, `05_TECH_STACK_RUST_COMPARISON.md`, `08_INFRA_DEPLOYMENT.md` |

## 1. Architecture goals

1. **Money correctness before everything.** The ledger's rules live in the database so no application bug can commit an unbalanced or altered entry.
2. **Small-team operability.** One deployable backend, one database, one job runner. A team of three to six must be able to run it at 3 a.m.
3. **Partner independence.** Every partner sits behind the same connector interface; swapping or adding a partner does not touch payments, ledger or reconciliation code.
4. **A paved road to the licensed architecture.** Module boundaries today are service boundaries later. Nothing in Phase 1 has to be thrown away to reach Phase 4.
5. **Legal perimeter in code.** Regulated capabilities are behind feature flags that require a recorded authorisation.

## 2. Principles and key decisions

| # | Decision | Why |
| --- | --- | --- |
| ADR-1 | Modular monolith, not microservices | Fewer failure modes, one transaction boundary for money, faster delivery |
| ADR-2 | PostgreSQL as the only system of record | SERIALIZABLE transactions, constraints, triggers, row-level security, and the team already knows it |
| ADR-3 | Ledger invariants enforced in the database | Language-independent correctness; survives the later move to Rust |
| ADR-4 | Transactional outbox for all events | No dual-write bugs between database and queue |
| ADR-5 | Postgres-backed job queue in Phases 1-2 | Removes Kafka and its operations; NATS JetStream added only when needed |
| ADR-6 | TypeScript now, Rust money core in Phase 3 | Velocity now, strongest safety where it matters later |
| ADR-7 | Reuse open-source orchestration (Hyperswitch) for cards | Avoids building a switch and a card vault; keeps PAN out of scope |
| ADR-8 | Public API is REST with OpenAPI; tRPC is internal only | Merchants need a language-neutral, versioned contract |
| ADR-9 | In-country hosting for live data from pilot | Aligns with SBP cloud outsourcing expectations passed down by partners |
| ADR-10 | No own FX book, no float investment, no custody before licence | Legal perimeter |

## 3. System context

**Figure 1 - Context**

```mermaid
flowchart LR
  subgraph People
    M["Merchants and developers"]
    F["Freelancers and exporters"]
    C["Paying customers"]
    O["AegisPay operations and compliance"]
  end
  A(["AegisPay platform"])
  subgraph Licensed["Licensed institutions"]
    P1["Partner A: bank or PSP"]
    P2["Partner B: second partner"]
    L["Partner lender (later)"]
  end
  R["Raast (RPP, SBP subsidiary)"]
  X["Store platforms, messaging, screening data"]
  M --> A
  F --> A
  O --> A
  A <--> P1
  A <--> P2
  A -.-> L
  P1 <--> R
  P2 <--> R
  C --> R
  A <--> X
```

## 4. Containers (Phase 1-2)

**Figure 2 - Containers and data stores** (blue: applications; amber: data stores; green: external and supporting)

```mermaid
flowchart TB
  CDN["Edge: CDN and WAF<br/>static assets and public pages only"]
  WEB["web-dashboard<br/>Next.js"]
  CHK["web-checkout<br/>hosted pages and links"]
  BO["web-backoffice<br/>internal network only"]
  SIM["rail-simulator<br/>test mode and CI only"]
  API["api<br/>Fastify modular monolith"]
  WRK["worker<br/>job entrypoint"]
  IDP["identity provider<br/>Keycloak"]
  SCRN["screening service<br/>sanctions matching"]
  EXT["Partner APIs"]
  PG[("PostgreSQL primary")]
  PGS[("PostgreSQL standby")]
  VK[("Valkey")]
  OBJ[("Object storage")]
  OBS["Observability<br/>OpenTelemetry, Prometheus,<br/>Grafana, Loki, Tempo"]
  CDN --> WEB
  CDN --> CHK
  WEB --> API
  CHK --> API
  BO --> API
  SIM -.-> API
  API --> IDP
  API --> SCRN
  API --> EXT
  API --> PG
  WRK --> PG
  API --> VK
  API --> OBJ
  PG --> PGS
  API -.-> OBS
  WRK -.-> OBS
  classDef app fill:#EAF1FB,stroke:#2F5597
  classDef data fill:#FFF6E5,stroke:#B7791F
  classDef ext fill:#EEF7EE,stroke:#3C7D3C
  class WEB,CHK,BO,SIM,API,WRK,IDP,SCRN app
  class PG,PGS,VK,OBJ data
  class EXT,CDN,OBS ext
```

| Container | Responsibility | Scales by |
| --- | --- | --- |
| `api` | Public REST API, internal API for web apps, partner callbacks | Stateless replicas behind a load balancer |
| `worker` | Outbox relay, webhook delivery, expiry timers, status polling, reconciliation, list refresh | Replicas; jobs claimed with `SKIP LOCKED` |
| `web-dashboard`, `web-checkout`, `web-backoffice` | User interfaces | Stateless replicas |
| `rail-simulator` | Imitates a partner, with fault injection | Not deployed to production |
| PostgreSQL | System of record | Vertical first; read replica for reporting |
| Valkey | Rate limits, short-lived caches, idempotency locks | Single node, then replica |

## 5. Module structure inside the monolith

**Figure 3 - Modules and allowed dependencies**

```mermaid
flowchart TB
  HTTP["http: routes, auth, validation, idempotency"]
  HTTP --> PAY["payments"]
  HTTP --> ONB["onboarding"]
  HTTP --> INV["invoicing"]
  HTTP --> REC["reconciliation"]
  HTTP --> IAM["identity"]
  PAY --> LED["ledger"]
  PAY --> CON["connectors"]
  PAY --> RSK["risk"]
  PAY --> EVT["events"]
  REC --> LED
  REC --> CON
  REC --> EVT
  ONB --> RSK
  ONB --> EVT
  RSK --> EVT
  LED --> AUD["audit"]
  PAY --> AUD
  ONB --> AUD
  IAM --> AUD
  CON --> EXT["Partner adapters: partner A, partner B, simulator"]
```

Rules, enforced by lint (dependency-cruiser or equivalent) in CI:

- Arrows are the only allowed imports. `ledger` depends on nothing but `audit`.
- A module exposes a typed interface (`index.ts`) and hides its tables. No module reads another module's tables.
- Each module has its own PostgreSQL schema and its own database role with the minimum grants.
- Only `ledger` may write to the `ledger` schema, and only through `ledger.post_entry`.

### 5.1 The connector interface

Every partner adapter implements the same contract, so the rest of the system is partner-agnostic:

```ts
interface RailConnector {
  readonly id: string;                         // 'simulator', 'partner_a', ...
  capabilities(): Capability[];                // raast_qr, raast_rtp, refund, payout, statement_api
  createCollection(req: CollectionRequest): Promise<CollectionResult>;   // QR or RTP
  getCollectionStatus(ref: PartnerRef): Promise<CollectionStatus>;
  refund(req: RefundRequest): Promise<RefundResult>;
  verifyNotification(raw: RawHttpRequest): VerifiedNotification | Rejected;
  fetchStatement(range: DateRange): AsyncIterable<StatementLine>;
  createPayout?(req: PayoutRequest): Promise<PayoutResult>;              // Phase 2
}
```

A shared **connector conformance test suite** runs against every adapter, including the simulator. An adapter is not accepted until it passes.

## 6. Runtime views

### 6.1 Payment success (the critical path)

**Figure 4 - From notification to webhook, one transaction for the money**

```mermaid
sequenceDiagram
  participant Pa as Partner
  participant Ap as api
  participant Db as PostgreSQL
  participant Wk as worker
  participant Me as Merchant endpoint
  Pa->>Ap: POST /callbacks/partner_a (signed)
  Ap->>Ap: Verify signature
  Ap->>Db: BEGIN SERIALIZABLE
  Ap->>Db: Insert partner_event
  Ap->>Db: Lock attempt, check transition
  Ap->>Db: ledger.post_entry(...)
  Ap->>Db: Update intent to succeeded
  Ap->>Db: Insert outbox event
  Ap->>Db: COMMIT
  Ap-->>Pa: 200 OK
  Wk->>Db: Claim outbox event
  Wk->>Me: POST signed webhook
  Me-->>Wk: 200 OK
  Wk->>Db: Mark delivered
```

If the transaction fails with a serialization error it is retried up to a bounded number of times. The partner receives a non-2xx only if the event could not be durably stored, in which case the partner retries and de-duplication makes that safe.

### 6.2 Idempotent API request

**Figure 5 - Idempotency handling**

```mermaid
flowchart TD
  A["Request with Idempotency-Key"] --> B["Compute hash of method, path, body"]
  B --> C{"Key exists for this merchant?"}
  C -->|"No"| D["Insert key row with status in_progress"]
  D --> E["Execute handler in transaction"]
  E --> F["Store response and status completed"]
  F --> G["Return response"]
  C -->|"Yes, same hash, completed"| H["Return stored response"]
  C -->|"Yes, same hash, in progress"| I["Return 409 request_in_progress"]
  C -->|"Yes, different hash"| J["Return 409 idempotency_key_reuse"]
```

### 6.3 Reconciliation

**Figure 6 - Reconciliation pipeline**

```mermaid
flowchart TD
  F["Statement file or API"] --> S["Store raw, checksum"]
  S --> P["Parse to normalised lines"]
  P --> M1["Pass 1: exact match on partner reference and amount"]
  M1 --> M2["Pass 2: tolerant match on amount, date window, payer"]
  M2 --> U["Unmatched lines and unmatched ledger entries"]
  U --> B["Create typed breaks"]
  M1 --> R["Settlement totals check: gross, fees, net"]
  M2 --> R
  R --> D{"Totals tie and no breaks?"}
  D -->|"Yes"| OK["Settlement reconciled, event emitted"]
  D -->|"No"| Q["Ops queue"]
```

## 7. Data architecture

- **One database, many schemas:** `identity`, `onboarding`, `payments`, `ledger`, `connectors`, `recon`, `events`, `risk`, `invoicing`, `audit`.
- **Row-level security** on every tenant table keyed on `merchant_id`; the API sets `app.merchant_id` per request. Back-office access uses a separate role and is logged.
- **Migrations** are forward-only SQL files applied by CI; destructive changes use expand-and-contract across two releases.
- **Reporting** reads from a replica or from read-model tables refreshed by events. Analytics (ClickHouse) is added only when reporting load justifies it.
- **Audit chain:** each audit row stores `hash = SHA-256(previous_hash || canonical_row)`. A daily job verifies the chain and anchors the latest hash in object storage with object-lock.
- **Hot accounts:** platform accounts that receive a posting for every payment (for example `platform_fee_revenue`) are split into N sub-accounts chosen by hash, and summed on read, to avoid row contention.

## 8. Security architecture

**Figure 7 - Trust zones**

```mermaid
flowchart TB
  subgraph Z0["Zone 0: Internet"]
    U["Browsers, merchant servers, partner callbacks"]
  end
  subgraph Z1["Zone 1: Edge"]
    WAF["WAF, DDoS protection, TLS termination"]
  end
  subgraph Z2["Zone 2: Application (in-country from pilot)"]
    APP["api, worker, web apps"]
    IDP["identity provider"]
  end
  subgraph Z3["Zone 3: Data (private network only)"]
    DB[("PostgreSQL")]
    KMS["Secrets and key management<br/>OpenBao, later HSM"]
    OBJ[("Object storage")]
  end
  subgraph Z4["Zone 4: Admin"]
    BAST["VPN and bastion with MFA"]
  end
  U --> WAF --> APP
  APP --> DB
  APP --> KMS
  APP --> OBJ
  BAST --> APP
  BAST --> DB
  APP --> PAR["Partner APIs over allow-listed egress"]
```

| Concern | Control |
| --- | --- |
| Authentication | Keycloak with TOTP; API keys hashed; publishable keys limited to creating checkout sessions |
| Authorisation | Role checks in the API plus row-level security; maker-checker as a first-class workflow |
| Secrets | OpenBao; no secrets in environment files in production; rotation runbooks |
| Sensitive data | Field-level encryption with envelope keys; documents encrypted in object storage |
| Partner trust | Signature verification, mutual TLS where offered, IP allow-list, replay window |
| Outbound safety | Webhook SSRF guard; fixed egress IPs registered with partners |
| Supply chain | Locked dependencies, image scanning, signed images, minimal base images |
| Edge data | The CDN serves static assets and public pages; API and dashboard traffic carrying personal data terminates in-country |
| Card data | Never received; hosted fields from partner or orchestrator |

Threat modelling uses STRIDE per module and is repeated when a regulated capability is added. The first model must cover: forged partner callbacks, replayed callbacks, idempotency-key collisions across tenants, tenant-isolation bypass, insider balance manipulation, webhook SSRF, and refund abuse.

## 9. Deployment views

Detail and costs are in `08_INFRA_DEPLOYMENT.md`.

**Figure 8 - Deployment by phase**

```mermaid
flowchart LR
  subgraph D0["Phase 0-1: development and test mode"]
    A0["Managed PaaS and a small VM<br/>synthetic data only"]
  end
  subgraph D1["Phase 2: pilot"]
    A1["In-country provider<br/>2 app VMs, PostgreSQL primary and standby,<br/>off-site encrypted backups"]
  end
  subgraph D2["Phase 3-4: licensed"]
    A2["Two in-country sites<br/>synchronous standby, warm app tier,<br/>HSM pair, tested failover"]
  end
  D0 --> D1 --> D2
```

## 10. Target architecture at licensed scale (Phase 3-4)

**Figure 9 - Target state**

```mermaid
flowchart LR
  subgraph Edge
    GW["API gateway and WAF"]
  end
  subgraph Platform["Platform services (TypeScript)"]
    PLAT["Merchant platform: onboarding, dashboard API,<br/>invoicing, reporting, webhooks"]
    RISK["Risk and compliance service"]
  end
  subgraph Core["Money core (Rust)"]
    PAYC["Payment engine and state machine"]
    LEDC["Ledger service"]
    CONN["Rail connectors"]
    ORCH["Card orchestration<br/>Hyperswitch"]
  end
  subgraph Rails
    RAA["Raast direct<br/>PISP or indirect participant, ISO 20022"]
    BNK["Partner banks"]
    PSPS["Card and wallet PSPs"]
  end
  BUS["Event bus: NATS JetStream"]
  PG[("PostgreSQL cluster<br/>synchronous standby across sites")]
  HSM["HSM pair"]
  GW --> PLAT
  GW --> PAYC
  PLAT --> BUS
  PAYC --> LEDC
  PAYC --> CONN
  PAYC --> ORCH
  PAYC --> RISK
  CONN --> RAA
  CONN --> BNK
  ORCH --> PSPS
  LEDC --> PG
  PLAT --> PG
  PAYC --> BUS
  CONN --> HSM
```

What changes on the way:

| Change | Trigger for doing it |
| --- | --- |
| Extract money core to Rust | Rust expertise on the team **and** either PSP authorisation approaching or measured latency or correctness pressure |
| Add NATS JetStream | More than one consuming service, or outbox relay lag above target |
| Add read replica, then ClickHouse | Reporting queries affect API latency |
| Move ledger to TigerBeetle | Sustained ledger write load beyond what tuned PostgreSQL handles (unlikely before EMI scale) |
| Kubernetes (k3s or Talos) | More than about eight services or two sites to manage |
| HSM | Signing Raast or regulator-facing messages on own account |

## 11. Quality attribute scenarios

| Scenario | Response | Measure |
| --- | --- | --- |
| Partner sends the same notification five times | One ledger entry, one webhook event | Property and simulator test |
| API process crashes after ledger commit, before responding | Client retries with same key and receives the stored response | Fault-injection test |
| Worker dies mid-delivery | Another worker re-claims after visibility timeout; consumer de-duplicates by event id | Chaos test |
| Primary database fails | Promote standby; no committed posting lost (licensed phase) | Quarterly drill |
| Partner API down | Payment creation fails fast with a clear error; open intents continue polling; status page updates | Game day |
| A developer writes a query that bypasses tenant filter | Row-level security returns zero rows | Automated isolation test |
| An engineer attempts to update a posting | Database raises an exception | Migration test |

## 12. Architecture decision records to maintain

Keep one short file per decision under `docs/adr/`: context, decision, consequences, status. Start with ADR-1 to ADR-10 above and add one whenever a trigger in section 10 fires.
