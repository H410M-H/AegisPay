# AegisPay — Roadmap v2.0

| Field | Value |
| --- | --- |
| Document ID | AEGIS-ROAD-002 |
| Version | 2.0 |
| Date | 16 November 2026 |
| Status | Draft; dates after Phase 1 are indicative and depend on partner, sandbox and funding outcomes |

## 1. Roadmap at a glance

**Figure 1 - Timeline**

```mermaid
gantt
  dateFormat YYYY-MM-DD
  axisFormat %b %y
  title AegisPay roadmap (indicative)
  section Regulatory
  Sandbox Cohort 2 application        :crit, r1, 2026-11-17, 2026-11-30
  Counsel opinion on TSP model        :r2, 2026-11-20, 2027-01-15
  Sandbox testing if admitted         :r3, 2027-01-15, 2027-09-30
  PSP authorisation preparation       :r4, 2027-07-01, 2027-10-31
  PSP application and review          :r5, 2027-11-01, 2028-03-31
  EMI in-principle to pilot           :r6, 2028-04-01, 2029-03-31
  section Partners
  Partner outreach and LOIs           :p1, 2026-11-17, 2027-01-31
  Partner A integration               :p2, 2027-03-01, 2027-04-19
  Partner B integration               :p3, 2027-06-01, 2027-08-15
  section Product
  Foundation, ledger, simulator       :d1, 2026-11-17, 2026-12-28
  Payments, webhooks, checkout        :d2, 2026-12-29, 2027-02-08
  Reconciliation, onboarding, plugin  :d3, 2027-02-09, 2027-03-22
  Hardening and pilot gate            :d4, 2027-03-23, 2027-04-19
  Pilot with design partners          :d5, 2027-04-20, 2027-09-30
  Payouts, cards via partner, risk    :d6, 2027-05-01, 2027-09-30
  Rust money core extraction          :d7, 2027-10-01, 2028-03-31
  Wallets and bank-partnered FX       :d8, 2028-06-01, 2029-06-30
  section Funding
  Pre-seed                            :f1, 2026-12-01, 2027-04-30
  Seed                                :f2, 2027-07-01, 2027-12-31
  Series A                            :f3, 2028-06-01, 2028-12-31
  section Expansion
  GCC inbound corridor via partners   :e1, 2028-09-01, 2029-09-30
```

## 2. Phases, goals and exit gates

| Phase | Window | Goal | Key deliverables | Exit gate |
| --- | --- | --- | --- | --- |
| 0 Foundation | 17 Nov 2026 - Jan 2027 | Be legally and technically ready to build | Sandbox application; SECP company in order; counsel engaged; 3+ partner conversations; repo, CI, ledger, simulator | Application submitted by 30 Nov; at least one partner LOI or active negotiation; ledger property tests green |
| 1 MVP | Jan - Apr 2027 | A merchant can accept and reconcile a Raast payment through a partner | API, checkout, links, webhooks, dashboard, reconciliation, onboarding, Woo plugin, freelancer toolkit | Pilot go-live gate in `01_PRD.md` section 12 |
| 2 Pilot | Apr - Sep 2027 | Prove demand and reliability with real merchants | 20-50 then 300 merchants; payouts; cards via partner; risk console; second partner; in-country hosting | 99.9% for 60 days; match rate 99%+; paying merchants; seed-ready metrics |
| 3 Licensed PSP | Oct 2027 - Mar 2028 | Own the payment-initiation role | PSP application; two-site production; Rust money core; direct Raast participation track | SBP authorisation; clean external audit and penetration test |
| 4 EMI | 2028 - 2029 | Hold value for customers | Wallets, instant internal transfers, bank-partnered FX for exporters, partner lending | EMI pilot approval, then commercial approval |
| 5 Expansion | 2029 onward | Take the model across corridors | GCC inbound corridor through licensed partners; optional PVARA track; second market | Unit economics positive in Pakistan first |

## 3. The next 14 days (17-30 November 2026)

The SBP Regulatory Sandbox Cohort 2 deadline of 30 November 2026 is verified. Applications are sent to `regulatory.sandbox@sbp.org.pk`. Read the SBP press release of 2 October 2026 and the sandbox guidelines for the exact form and required attachments before drafting; the list below is a working plan, not SBP's checklist.

| Day | Date | Action | Owner |
| --- | --- | --- | --- |
| 1 | Tue 17 Nov | Download the Cohort 2 call and guidelines; list every required document; book a call with counsel | Founder |
| 2 | Wed 18 Nov | Choose the theme and the single use case to test (see 3.1); confirm company documents are current | Founder |
| 3 | Thu 19 Nov | Send partner outreach emails to several banks and PSPs asking for a letter of intent or support | Founder |
| 4 | Fri 20 Nov | Draft problem statement, innovation, target users, and consumer benefit | Founder |
| 5-6 | 21-22 Nov | Draft test plan: scope, limits, duration, success measures, exit plan; draft risk and safeguards section | Founder, tech lead |
| 7 | Mon 23 Nov | Architecture and data-protection summary (from `03_ARCHITECTURE.md`); team profiles | Tech lead |
| 8 | Tue 24 Nov | Counsel review of the draft and of how the product is described | Counsel |
| 9 | Wed 25 Nov | Record a short demo against the simulator, if a demo is accepted | Tech lead |
| 10 | Thu 26 Nov | Incorporate counsel comments; chase partner letters | Founder |
| 11 | Fri 27 Nov | Final assembly and proofreading; second person checks every attachment | All |
| 12 | Sat 28 Nov | **Submit.** Do not wait for the last day | Founder |
| 13-14 | 29-30 Nov | Buffer for bounce-backs or clarifications; confirm receipt | Founder |

### 3.1 Recommended sandbox use case

**"Programmable Raast acceptance and automatic reconciliation for small and medium merchants, delivered by a technical service provider through a licensed partner."**

- Theme: *Innovations in Payments* (alternative: *Technology-enabled Inward Remittances* for the exporter toolkit, if a bank partner supports it).
- Why this one: it needs no custody, no FX and no new licence category, so it is the easiest proposal for a regulator to say yes to, and it is the product you are actually building.
- What to ask the sandbox for: clarity on the TSP model, a path to Raast participation as a payment-initiation or indirect participant, and defined pilot limits.

If the application is not admitted, the plan continues unchanged on the partner route; the sandbox accelerates the path but is not a dependency for the MVP.

## 4. Milestones and measures

| Milestone | Target date | Measure of success |
| --- | --- | --- |
| M0 Sandbox application submitted | 28 Nov 2026 | Acknowledgement received |
| M1 Ledger and simulator complete | 28 Dec 2026 | Property tests and scenarios 1-3 pass |
| M2 First end-to-end test payment through UI | 25 Jan 2027 | Demo to design partners |
| M3 Partner agreement signed | Feb 2027 | Signed contract; sandbox credentials |
| M4 Feature-complete MVP | 22 Mar 2027 | All Phase 1 "Must" requirements pass acceptance |
| M5 Pilot go-live | 20 Apr 2027 | First live payment reconciled |
| M6 50 live merchants | Jul 2027 | PKR 50M monthly volume |
| M7 Seed close | Q4 2027 | Capital for PSP application |
| M8 PSP application filed | Nov 2027 | Complete application accepted for review |
| M9 Rust money core in production | Mar 2028 | Four clean weeks in shadow mode, then cut-over |
| M10 EMI in-principle approval | 2028 | Approval letter |
| M11 First GCC inbound payment through partner | 2029 | Reconciled end to end |

## 5. Decision points

**Figure 2 - Go, pivot or stop**

```mermaid
flowchart TD
  A["End of Phase 0<br/>Jan 2027"] --> B{"Partner path exists?"}
  B -->|"Yes"| C["Build MVP on partner"]
  B -->|"No"| D{"Sandbox admitted?"}
  D -->|"Yes"| E["Test inside sandbox with sponsor"]
  D -->|"No"| F["Ship software-only products:<br/>reconciliation tool, freelancer toolkit,<br/>keep partner outreach running"]
  C --> G["End of Phase 2<br/>Sep 2027"]
  E --> G
  F --> G
  G --> H{"300 merchants or clear pull,<br/>and seed capital available?"}
  H -->|"Yes"| I["Apply for PSP authorisation"]
  H -->|"Partly"| J["Stay TSP, deepen product, extend runway"]
  H -->|"No"| K["Narrow to best segment or stop"]
  I --> L["End of Phase 3<br/>2028"]
  L --> M{"Float and wallet demand<br/>justify EMI capital?"}
  M -->|"Yes"| N["EMI licence track"]
  M -->|"No"| O["Remain PSP, expand via partners"]
```

## 6. Dependencies and critical path

| Dependency | Needed by | Risk if late | Mitigation |
| --- | --- | --- | --- |
| Counsel opinion on TSP role and fee structure | Before any live payment | Go-live blocked | Engage now; build proceeds on simulator |
| Partner with Raast QR or RTP API | Sprint 9 (Mar 2027) | Pilot slips | Several conversations in parallel; simulator keeps team productive |
| Penetration test | Before pilot | Go-live blocked | Book the tester in February |
| In-country hosting contract | Before pilot data | Go-live blocked | Shortlist providers in January |
| Pre-seed funds | Jan-Apr 2027 | Team capacity | Keep burn low; grants and angels |
| PKR 200M capital and deposit | PSP application | Phase 3 slips | Strategic bank investor; delay application until traction |

## 7. What is deliberately not on the roadmap

- An own card switch, ISO 8583 processing or stand-in authorisation.
- An FX book or netting pool.
- Earning yield on customer balances.
- A consumer super-app.
- Virtual-asset services before a PVARA licence and a proven business case.
