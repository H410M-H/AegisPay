# AegisPay — Risk Register and Open Questions v2.0

| Field | Value |
| --- | --- |
| Document ID | AEGIS-RISK-002 |
| Version | 2.0 |
| Date | 16 November 2026 |
| Status | Living document. Review fortnightly; owner is the founder until a compliance lead is appointed |

## 1. Scoring

Likelihood and impact are each scored 1 (low) to 5 (high). Score = likelihood x impact. Scores of 15 or more need an active mitigation with an owner and a date.

**Figure 1 - Risk map**

```mermaid
quadrantChart
  title Risk map: likelihood versus impact
  x-axis "Low likelihood" --> "High likelihood"
  y-axis "Low impact" --> "High impact"
  quadrant-1 "Act now"
  quadrant-2 "Prepare"
  quadrant-3 "Monitor"
  quadrant-4 "Manage"
  "R1 No partner": [0.66, 0.9]
  "R2 Perimeter breach": [0.45, 0.97]
  "R3 Sandbox deadline": [0.5, 0.7]
  "R4 Subsidy lapse": [0.55, 0.62]
  "R5 Capital": [0.8, 0.8]
  "R6 Over-engineering": [0.75, 0.68]
  "R7 Fraud": [0.5, 0.75]
  "R8 Thin revenue": [0.72, 0.85]
  "R9 Partner outage": [0.6, 0.44]
  "R10 Key person": [0.4, 0.6]
  "R11 Data breach": [0.25, 0.92]
  "R12 Bank competition": [0.68, 0.34]
```

## 2. Risk register

| ID | Risk | L | I | Score | Mitigation | Owner | Trigger to escalate |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | No licensed partner offers API access to dynamic Raast QR or RTP on workable terms | 3 | 5 | 15 | Approach several banks and PSPs in parallel; sandbox application; fall back to payment links on a partner-hosted page; ship software-only tools meanwhile | Founder | No active negotiation by 31 Jan 2027 |
| R2 | Operating outside the legal perimeter (payments, FX, custody, virtual assets, or marketing claims) | 3 | 5 | 15 | TSP model; counsel opinion before live; feature flags tied to authorisations; marketing review | Founder, counsel | Any feature touching funds without written sign-off |
| R3 | Missing the 30 Nov 2026 sandbox deadline | 3 | 4 | 12 | 14-day plan in `06_ROADMAP.md`; submit on 28 Nov | Founder | Draft not complete by 25 Nov |
| R4 | Raast P2M growth slows if the subsidy is not formally renewed for FY27 | 3 | 4 | 12 | Price on software value; diversify to SaaS billing, payouts, freelancer toolkit | Founder | No SBP circular by Q1 2027 and partner fee changes |
| R5 | PKR 200M capital plus deposit is unaffordable when needed | 4 | 4 | 16 | Stay TSP longer; strategic bank investor; size the seed to include capital | Founder | Seed conversations stall by Q3 2027 |
| R6 | Over-engineering returns (extra languages, Kubernetes, Kafka before need) | 4 | 4 | 16 | ADRs with explicit triggers; architecture review each quarter | Tech lead | Any new infrastructure component without an ADR |
| R7 | Fraud, mule accounts or refund abuse, especially once payouts launch | 3 | 4 | 12 | Limits, new-merchant ramp, payout delay, maker-checker, screening, case management | Compliance lead | Fraud losses above 5 basis points of volume |
| R8 | Revenue per merchant too thin to sustain the company | 4 | 5 | 20 | Subscription-first pricing; test willingness to pay with design partners; add payouts and partner revenue lines; keep burn low | Founder | Fewer than 30% of active merchants convert to paid |
| R9 | Partner outage or unilateral change of terms | 3 | 3 | 9 | Second partner by Q3 2027; connector abstraction; contractual notice periods; portable merchant data | Founder, tech lead | Two incidents in a quarter |
| R10 | Key-person dependency in a small team | 2 | 4 | 8 | Documentation, pair reviews on money code, runbooks, vesting | Founder | Any single-owner module |
| R11 | Data breach or key compromise | 2 | 5 | 10 | Security controls in `02_SRS.md` section 6.1; penetration tests; least privilege; incident plan | Tech lead | Any confirmed unauthorised access |
| R12 | Banks or incumbent gateways ship comparable merchant tools | 3 | 3 | 9 | Multi-bank view, developer experience, plugins, speed of iteration | Founder | A top-five bank launches dynamic QR APIs with reconciliation |
| R13 | Ledger or reconciliation defect causes wrong merchant balances | 2 | 5 | 10 | Database-enforced invariants; property tests; nightly checks; daily reconciliation | Tech lead | Any unexplained break older than 48 hours |
| R14 | Regulatory change (Raast participation rules, cloud rules, virtual-asset rules) | 3 | 3 | 9 | Regulatory matrix kept current; counsel retainer; regulator engagement through sandbox | Founder | New circular affecting the model |
| R15 | Unreliable sources reused in filings or investor materials | 2 | 4 | 8 | Cite only primary sources; fact-check document as single source of truth | Founder | Any claim without a primary source |
| R16 | In-country hosting quality or cost worse than assumed | 3 | 3 | 9 | Provider checklist; proof-of-concept before contract; exit terms | Tech lead | Failed restore or latency test |
| R17 | Data-residency breach through logs, analytics or edge services | 2 | 4 | 8 | Residency boundary in `08_INFRA_DEPLOYMENT.md`; redaction; review of every third-party tool | Tech lead | New tool that receives production data |
| R18 | Team lacks Rust skill at extraction time | 3 | 2 | 6 | Extraction is optional; criteria in `05_TECH_STACK_RUST_COMPARISON.md` | Tech lead | Criteria not met by Q3 2027 |
| R19 | Merchant trust: a new brand next to their money | 3 | 3 | 9 | Partner named clearly; status page; case studies; responsive support | Founder | Low conversion from test to live |
| R20 | Founder time split across other commitments | 3 | 4 | 12 | Explicit weekly time allocation; delegate partner outreach or engineering lead | Founder | Milestones slip two sprints running |

## 3. Assumptions to validate

| # | Assumption | How to test | By when |
| --- | --- | --- | --- |
| A1 | A partner will provide QR or RTP creation, signed notifications and statements by API | Partner discovery calls; request API documentation under NDA | Jan 2027 |
| A2 | Merchants will pay a monthly fee for reconciliation and automation | Pricing interviews; pre-orders from design partners | Feb 2027 |
| A3 | The partner's notification delay is under 5 seconds at p95 | Measure in partner sandbox | Mar 2027 |
| A4 | Refunds are possible on the partner's Raast product | Ask in discovery; otherwise model refunds as payouts | Jan 2027 |
| A5 | A software fee billed by AegisPay is permitted alongside the partner's fee | Counsel opinion; partner contract | Jan 2027 |
| A6 | In-country hosting meeting the checklist exists at pilot budget | Request quotes and trial | Feb 2027 |
| A7 | Freelancers will use a free toolkit and refer others | Beta with 50 users | Mar 2027 |
| A8 | The team can deliver the sprint plan at current capacity | Velocity after sprints 1-3 | Jan 2027 |

## 4. Open questions for Pakistani counsel

1. May an SECP-registered company with no SBP licence act as a technical service provider that generates Raast QR and Request-to-Pay for a licensed PSP's or bank's merchants? What must the contract contain, and what must AegisPay avoid doing or saying?
2. May AegisPay charge merchants its own software fee per transaction in that model, and how should it be described?
3. Can an unregulated fintech apply directly for Raast participation as a payment-initiation service provider or indirect participant? What are the minimum requirements in the annex to PSP&OD Circular No. 01 of 2025?
4. What does SBP sandbox admission permit and not permit, and what wording may be used publicly?
5. May a licensed EMI earn any profit on trust or escrow balances?
6. What is the capital requirement for an exchange company, and can an authorised dealer bank run an exporter-focused FX product that AegisPay distributes and brands?
7. What are the actual penalty provisions under the Virtual Assets Act 2026 and the correct S.R.O. numbers of the PVARA regulations?
8. What are the licensing, repatriation, tax and resident-director implications of a foreign holding company owning the Pakistani operating company? Is there an independent-director requirement for PSPs or EMIs?
9. When must the company register with the Financial Monitoring Unit's goAML system, and what does BPRD Circular Letter No. 24 of 2026 require of a technical service provider and of a PSP?
10. What is the approved route and pricing for NADRA verification for a non-bank or a sandbox participant?
11. How are AegisPay's own receipts and its users' IT export receipts taxed, including PSEB registration and the reported 0.25% final tax?
12. Under SBP's 2023 cloud outsourcing framework, which workloads may be hosted offshore, and does an edge network that terminates TLS count as processing?
13. What data-protection obligations apply to customer and transaction data, and what retention periods apply to financial and audit records?
14. What consumer-protection and advertising rules apply to marketing payment and invoicing software?

## 5. Open questions for prospective partners

1. Do you offer APIs for dynamic Raast QR, Request-to-Pay, status enquiry, refunds and payouts? In which message formats?
2. How are notifications delivered, signed and retried? What is the typical delay?
3. What settlement cycle, statement format and cut-off times apply?
4. What is your merchant onboarding process and turnaround, and what data must we collect for you?
5. What are your fees, and how do you treat a technical partner's software fee?
6. What are your requirements for our hosting, security testing and audits?
7. Do you have a sandbox environment, and what are its limits?
8. What exclusivity or minimum-volume terms do you expect?
9. Would you support a Sandbox Cohort 2 application with a letter?
10. Who is the operational contact during incidents?

## 6. Review log

| Date | Change | By |
| --- | --- | --- |
| 16 Nov 2026 | Register created from v1.0 risks and research findings | Draft |
