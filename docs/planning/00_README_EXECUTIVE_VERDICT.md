# AegisPay v2.0 — Executive Verdict and Document Index

| Field | Value |
| --- | --- |
| Document ID | AEGIS-README-002 |
| Version | 2.0 (supersedes PRD/SRS v1.0 of 18 October 2026) |
| Date | 16 November 2026 |
| Status | Draft for founder, counsel and partner review |
| Basis | PRD v1.0, SRS v1.0, and market/regulatory research completed 16 November 2026 |

> **How to read the labels.** **Verified** = confirmed against a regulator or primary source during research. **Estimate** = analyst estimate built on verified figures. **Proposed** = a design decision made in these documents. **Unverified** = could not be confirmed; do not rely on it until counsel or the partner bank confirms.

## 1. The verdict in one page

**The opportunity is real. The v1.0 plan is not buildable as written. Pivot it, do not abandon it.**

What is strong:

- **Raast merchant payments are exploding.** Raast person-to-merchant (P2M) went from 4.9 million transactions in FY25 to 182.5 million in FY26, and QR-enabled merchants grew from 1.09 million to 3.84 million (SBP Annual Payment Systems Review FY26, provisional). Banks give merchants a static QR and little else, so there is a genuine software gap.
- **Freelancer and exporter inflows hit records.** Freelancer remittances reached USD 1.76 billion in FY26 (+78%) and IT exports USD 4.6 billion (+21%).
- **Regulatory windows are open now.** SBP Regulatory Sandbox Cohort 2 closes on **30 November 2026**. The Raast Participation Criteria (February 2025) list fintechs as eligible applicants.
- **Your team fits the software layer.** A Next.js / TypeScript / PostgreSQL team is well placed to build dashboards, SDKs, plugins and reconciliation, which is exactly where Pakistani gateways are weakest.

What must be removed from v1.0:

| v1.0 element | Problem | v2.0 decision |
| --- | --- | --- |
| Tier 3 internal FX netting pool | Matching exporter USD against importer USD on your own books is foreign-exchange dealing. In Pakistan that is done by authorised dealer banks and licensed exchange companies. | Removed. FX is done by a partner bank; AegisPay supplies software and distribution. |
| Float yield on customer balances | Client-money accounts in the verified SBP instruments are non-remunerative, and EMIs may not invest customer funds. | Removed from the revenue model until counsel confirms otherwise. |
| 10,000 TPS and 99.999% availability | All of Raast averaged about 87 transactions per second in FY26; P2M averaged about 6. Five-nines needs years of operational maturity. | MVP: 50 TPS sustained, 99.9%. Licensed production: 99.95% rising to 99.99%. |
| Rust + Go + TypeScript, Kafka, Flink, CockroachDB, two-data-centre Kubernetes | A 40-80 engineer architecture. | Modular monolith on PostgreSQL. Two languages at most. |
| Virtual-asset bridge in Phase 1.5 | Needs a PVARA licence (PKR 75M-500M capital by category). A sandbox or NOC is not a licence to operate. | Deferred to Phase 5, and only if it still makes sense. |
| "Cross-border ISO 20022 corridors via Raast" | Raast is domestic and PKR-only. The Buna link was not confirmed live in research. | Removed. Cross-border arrives through partner banks and licensed corridor operators. |
| Several regulatory citations | Some were mis-numbered, mis-described or traceable only to one unreliable website. | Corrected in `11_MARKET_REGULATORY_FACTCHECK.md`. |

**The v2.0 product:** *the Raast-native operating system for merchants and exporters.* It starts as software on top of licensed partners (AegisPay never holds customer money), earns from subscriptions and platform fees, and climbs the licence ladder only when traction justifies the capital.

## 2. The one thing that cannot wait

**Submit the SBP Regulatory Sandbox Cohort 2 application by 30 November 2026** (verified deadline; applications go by email to `regulatory.sandbox@sbp.org.pk`). The fitting themes are "Innovations in Payments" and "Technology-enabled Inward Remittances". A day-by-day plan is in `06_ROADMAP.md`, section 3.

## 3. Can the backend be written in Rust?

Yes, and Rust is the best language for the money core. It is the wrong choice for the whole backend on day one for a team whose strength is TypeScript.

- **Recommended:** TypeScript modular monolith for the MVP, with every ledger invariant enforced inside PostgreSQL so that correctness does not depend on the application language. Extract the money core (ledger service, payment state machine, rail connectors) into Rust with Axum, tokio and sqlx in Phase 3.
- **Start in Rust immediately only if** at least one engineer has shipped production Rust and can review everyone else's code.
- **Never** run three backend languages.

The full comparison is in `05_TECH_STACK_RUST_COMPARISON.md`.

## 4. About "100% perfect planning"

No plan removes debugging. What a plan can do is make whole classes of money bugs impossible and make the rest cheap to find. These documents do that through database-enforced ledger invariants, idempotency on every mutation, a rail simulator with fault injection, property-based tests, daily reconciliation as an automated test, and explicit handling of the edge cases that cause most payment incidents (duplicate callbacks, late payments, amount mismatches, unknown references). See `04_IMPLEMENTATION_PLAN.md`, section 3.

## 5. Document set

| # | File | What it answers |
| --- | --- | --- |
| 00 | `00_README_EXECUTIVE_VERDICT.md` | What do I think, and where is everything? |
| 01 | `01_PRD.md` | What are we building, for whom, and why? |
| 02 | `02_SRS.md` | Exactly what must the software do? Requirements, data model, API, state machines. |
| 03 | `03_ARCHITECTURE.md` | How is the system structured, now and at licensed scale? |
| 04 | `04_IMPLEMENTATION_PLAN.md` | How is each module built, tested and shipped? |
| 05 | `05_TECH_STACK_RUST_COMPARISON.md` | Rust versus alternatives, frameworks, and the open-source bill of materials. |
| 06 | `06_ROADMAP.md` | What happens when, from this week to global expansion? |
| 07 | `07_WALKTHROUGH.md` | Step by step, from an empty laptop to a live pilot payment. |
| 08 | `08_INFRA_DEPLOYMENT.md` | Environments, hosting, CI/CD, disaster recovery, costs. |
| 09 | `09_FUNDING_INVESTMENT.md` | How to fund it and meet regulatory capital. |
| 10 | `10_GTM_MARKETING.md` | How to win merchants and freelancers, then expand. |
| 11 | `11_MARKET_REGULATORY_FACTCHECK.md` | Market data, competitors, and the claim-by-claim fact-check of v1.0. |
| 12 | `12_RISK_REGISTER_OPEN_QUESTIONS.md` | What can go wrong, and what counsel must answer. |

## 6. The plan at a glance

**Figure 1 - Phases and licence ladder**

```mermaid
flowchart TD
  P0["Phase 0<br/>Nov 2026 - Jan 2027<br/>Company, sandbox application,<br/>partner LOIs, simulator"] --> P1["Phase 1<br/>Jan - Apr 2027<br/>MVP: Raast checkout via partner,<br/>dashboard, API, reconciliation"]
  P1 --> P2["Phase 2<br/>Apr - Sep 2027<br/>Pilot: payouts, cards via partner,<br/>risk rules, second partner"]
  P2 --> P3["Phase 3<br/>Sep 2027 - Mar 2028<br/>PSP application, in-country production,<br/>Rust money core"]
  P3 --> P4["Phase 4<br/>2028 - 2029<br/>EMI licence: wallets,<br/>bank-partnered FX"]
  P4 --> P5["Phase 5<br/>2029 onward<br/>GCC corridor via partners,<br/>optional PVARA track"]
```

## 7. What is still unknown

These were not verified in research and are tracked as open questions: which specific banks or PSPs will give a technical service provider API access to Raast QR and Request-to-Pay; NADRA verification pricing and access for non-banks; card MDR and cross-border cost benchmarks; the Raast P2M subsidy circular for FY27; whether a licensed EMI may earn profit on trust balances; and foreign holding-company and repatriation rules. See `12_RISK_REGISTER_OPEN_QUESTIONS.md`.

> **Not legal, tax or investment advice.** These documents are a product and engineering plan. Every regulatory statement must be confirmed by qualified Pakistani counsel before filing, marketing or moving money.
