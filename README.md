# AegisPay

**The Raast-native operating system for Pakistani merchants and exporters.**

AegisPay makes Raast payments programmable and self-reconciling: dynamic QR per order, Request-to-Pay and payment links, signed webhooks, automatic reconciliation and one dashboard. Freelancers and IT exporters get invoicing, a true-cost calculator and a compliance document pack.

In Phases 0-2 AegisPay is a technical service provider: licensed partners (a bank or SBP-authorised PSP) hold and move the money, and AegisPay provides the software.

> **Status:** v2.0 planning documents (16 November 2026). No code yet. Start with the [Executive Verdict](00_README_EXECUTIVE_VERDICT.md).

## Documents

| # | Document | What it answers |
| --- | --- | --- |
| 00 | [Executive Verdict and Index](00_README_EXECUTIVE_VERDICT.md) | What is the verdict, and where is everything? |
| 01 | [Product Requirements (PRD)](01_PRD.md) | What are we building, for whom, and why? |
| 02 | [Software Requirements (SRS)](02_SRS.md) | Requirements, data model, API, state machines |
| 03 | [Architecture](03_ARCHITECTURE.md) | System structure, now and at licensed scale |
| 04 | [Implementation Plan](04_IMPLEMENTATION_PLAN.md) | How each module is built, tested and shipped |
| 05 | [Tech Stack and Rust Comparison](05_TECH_STACK_RUST_COMPARISON.md) | Language and framework choices, open-source bill of materials |
| 06 | [Roadmap](06_ROADMAP.md) | Phases, milestones and decision points |
| 07 | [Walkthrough](07_WALKTHROUGH.md) | From an empty laptop to a live pilot payment |
| 08 | [Infrastructure and Deployment](08_INFRA_DEPLOYMENT.md) | Environments, hosting, CI/CD, disaster recovery, costs |
| 09 | [Funding and Investment](09_FUNDING_INVESTMENT.md) | Funding stages and regulatory capital |
| 10 | [Go-to-Market and Marketing](10_GTM_MARKETING.md) | Winning merchants and freelancers, then expanding |
| 11 | [Market and Regulatory Fact-Check](11_MARKET_REGULATORY_FACTCHECK.md) | Market data, competitors, claim-by-claim fact-check |
| 12 | [Risk Register and Open Questions](12_RISK_REGISTER_OPEN_QUESTIONS.md) | What can go wrong, and what counsel must answer |

## Planned stack (Phases 1-2)

TypeScript modular monolith (Fastify API, Next.js web apps) on PostgreSQL, with ledger invariants enforced in the database. A Rust money core is planned for Phase 3. See [05](05_TECH_STACK_RUST_COMPARISON.md).

---

*Not legal, tax or investment advice. Every regulatory statement must be confirmed by qualified Pakistani counsel before filing, marketing or moving money.*
