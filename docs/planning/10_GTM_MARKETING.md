# AegisPay — Go-to-Market and Marketing Plan v2.0

| Field | Value |
| --- | --- |
| Document ID | AEGIS-GTM-002 |
| Version | 2.0 |
| Date | 16 November 2026 |
| Status | Draft. Channel benchmarks and acquisition costs were not verified in research; treat targets as hypotheses to test |

## 1. Positioning

**Category:** merchant payments software for Raast.

**One line:** *AegisPay makes Raast payments programmable and self-reconciling.*

**For merchants:** "Your bank gave you a QR sticker. AegisPay gives you a QR for every order, a link you can send on WhatsApp, an instant confirmation, and books that match your bank statement."

**For developers:** "A clean API, test keys in a minute, a simulator that misbehaves on purpose, and webhooks you can trust."

**For freelancers:** "Invoice clients properly, see what each route really costs you, and hand your bank and tax adviser tidy records."

### 1.1 Against "free Raast from my bank"

| The bank gives | AegisPay adds |
| --- | --- |
| One static QR | A dynamic QR per order with the exact amount |
| SMS alerts | Webhooks and an order that marks itself paid |
| A statement | Automatic reconciliation and settlement reports |
| One bank's view | One dashboard across partners |
| Branch-led onboarding | Self-serve test mode in minutes |
| No developer tools | API, SDK, plugins, simulator |

### 1.2 What we never say

- "Licensed", "regulated" or "authorised" before AegisPay itself is. Always name the licensed partner accurately.
- Savings percentages without a dated source.
- "Zero fees" without stating what the merchant does pay.
- Anything implying AegisPay holds customer money.

## 2. Ideal customer profiles

| Segment | Profile | Pain | Why they move | Priority |
| --- | --- | --- | --- | --- |
| D2C brands on WooCommerce | 200-5,000 orders a month | COD returns, manual checks of transfers | Plugin install; paid orders confirmed automatically | 1 |
| SaaS and subscription businesses billing in PKR | Recurring invoices | Chasing bank transfers | Links, RTP, reconciliation, API | 1 |
| Agencies and developers | Build stores for others | No good Raast tooling | Revenue share; great docs | 1 (channel) |
| Restaurants and multi-counter retail | Many small payments | "Did this table pay?" | Counter mode | 2 |
| Accountants and bookkeepers | Serve many SMEs | Month-end matching | Reports; multi-client access | 2 (channel) |
| Freelancers and small IT exporters | Earn in foreign currency | Unclear costs, paperwork | Free toolkit | 2 (audience builder) |
| Marketplaces and platforms | Pay many sellers | Payout operations | Bulk payouts (Phase 2) | 3 |

## 3. Launch sequence

**Figure 1 - Go-to-market phases**

```mermaid
flowchart TD
  A["Phase 0-1<br/>Nov 2026 - Apr 2027<br/>Design partners<br/>20 merchants, 50 freelancers"] --> B["Phase 2a<br/>Apr - Jun 2027<br/>Closed pilot<br/>5 then 50 live merchants"]
  B --> C["Phase 2b<br/>Jul - Sep 2027<br/>Open sign-up<br/>agencies and accountants"]
  C --> D["Phase 3<br/>2028<br/>Scale as PSP<br/>payouts, cards, partners"]
  D --> E["Phase 5<br/>2029 onward<br/>GCC corridor"]
```

### 3.1 Design-partner programme (now to April 2027)

- Recruit 20 merchants and 50 freelancers personally. No advertising.
- Offer: free during pilot, a direct line to the founders, influence on the roadmap.
- Ask: a 30-minute interview, a weekly check-in during the pilot, permission to publish a case study.
- Deliverables from them: five written case studies, pricing feedback, the top ten missing features.

Interview questions that matter: How do you confirm a bank transfer today? How long does month-end matching take? What would make you pay a monthly fee? Who decides?

### 3.2 Closed pilot (April to June 2027)

- Go live with five merchants, then widen to 50 as reconciliation stays clean.
- Publish a public status page and a changelog from the first day.
- Measure activation: sign-up to first test payment, to KYB submitted, to first live payment.

### 3.3 Open sign-up (July to September 2027)

- Agency partner programme and accountant programme launch.
- Self-serve onboarding with clear partner hand-off status.
- Pricing switched on; Starter stays free.

## 4. Channels

| Channel | Tactic | Cost | Measure |
| --- | --- | --- | --- |
| Founder-led sales | Direct outreach to store owners and SaaS founders; live demos | Time | Demos to design partners |
| WooCommerce and Shopify agencies | Revenue share; co-branded setup guide; priority support | Share of revenue | Merchants per agency |
| Accountants | Free accountant seat; white-label reconciliation report | Low | Clients per accountant |
| Developer relations | Docs, sandbox, open-source plugin and SDK, sample apps, tutorials | Time | Sign-ups from docs; time to first payment |
| Communities | Useful posts in freelancer and e-commerce groups; talks at industry events; P@SHA and PSEB circles | Low | Referral sign-ups |
| Content in Urdu and English | Short videos and guides: "Accept Raast on WooCommerce", "Reconcile in five minutes", "What does getting paid from abroad really cost?" | Low to medium | Views to sign-ups |
| Freelancer toolkit | Free tool as an audience builder | Build cost | Monthly active freelancers |
| Partner co-marketing | Joint announcement and merchant referral with the partner bank or PSP | Negotiated | Referred merchants |
| Referral | Month free for both sides once the referred merchant goes live | Low | Referral share of sign-ups |
| Paid acquisition | Small search tests only after activation is healthy | Controlled | Cost per activated merchant |

**Shopify note.** Shopify restricts third-party payment providers to approved partners. Treat Shopify as a later partnership track or reach Shopify merchants through payment links and a partner that is already approved; lead with WooCommerce.

## 5. Funnel and targets

**Figure 2 - Merchant funnel**

```mermaid
flowchart TD
  A["Visitor or referral"] --> B["Sign-up"]
  B --> C["First test payment<br/>target: 60% within a day"]
  C --> D["KYB submitted<br/>target: 40% of activated"]
  D --> E["Approved by partner"]
  E --> F["First live payment"]
  F --> G["Active: 20+ payments a month"]
  G --> H["Paying plan"]
  H --> I["Refers another merchant"]
```

| Metric | Phase 2 target (hypothesis) |
| --- | --- |
| Sign-up to first test payment | 60% |
| Test payment to KYB submitted | 40% |
| KYB submitted to live | 70%, median under 5 working days (partner-dependent) |
| Live to active after 30 days | 60% |
| Active to paying | 40% |
| Monthly logo churn | Under 3% |
| Net promoter score | 50 or higher |

Review weekly. If a stage underperforms for three weeks, fix that stage before adding traffic.

## 6. Pricing and packaging

Plans are in `01_PRD.md` section 9. Go-to-market rules:

- Starter is free forever within limits; it is the top of the funnel.
- Charge design partners from the day the pilot ends, with a founding-customer discount.
- Publish prices. Transparent pricing is already expected in this market.
- Test two things with design partners before fixing prices: willingness to pay a flat subscription, and sensitivity to a per-payment fee.

## 7. Trust plan

A new company asking to sit next to a merchant's money has to earn trust deliberately.

| Trust signal | Action |
| --- | --- |
| Clarity on who holds funds | "Payments are processed and settled by [partner name], licensed by SBP" on site, checkout and contracts |
| Operational openness | Public status page, incident reports, changelog |
| Security | Summary of controls, penetration-test attestation, responsible-disclosure policy |
| People | Named founders, advisers from banking and compliance |
| Proof | Case studies with numbers; reference calls |
| Support | Urdu and English support with stated response times; WhatsApp support line |
| Regulatory standing | Sandbox participation stated accurately if admitted, in SBP's permitted wording |

## 8. Marketing calendar, first 6 months

| Month | Theme | Outputs |
| --- | --- | --- |
| Nov 2026 | Listening | 30 merchant and freelancer interviews; waitlist page |
| Dec 2026 | Building in public | Two technical posts (ledger design, simulator); freelancer cost guide draft |
| Jan 2027 | Developer preview | Docs portal and sandbox open to waitlist; first tutorial video |
| Feb 2027 | Freelancer toolkit beta | Launch in freelancer communities; collect quotes for the calculator |
| Mar 2027 | Plugin preview | WooCommerce plugin with three agencies; setup guide |
| Apr 2027 | Pilot launch | Partner announcement; five case studies in progress; status page live |

## 9. Compliance in marketing

- Counsel reviews the website, checkout wording, contracts and any claim about fees or regulation before publication.
- Follow the partner's brand and disclosure rules for co-branded material.
- Keep evidence for every factual claim (source and date).
- For the freelancer toolkit: provide information and tools, not tax or legal advice; link to official sources.
- Respect consent rules for SMS, WhatsApp and email outreach.

## 10. Team and budget (first 6 months, Estimate)

| Item | Owner | Budget |
| --- | --- | --- |
| Founder-led sales and partnerships | Founder | Time |
| Content and community (part-time) | Contractor | USD 500-1,000 per month |
| Design and video | Contractor | USD 500-1,500 per month |
| Events and meetups | Founder | USD 1,000-3,000 total |
| Tools (email, analytics, CRM), preferring open-source | Team | USD 0-200 per month |

## 11. Expansion playbook

**Figure 3 - From Pakistan to corridors**

```mermaid
flowchart TD
  A["Win Pakistan<br/>merchants and exporters"] --> B["Add inbound corridor<br/>GCC to Pakistan via licensed<br/>cross-border partners and an AD bank"]
  B --> C["Serve Pakistani businesses<br/>selling into GCC"]
  C --> D["Local presence in one GCC market<br/>only when unit economics justify a licence"]
  D --> E["Repeat in a second A2A-first market"]
```

Rules for expansion:

1. **Partner, do not build corridors.** Licensed cross-border networks and banks already hold the licences and liquidity. Candidates were not verified in research; run a proper selection.
2. **Follow the customers.** Start with corridors your exporters and merchants already use.
3. **Watch the Raast-Buna link.** It was reported as still being prepared in late 2026 and described as inbound-only; a fintech would reach it through a participant bank.
4. **One market at a time.** A new market is a new licence, new partner and new compliance programme.
5. **Choose markets like Pakistan:** a strong instant-payment rail, weak merchant software, and a regulator with a sandbox.
