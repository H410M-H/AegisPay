# AegisPay — Outreach Targets, Applications and Registrations

| Field | Value |
| --- | --- |
| Document ID | AEGIS-OUTREACH-001 |
| Version | 1.0 |
| Date | 1 December 2026 |
| Status | Working list for the founders. Research from public web sources on 1 December 2026 |
| Companion documents | `06_ROADMAP.md`, `09_FUNDING_INVESTMENT.md`, `10_GTM_MARKETING.md`, `11_MARKET_REGULATORY_FACTCHECK.md` |

> **Labels.** The labels mean the same as in the rest of the set.
>
> - **Verified:** confirmed against a regulator or a primary source.
> - **Reported:** from news coverage, but not checked against a primary source.
> - **Unverified:** from directories, blogs or vendor pages.
> - **Proposed:** a recommendation in this document.
>
> AegisPay cannot file any application or registration on the founders' behalf. Every filing below is done by a director of the company. Read counsel's advice before signing anything that describes what AegisPay does.

## 1. The picture on 1 December 2026

| Track | Where it stands | What it means for AegisPay |
| --- | --- | --- |
| SBP Regulatory Sandbox | Cohort 2 closed on **30 November 2026** (yesterday) and no extension was found. Cohort 1 ran from January to June 2026; SBP has said finishing the sandbox is **not** an authorisation (Reported, Sep 2026). | Unless AegisPay applied, wait for Cohort 3. Use the time to sign a licensed partner, because the sandbox guidelines let technology service providers take part by partnering with an SBP-licensed entity. |
| SBP Innovation Hub | Collaboration Framework launched 3 November 2026. Its first programme, the Mojaloop Country Accelerator, runs November 2026 to February 2027 (Verified, SBP press release). | It is already under way. Ask SBP's Innovation Hub how to join the next initiative under the framework. It is the closest thing to a standing door into SBP. |
| Partner banks and PSPs | More than 2.6M merchants were onboarded to Raast P2M by March 2026 (Reported). Mashreq Pakistan launched Raast P2M in August 2026. BankIslami launched an open-banking partner portal, **aik Connect**, in August 2026 (Reported). | There are now concrete doors to knock on (section 3). |
| Investors | The 2026 market is small: totals of USD 59M (H1, i2i) to USD 113M (to October, Tracxn) are reported. Hybrid and strategic money dominates. Epic Angels backed two payments fintechs this year, Neem and Oraan (Reported). | Plan a small pre-seed with operator angels, then add a strategic bank (as in `09` section 4). |
| Early merchants | The founders recruit them; there is no application process. | Start the design-partner programme now (section 5). |

## 2. Registrations to have in place first

Partners, investors and sandboxes all ask for these. Most are prerequisites for the rest.

| # | Registration | Where | Why it matters | Notes |
| --- | --- | --- | --- | --- |
| 1 | Private limited company | SECP eServices (online) | Partners, SBP, investors and the Startup Fund all require a legal entity | Fee scales with nominal share capital (SECP fee calculator). Decide the holding structure with counsel first (`09` section 5) |
| 2 | NTN and sales-tax status | FBR IRIS | Needed for invoices, bank account and PSEB | Ask the tax adviser whether provincial sales tax on IT services applies |
| 3 | Corporate bank account | A bank you might partner with | Shows the bank relationship early | Open it at the target partner bank if possible |
| 4 | PSEB registration as an IT/ITeS company | PSEB portal | IT export tax treatment; credibility | Unverified: PKR 5,000 if under 12 months old, PKR 10,000 otherwise; about 2-5 working days. Needs SECP documents, NTN, director CNICs, bank statement |
| 5 | P@SHA membership | P@SHA | Industry voice; access to events and the Fintech Council at NIC Karachi | Optional but useful for partner introductions |
| 6 | Pakistan eCommerce Association (PEA) membership | PEA | Direct line to online merchants (section 5) | Membership terms not confirmed |
| 7 | Trademark for "AegisPay" | IPO-Pakistan | Protects the brand before marketing | Search for conflicts first |
| 8 | Data-protection and AML policies (internal) | Counsel and compliance lead | Every partner's due diligence asks for them | Drafts can start from `02_SRS.md` sections 6.1 and 9 |

## 3. Partner banks and PSPs

**What we need from a partner** (`02_SRS.md` ASM-1):
- API access to create dynamic Raast QR and/or Request-to-Pay.
- Signed payment notifications.
- Settlement statements.
- Merchant onboarding under their licence, with AegisPay as the technology service provider.

### 3.1 Priority targets

| Priority | Target | Type | Why them | First step |
| --- | --- | --- | --- | --- |
| A | **BankIslami (aik Connect)** | Bank with an open-banking partner portal | It is the only Pakistani bank found with a self-serve partner portal: register, digital NDA, scoped API access (Reported, Aug 2026) | Register on aik Connect. Ask whether Raast P2M and collection APIs are in scope |
| A | **The Bank of Punjab** | Bank | Tested "remote onboarding of merchants" in SBP sandbox Cohort 1 (Reported), so merchant tooling is already a priority for them | Ask for their digital/transaction-banking head. Pitch AegisPay as the merchant software layer on top of their onboarding |
| A | **Mashreq Pakistan** | Digital retail bank | Launched a full Raast P2M ecosystem in 2026 (Reported). A new bank needs merchant distribution | Partnership team. Offer merchant acquisition through AegisPay |
| B | **Easypaisa Digital Bank** | Digital retail bank | Large merchant base; Visa partnership (Reported) | Business development, merchant payments |
| B | **Raqami Islamic Digital Bank** | Digital bank | Received a commercial banking licence in Feb 2026 and is moving into business banking (Reported) | Business banking team |
| B | **MCB, Meezan, HBL, UBL, Bank Alfalah, Faysal** | Large banks with Raast P2M | Scale and credibility. Meezan is the strategic investor in Haball (Verified, `09`). Faysal partnered with a tech firm on MSME acceptance (Reported) | Cash-management or transaction-banking heads, through warm introductions only |
| B | **Safepay** | SBP-authorised e-commerce payment gateway (live since April 2025, SBP list) | API-first and could sponsor AegisPay merchants | Partnership conversation. They may also see AegisPay as a competitor |
| B | **PayFast (APPS)** | Commercially licensed gateway since 2021 | Reported Raast QR offering (Unverified pricing) | Same as above |
| C | **1LINK Open APIs** | Payment switch | Has a developer portal with sandbox, but **for members** (banks) | Reach it through a partner bank, not directly |

**Know the neighbours.** Several of these could be either partners or competitors:
- **Neem**: full-stack payments infrastructure; completed SBP sandbox Cohort 1; raised from Epic Angels, DNI, Hi2, AKD.
- **Haball**: PSO; backed by Meezan.
- **Swich Retail** and **Digi Khata**: both in SBP sandbox Cohort 1.

Check overlap before sharing roadmaps.

### 3.2 The partner pack (Proposed)

Prepare once and send after an NDA:
1. One-page summary and the TSP role in plain words, reviewed by counsel.
2. Architecture and data-protection summary (`03_ARCHITECTURE.md` sections 1, 7, 8).
3. Integration contract: the connector interface and the notification, idempotency and reconciliation design (`03` section 5.1, `02` section 8.3).
4. A simulator demo: create a payment, pay it, see the webhook, reconcile it.
5. Security posture: penetration-test plan, in-country hosting plan (`08`), and the risk register (`12`).
6. The ask: sandbox API access, then a letter of intent, then a pilot agreement with limits.

## 4. Investors

### 4.1 Funds and networks to approach

| Priority | Name | Type | Evidence of fit | Notes |
| --- | --- | --- | --- | --- |
| A | **Zayn VC** | Pakistan VC | Most active fintech investor in Pakistani rankings. Led the equity in Haball (Verified, `09`) | Strongest thesis match for payments infrastructure |
| A | **i2i Ventures** | Pakistan VC | Co-led Revora's USD 2M seed (Reported, Jun 2026). Publishes the ecosystem funding reports | Also runs angel-network programmes (with NIC Peshawar) |
| A | **Epic Angels** | Global female angel collective | Backed Neem (Jan 2026) and Oraan (Jul 2026), both payments or savings fintechs (Reported) | Invests in **female-led** startups. Only relevant if a founder qualifies |
| A | **Operator angels** | Individuals | `09` section 6: senior people from banks, PSPs and fintechs | Build the list of 30 from partner-bank conversations |
| B | **Sarmayacar** | Pakistan VC | Seed and Series A, fintech in focus (Unverified directory) | |
| B | **VentureSouq** | UAE fintech VC | Closed a second fintech fund. Pakistan portfolio includes CreditBook, PostEx and Abhi (Reported) | Best GCC fit, and supports the later GCC corridor |
| B | **Indus Valley Capital** | Pakistan VC | Co-led Uplift AI's seed with YC (Reported, Jan 2026). Mostly consumer and marketplace | Weaker thesis fit |
| B | **Hi2 / Hi2 Global, DNI Group, AKD** | Investors | Co-invested in Neem's 2026 round (Reported) | Already understand payments infrastructure |
| B | **Fatima Gobi Ventures, Global Founders Capital, Suya Ventures** | VCs | Appear in Pakistani fintech investor rankings (Unverified) | Check current activity first |
| B | **Alfalah Investments × LMKR angel fund** | Pooled angel fund under SECP | Announced December 2025 (Reported) | Bank-group link may help with a Bank Alfalah partnership |
| B | **Dastak** | Invite-only angel network | Fintech among its focus areas (Reported, 2025) | Needs an introduction |
| C | **Y Combinator** | Accelerator | Has backed Pakistani startups, including Safepay and Uplift AI (Reported) | No confirmed Spring 2027 deadline. Estimates put it around early February 2027. Check ycombinator.com/apply |

### 4.2 Non-dilutive and matching money

| Programme | How it works | Status |
| --- | --- | --- |
| **Pakistan Startup Fund** (Ministry of IT, through Ignite) | Grant of 10-30% of a VC round, paid as the last cheque after the round closes. **The VC applies**, not the startup | Rolling. Ten applications by February 2026; slow disbursement reported in June 2026. Raise it with the lead investor |
| **LUMS Slingshot**, **Standard Chartered Women in Tech** | Acceleration with grant elements | 2026 windows have closed. Watch for 2027 calls |
| **Cloud credits** (major cloud providers' startup programmes) | Free hosting credits | Useful for Phase 0-1 only. Live data must be hosted in-country (`08`) |

### 4.3 What to send

Use the narrative in `09` section 8 and the data room in `09` section 9. The two items investors will weigh most right now:
1. a working demo against the simulator;
2. a named partner conversation, ideally a letter of intent.

## 5. Early merchants (design partners)

The target is 20 merchants and 50 freelancers recruited personally, with no advertising (`10` section 3).

| Segment | Where to find them | Hook |
| --- | --- | --- |
| WooCommerce stores selling in PKR | WooCommerce and Shopify development agencies in Karachi, Lahore and Islamabad. Agencies bring many stores each | One link per order, books that match, no cash-on-delivery chasing |
| Instagram and WhatsApp sellers | Seller groups. Members of the **Pakistan eCommerce Association** | Payment links on WhatsApp with instant confirmation |
| SaaS and subscription businesses billing in PKR | P@SHA members, NIC and Plan9 alumni | Request-to-Pay and API reconciliation |
| Schools, tutors and clinics with recurring fees | Founder networks, local associations | Fee links and automatic receipts |
| Freelancers and IT exporters | PSEB-registered freelancers, freelancer community groups | Invoicing and records (no funds handled) |

**The design-partner offer (Proposed):** free for 12 months, a direct line to the founders, and a say in the roadmap. In return, AegisPay gets a monthly feedback call, permission to name them once live, and a reference call for one investor or partner.

## 6. Other sandboxes

| Sandbox | Fit | When |
| --- | --- | --- |
| **SBP Regulatory Sandbox** | The right one: payments are SBP's domain | Cohort 3, date unknown. Apply with a partner bank named |
| **SECP Regulatory Sandbox** (always open since 2023) | **Poor fit.** SECP regulates companies, NBFCs, insurance and capital markets, not payments | Only if a lending or NBFC product is added later |
| **ADGM RegLab** (Abu Dhabi) and **DFSA Innovation Testing Licence** (Dubai) | Relevant only for the Phase 5 GCC corridor | 2028 onward. Do not split focus now |

## 7. Next 30 days (Proposed)

| Week | Action | Owner |
| --- | --- | --- |
| 1 (1-7 Dec) | Confirm SECP company, NTN and bank account status. Engage counsel on the TSP description. Register on BankIslami aik Connect. Email SBP's Innovation Hub to ask about the next Collaboration Framework initiative and the Cohort 3 timing | Founder |
| 1 | Start PSEB, P@SHA and PEA registrations once SECP and NTN are in hand | Founder |
| 2 (8-14 Dec) | Send partner outreach to the six A and B banks through warm introductions. Prepare the partner pack (section 3.2) | Founder, tech lead |
| 2 | Draft the investor one-pager. Build the list of 30 angels | Founder |
| 3 (15-21 Dec) | 15 merchant interviews through two agencies and PEA. Open the waitlist page | Founder |
| 3 | First investor conversations: Zayn VC, i2i Ventures, VentureSouq | Founder |
| 4 (22-31 Dec) | Simulator demo recorded and usable in partner and investor meetings. This depends on the engineering build order | Tech lead |

## 8. Sources

- SBP press release, sandbox Cohort 2 (2 Oct 2026): <https://www.sbp.org.pk/assets/documents/press-release/PR-02-Oct-2026.pdf>
- Profit, "SBP launches second regulatory sandbox cohort": <https://profit.pakistantoday.com.pk/2026/10/03/sbp-launches-second-regulatory-sandbox-cohort-for-ai-payments-innovations>
- SBP Regulatory Sandbox page and guidelines: <https://www.sbp.org.pk/DFS/RSB.html>, <https://www.sbp.org.pk/DFS/pdf/RegulatorySandboxGuidlines.pdf>
- ProPakistani, "SBP clarifies rules for fintechs after sandbox testing" (16 Sep 2026): <https://propakistani.pk/2026/09/16/sbp-clarifies-rules-for-fintechs-after-sandbox-testing/>
- Profit, "SBP shortlists firms for first regulatory sandbox cohort" (7 Jan 2026): <https://profit.pakistantoday.com.pk/2026/01/07/sbp-shortlists-firms-for-first-regulatory-sandbox-cohort/>
- SBP press release, Innovation Hub Collaboration Framework (3 Nov 2026): <https://www.sbp.org.pk/assets/documents/press-release/PR-03-November-2026-1.pdf>
- SBP list of authorised PSOs/PSPs: <https://www.sbp.org.pk/PS/PDF/List-PSOs-PSPs.pdf>
- Express Tribune, "Digital payments target merchant growth": <https://tribune.com.pk/story/2630109/digital-payments-target-merchant-growth>
- PakBanker, Mashreq Pakistan Raast P2M: <https://pakbanker.com/mashreq-pakistan-launches-raast-p2m-ecosystem-to-expand-digital-payments/>
- Daily Pakistan, BankIslami "aik Connect" (29 Aug 2026): <https://en.dailypakistan.com.pk/29-Aug-2026/aik-by-bankislami-launches-pakistans-first-ever-shariah-compliant-open-banking-platform-aik-connect>
- 1LINK Open APIs: <https://1link.net.pk/products-services/1link-open-apis>
- i2i Ventures, "Pakistan Startup Funding H1 2026": <https://i2iventures.substack.com/p/pakistan-startup-funding-h1-2026>
- ProPakistani, Epic Angels invests in Neem (22 Jan 2026): <https://propakistani.pk/2026/01/22/epic-angels-invests-in-pakistans-fintech-startup-neem-in-pre-series-a-round/>
- ProPakistani, Epic Angels invests in Oraan (27 Jul 2026): <https://propakistani.pk/2026/07/27/epic-angels-invests-in-pakistans-oraan-as-fintech-eyes-global-push/>
- Wamda, VentureSouq second fintech fund: <https://www.wamda.com/index.php/en/2025/09/venturesouq-closes-second-fintech-fund-backed-major-regional-lps>
- Business Recorder, Alfalah Investments and LMKR angel fund: <https://www.brecorder.com/news/40396934/alfalah-investments-lmkr-to-launch-angel-investment-fund-for-pakistans-startups>
- Shizune, fintech investors in Pakistan (directory, Unverified): <https://shizune.co/investors/fintech-investors-pakistan>
- Pakistan Startup Fund (Ignite): <https://ignite.org.pk/?p=2028>; startup.pk guide: <https://startup.pk/everything-you-need-to-know-before-applying-for-pakistan-startup-fund-in-2026/>
- ProPakistani, Startup Fund disbursements (24 Jun 2026): <https://propakistani.pk/2026/06/24/pakistan-startup-fund-moves-to-hire-travel-agency-despite-slow-startup-disbursements/>
- SECP incorporation procedure and fee calculator: <https://www.secp.gov.pk/company-formation/starting-a-company/incorporation-procedure/>, <https://www.secp.gov.pk/company-formation/fee-calculator/>
- PSEB registration guide (third party, Unverified): <https://globallawexperts.com/how-to-get-registered-with-pseb-in-pakistan/>
- SECP sandbox "always open" (2023): <https://www.secp.gov.pk/wp-content/uploads/2023/09/Press-Release-Sep-14-SECP-Regulatory-Sandbox-shifts-to-Always-Open.pdf>
- CW Pakistan, Pakistan eCommerce Association: <https://cwpakistan.com/pakistans-e-commerce-panorama-unifying-for-growth>
- ADGM RegLab: <https://www.adgm.com/setting-up/reglab>
- Y Combinator apply page: <https://ycombinator.com/apply>

---

*Not legal, tax or investment advice. Confirm every regulatory statement with qualified Pakistani counsel before filing, marketing or moving money.*
