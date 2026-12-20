# AISO Guided Operating Loop — phased UX redesign specification

**Design for implementation · 19 December 2026**

Related: [product and interface audit](../../audits/2026-12-16-product-ux-audit.md) ·
[existing target IA decisions](../../ux/target-ia.md) ·
[activation and data trust](2026-12-16-activation-data-trust-design.md)

Baseline: `origin/main` after PR #363 (`ffccaa46`). This specification covers the
authenticated and public user experience. It does not change API contracts,
database schema, entitlements, billing rules, provider behaviour or approval authority.

## 1. Product decision

AISO should stop presenting a growing list of tools as separate destinations. The
product should run one visible operating loop for each brand:

`Monitor → decide what matters → act on the next move → deliver it → measure what changed`

The selected direction is **Guided Operating Loop**. It combines the strengths of the
other options without making the product either an analyst-only grid or a chat-only
assistant:

- The primary interface is structured, deterministic and evidence-backed.
- The Assistant is available in context wherever the user is working; it is not a
  parallel destination competing with the dashboard.
- Advanced analytics and audit history remain available as drill-downs, not as the
  first screen a customer must decode.

The product promise for the first release of this direction is:

> Every brand has one clear next move, the evidence behind it, who owns it, and what
> happened after it was delivered.

The design must work for a small-business owner using one brand and for an agency or
enterprise operator moving between many brands. A role or plan may remove an action,
but it must not change the language of the navigation or create a second shell.

### 1.1 What changes for customers

| Moment | Current experience | Guided Operating Loop experience |
| --- | --- | --- |
| Enter the workspace | Separate SME and legacy shells expose different destinations and concepts. | One shell with five destinations: Home, Monitor, Actions, Reports and Account. The active brand is always visible once the user is inside a brand. |
| Start the day | Today, portfolio cards, Studio, chat skills and module pages all compete for attention. | Home shows the current loop state and one next move. The portfolio is a compact searchable triage list for accounts with multiple brands. |
| Inspect a claim | Visibility, observations, competitor pages and citation views expose different evidence presentations. | Monitor owns the evidence picture. One evidence vocabulary and one detail drawer explain what was measured, what was partial and what could not be checked. |
| Improve a brand | Opportunities, tasks, scan results, change sets, approvals, delivery and outcomes live on separate screens. | Actions is one queue. Each piece of work has one detail page with a shared timeline across evidence, draft, review, delivery and results. |
| Ask for help | Studio/Chat has its own shell, history pages, tools, weekly view and connections navigation. | Assistant is a contextual dock on every brand surface with an optional full-screen conversation view. It creates drafts and suggestions; it never silently publishes or approves. |
| Produce a report | Shared reports, monthly records, monthly reports, combined reports and executive reports use different controls and route shapes. | Reports has one account-level library and one short creation flow. Every report type renders through one document contract. |
| Manage the account | Settings, billing and brand facts are split between an account menu, legacy destinations and brand pages. | Account is the fifth primary destination: workspace overview, Team, Billing, Integrations and Brand profile. |

### 1.2 Non-goals

- No new AI capability, automatic publishing, automatic approval, automatic spending or
  silent evidence relabelling.
- No change to `can_decide`, separation of duties, invitation ownership, delivery
  attestations or outcome semantics.
- No database migration. Existing records and APIs remain the source of truth; the UX
  layer maps them into stable view models.
- No bulk rewrite of public marketing content in the same slice as authenticated
  navigation. Public pages keep their URLs and are refactored in Phase 3.
- No new analytics vendor or raw prompt/answer/email content in telemetry.
- No attempt to make zero values look populated. A measured zero, missing collection,
  partial coverage and a failed read stay visibly different.

## 2. Experience principles

1. **One next move per surface.** Each primary screen has one recommended action. A
   primary action may appear once in the visible viewport; secondary actions are links,
   disclosures or overflow items.
2. **Jobs before modules.** Navigation uses the five operating destinations. Internal
   concepts such as observations, assets, work-item revisions, change sets, versions,
   delivery attestations and provider runs appear only where they explain evidence or
   an audit trail.
3. **Show the state, then the depth.** Answer the user’s question first, then reveal
   provenance, filters and raw detail on demand. Do not repeat diagnostic counts or
   explanatory paragraphs on every card.
4. **Evidence is a first-class object.** Every metric, finding and recommendation carries
   an evidence state and an as-of context. A number is never shown without its meaning
   and source route.
5. **One continuous work record.** A suggested action, its draft, every review decision,
   delivery and outcome are views of one Work item, not unrelated mini-products.
6. **Role-aware, not shell-aware.** Plans and permissions control whether an action is
   enabled or upgradeable. They do not fork navigation labels, layout systems or route
   structures.
7. **Context follows the work.** Brand context, selected scan/period, and an open
   Assistant thread survive navigation and reloads. A link copied to a colleague keeps
   the same brand, record and language.
8. **Mobile is the same product with less chrome.** The mobile layout uses one header
   row plus a drawer, 44 px minimum targets, no horizontal page scroll and the same
   primary action order.
9. **Bilingual from the contract.** Every label, state and action is designed in English
   and Traditional Chinese (written Chinese register for `zh-HK`) before implementation.
   No component owns English-only fallback copy.
10. **Every state ends somewhere.** Empty, partial, error, locked, loading and no-access
    states each explain the truth and offer the next useful destination or a retry.

## 3. Target information architecture

### 3.1 Primary navigation

The authenticated sidebar, mobile drawer, top-level breadcrumbs and command palette read
one pure navigation model. The visible destinations are:

| Destination | Scope | Primary route | What it answers |
| --- | --- | --- | --- |
| **Home** | Account or active brand | `/{lang}/dashboard` or `/{lang}/dashboard/{clientId}` | What is happening and what should I do next? |
| **Monitor** | Active brand | `/{lang}/dashboard/{clientId}/monitor` | What do AI answers currently show, and how strong is the evidence? |
| **Actions** | Active brand | `/{lang}/dashboard/{clientId}/actions` | What are we acting on, who is reviewing it, and what happened? |
| **Reports** | Account, filtered by brand when selected | `/{lang}/dashboard/reports` | What can I create, preview, share or print for a client or period? |
| **Account** | Account or brand settings | `/{lang}/dashboard/account` | How is the workspace configured, billed and connected? |

Account is persistent, not hidden. On narrow screens all five destinations live in the
navigation drawer; the avatar menu may duplicate the account shortcuts but must not be
the only route to Account.

The active brand selector sits in the persistent top context bar. It names the current
brand once. Breadcrumbs start at the section level and never repeat `Brands › Brand` in
the same header. If no brand exists, Home is the first-run setup surface and the
brand-scoped destinations open the brand list or setup, explaining why one brand is
needed first.

Assistant is deliberately not a sixth primary destination. It opens as a contextual
dock from any brand page and can expand to a full-screen route. Chat history, tools,
weekly reflections and documents are panels or drawers within that Assistant surface;
only Assistant connections has a direct settings link.

### 3.2 Target sitemap

```text
Public and acquisition
  /{lang}
  /{lang}/scan
  /{lang}/pricing
  /{lang}/sample-report
  /{lang}/how-it-works
  /{lang}/platform[/site-health|/search-intelligence|/demand-intelligence|
                  /brand-product-discovery|/ai-visibility|/action-studio|
                  /governed-agents|/proof]
  /{lang}/solutions[/sme|/agencies|/enterprise|/regulated-industries]
  /{lang}/resources
  /{lang}/contact
  /{lang}/security
  /{lang}/trust
  /{lang}/integrations
  /{lang}/methodology
  /{lang}/guides/outcomes                       technical documentation, not primary navigation
  /{lang}/result/{scanId}                       public scan result
  /{lang}/r/{slug}                              shared report
  /{lang}/portal/{slug}                         enterprise client portal

Authentication and setup
  /{lang}/auth/login
  /{lang}/auth/complete
  /{lang}/auth/google
  /{lang}/auth/logout
  /{lang}/onboarding?scan={scanId}              optional scan continuation preserved

Authenticated workspace
  /{lang}/dashboard                              Account Home: first run, portfolio or single-brand Home
  /{lang}/dashboard/account                      Account overview, plan and usage
  /{lang}/dashboard/account/team                 Members, invitations and review access
  /{lang}/dashboard/account/billing              Plan, payment and invoices
  /{lang}/dashboard/account/integrations         Search Console, Google, WordPress and Assistant connections

  /{lang}/dashboard/{clientId}                    Brand Home: current loop state and next move

  /{lang}/dashboard/{clientId}/monitor           Evidence overview
  /{lang}/dashboard/{clientId}/monitor/answers    Collected answers and observations
  /{lang}/dashboard/{clientId}/monitor/competitors
  /{lang}/dashboard/{clientId}/monitor/questions
  /{lang}/dashboard/{clientId}/monitor/citations

  /{lang}/dashboard/{clientId}/actions            Action queue
  /{lang}/dashboard/{clientId}/actions/scan       Run a scan and see previous scans
  /{lang}/dashboard/{clientId}/actions/scans/{scanId}
  /{lang}/dashboard/{clientId}/actions/{workId}?view=overview|evidence|draft|review|delivery|outcome

  /{lang}/dashboard/{clientId}/assistant          Contextual Assistant, expanded
  /{lang}/dashboard/{clientId}/assistant/connections

  /{lang}/dashboard/reports                       Report library, filters: brand, type, period
  /{lang}/dashboard/reports/new                   Report wizard
  /{lang}/dashboard/reports/{reportId}            Saved report
  /{lang}/dashboard/reports/combined/{clientId}
  /{lang}/dashboard/reports/monthly/{clientId}?m=YYYY-MM&view=report
  /{lang}/dashboard/reports/executive/{clientId}?report={reportId}

  /{lang}/dashboard/{clientId}/profile?view=identity|facts|pages

Operator and development surfaces, outside the customer sitemap
  /{lang}/dev/design-system                       development and contract gallery
  /admin
  /admin/accounts/{accountId}/approvers
  /admin/billing
  /{lang}/admin/authority
  internal audit fixture page under app/[lang]
```

Plain-language labels replace the current module names in navigation and headings:

| Internal or legacy label | Customer-facing label |
| --- | --- |
| Today / Workspace Home / Overview | Home |
| What AI says / Pulse / Visibility / Observations | Monitor |
| Improve / Scan & Fix / Opportunities / Tasks / Change sets / Deliveries / Outcomes | Actions |
| Shared reports / Monthly reports / This month / Combined report | Reports |
| Studio / Chat / Threads | Assistant |
| Entities / Sources / Assets | Brand profile: Identity, Verified facts, Pages |
| Pulse run, observation, asset, entity, version, change set, delivery attestation | Plain description only inside evidence or audit detail |

### 3.3 Route and query conventions

- All locale-facing customer routes include `/{lang}` and support `en` and `zh-HK`.
- `/dashboard/{clientId}` is the only brand Home URL. The older `?step=` query aliases
  normalise to clean routes in the table below; a clean URL never depends on a query
  parameter to select a primary destination.
- The brand-scoped tabs use the active brand in the URL. The account-level Reports route
  keeps brand context as `?brand={clientId}` so a report library can be shared and
  filtered without duplicating the page.
- Deep links preserve meaningful context: `scanId` on scan/results, `m` for a monthly
  period, `report` for an executive report, `thread` for an Assistant conversation and
  `version` for a specific review version. Unknown or invalid query values fail closed
  to the canonical parent page with a visible explanation, never to another brand.
- The primary route owns the page. Secondary views use a single `?view=` value with a
  closed allow-list. No page may use a tab plus a nested tab bar for the same choice.
- Redirects use 308 for permanent URL moves where methods are irrelevant and 307 for
  auth-sensitive or context-sensitive moves; page redirects preserve the allow-listed
  query parameters. API routes are not redirected or renamed in this redesign.

## 4. Route disposition

Disposition values:

- **Keep** — same URL and responsibility; only visual/content alignment later.
- **Refactor** — same canonical URL; new page blueprint, hierarchy or content contract.
- **Move** — old URL redirects or folds into a new canonical route; query context is
  preserved according to the conventions above.
- **Internal** — operator/development/QA surface, excluded from customer navigation.
- **Retire** — remove the surface after any required redirect or replacement exists.

### 4.1 Public, auth, shared and internal routes

| Current route | Disposition | Target / decision | Phase |
| --- | --- | --- | --- |
| `/{lang}` | Refactor | Same URL. Guided loop hero, one primary scan action, proof/sample report and concise plan clarity. | 3 |
| `/{lang}/scan` | Refactor | Same URL. Focused campaign-grade scan entry using the shared `ScanForm` and progress/result contract. | 3 |
| `/{lang}/pricing` | Refactor | Same URL. Plain plan names, USD monthly billing clarity, free-vs-paid distinction and loop fit. | 3 |
| `/{lang}/sample-report` | Refactor | Same URL. Render through `ReportDocument` as a living sample of the Guided operating loop. | 3 |
| `/{lang}/how-it-works` | Refactor | Same URL. Explain the five loop stages and link to concrete product evidence. | 3 |
| `/{lang}/platform`, `/{lang}/platform/site-health`, `/{lang}/platform/search-intelligence`, `/{lang}/platform/demand-intelligence`, `/{lang}/platform/brand-product-discovery`, `/{lang}/platform/ai-visibility`, `/{lang}/platform/action-studio`, `/{lang}/platform/governed-agents`, `/{lang}/platform/proof` | Keep URL, Refactor content | Keep indexed URLs; align narrative and cross-links with Monitor → Actions → Reports instead of separate tool silos. | 3 |
| `/{lang}/solutions`, `/{lang}/solutions/sme`, `/{lang}/solutions/agencies`, `/{lang}/solutions/enterprise`, `/{lang}/solutions/regulated-industries` | Keep URL, Refactor content | Keep indexed URLs; tailor the same loop story to SME, agency, enterprise and regulated audiences. | 3 |
| `/{lang}/resources`, `/contact`, `/security`, `/trust`, `/integrations`, `/methodology` | Keep | Keep URLs and routes; update links/navigation only where the new product surface is referenced. | 3 |
| `/{lang}/guides/outcomes` | Keep, Internal docs | Technical outcome API guide, outside primary customer navigation and search discovery from product pages. | 4 |
| `/{lang}/result/{scanId}` | Refactor | Same URL. One result story: top evidence-backed issues, single save/continue path, ownership claim stays with sign-in. | 3 |
| `/{lang}/auth/login`, `/complete`, `/google`, `/logout` | Keep | Same routes; update `returnTo` allow-list for new canonical paths and preserve scan/brand context. | 1–3 |
| `/{lang}/onboarding` | Refactor | Same URL. Short setup that confirms the brand/scan context and ends at the brand’s first action. Preserve `?scan=`. | 3 |
| `/{lang}/r/{slug}` | Keep, Refactor presentation | Same public report URL; render with shared `ReportDocument` and unified print/share actions. | 3 |
| `/{lang}/portal/{slug}` | Keep, Refactor presentation | Same enterprise portal URL behind its flag; render with `ReportDocument`, preserve existing access rules. | 3–4 |
| `/{lang}/report/{clientId}/combined` | Move | Redirect to `/{lang}/dashboard/reports/combined/{clientId}`. | 3 |
| `/{lang}/pulse/{clientId}` | Move | Redirect to `/{lang}/dashboard/{clientId}/monitor`. | 2 |
| `/{lang}/dev/design-system` | Internal | Keep as the development contract gallery; update to demonstrate shared components and states. | 1 |
| Internal audit fixture page under `app/[lang]` | Internal / Retire | Keep only while its QA fixture is needed; never appear in customer navigation or sitemap. | 4 |
| `/{lang}/admin/authority`, `/admin`, `/admin/accounts/{accountId}/approvers`, `/admin/billing` | Internal | Operator console stays separate; adopt shared approval, status and table primitives in Phase 4 without entering customer navigation. | 4 |

### 4.2 Account and account-like routes

| Current route | Disposition | Target / decision | Phase |
| --- | --- | --- | --- |
| `/{lang}/dashboard` | Refactor | Canonical Account Home: first-run setup for zero brands, portfolio/triage for multiple brands, or the one brand’s Home content. The sidebar Home link always resolves to the current brand Home when one is selected. | 2 |
| `/{lang}/dashboard/settings` | Move | Redirect to `/{lang}/dashboard/account`; settings sections become Account overview, Team and Integrations. Preserve any section anchor where practical. | 1 |
| `/{lang}/dashboard/billing` | Move | Redirect to `/{lang}/dashboard/account/billing`. | 1 |
| `/{lang}/dashboard/this-month` | Move | Redirect to `/{lang}/dashboard/reports?view=this-month`. | 3 |
| `/{lang}/dashboard/{clientId}/entities` | Move | Redirect to `/{lang}/dashboard/{clientId}/profile?view=identity`. | 1 |
| `/{lang}/dashboard/{clientId}/sources` | Move | Redirect to `/{lang}/dashboard/{clientId}/profile?view=facts`. | 1 |
| `/{lang}/dashboard/{clientId}/assets` | Move | Redirect to `/{lang}/dashboard/{clientId}/profile?view=pages`. | 1 |

### 4.3 Brand workspace routes

| Current route / alias | Disposition | Target / decision | Phase |
| --- | --- | --- | --- |
| `/{lang}/dashboard/{clientId}` | Refactor | Canonical Brand Home. Remove Studio default redirect and duplicate legacy/SME home choice once the new flag is on. | 2 |
| `/{lang}/dashboard/{clientId}?step=home`, `?step=overview` | Move | Normalise to `/{lang}/dashboard/{clientId}`. | 2 |
| `/{lang}/dashboard/{clientId}?step=roi` | Move | Normalise to `/{lang}/dashboard/{clientId}?view=roi`, a single Home section with the same evidence rules. | 2 |
| `/{lang}/dashboard/{clientId}?step=monitor` | Move | Redirect to `/{lang}/dashboard/{clientId}/monitor`. | 2 |
| `/{lang}/dashboard/{clientId}?step=scan` | Move | Redirect to `/{lang}/dashboard/{clientId}/actions/scan`. | 2 |
| `/{lang}/dashboard/{clientId}?step=results` | Move | With a selected scan, redirect to `/{lang}/dashboard/{clientId}/actions/scans/{scanId}`; otherwise to `/{lang}/dashboard/{clientId}/actions?view=opportunities`. | 2 |
| `/{lang}/dashboard/{clientId}?step=improve` | Move | Redirect to `/{lang}/dashboard/{clientId}/actions?view=opportunities`, retaining a valid selected scan context. | 2 |
| `/{lang}/dashboard/{clientId}/visibility` | Move | Redirect to `/{lang}/dashboard/{clientId}/actions?view=results&layer=visibility`; retain flag and entitlement checks. | 2 |
| `/{lang}/dashboard/{clientId}/observations` | Move | Redirect to `/{lang}/dashboard/{clientId}/monitor/answers`; preserve valid answer filters/search state. | 2 |
| `/{lang}/dashboard/{clientId}/competitors` | Move | Redirect to `/{lang}/dashboard/{clientId}/monitor/competitors`. | 2 |
| `/{lang}/dashboard/{clientId}/prompts` | Move | Redirect to `/{lang}/dashboard/{clientId}/monitor/questions`. | 2 |
| `/{lang}/dashboard/{clientId}/citations` | Move | Redirect to `/{lang}/dashboard/{clientId}/monitor/citations`; preserve valid citation filters. | 2 |
| `/{lang}/dashboard/{clientId}/opportunities` | Move | Redirect to `/{lang}/dashboard/{clientId}/actions?view=opportunities`. | 2 |
| `/{lang}/dashboard/{clientId}/tasks` | Move | Redirect to `/{lang}/dashboard/{clientId}/actions`. | 2 |
| `/{lang}/dashboard/{clientId}/work-items/{workItemId}/versions` | Move | Redirect to `/{lang}/dashboard/{clientId}/actions/{workItemId}?view=review`; preserve a valid `version` selection. | 2 |
| `/{lang}/dashboard/{clientId}/result/{scanId}` | Move | Redirect to `/{lang}/dashboard/{clientId}/actions/scans/{scanId}`. | 2 |
| `/{lang}/dashboard/{clientId}/outcomes` | Move | Redirect to `/{lang}/dashboard/{clientId}/actions?view=results&layer=outcomes`; retain flag and entitlement checks. | 2 |
| `/{lang}/dashboard/{clientId}/reports` | Move | Redirect to `/{lang}/dashboard/reports?brand={clientId}`. | 3 |
| `/{lang}/dashboard/{clientId}/reports/new` | Move | Redirect to `/{lang}/dashboard/reports/new?brand={clientId}`, preserving `scanId`. | 3 |
| `/{lang}/dashboard/{clientId}/reports/{reportId}` | Move | Redirect to `/{lang}/dashboard/reports/{reportId}`. | 3 |
| `/{lang}/dashboard/{clientId}/month` | Move | Redirect to `/{lang}/dashboard/reports/monthly/{clientId}?m={month}`; absent `m` selects the current Hong Kong month. | 3 |
| `/{lang}/dashboard/{clientId}/month/report` | Move | Redirect to `/{lang}/dashboard/reports/monthly/{clientId}?m={month}&view=report`. | 3 |
| `/{lang}/dashboard/{clientId}/enterprise` | Move | Redirect to `/{lang}/dashboard/reports/executive/{clientId}?report={reportId}` when present; otherwise the executive report list. | 3 |

### 4.4 Assistant / Studio routes

| Current route | Disposition | Target / decision | Phase |
| --- | --- | --- | --- |
| `/{lang}/dashboard/{clientId}/studio` | Move | Redirect to `/{lang}/dashboard/{clientId}/assistant`; preserve valid `thread` selection. | 3 |
| `/{lang}/dashboard/{clientId}/studio/overview` | Move | Redirect to `/{lang}/dashboard/{clientId}/assistant`. | 3 |
| `/{lang}/dashboard/{clientId}/studio/threads` | Move | Redirect to `/{lang}/dashboard/{clientId}/assistant?panel=history`; archived filter stays `archived=1` inside the drawer/panel. | 3 |
| `/{lang}/dashboard/{clientId}/studio/weekly` | Move | Redirect to `/{lang}/dashboard/{clientId}/assistant?panel=weekly`. | 3 |
| `/{lang}/dashboard/{clientId}/studio/documents` | Move | Redirect to `/{lang}/dashboard/{clientId}/assistant?panel=documents`. | 3 |
| `/{lang}/dashboard/{clientId}/studio/connections` | Move | Redirect to `/{lang}/dashboard/{clientId}/assistant/connections`. | 3 |
| `/{lang}/dashboard/{clientId}/studio/tools` | Move | Redirect to `/{lang}/dashboard/{clientId}/assistant?panel=tools`. | 3 |
| `/{lang}/dashboard/{clientId}/studio/improvements` | Move | Redirect to `/{lang}/dashboard/{clientId}/assistant/improvements`, preserving validated improvement context (the page-improvement workspace stays reachable from Assistant). | 2–3 |

## 5. Screen blueprints

### 5.1 Account Home / portfolio

- **Question:** Which brand needs attention, and what is the next move for it?
- Zero brands: one setup action that leads to onboarding; no empty metrics grid.
- One brand: render the same Brand Home content at the canonical brand URL; `/dashboard`
  resolves there rather than showing a duplicate one-card portfolio.
- Multiple brands: a compact searchable triage list, not a wall of equal cards. Each row
  shows brand, domain, one honest primary state/value, observed week and an explicit
  `Open brand` link. Search by name/domain has a live result count; status filter is a
  single optional filter control. The page states freshness once at page level.
- The only primary action on the portfolio is `Open next brand` when a recommendation
  exists, or the single setup/add-brand action permitted by entitlement. Sorting defaults
  to attention needed, then recently observed; no hidden “sort by diagnosis count”.

### 5.2 Brand Home

Order of content from top to bottom:

1. **Context:** brand name/domain and last evidence update in the context bar.
2. **Loop summary:** a compact five-stage strip (`Monitor`, `Decide`, `Act`, `Deliver`,
   `Measure`) showing the one active stage and plain status for the others. Each stage
   links to its canonical surface; it is not a decorative progress bar or a chart.
3. **One next move:** the highest-priority `ActionCard`, with title, why it matters,
   evidence state, primary action and at most one secondary action.
4. **Recent changes:** a short plain-language list of new evidence, approvals, deliveries
   or outcomes, capped at five items with a link to full history.
5. **More detail disclosure:** ROI/setup checks and secondary links behind a closed
   disclosure. No free-form Ask composer competing with the recommended action.

The Home page must never repeat a primary action as both a card CTA and a header button.
If the recommendation is unavailable or evidence is partial, the loop summary and card
explain the real state and link to the next useful step (monitor, resolve connection,
review draft) instead of showing a fake zero.

### 5.3 Monitor

Monitor owns evidence discovery, not all analytics dumps.

- **Header:** title, one-line evidence freshness/as-of note, optional `Run scan` link only
  when it is the intended secondary action. One primary action at most.
- **Overview:** summary evidence strip, headline visibility trend, platform-by-week
  matrix, competitor benchmark and alert status are visible directly. Per-platform raw
  charts, prompts and missed-answer lists live behind one detail disclosure.
- **Subviews:** `answers`, `competitors`, `questions`, `citations` are real URLs with a
  single section tab layer. A filter changes the URL; it does not stack a second tab bar.
- **Evidence:** every metric and answer group uses `EvidenceBadge` and opens
  `EvidenceDrawer` for provenance, window, limitations and a link to the underlying
  record when authorised. Raw answers never leak into a URL or telemetry.
- **Empty/unavailable:** distinguish “no questions configured” from “not collected yet”
  and “couldn’t load”; each state offers the one relevant action (configure questions,
  wait/show schedule, retry).

### 5.4 Actions

Actions is a single queue with two levels of detail:

- **Queue:** grouped by user state (`Needs attention`, `In progress`, `Ready for review`,
  `Delivered`, `Results`). The default is `Needs attention`. Filters for opportunity
  source, scan and status are URL-encoded. Rows use `ActionCard` or the compact list
  variant, never both at once. A row opens one Work page.
- **Start a scan:** `actions/scan` contains the scan form, plan quota explanation and
  previous scans. Submitting leads to `actions/scans/{scanId}`; the result keeps the
  scan context when the user returns to Actions.
- **Work detail:** `actions/{workId}` is the only canonical record for a task. It has one
  header and one single-layer view switcher: `Overview`, `Evidence`, `Draft`, `Review`,
  `Delivery`, `Outcome`. The Overview always shows the next move and links to the active
  detail view. Evidence, draft, review and outcome are not separate sibling products.
- **Review:** the `ReviewDecisionPanel` shows submitter, version, evidence snapshot and
  current capability. `Request changes` and `Approve` remain distinct labelled actions;
  the submitter sees the self-approval explanation before attempting the action. Server
  permission rules remain unchanged.
- **Delivery / outcome:** delivery and verification appear as timeline events with one
  primary action when a handoff is ready. Results views (`layer=outcomes|visibility`)
  stay under Actions, preserving entitlement/flag gates and verified vs declared states.

### 5.5 Reports

Reports is an account-level library filtered by brand, not three nested report products.

- **Library:** one page with a report list and a single optional filter bar (brand, type,
  period). Every row has title, brand, period, state and one open action. `Create report`
  is the single primary action. Empty states offer `Create report`; no secondary primary
  button competes with it.
- **Wizard:** at most four steps: report type → brand and period → content/sections →
  preview. Each step asks for one decision; Continue is the only primary action. The
  wizard preserves `brand` and `scanId` from the entry point. Monthly report drafting
  is a saved `ReportDocument` workflow, not a second wizard shell.
- **Saved report / document:** any scan report, monthly report, combined report,
  executive report, shared report and public sample uses the same `ReportDocument`
  renderer for preview, print and share/export controls. Read-only/public modes have no
  edit controls; saved edits remain explicit actions.

### 5.6 Assistant

- The Assistant dock is available on Brand Home, Monitor, Actions, Reports and Work
  detail. Its trigger is a secondary header control with a keyboard shortcut and
  accessible name; it is not a column or card that presses the main content down.
- **Scope:** the dock shows the current brand and selected record context (for example
  the open Work item or report) and never silently switches brands.
- **Dock:** compact conversation, context chips, stop/retry states and an explicit
  `Create draft`/`Open action` transition. A conversation output is not published or
  approved until it becomes an explicit Work record and passes the normal review.
- **Full screen:** `/assistant` expands the same conversation state. `?panel=history`,
  `weekly`, `documents` and `tools` are panels/drawers within that page, not persistent
  destinations. `assistant/connections` is a small settings subpage for OAuth/secret
  connections; secret values are never rendered back in the UI after creation.
- Remove the separate Studio shell and rail. All Assistant routes use the same AppShell
  and one brand context bar; full-screen conversation changes the main content region
  only.

### 5.7 Account, Team, Billing and Integrations

| Page | Contents | Rules |
| --- | --- | --- |
| Account overview | Current plan, usage/quota summary if known, timezone/locale, account-level shortcuts and plan comparison link. | Usage unknown is labelled unknown, never zero. Currency is explicitly `US$` with monthly cadence when prices appear. |
| Team | Members, pending invitations, review-access status and the next available membership action. | Removal is labelled deactivation; self-removal is unavailable with a plain reason; invitation errors explain how to retry. |
| Billing | Plan, subscription status, portal/invoice links and one contextual upgrade/change-plan action. | Hosted links open in a new tab without an opener. No raw plan slug. Cancellation/effective access is stated accurately. |
| Integrations | Connected services grouped by what they do (Search Console, Google Drive, WordPress, Assistant connections), each with status and connect/disconnect action. | Permission/feature gates are honest; failed reads show retry, not “not connected”. |
| Brand profile | Identity (`entities`), Verified facts (`sources`) and Pages (`assets`) in one `?view=` page with `identity`, `facts` or `pages`. | Brand ownership applies; domain verification and source approval semantics are unchanged. |

### 5.8 Public scan, result and onboarding

- Landing and pricing lead with one mental model: run a free scan to see the next move,
  then choose a plan to run the ongoing loop. Paid plan CTAs name the plan and state
  monthly USD billing before checkout.
- A scan result has one dominant primary action (`Save your plan` / `Continue with
  email`), followed by the top issues and an honest evidence summary. Ownership claim
  returns to the same scan; sign-in never discards the scan context.
- Onboarding confirms the brand and its market/questions, then lands on the brand Home
  with the selected scan action or setup step visible. It does not dump the user into a
  generic dashboard or ask for optional configuration before first value.

## 6. Shared component contracts

New contracts belong under `lib/operating-loop/contracts.ts` (client-safe types and pure
mappers) and `components/operating-loop/` (domain UI). Generic primitives that already
exist in `components/ui/` are extended rather than duplicated. Existing authorisation,
entitlement and persistence functions remain the source of truth.

### 6.1 Common vocabulary

```ts
import type { ReactNode } from 'react'

export type Locale = 'en' | 'zh-HK'

export type LoopStage = 'monitor' | 'decide' | 'act' | 'deliver' | 'measure'

/** Customer-visible evidence truth; never derive this from styling or colour. */
export type EvidenceState = 'measured' | 'partial' | 'not_measured' | 'unavailable'

export interface EvidenceSummary {
  state: EvidenceState
  /** ISO timestamp of the latest supporting data; omit when never measured. */
  asOf?: string
  /** Explained in EvidenceDrawer; this is not a raw provider/error slug. */
  note?: string
  sourceHref?: string
}

export interface ActionLink {
  label: string
  href?: string
  onAction?: () => void
  icon?: 'arrow-right' | 'check' | 'plus' | 'refresh' | 'external'
  kind: 'primary' | 'secondary' | 'quiet' | 'destructive'
  /** Present only when the action is unavailable to this viewer; still explain why. */
  disabledReason?: string
}

export type ViewState = 'ready' | 'loading' | 'empty' | 'partial' | 'error' | 'locked' | 'no-access'
```

Every component takes `locale: Locale` or uses the Next locale provider; no component
hardcodes customer-facing English. `ActionLink` renders a link when `href` is present and
a button otherwise. One view can supply at most one `kind: 'primary'` action. Server
capability checks remain authoritative even when the UI disables an action.

**Evidence state contract**

| State | Customer label | Behaviour | Never |
| --- | --- | --- | --- |
| `measured` | `Measured` | Show the value, including a real `0`, and its `asOf` context. | Never attach “not collected” copy to a real zero. |
| `partial` | `Partial` | Show the useful subset and a short limitation link to the detail drawer. | Never present a partial total as complete. |
| `not_measured` | `Not yet measured` | Explain what is needed next and link to the relevant setup or schedule. | Never display `0` as a substitute. |
| `unavailable` | `Couldn’t check` | State that reading failed, offer retry when safe, and say no data was changed. | Never call this empty, zero or healthy. |

Labels have reviewed `en` and `zh-HK` translations beside the type. `EvidenceBadge`
always uses icon + text, not colour alone; `asOf` uses locale-aware date formatting and
an explicit timezone when a boundary matters.

### 6.2 AppShell, OperatingNav and BrandContextBar

```ts
export type OperatingSection = 'home' | 'monitor' | 'actions' | 'reports' | 'account'

export interface OperatingNavItem {
  key: OperatingSection
  href: string
  icon: 'home' | 'radar' | 'list-checks' | 'file-chart' | 'settings'
  locked?: { reason: string; upgradeHref?: string }
}

export interface OperatingNavProps {
  locale: Locale
  items: readonly OperatingNavItem[]
  active: OperatingSection
  brandId?: string
  /** Opens the mobile drawer; desktop renders the same model as the rail. */
  mobileOpen: boolean
  onMobileOpenChange(open: boolean): void
  /** Current Assistant dock state is separate from navigation. */
  assistantOpen: boolean
  onAssistantOpenChange(open: boolean): void
}

export interface BrandContextBarProps {
  locale: Locale
  brands: readonly { id: string; name: string; domain: string }[]
  activeBrand?: { id: string; name: string; domain: string }
  freshness?: EvidenceSummary
  /** Changes the brand while keeping the current section; active selection is owned by the URL. */
  onBrandChange?(brandId: string): void
  assistant: { mode: 'closed' | 'docked' | 'fullscreen'; onModeChange(mode: 'closed' | 'docked' | 'fullscreen'): void }
  commandPalette: { onOpen(): void }
}

export interface AppShellProps {
  locale: Locale
  account: { id: string; planLabel: string; isAdmin: boolean; staff: boolean }
  brands: readonly { id: string; name: string; domain: string }[]
  activeBrandId?: string
  section: OperatingSection
  banner?: ReactNode
  children: ReactNode
}
```

- **One shell:** `AppShell` wraps every authenticated route including Assistant and
  Reports. `DashboardChrome`, the legacy sidebar and `StudioShell` are compatibility
  adapters during rollout, then are removed.
- **Navigation model:** `lib/operating-nav.ts` exports one pure `buildOperatingNav()` and
  `locateOperatingRoute()` used by sidebar, mobile drawer, breadcrumbs and command
  palette. It must produce exactly the five destinations and never show a destination
  that is unavailable for the current plan/flag without an explicit lock/upgrade reason.
- **Brand context:** `BrandContextBar` renders brand switcher, active brand name/domain
  once, evidence freshness if available and the Assistant trigger. On mobile it stays on
  one row with controlled wrapping/truncation rather than a second header row. It
  preserves the current section/view when switching brands, but never carries a
  brand-specific selection from another brand.
- **Accessibility:** skip-to-content link first; one `<nav>` landmark per navigation
  region; 44 px minimum targets; drawer focus trap, Escape/backdrop close and focus
  restoration; no duplicate hidden desktop sidebar exposed to assistive tech.
- **Account placement:** Account is the fifth item in both desktop and mobile navigation.
  The avatar menu may offer Billing/Integrations shortcuts, but hiding Account in a menu
  is not allowed.

### 6.3 PageHeader, SectionTabs and StatePanel

```ts
export interface PageHeaderProps {
  title: string                       // ≤ 8 English words / ≤ 14 CJK characters
  summary?: string                    // one plain sentence maximum
  breadcrumbs?: readonly { label: string; href?: string }[]
  primaryAction?: ActionLink
  secondaryActions?: readonly ActionLink[] // max 2 visible; rest in overflow
  context?: React.ReactNode           // evidence freshness or record status
}

export interface SectionTab {
  key: string
  label: string
  href?: string                       // URL-backed tab
  lockedReason?: string
}

export interface SectionTabsProps {
  label: string
  tabs: readonly SectionTab[]
  active: string
  /** Only one of href/onValueChange is supplied by a screen. */
  onValueChange?: (key: string) => void
}

export interface StatePanelProps {
  state: ViewState
  title: string
  description?: string               // one line plus optional short recovery note
  action?: ActionLink                 // at most one primary recovery action
  secondary?: ActionLink
  onRetry?: () => void
  evidence?: EvidenceSummary
}
```

- `PageHeader` extends the existing `components/ui/page-header.tsx` contract. `summary`
  is optional; long explanations belong in a disclosure or glossary. If a screen has a
  hero `ActionCard` next move, the header must not repeat the same primary action.
- `SectionTabs` is the only tab primitive in a viewport. It supports either URL
  navigation or controlled state, not both. One tab row is allowed per page; nested
  filter controls must be inputs/selects, not a second tab strip. Radix keyboard
  semantics, 44 px target minimum, current-page/`aria-selected` state.
- `StatePanel` replaces bespoke empty/error/warning blocks. It renders loading skeletons
  only when no content exists yet; partial content stays visible alongside a compact
  status callout. It is the only place that owns empty/error/locked/no-access phrasing.

### 6.4 Evidence primitives

```ts
export interface EvidenceBadgeProps {
  evidence: EvidenceSummary
  /** Opens the shared EvidenceDrawer for provenance and limitations. */
  onOpenDetail?: () => void
  showAsOf?: boolean
  className?: string
}

export interface MetricItem {
  id: string
  label: string
  /** null means not measured; format a measured zero as '0' at the caller. */
  value: string | number | null
  evidence: EvidenceSummary
  detailHref?: string
  hint?: string
}

export interface MetricStripProps {
  items: readonly MetricItem[]         // Home shows at most 3
  label: string
  locale: Locale
}

export interface EvidenceSource {
  id: string
  title: string
  kind: 'answer' | 'scan-check' | 'pulse-metric' | 'source' | 'delivery' | 'outcome'
  summary: string
  observedAt?: string
  href?: string
  limitations?: readonly string[]
}

export interface EvidenceDrawerProps {
  open: boolean
  onOpenChange(open: boolean): void
  title: string
  evidence: EvidenceSummary
  sources: readonly EvidenceSource[]
  primaryAction?: ActionLink
}
```

- `EvidenceBadge` is the only component allowed to render evidence state labels. It has
  a non-colour icon, visible text and an optional as-of date; the badge’s accessible name
  includes both.
- `MetricStrip` replaces ad-hoc statistic cards. It never converts `null` to `0` or
  `NaN`; `value: null` must pair with `evidence.state === 'not_measured'` or
  `'unavailable'`. Every metric remains meaningful without hover; detail links are
  keyboard reachable.
- `EvidenceDrawer` extends the existing Radix sheet/dialog. It explains the source,
  window, as-of date, missing coverage, known limitations and a safe link to the
  authorised underlying record. It uses focus trap, labelled title/description and focus
  restoration. It does not embed a second nav or a second primary workflow.

### 6.5 Loop, Action and Work components

```ts
export interface LoopSummaryProps {
  activeStage: LoopStage
  stages: readonly {
    key: LoopStage
    href: string
    state: 'active' | 'complete' | 'idle' | 'blocked' | 'unavailable'
    statusLabel: string
  }[]
  compact?: boolean                    // true on mobile and nested Work views
}

export type WorkState =
  | 'suggested' | 'drafting' | 'awaiting_review' | 'changes_requested'
  | 'approved' | 'delivered' | 'outcome_recorded' | 'dismissed'

export interface WorkStatusPillProps {
  state: WorkState
  /** Optional short qualifier for a stalled/blocked item; translated by the status mapper. */
  qualifier?: string
}

export interface WorkSummary {
  id: string
  title: string
  whyItMatters: string                 // one sentence, no backend jargon
  stage: Exclude<LoopStage, 'monitor'>
  status: WorkState
  evidence: EvidenceSummary
  primaryAction: ActionLink
  secondaryAction?: ActionLink
  href: string
  brandId: string
  owner?: { displayName: string } | null
  due?: string
}

export interface ActionCardProps {
  item: WorkSummary
  variant?: 'hero' | 'row'
  onOpen?: () => void
  selected?: boolean
  onSelectedChange?: (selected: boolean) => void
}

export interface ActionQueueProps {
  items: readonly WorkSummary[]
  view: 'queue' | 'opportunities' | 'results'
  state: ViewState
  groupBy?: 'state' | 'stage' | 'none'
  selectedId?: string
  onOpen(item: WorkSummary): void
  emptyAction?: ActionLink
}
```

- `WorkStatusPill` is the only component that renders a workflow state. It always uses
  visible text (plus a non-colour icon where helpful) and the fixed labels below; the
  server's existing lifecycle states are never displayed raw.

| `WorkState` | Customer label | Meaning |
| --- | --- | --- |
| `suggested` | `Suggested` | Evidence-backed work that has not been started. |
| `drafting` | `In progress` | A draft exists or is being prepared. |
| `awaiting_review` | `Ready for review` | A submitted version is waiting for an eligible reviewer. |
| `changes_requested` | `Changes requested` | The latest decision asks for revision. |
| `approved` | `Approved` | The latest version is approved and ready for delivery. |
| `delivered` | `Delivered` | Handoff or publication was recorded; outcome may still be unknown. |
| `outcome_recorded` | `Result recorded` | An outcome observation is stored; it does not imply causality. |
| `dismissed` | `Dismissed` | The user intentionally removed the suggestion from the active queue. |

- `LoopSummary` shows the five loop stages as a compact navigation/status projection,
  not a decorative funnel. Each stage has a text state (`active`, `complete`, `idle`,
  `blocked`, `unavailable`) plus icon or marker. On mobile it collapses to the active
  stage plus an `All stages` disclosure.
- `WorkSummary` is the single UI view model across opportunities, tasks, drafts,
  approvals, deliveries and outcomes. A pure adapter maps existing records into it; no
  existing database status is renamed or overwritten. `WorkState` is a presentation
  mapping only.
- `ActionCard` renders one item and one primary action. The `hero` variant is used once
  on Brand Home; the `row` variant is used in queues. In a queue, clicking the title
  opens the Work page; selection is only rendered when bulk actions are actually
  supported (none in this phase).
- `ActionQueue` is the only list in Actions and can render as a responsive table/list.
  It uses URL-backed filters, has one group heading per state and delegates empty,
  error and loading states to `StatePanel`. It never renders a separate grid of cards
  beside a table for the same data.

### 6.6 WorkTimeline and ReviewDecisionPanel

```ts
export interface WorkEvent {
  id: string
  at: string
  stage: 'decide' | 'act' | 'deliver' | 'measure'
  kind: 'suggested' | 'draft_saved' | 'submitted' | 'changes_requested' |
        'approved' | 'delivered' | 'verification' | 'outcome_recorded' | 'note'
  title: string
  detail?: string
  actor?: { displayName: string; roleLabel?: string } | null
  href?: string
  tone?: 'neutral' | 'attention' | 'success'
}

export interface WorkTimelineProps {
  currentStage: LoopStage
  events: readonly WorkEvent[]
  state: ViewState
  emptyMessage?: string
}

export interface ReviewCapability {
  canDecide: boolean
  reason?: 'submitter' | 'no_grant' | 'not_latest' | 'already_decided' |
            'inactive' | 'unavailable'
  reasonLabel?: string
}

export interface ReviewDecisionPanelProps {
  workId: string
  version: { id: string; number: number; submittedByName?: string | null }
  evidence: readonly EvidenceSource[]
  capability: ReviewCapability
  decision?: { kind: 'approved' | 'changes_requested'; reason: string; decidedAt: string } | null
  onDecision(input: { kind: 'approved' | 'changes_requested'; reason: string }): Promise<void>
}
```

- `WorkTimeline` is the single audit narrative for suggested → drafted → submitted →
  decided → delivered → measured. Approvals, change sets, delivery attestations and
  outcomes map their existing immutable events into this list. Each event shows actor,
  timestamp, stage and a record link when authorised; raw database identifiers are not
  shown as primary labels.
- `ReviewDecisionPanel` shows one submitted version, its submitter and evidence, then
  the allowed decision controls. If `canDecide` is false, it explains the reason in
  plain language without implying the viewer can override it. The server call is
  pending-safe (single submit, explicit pending copy), preserves the required reason,
  surfaces conflicts/evidence-changed errors with a reload/retry action, and never
  optimistically marks approved. Mobile controls meet 44 px targets and keep the
  decision reason label programmatically associated.

### 6.7 Reports components

```ts
export type ReportType = 'scan' | 'monthly' | 'combined' | 'executive'

export interface ReportDraftInput {
  type: ReportType
  brandId: string
  period?: string
  scanId?: string
  title?: string
  sectionIds?: readonly string[]
}

export interface ReportSection {
  id: string
  kind: 'summary' | 'visibility' | 'competitors' | 'observations' | 'actions' |
        'delivery' | 'outcomes' | 'methodology' | 'custom'
  title: string
  /** Structured section data from an authorised loader; never raw HTML from a client. */
  data: unknown
  emptyState?: StatePanelProps
}

export interface ReportWizardProps {
  locale: Locale
  initialBrandId?: string
  initialScanId?: string
  initialPeriod?: string
  availableTypes: readonly ReportType[]
  onSubmit(input: ReportDraftInput): Promise<void>
}

export interface ReportDocumentProps {
  locale: Locale
  mode: 'preview' | 'edit' | 'public' | 'print'
  title: string
  brand: { name: string; domain?: string }
  periodLabel?: string
  state: 'draft' | 'ready' | 'published' | 'shared' | 'approved'
  sections: readonly ReportSection[]
  actions?: readonly ActionLink[]     // preview/print/share/export only; no edit in public mode
  watermark?: 'sample' | null
  returnHref?: string
}
```

- `ReportWizard` is a state machine with explicit step, back/cancel, validation and
  pending behaviour; each step has one primary action. It writes a draft only through
  the existing authorised report service and never hides errors behind a toast.
- `ReportDocument` is the single renderer for print preview, public share, sample,
  monthly, combined and executive reports. It owns page title, brand header, period,
  section headings, page breaks, print/PDF action, watermark and read-only mode. Public
  share routes must render no edit/private controls.

### 6.8 AssistantDock and AssistantView

```ts
export interface AssistantContext {
  brandId: string
  surface: 'home' | 'monitor' | 'actions' | 'reports' | 'work'
  workId?: string
  scanId?: string
  reportId?: string
  selectionSummary?: string
}

export interface AssistantViewProps {
  locale: Locale
  context: AssistantContext
  panel: 'chat' | 'history' | 'weekly' | 'documents' | 'tools' | 'connections'
  threadId?: string
  archived?: boolean
  onContextChange?(context: AssistantContext): void
  onCreateWork?(draft: { title: string; sourceThreadId: string }): void
}

export interface AssistantDockProps {
  locale: Locale
  context: AssistantContext
  threadId?: string
  mode: 'closed' | 'docked' | 'fullscreen'
  onModeChange(mode: 'closed' | 'docked' | 'fullscreen'): void
  onCreateWork?(draft: { title: string; sourceThreadId: string }): void
  onOpenConnections?(): void
}
```

- `AssistantDock` is an anchored, labelled complementary panel on desktop and a sheet on
  mobile; it traps focus only when modal, has an explicit close button and returns focus
  to its trigger. It shows current brand/context and never silently changes it.
- `AssistantView` renders `/assistant` and its panels (`history`, `weekly`, `documents`,
  `tools`) plus `/assistant/connections`. History selection updates `?thread=` through
  navigation/state without creating a second inner dashboard shell. Tool/draft output
  exposes explicit `Create draft`/`Open action` choices and never claims a side effect
  happened until the server confirms it.
- Existing feature flags (`conversation_studio`, live/MCP/streaming flags) continue to
  gate capability, while the navigation model presents one Assistant entry consistently.

### 6.9 Responsive data and action conventions

For every interactive element: minimum 44×44 px hit area, visible focus ring, no
keyboard trap except intentional modal/drawer, and accessible name including context.
On mobile tables become accessible stacked rows or a horizontally scrollable region
with a labelled scroll container; no page-level horizontal scroll at 320, 375 and
390 px. On 768, 1024 and 1440 px content uses the same reading order and one primary
action. `prefers-reduced-motion` removes transitions without hiding state changes.

Copy limits:

| Surface | English | `zh-HK` |
| --- | --- | --- |
| Page title | ≤ 8 words | ≤ 14 CJK characters |
| Page summary | 1 sentence, ≤ 20 words | 1 sentence, ≤ 36 characters |
| Action label | 2–4 words, verb-led | 2–8 CJK characters |
| Metric label | ≤ 4 words | ≤ 8 characters |
| Card rationale | 1 sentence, ≤ 24 words | 1 sentence, ≤ 42 characters |
| State explanation | 1 sentence + optional next step | 1 sentence + optional next step |

No visible customer label may expose raw API identifiers, internal lifecycle enum names,
unexpanded model IDs, or implementation terms such as `pulse_run`, `change_set`,
`asset_id`, `work_item`, `postgres`, `flag_off`, `provider_balance_low`. Those details
belong only in an `EvidenceDrawer` behind an explicitly opened technical detail, and
only when needed for support.

## 7. Visual and interaction system

### 7.1 Hierarchy and surface rules

- **One page title:** exactly one semantic `<h1>` per page; section headings `h2`, card
  titles `h3` and details `h4` without skipping levels.
- **One primary action per view:** primary styling is reserved for the next move.
  Destructive actions use a distinct destructive treatment and never share primary
  styling. Disabled actions always explain why through visible text or an associated
  description, not only a tooltip.
- **Section over card:** use page sections separated by spacing, dividers or a single
  container. Reserve bordered cards for discrete records (a Work item, a report, a
  brand row, a dialog) rather than wrapping every text block and button group.
- **Progressive disclosure:** the first screen answers the page question. Charts,
  filters, provenance, diagnostic counts and technical explanations are disclosed on
  demand through one `EvidenceDrawer` or a single closed disclosure, never duplicated in
  both a proof card and a help paragraph.
- **Stable state placement:** loading uses skeletons matching final row/card geometry;
  pending actions keep the button label with an accessible busy indicator; inline
  errors stay beside the field/action that caused them and also announce via `role=status`
  or `role=alert` when appropriate.
- **No dead ends:** every state links to a safe task or upgrade path when the user can
  act, or explains who/what is required when they cannot. All retry operations show
  whether a prior attempt wrote anything before the user retries.
- **No explanatory layout copy:** headings and controls explain themselves. Product
  promises, evidence limitations and destructive consequences are legitimate copy;
  “use this panel to…” labels are not.

### 7.2 Language and locale

- Use plain verbs and exact nouns: `Run scan`, `Create draft`, `Request changes`,
  `Approve`, `Record delivery`, `Open report`.
- Use "AI search" consistently in customer copy rather than alternating between AEO,
  GEO and SEO unless a specific technical term is required.
- Use `US$` for USD price display and state per-month cadence and whether a trial or
  first charge applies. Never use a bare `$`.
- Preserve the written Chinese register for `zh-HK`; test both locale catalogues for
  key parity, truncation and wrapping. Dates, months and times show context when they
  cross a timezone boundary; Hong Kong month records state the month rule.
- Use one term per concept in each language. Do not translate internal jargon into a
  second layer of labels; remove the jargon instead.

### 7.3 Accessibility baseline

Every component contract must pass:

- semantic landmarks, heading order, accessible names and descriptions for all inputs,
  status announcements for important async results, and keyboard-only operation;
- WCAG 2.2 AA colour contrast in light and dark themes; evidence, status and chart
  series never rely on colour alone;
- 200% text zoom and root-font reflow without clipped labels or horizontal page scroll
  from 320 px upward;
- focus visible, focus restoration after drawers/dialogs, Escape closes overlays, and
  no focusable hidden content from a closed mobile/desktop shell;
- axe checks on every new page blueprint in `en` and `zh-HK`, light and dark at 375 and
  1440 px, with an explicit mobile 320 px overflow check.

### 7.4 Product truth and safety

- Existing authorisation, tenancy and entitlement checks remain server-side. UI hiding
  is never treated as a security boundary.
- Existing evidence, approval, delivery and outcome records are displayed through
  read-only view models until an explicit user action calls the existing correct
  service. Assistant drafts do not bypass this rule.
- A created draft, sent report, approved work item or connected integration is shown as
  successful only after the server confirms it. Pending and retry copy distinguishes
  unknown outcome from failure.
- No raw answer text, email, token, secret, prompt content or provider credentials are
  placed in URLs, browser storage, logs or analytics events.

## 8. Phased delivery plan

Each phase ships behind `FEATURE_GUIDED_OPERATING_LOOP` (a server flag defaulting off)
unless the phase is explicitly a bug fix. The current shell/nav remains intact while the
flag is off. Within a phase, new components are built and tested before legacy branches
are removed. Every redirect is tested with its preserved query parameters.

### Phase 0 — Ratify contracts and routing model (1 short cycle)

**Goal:** make the target model executable without changing the visible product yet.

- Add `lib/operating-loop/contracts.ts`, pure view-model mappers and
  `lib/operating-nav.ts`.
- Build a route table covering every current `app/[lang]` page and admin/internal page;
  a test fails if a page route is missing a disposition or a new target route has no
  owner.
- Add the terminology and evidence-state translation keys to both catalogues.
- Record the rollback plan for each phase and baseline current journey metrics from
  existing telemetry/analytics without new tracking.

**Exit:** route-coverage test green; English/`zh-HK` key parity green; existing unit,
type, lint and build gates green with the flag off.

### Phase 1 — Shell, navigation, Account and Brand profile

**Goal:** customers meet one predictable shell and one Account model.

- Implement `AppShell`, `OperatingNav`, `BrandContextBar`, `PageHeader`, `SectionTabs`,
  `StatePanel`, `EvidenceBadge`, shared action helpers and `ReasonText`.
- Migrate every dashboard route to one shell; keep legacy route wrappers during the
  rollout.
- Add `/dashboard/account`, `/account/team`, `/account/billing`,
  `/account/integrations`; redirect `/dashboard/settings`, `/dashboard/billing` and the
  brand settings pages to Account or Brand profile.
- Add `/dashboard/{clientId}/profile?view=identity|facts|pages`, preserving domain
  verification, source approval and ownership behaviour.
- Remove duplicate breadcrumbs, truncation and two-storey mobile headers; update the
  command palette and breadcrumbs to consume `operating-nav`.

**Exit:** one shell renders all dashboard routes including Account and Assistant;
desktop/sidebar/mobile drawer show exactly five destinations; every old account/settings
URL resolves to the canonical target with context; axe and overflow checks pass for both
locales/themes.

### Phase 2 — Core loop: Home, Monitor, Actions and Work

**Goal:** prove the loop on the highest-value product surface before touching reports
or marketing.

- Implement `LoopSummary`, `ActionCard`, `ActionQueue`, `MetricStrip`, `WorkTimeline`,
  `EvidenceDrawer`, `ReviewDecisionPanel` and `ActionLink` states.
- Redesign Account Home/portfolio and Brand Home around the one-next-move blueprint.
- Create canonical Monitor routes and move observation, competitor, question and
  citation views beneath them; fold visibility/outcome views into Actions results.
- Create canonical Actions routes: queue, scan, scan result and Work detail; fold
  opportunities, tasks, work-item versions, approvals, delivery and outcomes into the
  one Work record and timeline.
- Replace legacy `?step=` and old module routes with redirect adapters and update all
  internal links, notification links and return paths.
- Update existing approval and claim E2E suites to assert the new canonical URLs while
  retaining every server-authority and separation-of-duties check.

**Exit:** an owner can move from Home next move → evidence → draft → reviewer decision →
delivery → measured outcome using only the five destinations; a reviewer can decide on
mobile; evidence states are distinct; all legacy deep links redirect with preserved
scan/report/thread context; no duplicate tab layer remains on migrated pages.

### Phase 3 — Acquisition, Reports and Assistant

**Goal:** complete the total journey and remove the remaining parallel shells.

- Refactor public scan, result, pricing, sample report and onboarding around the loop;
  make the paid/free distinction and USD billing explicit; preserve the scan through
  sign-in, claim and onboarding.
- Create the account Reports library and wizard; implement one `ReportDocument` renderer
  for scan, monthly, combined, executive, shared and public reports. Move
  `/reports`, `/month`, `/month/report`, `/this-month`, combined and executive URLs to
  the target routes with context preservation.
- Replace all Studio routes and the Studio shell with `AssistantDock` and `/assistant`
  panels/connections. Keep assistant side effects explicit and reviewable.
- Move `/pulse/{clientId}` and remaining legacy aliases; update marketing links to the
  canonical loop explanation.

**Exit:** scan → result → claim → onboarding → Brand Home passes in both locales on
desktop and mobile; reports create/preview/print/share across all report types using
one renderer; Assistant opens contextually on brand surfaces and never appears as a
parallel primary destination; public URLs and metadata remain valid; redirects preserve
meaningful query context.

### Phase 4 — Converge, remove legacy and harden

**Goal:** pay down the transitional surface so the old problems cannot return.

- Remove `DashboardChrome` legacy variants, `StudioShell`, old navigation constants and
  obsolete page components/flags (`sme_copilot_ui`, `STUDIO_DEFAULT_HOME`,
  `MONITOR_VISIBLE` and superseded UI branches) after usage/rollback window.
- Keep canonical redirects for old bookmarks and shared links; remove only truly
  unreachable internal/QA routes after confirming replacement coverage.
- Migrate admin and operator pages onto shared table, status, drawer and review
  primitives without adding them to customer navigation.
- Run full unit, integration, E2E, accessibility, bilingual copy, visual regression,
  build, Lighthouse and production release checks; publish the final route map and
  ownership notes to `docs/ux/`.

**Exit:** one navigation model, one authenticated shell, one evidence vocabulary, one
Work model and one Report renderer in production; legacy UI flags removed; no duplicate
primary controls or nested report/chat shells remain in the route inventory; full release
receipt verified.

### 8.1 Rollback and compatibility

- Each phase lands behind the new flag while old routes remain reachable until the new
  routes pass browser and accessibility gates.
- Redirect adapters are pure server routes and can be reverted independently of data.
  They do not alter stored records, IDs, approvals or report versions.
- If a new surface fails, switch its flag off to restore the prior shell/nav while
  leaving data and canonical records untouched. The redirect layer remains disabled with
  the flag until the surface is validated.
- Retiring old components happens only after one stable release with redirects and
  telemetry confirming no active links remain.

## 9. Measurement and acceptance

### 9.1 Outcome measures

Measure the loop, not clicks on the redesign:

| Stage | Metric | Definition |
| --- | --- | --- |
| Discover | Scan completion rate and result-to-save rate | Completed scans divided by started scans; saved/claimed results divided by completed scans. |
| Setup | Onboarding completion and time to first brand Home | Completed onboardings; elapsed time from verified scan/result or signup to Brand Home with context intact. |
| Navigate | Time to first meaningful action and route backtracking | Time from Brand Home to first action started; count of cross-module backtracks before completion. |
| Monitor | Evidence comprehension | Users can identify the evidence state/as-of source; measured zero, not meas-ured and unavailable are not confused in task tests/telemetry outcomes. |
| Act | Work progression | Suggested work reaching draft, submitted, decided, delivered and outcome stages; stale/abandoned work by state. |
| Review | Decision completion on mobile | Reviewer decisions completed vs started on 375 px/mobile without backtracking to separate history pages. |
| Reports | Report create → share/export completion | Completed report artifacts/shared links per active report creator; wizard abandonment by step. |
| Trust | Dead-end exits and error recovery | Sessions ending from empty/error/locked states without an action or retry; successful retry rate where measurable. |

All new events must be allow-listed identifiers/counts, must not include prompts, raw
answers, emails, URLs, secrets or report contents, and must reuse the existing privacy
review path. Do not add a new analytics vendor for this redesign.

### 9.2 Deliverable acceptance matrix

| Area | Required evidence per phase |
| --- | --- |
| Routes | A route inventory test maps every `page.tsx` in `app/[lang]` and `app/admin` to its disposition/target; redirect tests assert status code, hash/query preservation and no cross-account/brand leakage. |
| Visual hierarchy | One `h1`, one primary action per view, no duplicate same action in a viewport, screenshot review at 320/375/768/1024/1440 and 200% text. |
| Evidence | Unit/render tests for all four evidence states; measured `0`, not measured, partial and unavailable have distinct labels and no misleading formatting. |
| Work/approval | Browser E2E for owner, submitter and reviewer; self-approval remains denied; decision reasons/conflicts/retries are preserved; timeline events match server records. |
| Assistant | Dock open/close/focus return, brand context persists, Create draft routes to a reviewable Work record, no auto-publish or cross-brand switch; full-screen Assistant uses one AppShell. |
| Reports | Each report type renders through `ReportDocument` in preview/public/print modes; print layout and public no-edit guarantees pass both locales. |
| Accessibility/i18n | Axe zero critical/serious violations on migrated surfaces; keyboard/focus checks; bilingual message parity and text audit clean in `en` and `zh-HK`; no raw internal enum/jargon in visible customer copy. |
| Release | Existing `npm run test:unit`/integration/browser gates, lint, typecheck, build and release receipt all green with the new flag enabled in preview before production approval. |

## 10. Implementation notes and open choices

- The current `lib/dashboard-nav.ts`, `components/dashboard/shell/DashboardChrome.tsx`,
  `components/dashboard/StudioShell.tsx`, `components/ui/page-header.tsx`,
  `components/ui/empty-state.tsx`, `components/ui/stat-card.tsx` and
  `components/ui/data-table.tsx` are the primary extension/replacement seams.
- No new database migration is required by this specification. Pure view-model
  adapters derive `WorkSummary`, `EvidenceSummary`, `LoopSummary` and `ReportDocument`
  data from existing authorised loaders. Any backend gap discovered during a slice is
  raised separately rather than hidden with UI copy.
- Existing plan/rollout flags that gate capability remain until their capability is
  fully released; this spec retires only the forked *shell/navigation* branches.
- Report sharing/auth links generated before the migration must continue to resolve
  through the canonical public report routes; redirects do not weaken signed-link
  access, review tokens or expiring rows.
- Final copy and terminology changes happen in both `messages/en.json` and
  `messages/zh-HK.json` in the same change that introduces the component contract.
