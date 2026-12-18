# AISO end-to-end product and interface audit

16 December 2026

## Scope and method

This audit follows the customer journey from public discovery through billing:

`landing / pricing → free scan → result → sign-in and claim → onboarding → portfolio / Today → Chat → What AI says → Improve → Reports → account and billing`

Evidence used:

- A read-only browser pass over the deployed English and Traditional Chinese product on 16 December 2026, including the signed-in portfolio, brand Today, Chat, What AI says, Improve and Reports views. No writes, scans, emails, charges, account changes or provider calls were made.
- Source review of the current checkout, including the newer SME shell, guided-monitoring and Studio-action work already present in the working tree.
- Component render tests, pricing/catalog tests, TypeScript, ESLint and the bilingual text audit.

The checkout already contains several deep backend and Studio audits. This review focuses on the cross-product journey, visual hierarchy, navigation, mobile behaviour and customer-facing truthfulness rather than repeating those backend passes.

## Executive summary

The product has strong individual screens and unusually careful honesty copy, but the customer still meets too many competing controls and developer-facing explanations:

1. The shell repeats the brand in the switcher and breadcrumb, truncates both, and uses a two-storey mobile header.
2. Sidebar descriptions add noise and truncate; several touch targets are below 44 px.
3. The 14-brand portfolio is an undifferentiated card wall with repeated diagnostic counts and no search.
4. Reports exposes the same choice through three layers of controls, while hiding the direct create action in the SME layout.
5. Today's setup links include dead ends, and the free-form Ask action competes visually with the single recommended action.
6. Chat puts action cards ahead of recent work and repeats helper copy on every skill.
7. Visibility hides its most useful signals (platform grid and competitor benchmark) inside a tools disclosure.
8. Pricing says “Start Free Trial” for a paid checkout, uses an ambiguous `$`, and labels shipped monitoring as coming soon.

The changes below make the hierarchy explicit: one primary action per surface, secondary facts behind disclosures, plain-language labels, and dependable navigation on phones.

## Prioritized findings

| ID | Area | Priority | Observed problem | Resolution |
| --- | --- | --- | --- | --- |
| F01 | Global shell / mobile | High | At 390 px the dashboard showed two stacked header rows: logo + menu, then brand switcher and four icon controls wrapping onto another line. Long bilingual brand names such as 光大證券國際 were clipped in both the switcher and breadcrumb. | One mobile header now owns the menu trigger, brand switcher and compact actions. The sidebar becomes a focused drawer with initial focus, Escape/backdrop close and focus return. Help links stay in the drawer. |
| F02 | Navigation | High | The brand switcher and breadcrumb both repeated `Brands › Brand`, consuming the top bar; on account pages the SME avatar menu lost its Account/Billing entries. | SME breadcrumbs now start at the section/page level and disappear on brand Today. Account/billing entries are present from both brand and account pages. Legacy breadcrumbs are unchanged. Command-palette separators no longer render as `??`. |
| F03 | Sidebar | Medium | Every destination carried a second explanatory line; English and Chinese descriptions truncated (`AI analysis and fix recomme…`). | Sidebar destinations are one clear labelled line with icons and a 44 px target. The removed secondary descriptions were not needed to understand the destinations. |
| F04 | Portfolio | High | With 14 brands the page was a long wall of identical cards. Most cards repeated `0/0 recorded answers classified`, `0/50 expected answers collected` and `Freshness: unknown`; there was no way to search and no explicit “open” affordance. Capacity read `All owned brands: 14 / Unlimited`. | Cards show brand/domain, one visibility value or honest empty/error state, only useful coverage, the observed week and `Open brand →`. Portfolios over six brands get search by name/domain with a live count. Freshness stays stated once at page level. |
| F05 | Reports | High | The SME Reports page showed top section tabs, a “Which report do you want to share?” chooser, a second Scan/Monthly tab bar and a Month button. The direct create CTA was hidden under the SME flag. | Section tabs are the single report-type switcher. The chooser and nested tabs are removed in SME mode; `Create report` is the one primary action, with legacy tabs preserved when the flag is off. Empty-state secondary action no longer competes as a second primary button. |
| F06 | Improve / scan | Medium | Every Improve subpage carried a Client reports promo card. “Run a scan” appeared twice, the page title was not an `h1`, and the how-it-works copy referred to old tab names. | The unrelated reports banner is legacy-only. Step headings are semantic `h1` headers aligned with the content column. The scan card no longer repeats its heading, uses token colours, and the four steps name the current destinations. |
| F07 | Today | High | “Brand profile” in the setup checklist linked back to Today, and “questions” linked to Visibility rather than the question bank. The Ask button had the same primary styling as the recommended action. The nav landmark around quick links was mislabelled “Or just ask AI”. `AEO score` was unexplained jargon. | Setup links go to Brand profile, Scan, Opportunities and Prompts. Ask is a secondary button with screen-reader-only hint text. Quick links have an accurate accessible name. Score is labelled `AI search readiness` and reads as a value out of 100. The slogan-like page summary was removed. |
| F08 | Chat | High | The landing had actions before recent work, a large four-row composer, the same `One tap` helper repeated on all four skills, a second in-page top bar inside the dashboard, and a two-column action grid that left an orphan card. | The duplicate inner top bar is removed under the SME shell. Composer is three rows. The one-tap rule appears once. “Continue working” precedes action skills. Action skills use a responsive auto-fit grid and the source-status line stays secondary. |
| F09 | What AI says | Medium | The saved visibility total, platform-by-week grid and competitor benchmark were hidden inside “Alerts and other monitoring tools”; the first screen showed status and collapsed disclosures instead of the answer. | SME visibility now shows the guided monitoring action, the saved aggregate visibility card and chart, the platform grid, competitor benchmark and alert status directly. Per-platform charts, prompts and missed-answer lists remain disclosed. |
| F10 | Pricing / trust | High | Basic’s CTA said “Start Free Trial” while opening a card subscription checkout. Prices used a bare `$` on a Hong Kong product. Monitoring and competitor benchmarking were marked planned in the catalog even though the product offers them. | Paid CTAs say “Choose Basic / Pro / Enterprise”; a note explains USD monthly billing before payment. Prices render as `US$…`. Weekly monitoring and competitor summary are marked available from the catalog, appear on the landing comparison, and the Pulse FAQ describes the shipped behaviour. |
| F11 | Interaction consistency | Medium | Top-bar menu triggers were 36 px high, section tabs about 32 px, and several menu rows 40 px. Notifications used emoji icons. Onboarding step 4 had two buttons that submitted the same form. | Triggers, tabs and menu rows meet the 44 px target. Notifications use Lucide icons. The duplicate step-4 skip button is removed; the main finish button remains the single completion action. |
| F12 | Billing | Low | Billing displayed the raw plan slug (`pro`) and opened hosted invoices in the same tab. | The plan is title-cased and hosted invoices open in a new tab without an opener. |

## Redesigned customer journey

| Stage | Before | After |
| --- | --- | --- |
| Discover and qualify | Public pages are polished, but pricing mixes free and paid routes and describes monitoring inconsistently with the product. | The free scan path remains card-free. Paid plans are explicitly monthly USD subscriptions with a clear first-charge statement. The landing table includes weekly monitoring alongside scans and reports. |
| Scan and result | Strong single-purpose scan and result pages; result links preserve the selected scan. | Unchanged. Scan-to-result remains the shortest path and the scan ID continues through Improve and report creation. |
| Portfolio | Equal-weight card wall, repeated unfinished coverage strings, no search. | Searchable next-step portfolio: brand/domain, one honest visibility status, useful coverage, observed week and explicit open affordance. |
| Today | One action was undermined by a second primary Ask button, dead setup links and layout-explaining copy. | One recommended action, secondary Ask composer, three compact metrics and a four-step checklist that opens the real destination. |
| Chat | Composer followed by skills, actions and only then saved work; repeated microcopy and duplicate inner header. | Composer → one-tap skills → continue saved work → compact action grid → more features. Saved vs live evidence rules are stated once per surface. |
| What AI says | Status first, useful signals buried in nested “other tools”. | Guided action → aggregate visibility → platform grid and competitor benchmark → alerts → detailed history and tool links. |
| Improve | Reports cross-sell and nested duplication between the step header and scan card. | Tabs own navigation; one semantic page heading; scan form is the sole focus of Scan; results/suggestions keep their selected scan context. |
| Reports | Three layers of report-type controls; direct creation hidden in SME mode. | Tabs choose the report type; `Create report` is the primary action; monthly and legacy routes remain reachable. |
| Account | Account links could vanish from the avatar menu on account pages; mobile help was crowded into the top bar. | Avatar menu exposes account/billing everywhere; mobile navigation drawer owns navigation and help, keeping the top bar to one row. |

## Remaining observations

1. **Cross-language competitor aliases.** The live Traditional Chinese visibility screen listed `Morgan Stanley` and `摩根士丹利` as separate competitors with separate 10.9% shares. String case-folding fixed the earlier `Northstar`/`NORTHSTAR` split, but English/Chinese aliases require an explicit competitor identity/alias model. Do not merge by fuzzy transliteration in the presentation layer; add reviewed aliases at competitor-data level and test that an answer counts once per canonical competitor.
2. **Data quality still drives empty-looking screens.** Many live portfolio brands showed zero collected answers or zero classified answers for the current week. The UI now distinguishes “no questions configured”, “not collected” and “couldn't read”, but improving scheduler/provider completion remains the strongest lever for perceived product value.
3. **Chat density can go further.** Chat now puts saved work before actions and removes repeated hints, but six context skills plus three action skills remain. Instrument which skills are used weekly before collapsing or retiring any of them.
4. **Deployment verification.** These changes were verified with component/unit tests, TypeScript, ESLint and text audit in the local checkout. A signed-in browser matrix against a preview deployment and the full CI release gate remain release steps.

## Revamp completed on 18 December 2026

The original audit branch was 270 commits behind `origin/main` and conflicted with the newer activation, monitoring and recheck work. The journey changes were reconciled onto the current activation head `6a0d5740` in an isolated checkout. Existing ownership, evidence, recovery and report behavior was retained; only presentation and navigation changed.

### Design decisions

- The mobile header stays on one row. A long bilingual brand name wraps instead of being clipped, search returns from 360 px upward, and help moves into the drawer on narrow screens.
- The drawer uses the existing Radix dialog, so keyboard focus stays inside it and returns to the menu button on close, link selection, Escape or backdrop dismissal.
- Portfolios of seven or more brands use a compact list with search and status filtering. A measured 0% remains distinct from no results, queued collection, incomplete checks, failed collection and a failed read.
- A new owner sees one setup action. An owner who already has a brand keeps the add-brand control when capacity allows.
- Report tabs preserve the selected scan. Monthly opens the report list directly, while a valid month record still opens the month view.
- Scan keeps one heading and one primary action. Previous scans are direct links, with their score shown out of 100 and no color-only status.

### Final verification

Executed on 18 December 2026 with Node 24.24.0:

- Production build: compiled, passed TypeScript and generated all 22 static pages.
- Full unit suite: 12,128 passed and 19 environment-gated tests skipped across 810 passing files.
- Focused regression suites after the final edits: 312 passed across 19 files.
- Full ESLint: zero errors. Two pre-existing unused-variable warnings remain in `__tests__/components/admin-directory.test.tsx`.
- Bilingual text audit: clean.
- Browser acceptance: 9 Chromium and 9 mobile cases passed in `tests/e2e/ux-journey.spec.ts`, covering both locales, light/dark themes, 320/390/1440 px, axe, keyboard focus, touch targets and overflow.
- Existing Chromium acceptance also passed: 8 app-shell cases, 8 portfolio cases and 18 post-login scan cases.

### Remaining limits

No production deployment, migration, hosted database, signed-in preview, provider call or customer-data write was performed. The browser matrix uses production components and compiled CSS through offline fixtures. It does not establish live sign-in, persistence or conversion lift. The full CI release gate remains the deployment backstop.

## Verification

Executed on 16 December 2026 against the working tree:

- **TypeScript:** `npm run typecheck` passed.
- **ESLint:** targeted ESLint on every changed source and test file passed with zero errors or warnings.
- **Bilingual copy audit:** `npm run audit:text` passed.
- **Focused regression suites:** 249/249 tests passed across 23 shell, portfolio, Today, Chat, visibility, reports, pricing, onboarding and navigation files after the final edits.
- **Full unit suite:** 8,890 passed and 15 skipped across 684 passing files. Two configuration-only files failed for host-environment reasons, not product assertions:
  - `__tests__/config/vitest-discovery.test.ts` cannot create its probe under the read-only `.codex/` directory in this execution environment (`EPERM`).
  - `__tests__/config/playwright-projects.test.ts` asks Playwright to enumerate the repository with a 60-second child-process cap. Under local load, enumeration exceeded 60 seconds (4 of 5 cases); rerun in isolation, the sibling-worktree guard passed in 37 seconds and the remaining cases hit the same cap or received partial output. No project-specific assertion identified a product regression.

Coverage added or updated:

- shell / breadcrumbs / mobile drawer state: `__tests__/components/top-bar.test.tsx`, `dashboard-sidebar*.test.*`, `workspace-home-page.test.tsx`, `app-shell-fixture.test.tsx`
- portfolio and card/search states: `portfolio-page.test.tsx`, `portfolio-render.test.tsx`, `portfolio-brand-grid.test.tsx`, `portfolio-activation.test.tsx`
- Today / Chat / visibility hierarchy: `today-render.test.tsx`, `conversation-studio.test.tsx`, `pulse-view-render.test.tsx`, `monitor-signals.test.tsx`, `guided-monitoring.test.tsx`
- reports, pricing and bilingual catalogue parity: `sme-reports-chooser.test.ts`, `pricing-billing-truth.test.ts`, `plan-catalog.test.ts`, `marketing-landing.test.ts`, `message-catalogue-parity.test.ts`
- onboarding, scan and billing regressions: onboarding page/wizard/API suites, scan-step intent/quota/error suites, settings/billing render suites and notification-bell tests

No production deployment, migration, paid call, email or customer-data write was performed by this change.
