# AegisPay — Infrastructure and Deployment Plan v2.0

| Field | Value |
| --- | --- |
| Document ID | AEGIS-INFRA-002 |
| Version | 2.0 |
| Date | 16 November 2026 |
| Status | Draft. All costs are estimates; provider names are candidates that were **not verified** in research |

## 1. Principles

1. **Spend where the data is real.** Synthetic data can live anywhere cheap. Real customer and transaction data lives in Pakistan from pilot onward.
2. **Boring infrastructure.** Virtual machines, PostgreSQL, a reverse proxy. Kubernetes only when the number of services or sites demands it.
3. **Everything as code.** OpenTofu for resources, Ansible for hosts, pipelines for releases. No manual changes in production.
4. **Prove recovery.** A backup that has not been restored is not a backup.
5. **Promise only what is operated.** Availability targets rise with the on-call team, not with the slide deck.

## 2. Environments

| Environment | Purpose | Data | Hosting | Access |
| --- | --- | --- | --- | --- |
| Local | Development | Synthetic | Docker Compose | Developer |
| CI | Automated tests | Synthetic, ephemeral | CI runners | Pipeline |
| Staging | Integration, partner sandbox, demos | Synthetic and partner sandbox | Low-cost cloud or PaaS (offshore acceptable) | Team |
| Test mode (public sandbox) | Merchants' test keys against the simulator | Synthetic only | Same class as staging | Public with test keys |
| Production (pilot) | Live merchants | Real | **In-country** | Restricted, MFA, logged |
| Production (licensed) | Regulated service | Real | Two in-country sites | Restricted, MFA, logged, HSM |
| DR | Recovery | Replicated | Second in-country site or provider | Break-glass |

## 3. Phased hosting plan

| Phase | Topology | Availability target | Indicative monthly cost (Estimate) |
| --- | --- | --- | --- |
| 0-1 Development and test mode | PaaS and one or two small VMs; managed PostgreSQL or a VM | Best effort | USD 50-300 |
| 2 Pilot | In-country: 2 application VMs, PostgreSQL primary and standby, object storage, off-site encrypted backups; offshore only for CI, docs, status page | 99.9% | USD 1,500-5,000 |
| 3-4 Licensed | Two in-country sites: synchronous PostgreSQL standby, warm application tier, HSM pair, tested failover | 99.95% rising to 99.99% | USD 15,000-40,000 plus HSM capital cost |

**What 99.99% really requires:** two sites with rehearsed failover, an on-call rota of at least four to five engineers, change control, error budgets and synthetic monitoring. Do not promise it before the licensed phase.

### 3.1 Choosing an in-country provider

Candidates named in research (PTCL, Jazz Garaj, Rapid Compute and others) were not verified. Evaluate each against this checklist and get written answers:

| Question | Why it matters |
| --- | --- |
| Data-centre tier and certifications (for example ISO 27001) | Partner and regulator due diligence |
| Exact data location and any replication outside Pakistan | Residency |
| Virtual private network, firewalls, private subnets | Zone design |
| Block-storage performance and snapshots | PostgreSQL |
| Second site or partner site for DR, with network latency between them | Synchronous replication needs low latency |
| Support hours and escalation | Incident response |
| Right to audit and regulator-access clauses | Outsourcing rules |
| Exit and data-return terms | Avoid lock-in |
| HSM hosting or colocation option | Phase 3 |

### 3.2 The data-residency boundary

**Figure 1 - What may live where**

```mermaid
flowchart LR
  subgraph PK["In Pakistan (from pilot)"]
    A["API, worker, dashboards, back-office"]
    B[("PostgreSQL: ledger, payments, KYB")]
    C[("Object storage: documents, statements")]
    D["Secrets, keys, HSM"]
    E["Logs and traces containing identifiers"]
  end
  subgraph OFF["Offshore (non-material workloads only)"]
    F["Source code and CI with synthetic data"]
    G["Docs portal, marketing site, status page"]
    H["Public sandbox with simulator"]
    I["CDN and WAF for static and public content"]
  end
  A --- B
  A --- C
  A --- D
  A --- E
  I -.->|"proxies public pages only"| A
```

The verified instrument is SBP's Framework on Outsourcing to Cloud Service Providers (2023), which applies to banks, EMIs, PSOs and PSPs; partners will pass its expectations to AegisPay by contract. Whether an edge network may terminate TLS for API traffic carrying personal data is a question for counsel and the partner; the safe default is that such traffic terminates in-country.

## 4. Production topology

### 4.1 Pilot

**Figure 2 - Pilot deployment**

```mermaid
flowchart TB
  U["Users, merchant servers, partner callbacks"] --> LB["Load balancer and WAF<br/>TLS termination"]
  subgraph APPNET["Application subnet"]
    A1["app-1: api, web apps, worker"]
    A2["app-2: api, web apps, worker"]
  end
  subgraph DATANET["Data subnet (private)"]
    P1[("PostgreSQL primary")]
    P2[("PostgreSQL standby<br/>streaming replication")]
    V[("Valkey")]
    S["OpenBao"]
  end
  subgraph MGMT["Management subnet"]
    BAS["VPN and bastion (MFA)"]
    MON["Monitoring stack"]
    KC["Keycloak"]
  end
  LB --> A1
  LB --> A2
  A1 --> P1
  A2 --> P1
  P1 --> P2
  A1 --> V
  A2 --> V
  A1 --> S
  A2 --> S
  P1 -.->|"WAL archive and nightly base backup, encrypted"| BK[("Off-site backup storage")]
  BAS --> APPNET
  BAS --> DATANET
  A1 --> EG["Fixed egress IP"] --> PAR["Partner APIs"]
```

### 4.2 Licensed (two sites)

**Figure 3 - Two-site deployment**

```mermaid
flowchart TB
  GSLB["DNS failover or global load balancing"]
  subgraph S1["Site A (primary)"]
    LA["Gateway"] --> AA["Application tier"]
    AA --> DA[("PostgreSQL primary")]
    AA --> HA["HSM"]
  end
  subgraph S2["Site B (standby)"]
    LB2["Gateway"] --> AB["Application tier (warm)"]
    AB --> DB2[("PostgreSQL synchronous standby")]
    AB --> HB["HSM"]
  end
  GSLB --> LA
  GSLB -.-> LB2
  DA ==>|"synchronous replication"| DB2
  DA -.-> W[("Third-location backups and quorum witness")]
```

A third location holds the quorum witness for automatic failover (Patroni with etcd) and the backups, so that losing either site does not cause split-brain.

## 5. Delivery pipeline

**Figure 4 - From commit to production**

```mermaid
flowchart TD
  A["Pull request"] --> B["CI: types, lint, unit, property,<br/>integration, contract tests"]
  B --> C["Security: dependency, secret,<br/>static and image scans"]
  C --> D["Migration dry-run on schema copy"]
  D --> E["Review: two approvals on money paths"]
  E --> F["Merge to main: build signed images"]
  F --> G["Deploy to staging; end-to-end and simulator suite"]
  G --> H{"Manual approval"}
  H --> I["Production: migrate (expand), canary 10%"]
  I --> J{"Error rate and latency healthy?"}
  J -->|"Yes"| K["Roll out 100%"]
  J -->|"No"| L["Automatic rollback"]
  K --> M["Later release: contract migration"]
```

Release rules:

- Database changes are **expand, deploy, contract**: add new structures first, ship code that works with both, remove old structures in a later release.
- No deploys during reconciliation cut-off windows or without an on-call engineer.
- Every release is tagged, has a changelog entry and can be rolled back by redeploying the previous image.
- Feature flags decouple deploy from release; regulated flags need an authorisation record.

## 6. Database operations

| Topic | Practice |
| --- | --- |
| High availability | Streaming replication from pilot; Patroni-managed failover and synchronous commit in the licensed phase |
| Backups | Continuous WAL archiving and nightly base backups (pgBackRest or equivalent), encrypted, in a separate location |
| Restore tests | Automated weekly restore into a scratch instance with ledger invariant check; quarterly timed drill |
| Connections | PgBouncer in transaction mode; SERIALIZABLE transactions kept short |
| Maintenance | Autovacuum tuned for append-heavy tables; partition `postings`, `partner_events` and `deliveries` by month once they are large |
| Access | No shared superuser; per-module roles; all human access through bastion with session logging |
| Upgrades | Minor versions monthly; major versions by logical replication cut-over rehearsed in staging |

## 7. Observability and service levels

| Signal | Tooling | Examples |
| --- | --- | --- |
| Metrics | Prometheus, Grafana | Request rate, error rate, latency; notification lag; outbox lag; webhook backlog; break count; job failures; database replication lag |
| Logs | Loki | Structured, with request and merchant identifiers; personal data redacted |
| Traces | OpenTelemetry, Tempo | API to database to partner call to job |
| Synthetic checks | Scheduled test payments in live-like mode against the simulator and, where allowed, the partner sandbox | Every 5 minutes |
| Business monitors | Scheduled SQL checks | Ledger invariants, suspense balance above zero for more than 24 hours |

Service-level objectives for the pilot:

| Objective | Target | Alert when |
| --- | --- | --- |
| API availability | 99.9% monthly | Error budget burn above 2% in 1 hour |
| API latency (excluding partner) | p95 under 300 ms | p95 above 500 ms for 10 minutes |
| Notification to webhook | p95 under 2 s | p95 above 10 s for 10 minutes |
| Reconciliation | Completed by 10:00 PKT daily | Not complete by 11:00 |
| Ledger invariants | Always true | Any failure pages immediately |

## 8. Security operations

- **Access:** single sign-on with MFA for all consoles; just-in-time elevation; quarterly access review.
- **Network:** default-deny between subnets; only the load balancer is public; fixed egress IPs for partners.
- **Secrets:** OpenBao with audit log; rotation runbooks for database, partner and webhook secrets.
- **Keys:** envelope encryption for sensitive fields; HSM-backed signing keys in the licensed phase with dual control for key ceremonies.
- **Patching:** operating-system and image updates monthly; critical fixes within 7 days.
- **Detection:** alerts on failed logins, privilege changes, unusual data exports, signature-verification failures.
- **Testing:** penetration test before pilot and yearly; dependency and image scans on every build.
- **Incident response:** severity levels, on-call rota, communication templates for merchants, partner and regulator; two exercises a year.

## 9. Disaster recovery

| Scenario | Pilot response | Licensed response |
| --- | --- | --- |
| Application VM lost | Other VM serves; rebuild from code | Same, automated |
| Database primary lost | Promote standby manually by runbook; RTO under 4 hours | Automatic failover; RTO under 15 minutes; RPO zero |
| Whole site lost | Restore from off-site backups in an alternate location | Fail over to site B |
| Data corruption or bad migration | Point-in-time recovery to before the event; replay partner statements | Same |
| Partner outage | Fail payment creation fast; status page; poll and reconcile on recovery | Route to second partner where possible |
| Credential compromise | Rotate keys; revoke sessions; review audit chain | Same, plus HSM key procedures |

## 10. Cost model (Estimates)

| Item | Phase 0-1 | Phase 2 pilot | Phase 3-4 licensed |
| --- | --- | --- | --- |
| Compute and database | USD 50-200 | USD 800-2,500 | USD 8,000-20,000 |
| Storage and backups | USD 10-50 | USD 150-500 | USD 1,500-4,000 |
| Network, load balancing, WAF | USD 0-50 | USD 200-800 | USD 2,000-6,000 |
| Monitoring and tooling | Self-hosted | USD 100-400 | USD 1,000-3,000 |
| Messaging (SMS, email, WhatsApp) | Minimal | USD 200-800 | Volume-based |
| Total per month | **USD 50-300** | **USD 1,500-5,000** | **USD 15,000-40,000** |
| One-off | | Penetration test | HSMs, audits, second site setup |

Startup credit programmes from cloud providers can cover Phase 0-1 costs, but credits cannot be used for in-country hosting that those providers do not offer.

## 11. Runbooks to write before pilot

1. Deploy and roll back.
2. Database failover and failback.
3. Point-in-time restore.
4. Partner outage.
5. Notification backlog or signature failures.
6. Webhook backlog.
7. Reconciliation break triage.
8. Suspected account compromise.
9. Secret and key rotation.
10. Merchant offboarding and data export.
