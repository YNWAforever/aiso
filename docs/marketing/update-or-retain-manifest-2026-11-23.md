# Marketing copy update-or-retain manifest (23 Nov 2026, Asia/Singapore)

Scope: public marketing routes and machine-readable public files on `codex/marketing-refresh-20261123`. In-app `dashboard` / `upsell` / `PRODUCT_FACTS.platforms` are out of scope and were retained. Prices, catalog entitlements, and legal/privacy routes were not changed. Planned pages stay labelled planned. `/privacy`, `/terms`, `/demo`, and `/discover` remain unavailable.

## Shared chrome and helpers

| Surface | Decision | Reason |
|---|---|---|
| Brand / IA / `lib/brand.ts` / nav | RETAIN | Existing Fimmick AISO brand and information architecture kept. |
| `lib/marketing/platforms.ts` (`MARKETING_ASSISTANTS`) | UPDATE (new) | Public list is ChatGPT, Perplexity, Claude, and Gemini. Does not include the ambiguous “Google AI” name or weekly AIO. |
| `lib/product-facts.ts` platforms | RETAIN | In-app facts and dashboard/upsell copy stay on the five-name list. |
| Footer `nav.footer_blurb` | UPDATE | Dropped “cite your website” as a promise; describes checks, fix packs, and sampled-answer review. |
| Header/footer links, login, redirects | RETAIN | No IA or auth behaviour change. |

## Available marketing routes (EN + zh-HK)

| Route | Decision | Reason |
|---|---|---|
| `/` | UPDATE | Approach B home: evidence to decide what to change and why. Hero, FAQ, how/track, compare title, HeroDemo, proof strip, and `seo.home` free-scan parity updated. Scan remains the primary CTA. Sample stays labelled synthetic. |
| `/pricing` | UPDATE | Labels only: subheadline, Pro tag tone, authority row (13×11 packs, no five-layer always-on claim, no unshipped custom overrides), client-report row without agency/white-label wording. Weekly monitoring remains a labelled Coming soon row. Catalog, prices, and unlisted `row_pdf` key unchanged. `seo.pricing` tightened so it does not imply shipped weekly visibility monitoring. |
| `/scan` | RETAIN | Already a point-in-time diagnostic with coverage and visibility limits. |
| `/sample-report` | RETAIN | Already labelled synthetic; invented brand; draft-only and evidence limits kept. |
| `/platform` | RETAIN | Evidence-to-decision tone already in place; planned-capability limitations kept. |
| `/platform/search-intelligence` | RETAIN | No ranking or Search Console overclaim. |
| `/platform/site-health` | RETAIN | Act-on-findings framing already honest. |
| `/platform/demand-intelligence` | RETAIN | Question-bank review workflow already honest. |
| `/platform/brand-product-discovery` | RETAIN | Remains labelled planned / not available today. |
| `/platform/ai-visibility` | RETAIN | Sampled-answer review; not a global rank or complete coverage claim. |
| `/platform/action-studio` | RETAIN | Existing Fix tools with human review before a change reaches the site. |
| `/platform/governed-agents` | RETAIN | Remains labelled planned / not available today. |
| `/platform/proof` | RETAIN | Reports as evidence to scrutinise, not as proof of outcome. |
| `/solutions` | RETAIN | Review-workflow framing already matches Approach B. |
| `/solutions/sme` | RETAIN | Limitations already say a score is not more customers. |
| `/solutions/agencies` | RETAIN | Client review trail, not white-label agency branding as a product promise. |
| `/solutions/enterprise` | RETAIN | Evidence alongside existing governance; no invented enterprise entitlements. |
| `/solutions/regulated-industries` | RETAIN | Legal/compliance responsibility stays with the reader’s specialists. |
| `/how-it-works` | RETAIN | Scan, review, change, check; no causation claim from later observations. |
| `/methodology` | RETAIN | Coverage gates and “no rankings / citations / outcomes” limits kept. |
| `/integrations` | RETAIN | Describes where services support the product, not new providers. |
| `/resources` | RETAIN | Product guide collection; planned capabilities stay labelled. |
| `/security` | RETAIN | Controls description; no new security claims. |
| `/trust` | RETAIN | Readiness does not guarantee rankings, citations, or commercial outcomes. |
| `/contact` | RETAIN | Conversation prompt only. |

## Machine-readable and metadata

| Surface | Decision | Reason |
|---|---|---|
| `/llms.txt` | UPDATE | Lists `MARKETING_ASSISTANTS` and states readiness, not live mentions. |
| `/.well-known/ai.json` | UPDATE | Same assistant list; description notes readiness, not live mentions; `api` remains `null`. |
| JSON-LD (`buildSoftwareApplicationJsonLd`) | RETAIN-CORE, date bump in the visuals commit | Still describes 20 readiness checks, a free scan, and `dateModified`. Organization still has no invented logo or sameAs. |
| Open Graph / Twitter images | UPDATE (visuals commit) | Marketing metadata gains a registered share image; stills are illustrative, not a live customer result. |

