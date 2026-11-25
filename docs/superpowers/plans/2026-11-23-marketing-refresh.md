# AISO marketing refresh (Approach B) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
>
> Load at implementation time: `test-driven-development`, `copywriting-conversion`, `hk-cantonese-copy`, `design-taste-frontend`, `verification-before-completion`.
>
> This file is the plan of record under `/workspace/cli-logs/aiso-marketing-design-20261123/IMPLEMENTATION-PLAN.md`. Copy it onto the isolated task branch as `docs/superpowers/plans/2026-11-23-marketing-refresh.md` in Task 1. Do not edit production `main`.

**Goal:** Refresh all public AISO marketing routes (EN and zh-HK) so copy and custom abstract/product-explainer images tell an evidence-to-content-decision story, while keeping the existing Fimmick AISO brand and information architecture, then open a **draft** PR only (no merge, no deploy).

**Architecture:** Marketing surfaces already share `NAV`, `messages/*.json`, `lib/seo.ts`, `PublicInformationPage`, and landing components. The work is a scoped copy/metadata/illustration pass in the isolated checkout, plus honesty tests. Runtime entitlements, checkout, auth, billing, Pulse producers, and in-app dashboard/upsell copy stay untouched. A marketing-safe platform list is introduced for public pages so `PRODUCT_FACTS.platforms` (pinned by existing in-app tests) does not force out-of-scope dashboard edits.

**Tech Stack:** Next.js App Router, next-intl (`en`, `zh-HK`), TypeScript, Vitest, existing marketing CSS/HeroDemo, hand-authored SVG + OG stills (no paid image API).

## Global Constraints

- Approval scope (fleet packet `/workspace/fleet-truth/packets/aiso-marketing-willy-approval-20261123.json`, `original_entry` role user, reply `t573s1541`, 23 Nov 2026 01:04 Asia/Singapore): full marketing copy and images, retain existing brand, verification first then draft PR; **not** merge or deploy. The raw Luna export path named in that packet was not independently read here.
- Source pin to branch from: `2ce9ea8ec8a1927196ad9fe9fb8522a6f764ebea` (live main at plan time). Isolated work only under `/workspace/cli-aiso-marketing-design-20261123` (or a later isolated clone of the same pin). Never edit a production checkout.
- Collision: open PR #311 adds `platform_google_aio` labels in `messages/*.json`. Do not revert those keys; do not market weekly Google AI Overviews or a Pro/Enterprise AIO swap.
- Do not change `lib/plans/catalog.ts` entitlements, `monthlyPriceUsd`, checkout, Stripe mapping, env, flags, providers, probes, migrations, schedules, or app/auth/billing/legal behaviour.
- Do not edit dashboard, upsell, or other in-app strings solely to keep `PRODUCT_FACTS.platforms` consistent. Split tests instead (see Task 2).
- No guaranteed mentions, ranks, traffic, ROI, invented prices, testimonials, savings, client data, or synthetic “real dashboard” screenshots. Sample/demo visuals stay labelled illustrative.
- UI rule: avoid unnecessary secondary labels and descriptions; let the layout explain.
- EN and zh-HK meaning parity on every edited string; zh-HK should read as natural Hong Kong Traditional Chinese (hk-cantonese-copy), not Mainland-stiff copy.
- Anonymize client names and prices as 〔價〕 in any external Codex prompt. No secrets in logs or prompts.
- Browser QA is **required before Ready** and is **pending** in this environment (no browser). Provide a local preview handoff (Task 10). Do not claim visual sign-off without it.
- Implementation engine: established Codex CLI Extra High in this isolated task copy, bounded chunks, concrete diffs each chunk, capped ~200-line log tails. On denial/filter: stop, no alternate route, no CloudAgent. No spend.

## File map

**Create:**

- `docs/superpowers/plans/2026-11-23-marketing-refresh.md` (copy of this plan)
- `__tests__/lib/marketing-honesty.test.ts`
- `lib/marketing/platforms.ts` (public-safe assistant names for marketing/llms only)
- `public/marketing/hero-explainer.svg` (abstract product explainer)
- `public/marketing/og-share.svg` and a rasterized or generated OG still if the OG route requires PNG/JPG
- `app/[lang]/(marketing)/opengraph-image.tsx` (and optionally `twitter-image.tsx`) shared marketing share image
- `docs/marketing/asset-provenance-2026-11-23.md` (route + asset manifest)

**Modify (marketing only):**

- `messages/en.json`, `messages/zh-HK.json` — keys under `landing`, `seo`, `nav` (blurb/CTAs only), `publicPages`, `pricing` (labels/subhead only), `scanPage`, `methodologyPage`, `sampleReport`, `visuals.heroDemo`. Do not change `dashboard.*` or `upsell.*` in this PR.
- `components/marketing/landing/Hero.tsx`, `ProofStrip.tsx`, `HeroDemo` usage, `SampleReportPreview.tsx` as needed for labels
- `components/visuals/HeroDemo.tsx` (illustrative wording; keep reduced-motion + pause)
- `components/marketing/SiteFooter.tsx` only if the blurb key change is sufficient (prefer messages only)
- `lib/seo.ts` — `SITE_CONTENT_UPDATED`, `openGraph.images` / twitter image
- `app/llms.txt/route.ts`, `app/.well-known/ai.json` (or its route) if they reprint the public platform list
- `__tests__/lib/product-facts.test.ts` — split out in-app assertions; update marketing/pricing expectations this PR actually changes
- `app/[lang]/(marketing)/page.tsx` only if the home composition must host a new explainer still (prefer swapping HeroDemo asset, not a new hydrating bundle)

**Do not modify:** `lib/plans/catalog.ts`, auth/billing/dashboard routes, Pulse producers, env examples except leftover comments, #311 pulse files.

**Tests / commands used across tasks:**

- `npm run test:unit -- __tests__/lib/marketing-honesty.test.ts __tests__/lib/product-facts.test.ts __tests__/lib/navigation.test.ts`
- `npm run test:unit`
- `npm run lint`
- `npm run typecheck`
- Do not run `aio:probe`, provider calls, or production deploys.

---

### Task 1: Branch, plan copy, and failing honesty tests

**Files:**

- Create: `docs/superpowers/plans/2026-11-23-marketing-refresh.md`
- Create: `__tests__/lib/marketing-honesty.test.ts`
- Modify: none of the product runtime yet

**Interfaces:**

- Consumes: pinned SHA `2ce9ea8ec8a1927196ad9fe9fb8522a6f764ebea`; inventory and pricing audit in `/workspace/cli-logs/aiso-marketing-design-20261123/`
- Produces: branch `codex/marketing-refresh-20261123`; a failing test file that locks marketing honesty rules

- [ ] **Step 1: Create the isolated branch from the pin**

```bash
cd /workspace/cli-aiso-marketing-design-20261123
git checkout --detach 2ce9ea8ec8a1927196ad9fe9fb8522a6f764ebea
git switch -c codex/marketing-refresh-20261123
git status --porcelain  # expected: empty before the plan copy
```

- [ ] **Step 2: Copy this plan into the branch**

```bash
cp /workspace/cli-logs/aiso-marketing-design-20261123/IMPLEMENTATION-PLAN.md \
  docs/superpowers/plans/2026-11-23-marketing-refresh.md
```

- [ ] **Step 3: Write the failing honesty tests**

Create `__tests__/lib/marketing-honesty.test.ts`:

```ts
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import en from '@/messages/en.json'
import zh from '@/messages/zh-HK.json'

const marketingEn = JSON.stringify({
  landing: en.landing,
  seo: en.seo,
  publicPages: en.publicPages,
  pricing: en.pricing,
  scanPage: en.scanPage,
  methodologyPage: en.methodologyPage,
  sampleReport: en.sampleReport,
  navFooter: en.nav.footer_blurb,
  heroDemo: en.visuals.heroDemo,
})
const marketingZh = JSON.stringify({
  landing: zh.landing,
  seo: zh.seo,
  publicPages: zh.publicPages,
  pricing: zh.pricing,
  scanPage: zh.scanPage,
  methodologyPage: zh.methodologyPage,
  sampleReport: zh.sampleReport,
  navFooter: zh.nav.footer_blurb,
  heroDemo: zh.visuals.heroDemo,
})

describe('marketing honesty', () => {
  it('does not promise weekly Google AI Overviews on marketing surfaces', () => {
    for (const blob of [marketingEn, marketingZh]) {
      expect(blob).not.toMatch(/Google AI Overviews|Google AI 概覽|weekly Google AI/i)
    }
  })

  it('does not use the ambiguous standalone platform name “Google AI” on marketing surfaces', () => {
    expect(marketingEn).not.toMatch(/Google AI/)
    expect(marketingZh).not.toMatch(/Google AI/)
  })

  it('does not sell white-label / agency branding on the Pro client-report row', () => {
    expect(en.pricing.row_client_report).not.toMatch(/agency branding|white-?label/i)
    expect(zh.pricing.row_client_report).not.toMatch(/Agency 品牌|白標/i)
  })

  it('keeps weekly monitoring as not-yet-available in pricing copy', () => {
    expect(en.pricing.row_monitoring).toMatch(/weekly monitoring/i)
    // The page prefixes Coming soon from release state; the label itself may stay.
  })

  it('keeps EN and zh-HK marketing home meta equally informative about the free scan', () => {
    const enHas = /sign-?up|credit card|free scan/i.test(en.seo.home.description)
    const zhHas = /毋須註冊|免費掃描/.test(zh.seo.home.description)
    expect(enHas).toBe(zhHas)
  })
})

describe('marketing share image', () => {
  it('registers an open graph image for marketing pages', () => {
    const seo = readFileSync(resolve('lib/seo.ts'), 'utf8')
    expect(seo).toMatch(/openGraph:[\s\S]*images/)
  })
})
```

- [ ] **Step 4: Run the new tests and confirm they fail for the right reasons**

Run: `npm run test:unit -- __tests__/lib/marketing-honesty.test.ts`

Expected: FAIL on the “Google AI” marketing-surface assertion, client-report branding, and/or OG images (current `lib/seo.ts` has no `images`; current hero/pricing/llms-adjacent copy still says “Google AI”).

- [ ] **Step 5: Commit**

```bash
git add docs/superpowers/plans/2026-11-23-marketing-refresh.md __tests__/lib/marketing-honesty.test.ts
git commit -m "$(cat <<'EOF'
test: add marketing honesty coverage before the Approach B refresh

EOF
)"
```

---

### Task 2: Split product-facts tests; add a marketing platform helper

**Files:**

- Create: `lib/marketing/platforms.ts`
- Modify: `__tests__/lib/product-facts.test.ts` (split in-app assertions so this PR need not touch `dashboard` / `upsell`)
- Test: `__tests__/lib/marketing-honesty.test.ts` (extend), `__tests__/lib/product-facts.test.ts`

**Interfaces:**

- Consumes: existing `PRODUCT_FACTS` (leave the in-app array unchanged in this PR)
- Produces: `export const MARKETING_ASSISTANTS = ['ChatGPT', 'Perplexity', 'Claude', 'Gemini'] as const` and `getMarketingAssistantList(locale: string): string` (localized conjunction list). Public marketing, `/llms.txt`, and the proof strip use this helper, not a new weekly-AIO name.

- [ ] **Step 1: Write failing tests for the helper**

Add to `__tests__/lib/marketing-honesty.test.ts`:

```ts
import { MARKETING_ASSISTANTS, getMarketingAssistantList } from '@/lib/marketing/platforms'

it('lists only assistants that weekly Pulse already budgets, without Google AI or AIO', () => {
  expect([...MARKETING_ASSISTANTS]).toEqual(['ChatGPT', 'Perplexity', 'Claude', 'Gemini'])
  expect(MARKETING_ASSISTANTS).not.toContain('Google AI')
  expect(getMarketingAssistantList('en')).toMatch(/ChatGPT/)
  expect(getMarketingAssistantList('zh-HK')).toMatch(/ChatGPT/)
})
```

In `__tests__/lib/product-facts.test.ts`, **keep** the existing `PRODUCT_FACTS.platforms` and dashboard/upsell assertions as they are (out of scope). Do not expand this PR into app copy. If a later comment in that file says “approved five-platform claim everywhere,” add a comment that “everywhere” no longer includes marketing surfaces.

- [ ] **Step 2: Run tests — helper import should fail**

Run: `npm run test:unit -- __tests__/lib/marketing-honesty.test.ts`

Expected: FAIL — module `@/lib/marketing/platforms` not found.

- [ ] **Step 3: Implement the helper**

```ts
// lib/marketing/platforms.ts
const ZH = 'zh-HK'

export const MARKETING_ASSISTANTS = ['ChatGPT', 'Perplexity', 'Claude', 'Gemini'] as const

export function getMarketingAssistantList(locale: string): string {
  const lang = locale === ZH ? 'zh-HK' : 'en'
  return new Intl.ListFormat(lang, { style: 'long', type: 'conjunction' }).format(MARKETING_ASSISTANTS)
}
```

- [ ] **Step 4: Re-run helper tests**

Run: `npm run test:unit -- __tests__/lib/marketing-honesty.test.ts`

Expected: the helper test PASSES; remaining copy/OG assertions still FAIL until later tasks.

- [ ] **Step 5: Commit**

```bash
git add lib/marketing/platforms.ts __tests__/lib/marketing-honesty.test.ts __tests__/lib/product-facts.test.ts
git commit -m "feat: add marketing-safe assistant list without changing in-app facts"
```

---

### Task 3: Home, footer, HeroDemo, and proof-strip copy (EN + zh-HK)

**Files:**

- Modify: `messages/en.json`, `messages/zh-HK.json` (`landing.*`, `nav.footer_blurb`, `visuals.heroDemo`, `seo.home`)
- Modify: `app/[lang]/(marketing)/page.tsx` if it still builds the FAQ platform list from `PRODUCT_FACTS.platforms` — switch that list to `getMarketingAssistantList(lang)`
- Modify: `components/marketing/landing/ProofStrip.tsx` to render `MARKETING_ASSISTANTS` instead of `PRODUCT_FACTS.platforms`
- Modify: `components/visuals/HeroDemo.tsx` — drop the `googleAi` chip; keep chatgpt/perplexity/gemini/claude; soften sr-only / `canCite` to illustrative language

**Interfaces:**

- Consumes: `getMarketingAssistantList`, `MARKETING_ASSISTANTS`
- Produces: Approach B home story: evidence that helps a reader decide whether site content should change, and why. Scan remains the primary CTA. Review/delivery is not the H1. Sample remains labelled synthetic. No “Google AI.” No “can cite you” as a result claim.

Copy direction (implementer refines with copywriting-conversion + hk-cantonese-copy, but must not weaken these constraints):

- EN hero title: prefer evidence/decision over “Can AI recommend your business?”
- EN hero subtitle: name ChatGPT, Perplexity, Claude, and Gemini as assistants the site-readiness check is about; do not say they will quote or recommend the reader.
- Keep `no_signup` / `no_card`. Align `seo.home` EN/ZH on the free-scan qualifier (both include it, or neither).
- Footer blurb: drop “cite your website” as a promise; describe checks and sampled-answer review.
- HeroDemo `description`: “Animation: an illustrative scan of a sample site.” Domain stays `yourbusiness.com`. `canCite` becomes something like “Illustrative” / 「示意」.
- FAQ `platforms_a` already says a scan measures readiness, not live mentions — keep that.
- Avoid extra eyebrow/helper labels; let the scan form and layout explain.

- [ ] **Step 1: Update failing tests if selectors need the new hero wording**

Extend `marketing-honesty.test.ts` to assert `en.landing.faq.platforms_a` still contains `not live mentions` and the hero subtitle does not contain `quote` or `recommend`.

- [ ] **Step 2: Run tests (they should still fail until messages and HeroDemo change)**

Run: `npm run test:unit -- __tests__/lib/marketing-honesty.test.ts`

- [ ] **Step 3: Apply message + component edits**

Switch `ProofStrip` and home FAQ interpolation to `MARKETING_ASSISTANTS`. Remove `googleAi` from `HeroDemo` `PLATFORMS`. Edit the message keys listed above in both locales.

- [ ] **Step 4: Re-run unit tests for this slice**

Run: `npm run test:unit -- __tests__/lib/marketing-honesty.test.ts __tests__/lib/navigation.test.ts`

Expected: Google AI marketing-surface assertion PASS; navigation still PASS; OG test may still FAIL.

- [ ] **Step 5: Commit**

```bash
git add messages/en.json messages/zh-HK.json app/[lang]/(marketing)/page.tsx \
  components/marketing/landing/ProofStrip.tsx components/visuals/HeroDemo.tsx
git commit -m "feat: retell the marketing home around evidence, not AI citations"
```

---

### Task 4: Pricing-page copy honesty (no entitlement changes)

**Files:**

- Modify: `messages/en.json`, `messages/zh-HK.json` (`pricing.subheadline`, `pricing.pro_tag` optional tone, `pricing.row_authority`, `pricing.row_authority_*`, `pricing.row_client_report`)
- Modify: `__tests__/lib/product-facts.test.ts` expectations for `row_client_report` only
- Do not modify: `lib/plans/catalog.ts`, `pricing/page.tsx` row derivation except if a label-only typo requires it

**Interfaces:**

- Consumes: pricing entitlement audit
- Produces: honest labels; weekly monitoring remains Coming soon via existing release-state logic; no new AIO row; no invented prices

Required label changes:

- Subheadline: drop “Google AI” and “improve your brand's AI presence” as a result claim; point to readiness checks and sampled-answer review.
- `row_authority`: do not claim a default five-layer always-on engine or “custom overrides” unless a new source cite is added. Prefer “Authority scoring (13 industries × 11 regions)” if `lib/authority/packs.ts` still has 13 and 11 packs; Basic/Pro/Enterprise differentiation must not invent unshipped overrides.
- `row_client_report`: e.g. EN “Online client report” / ZH without “Agency 品牌”. Do not say white-label. Leave `row_pdf` unlisted (still planned).
- Leave API / custom-platform rows conservatively off (or “Custom” text only if implemented without implying included access).

- [ ] **Step 1: Update the product-facts pricing assertions so they describe the honest labels, then run to see them fail**

Replace the “agency-branded online report” example in `__tests__/lib/product-facts.test.ts` with the new agreed strings (no agency branding / 白標).

- [ ] **Step 2: Run**

Run: `npm run test:unit -- __tests__/lib/product-facts.test.ts __tests__/lib/marketing-honesty.test.ts`

Expected: FAIL on old `row_client_report` strings until messages change.

- [ ] **Step 3: Edit only the pricing message keys**

- [ ] **Step 4: Re-run the same tests — PASS**

- [ ] **Step 5: Commit**

```bash
git add messages/en.json messages/zh-HK.json __tests__/lib/product-facts.test.ts
git commit -m "fix: align pricing labels with release state without changing plans"
```

---

### Task 5: Remaining marketing routes, SEO, llms.txt, JSON-LD

**Files:**

- Modify: `messages/en.json`, `messages/zh-HK.json` (`seo.*`, `publicPages.*`, `scanPage`, `methodologyPage`, `sampleReport`)
- Modify: `app/llms.txt/route.ts` to list `MARKETING_ASSISTANTS` instead of `PRODUCT_FACTS.platforms`
- Modify: well-known `ai.json` route if it reprints platforms (search the route; change only the public list)
- Retain planned flags on brand-product-discovery and governed-agents pages

**Interfaces:**

- Consumes: inventory UPDATE/RETAIN reasons; `getMarketingAssistantList`
- Produces: consistent evidence-to-decision tone; planned pages stay labelled planned; sample/methodology limitations retained; no weekly AIO; no new legal/privacy pages

- [ ] **Step 1: Add a test that `/llms.txt` helper text does not include “Google AI”**

If `app/llms.txt/route.ts` is easier to test by importing `GET` and reading the body:

```ts
import { GET } from '@/app/llms.txt/route'

it('does not advertise Google AI on llms.txt', async () => {
  const res = GET()
  const body = await res.text()
  expect(body).not.toMatch(/Google AI/)
  expect(body).toMatch(/ChatGPT/)
})
```

- [ ] **Step 2: Run — FAIL while llms.txt still prints PRODUCT_FACTS.platforms**

- [ ] **Step 3: Update llms.txt + remaining message catalogs**

Light consistency on RETAIN pages; keep “not available today” sentences. Do not invent case studies.

- [ ] **Step 4: Run** `npm run test:unit -- __tests__/lib/marketing-honesty.test.ts __tests__/lib/navigation.test.ts`

- [ ] **Step 5: Commit**

```bash
git add messages/en.json messages/zh-HK.json app/llms.txt/route.ts app/.well-known
git commit -m "feat: align remaining marketing pages, SEO, and llms.txt"
```

---

### Task 6: Custom abstract illustrations and OG/share images

**Files:**

- Create: `public/marketing/hero-explainer.svg`, `public/marketing/og-share.svg` (and a PNG if required)
- Create: `app/[lang]/(marketing)/opengraph-image.tsx`
- Create: `docs/marketing/asset-provenance-2026-11-23.md`
- Modify: `lib/seo.ts` (`SITE_CONTENT_UPDATED` to the copy-change date, `openGraph.images`, twitter image)
- Modify: home hero to use the new explainer still **or** keep HeroDemo with the new SVG as a decorative frame — both must be labelled illustrative. No client screenshots. No fake dashboard chrome that could be mistaken for a live workspace.

**Interfaces:**

- Consumes: `buildLocalizedMetadata`; `PRODUCT_NAME` / existing brand colours
- Produces: one approved abstract/product-explainer visual system reused on home + OG, with alt text, dark-on-light contrast, and a static reduced-motion frame

- [ ] **Step 1: Keep the OG test from Task 1 failing until `lib/seo.ts` and the image route exist**

- [ ] **Step 2: Author SVG by hand in-repo (no image-generation API, no spend)**

Geometric, typographic, or abstract “scan → evidence → decision” motif. Include a visually reserved “Illustrative” / 「示意」 mark in the SVG where it could be cropped as a share card. Document source, licence (original to this repo), and “not a real customer result” in `docs/marketing/asset-provenance-2026-11-23.md`.

- [ ] **Step 3: Wire `opengraph-image.tsx` and `buildLocalizedMetadata` images**

Use the existing brand wordmark + abstract still. Set `SITE_CONTENT_UPDATED` only in the same commit as the public copy change it represents (date of this work, Asia/Singapore calendar day).

- [ ] **Step 4: Run** `npm run test:unit -- __tests__/lib/marketing-honesty.test.ts` and `npm run typecheck`

Expected: OG assertion PASS.

- [ ] **Step 5: Commit**

```bash
git add public/marketing app/[lang]/(marketing)/opengraph-image.tsx lib/seo.ts docs/marketing
git commit -m "feat: add illustrative marketing visuals and share images"
```

---

### Task 7: Full unit, lint, and typecheck verification

**Files:** none except fixes required to pass checks already in scope

- [ ] **Step 1: Run unit tests**

Run: `npm run test:unit`

Expected: PASS (do not skip failures in marketing or coupled product-facts tests; do not “fix” them by editing dashboard copy).

- [ ] **Step 2: Run lint and typecheck**

Run: `npm run lint` and `npm run typecheck`

Expected: no new errors in touched files.

- [ ] **Step 3: Confirm the snapshot only contains intended paths**

```bash
git log --oneline main..HEAD
git diff --stat 2ce9ea8ec8a1927196ad9fe9fb8522a6f764ebea...HEAD
```

Expected: no `lib/plans/catalog.ts`, no auth/billing/dashboard pages, no pulse producer wiring.

- [ ] **Step 4: Commit any check fixes** (if needed) with a focused message, or skip if clean.

---

### Task 8: Draft PR (no merge, no deploy) and browser-QA handoff

**Files:** PR body only, plus this log directory’s preview note if useful

- [ ] **Step 1: Push the isolated branch and open a draft PR against `main` only if `gh` / repository tools allow draft creation**

```bash
git push -u origin codex/marketing-refresh-20261123
gh pr create --draft --base main --head codex/marketing-refresh-20261123 \
  --title "Draft: marketing copy and illustrative images (Approach B)" \
  --body-file /workspace/cli-logs/aiso-marketing-design-20261123/PR-BODY.md
```

Do not merge. Do not promote a production deploy. Do not bypass review or required checks. If push or draft-PR creation is refused, stop and report the exact error; do not invent an alternate publish path.

- [ ] **Step 2: Write PR-BODY.md before the command above**

Must include: pin SHA, Approach B summary, #311 collision note, no weekly AIO, no entitlement/price changes, asset provenance path, test commands, and **Browser QA: pending**.

- [ ] **Step 3: Local preview handoff for Luna (this agent cannot browse)**

Safe preview, in the isolated checkout only:

```bash
cd /workspace/cli-aiso-marketing-design-20261123
# Use already-local dependencies if present. Do not point at production env.
# Marketing pages should render without provider credentials.
npm ci   # only if node_modules is missing in this checkout
npm run dev -- --port 3100
```

Open (local only):

- http://127.0.0.1:3100/en and /zh-HK
- /en/pricing, /zh-HK/pricing
- /en/platform/ai-visibility, /en/sample-report
- /en/platform/brand-product-discovery (planned label)
- /llms.txt and view-source OG tags

Checklist: EN/TC parity, no “Google AI” / no weekly AIO, sample labelled, HeroDemo pause + `prefers-reduced-motion`, alt text, mobile width, no fake dashboard, header/footer IA unchanged, login link still works, checkout buttons still only existing billing behaviour. Capture screenshots for the PR if possible.

Mark Ready only after that browser pass. Until then: **browser QA pending**.

---

## Self-review (plan vs spec)

1. **Spec coverage:** Approach B positioning (Tasks 3–5); custom illustrations + OG (Task 6); brand/IA retained (global + Task 3); metadata/llms/JSON-LD (Tasks 5–6); no weekly AIO (Tasks 1–5); no invented prices/ROI/testimonials (Task 4 + global); no client/fake dashboard (Task 6); provenance (Task 6); EN/TC, a11y, lint, unit tests (Tasks 1, 7); preview/browser QA (Task 8); draft PR only (Task 8); #311 JSON collision (global + Task 5); product-facts test trap (Task 2).
2. **Placeholders:** no TBD implementation steps; copy is constrained rather than fully pre-written sentence-for-sentence so copywriting-conversion / hk-cantonese-copy can do the writing inside the honesty tests.
3. **Type consistency:** `MARKETING_ASSISTANTS` and `getMarketingAssistantList(locale: string): string` are the names later tasks use.
4. **Out of scope explicitly left out:** catalog entitlements, Stripe, auth, dashboard/upsell copy, Pulse flag work, merge/deploy.

