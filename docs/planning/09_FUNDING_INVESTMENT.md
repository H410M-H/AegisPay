# AegisPay — Funding and Investment Strategy v2.0

| Field | Value |
| --- | --- |
| Document ID | AEGIS-FUND-002 |
| Version | 2.0 |
| Date | 16 November 2026 |
| Status | Draft. Not investment, legal or tax advice. Investor and programme details marked **Unverified** must be checked before use |

## 1. The funding reality in Pakistan

| Fact | Figure | Source status |
| --- | --- | --- |
| Equity funding, 2025 | USD 36.6M across 14 equity deals (2024: USD 22.5M) | Verified (Data Darbar) |
| Peak years | USD 347M (2021), USD 331M (2022) | Verified |
| 2025 including hybrid and debt | About USD 74M | Verified (Invest2Innovate) |
| 2026 to end of Q3 | USD 133.7M across 10 deals; Q3 was USD 74.7M, dominated by one UAE-headquartered company | Verified (i2i Ventures) |
| Local template for payments | Haball: USD 52M pre-Series A, of which USD 47M was strategic financing from Meezan Bank and USD 5M equity led by Zayn VC | Verified (April 2025) |
| Government grant | Pakistan Startup Fund: equity-free grants of up to 30% of an investment round, USD 50,000 to USD 1M per reports | Verified as reported; confirm current terms with Ignite |

**What this means.** Early-stage local capital is scarce and concentrated. Rounds are small. The financing that works for payments companies in Pakistan combines a modest equity round with a **bank as strategic partner or investor**. Plan to reach real traction on very little money, then raise against evidence.

## 2. Strategy in one view

**Figure 1 - Capital matched to milestones**

```mermaid
flowchart TD
  B["Bootstrap<br/>Nov 2026 - Jan 2027<br/>founders, credits"] --> PS["Pre-seed<br/>USD 150-400k<br/>angels, grant, accelerator"]
  PS --> SD["Seed<br/>USD 1.5-3M<br/>VC plus strategic bank"]
  SD --> SA["Series A<br/>USD 8-15M<br/>regional VC, strategic, bank debt"]
  B -.-> M0["Sandbox application,<br/>simulator demo"]
  PS -.-> M1["Partner signed,<br/>20-50 live merchants"]
  SD -.-> M2["PSP capital PKR 200M plus deposit,<br/>300+ merchants"]
  SA -.-> M3["EMI licence,<br/>GCC corridor via partners"]
```

Principles:

1. **Raise for the next licence milestone, not for the vision.** Each round funds one step on the ladder.
2. **Keep regulated capital and operating cash separate in your planning.** Paid-up capital for a licence is locked; it does not pay salaries.
3. **Use partners' licences as long as possible.** Every month as a technical service provider is a month without PKR 200M tied up.
4. **Sell revenue, not volume.** Payment volume on a capped-fee rail does not impress; subscription revenue and retention do.

## 3. Stage plan

| Stage | Window | Raise | Use of funds | Sources | What investors will expect |
| --- | --- | --- | --- | --- | --- |
| Bootstrap | Now - Jan 2027 | Founder funds; in-kind | Company, counsel retainer, sandbox application, MVP build | Founders; cloud startup credits | A working simulator demo and a submitted application |
| Pre-seed | Dec 2026 - Apr 2027 | USD 150-400k | Team of 3-5 for 12 months; counsel; penetration test; pilot hosting | Angels (operators from banking and fintech), Pakistan Startup Fund grant alongside the round, accelerator | Sandbox acknowledgement or admission; partner LOI or contract; design partners using test mode |
| Seed | H2 2027 | USD 1.5-3M | Operating runway of 18 months **plus** a path to PKR 200M capital and 10% deposit | Local fintech VCs, GCC funds, **strategic bank investor** | USD 1-5M monthly payment volume; paying merchants; reconciliation accuracy; low fraud |
| Series A | 2028 | USD 8-15M | EMI capital and build; second site; GCC partnerships | Regional VCs, strategic investors, bank credit lines | Revenue from subscriptions and payouts; healthy unit economics; PSP authorisation |

### 3.1 Indicative pre-seed budget (12 months, Estimate)

| Line | USD |
| --- | --- |
| Team: 3 engineers, part-time compliance, founder stipend | 120,000-220,000 |
| Legal: opinions, partner contracts, company secretarial | 15,000-40,000 |
| Security: penetration test, tooling | 8,000-20,000 |
| Infrastructure: development, then pilot in-country | 10,000-40,000 |
| Go-to-market: design partners, content, events | 10,000-30,000 |
| Contingency (about 15%) | 25,000-50,000 |
| **Total** | **About 190,000-400,000** |

All figures are planning estimates; replace them with quotes.

## 4. Meeting regulatory capital without losing the company

The verified requirement for an SBP PSO/PSP authorisation or EMI start-up is **PKR 200 million paid-up capital, plus a security deposit of 10% of required capital**, with additions for extra business lines and, for EMIs, capital that scales with outstanding e-money. At about PKR 280 to the dollar that is roughly USD 0.7 million locked plus the deposit.

| Option | How it works | Advantages | Watch-outs |
| --- | --- | --- | --- |
| A. Stay a TSP on partner licences | No own licence; revenue share or software fees | No capital lock-up; fastest | Dependence on partner; limits on what you can offer |
| B. Strategic bank investor | Bank takes a minority stake and may provide financing, sponsorship and distribution | Capital, credibility, rail access in one relationship | Exclusivity demands; governance rights; change-of-control rules |
| C. Seed round sized to include capital | Part of the round is injected as paid-up capital | Independence | Dilution for money that sits idle; capital must be "free of losses" |
| D. Acquire or partner with an existing licence holder | Buy or merge with a dormant or struggling licensed entity | Time saved | A change of controlling shareholder triggers a fresh SBP approval; hidden liabilities |
| E. Joint venture for the licensed entity | Licensed entity co-owned with a strategic; AegisPay keeps the technology company | Limits dilution of the parent | Complex; transfer pricing and governance |

**Recommended sequence:** A through Phase 2, then B combined with C for Phase 3. Explore D only with strong counsel.

Rules that shape the cap table (verified in SBP's Licensing Handbook 2026): the licensed entity must be a Pakistani company with transparent beneficial ownership; sponsors and directors pass fit-and-proper tests; shell companies are barred; a foreign-owned applicant needs at least one resident director; and a change of controlling shareholder requires new approval. Keep the shareholder structure simple and documented from day one.

## 5. Holding structure

| Structure | Why founders choose it | Open questions for counsel |
| --- | --- | --- |
| Pakistani company only | Simplest; cleanest for SBP licensing; eligible for local grants | Foreign investor comfort; exit mechanics |
| Foreign parent (for example Delaware, or a UAE free zone such as ADGM or DIFC) owning a Pakistani subsidiary | Familiar to international investors and accelerators | SBP treatment of foreign ownership in a licensed entity; repatriation of dividends and capital; tax; resident-director and no-shell rules |
| Pakistani company now, flip later | Defers cost and complexity | Tax and regulatory cost of a later flip, especially after licensing |

**Do not choose a structure from a blog post.** The v1.0 documents asserted a structure and a "one-third independent directors" rule that research could not verify for PSPs or EMIs. Decide after written advice covering SBP licensing, SECP, foreign-exchange and tax.

## 6. Sources of capital

### 6.1 Non-dilutive

| Source | What it offers | Status |
| --- | --- | --- |
| Pakistan Startup Fund (MoITT / Ignite) | Equity-free grant of up to 30% of a round, reported range USD 50,000 to USD 1M; a second-phase fund was announced | Verified as reported; confirm eligibility and process |
| Ignite National Incubation Centres | Incubation, mentors, network | **Unverified** current intake |
| Cloud startup programmes | Credits for development and staging | **Unverified** current terms; not usable for in-country production |
| Development-finance and foundation programmes focused on digital payments and inclusion | Grants and technical assistance | **Unverified**; research current calls |
| Partner-funded pilots | A bank funds integration for a co-branded merchant product | Negotiable |
| Customer revenue | Subscriptions from design partners | Start charging early |

### 6.2 Dilutive

| Type | Notes | Status |
| --- | --- | --- |
| Angels | Senior people from Pakistani banks, PSPs and fintechs add credibility with partners and SBP as well as money | Build a target list of 30 |
| Local venture funds | Zayn VC and i2i Ventures appear in 2025-26 deal data; other funds named in v1.0 need a status check | Partly verified |
| GCC and regional funds | Relevant from seed, especially with a GCC corridor story | **Unverified** individually |
| Accelerators | Useful for network and signalling; deadlines and terms were not verified | **Unverified** |
| Strategic bank investor | See section 4 | Start conversations during the pilot |

### 6.3 Debt and structured finance

Not suitable before revenue. Later, bank lines can fund working-capital products offered through AegisPay, with the bank or an NBFC as the lender of record.

## 7. Financial model skeleton

Build a simple, defensible model with these drivers and show three cases.

| Driver | Base case assumption (Estimate) | Evidence to collect |
| --- | --- | --- |
| Live merchants (month 12 of pilot) | 300 | Design-partner conversion |
| Paying share | 40% | Pricing tests |
| Average subscription | PKR 6,000 per month | Plan mix |
| Payments per paying merchant per month | 1,500 | Pilot data |
| Platform fee per payment | About PKR 10 | Pricing tests |
| Monthly churn | 3% | Pilot data |
| Support cost per merchant | Falling with self-service | Ticket data |

Base-case arithmetic: 300 merchants at 40% paying is 120 paying merchants; subscriptions about PKR 720,000; platform fees 120 x 1,500 x PKR 10 = PKR 1,800,000; total about PKR 2.5M per month (about USD 9,000). That does not cover a team by itself, which is exactly why Phase 2 adds payouts, partner revenue share and referral income, and why the pre-seed must fund 12 months.

Wedge sizing from research (Estimates): the freelancer and exporter wedge might yield USD 125,000-500,000 a year at 1-2% share of the serviceable market and a 0.5-1.0% take, and merchant Raast checkout under USD 100,000 a year from rail-linked fees alone. Software and services must carry the business.

## 8. Investor narrative

1. **The shift:** Pakistan's merchant payments moved to Raast in a single year (4.9M to 182.5M transactions).
2. **The gap:** millions of QR merchants have no software around the payment, and global tools are absent.
3. **The product:** programmable acceptance plus automatic reconciliation, live through a licensed partner.
4. **The proof:** design partners, match rate, retention, sandbox status.
5. **The model:** subscriptions and services on a free rail, the pattern that worked after UPI.
6. **The ladder:** TSP to PSP to EMI, capital raised only when each step is earned.
7. **The team:** builders who ship, plus compliance and banking advisers.
8. **The ask:** amount, use of funds, milestones it buys.

Avoid in every investor and regulator document: "licensed" or "regulated" before you are; savings percentages without sources; the FX netting pool; float yield; five-nines; any citation that cannot be traced to SBP, PVARA or the Gazette.

## 9. Data room checklist

- Company documents, cap table, shareholder agreements.
- Counsel's opinion on the operating model.
- Partner LOI or contract; sandbox correspondence.
- Product demo, architecture, security summary, penetration-test report.
- Metrics: merchants, volume, match rate, uptime, retention, revenue.
- Financial model with assumptions and sources.
- Policies: AML/CFT, information security, incident response, data protection.
- Regulatory matrix (`11_MARKET_REGULATORY_FACTCHECK.md`) kept current.

## 10. Governance from day one

- A board or advisory board with at least one senior banking or compliance figure.
- Monthly management accounts; audited annual accounts.
- Founder vesting and an employee option pool agreed before the pre-seed.
- A named compliance lead before any live payment.
