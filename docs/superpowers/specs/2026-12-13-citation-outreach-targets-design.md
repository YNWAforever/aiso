# Citation outreach, piece 1: outreach targets — design

Status: approved · 2026-12-13

## Intent

AI assistants recommend brands largely from third-party pages they already trust
and cite: "best X for Y" lists, "X alternatives" posts, reviews and comparison
guides. Getting a brand named on those pages is faster than publishing more of
its own content and hoping to be picked up.

AISO already records which links each AI answer cites (Pulse, `provider_citations`)
and shows them on the Citations page. It stops there. The owner wants AISO to run
the whole citation-outreach process for a brand:

1. find the pages that matter (**this piece**),
2. draft a pitch to the person who owns each page,
3. send it and follow up (AISO sends, from an address on the brand's domain),
4. show whether a placement moved the brand from unmentioned to mentioned.

Pieces 2–4 get their own designs. This piece must stand alone: a brand should get
a useful, ranked target list even before any email exists.

## What the owner decided

- AISO itself sends the outreach (piece 3), from an AISO-managed address on the
  brand's domain via Resend (option B). Not in this piece, but this piece's data
  must serve it.
- The four pieces are built in order: targets → pitch drafts → sending and
  follow-ups → did it work.
- Buying questions get **their own allowance**, separate from the brand's 10
  monitoring questions, and run **only on platforms that search the web**.
- The playback below (drafting, page judging, the tab) was accepted as proposed.
- Pro and Enterprise only.
- Page checks respect each site's robots.txt.
- Approach A: build it into Pulse (see Approaches).

## Goals

- A brand can hold up to 10 active **buying questions** in three shapes:
  "Best [category] for [use case]", "[Competitor] alternatives",
  "[Brand] vs [competitor]". AISO drafts them; a member edits and switches them on.
- Each week Pulse asks those questions on the platforms that search, and saves
  their cited links, as it already does for monitoring questions.
- After each run AISO opens each newly cited page, judges it, and records its type,
  which of the brand's competitors it names, and whether it names the brand.
- An **Outreach targets** tab on the Citations page ranks third-party pages by how
  many of the brand's buying questions cite them over the last 8 weeks. Pages that
  name a competitor and not the brand lead; pages already naming the brand sink to
  the bottom.

## Non-goals (this piece)

- Finding authors or contacts, drafting or sending email, follow-ups, marking a page
  as "brand added", before/after tracking — pieces 2–4.
- Changing how monitoring questions run or how any existing brand number is computed.
- Judging pages cited by monitoring questions. Only buying-question citations feed
  the target list.
- Free and Basic plans.

## Anti-goals (a failure even if it works)

- **Any change to the brand's existing numbers** — weekly mention rate, share of
  voice, Overview, portfolio, monthly snapshots, alerts — because buying-question
  answers leaked into them.
- An answer that did not search the web presented as if it did, or counted toward
  the ranking. An unsearched answer cites nothing real.
- A page judged "names the brand: no" when it could not actually be read (blocked,
  login wall, timeout). Unreadable is its own state, never a negative.
- Unbounded spend: page checks or searched answers with no per-brand weekly ceiling.
- A cited link fetched without the SSRF-safe fetcher.

## Constraints

- Next.js 16, Neon via `db()`, tagged-template SQL, every query filtered by
  `account_id` (no RLS backstop). Migrations are applied by hand and must be
  recorded **before** code that reads them merges (schema gate).
- The next migration number is `121`.
- `pulse_metrics` has no unique key. Any writer deletes before it writes (see
  CLAUDE.md). Outreach answers go through the existing run ledger, which already
  does this.
- Cited links today are "displayed, never fetched" (`lib/pulse/provider-citations.ts`).
  This piece deliberately changes that, and only through `fetchPublicUrl`
  (`lib/security/public-url.ts`). Update that comment.
- Plan gating through `resolveCommercialEntitlement`, never `getPlanFeatures`.
- All strings in `messages/en.json` and `messages/zh-HK.json`.

## Approaches considered

- **A. Build it into Pulse (chosen).** Buying questions are prompt-bank rows with
  their own purpose and cap. Pulse runs them in a separate run purpose on searching
  platforms only, and a post-run step judges newly cited pages. Reuses Pulse's
  scheduling, leases, retries, cost caps and weekly history, which piece 4 needs.
  Risk: Pulse's run gets more complex, and the weekly brand numbers come from it,
  so isolation must be exact.
- **B. Separate outreach pipeline.** Own question table, job and citation store.
  Nothing can disturb existing numbers. But it rebuilds retries, cost caps and
  repair that took months in Pulse, and piece 4 would read two places.
- **C. On demand.** Ask the buying questions live when someone opens the tab.
  No cost for unused brands, but slow, bursty against the weekly allowance, and
  no week-over-week history, which piece 4 needs.

The owner chose A, because piece 4 depends on weekly history that Pulse already keeps.

## Design

### 1. Buying questions in the prompt bank

- Migration `121`: add `prompt_bank.purpose text not null default 'monitor'
  check (purpose in ('monitor','outreach'))`. Existing rows stay `monitor`.
  (`category` stays one of the four `PROMPT_CATEGORIES`; `source` stays
  `profile|demand`. Purpose is a separate axis: what the question is *for*.)
- Add an `outreach_shape text null check (outreach_shape in
  ('best_for','alternatives','versus'))`, required when `purpose = 'outreach'`, and
  null otherwise (both-or-neither CHECK).
- Caps:
  - `PULSE_ACTIVE_QUESTIONS_PER_BRAND` (10) counts only `purpose = 'monitor'`.
  - New `OUTREACH_ACTIVE_QUESTIONS_PER_BRAND = 10` counts only `purpose = 'outreach'`.
  - `MAX_PROMPTS` (50) counts both. Pulse's canonical manifest selects at most 50
    *monitor* rows, so this limit's meaning is unchanged for it.
  - Every place the active cap is enforced must count by purpose: single add,
    toggle, bulk preview and apply, onboarding seed, demand drafter
    (`app/api/dashboard/clients/[clientId]/prompts/route.ts`, `[promptId]/route.ts`,
    `lib/prompts/bulk.ts`, `lib/prompts/bulk-store.ts`, `lib/onboarding/store.ts`,
    `lib/prompts/demand.ts`). Onboarding and demand only ever write `monitor`.
- Drafting: a new route beside `pulse/suggest-questions` that drafts buying
  questions with a strict JSON schema (`shape`, `question`, `competitor?`). Its input
  is the brand's category or industry, its active competitors (`competitors` table),
  its market and language, and the existing buying questions as a do-not-repeat list.
  It returns drafts and writes nothing. A member saves the ones they keep through the
  existing add route with `purpose: 'outreach'`. Gated on the new plan feature
  (section 6) and `edit_prompts`.
- UI: the question-bank editor shows buying questions in their own section, with
  their own "x of 10 active" count and a "Draft buying questions" action.

### 2. A separate run purpose

- Migration `121`: widen `pulse_runs.purpose` to
  `('canonical','retest','outreach')`, with a unique index
  `(client_id, scan_week) where purpose = 'outreach'`, mirroring
  `pulse_run_canonical_week`.
- The canonical manifest (`lib/pulse/runs/store.ts` `createOrResumeRun`) adds
  `and purpose = 'monitor'` to its prompt select. `lib/pulse/schedule.ts`'s active
  prompt count does the same.
- An outreach run is created once per scan week for each entitled brand with at
  least one active outreach question, whether or not it has any active monitoring
  questions. The scheduler (`selectPendingClients`, `lib/pulse/schedule.ts`) picks a
  brand with either kind; the canonical run is still created only when monitor
  questions exist. *(Builder-check call.)*
- Platforms: the approved weekly budget (`PULSE_PLATFORM_BUDGET`,
  `lib/pulse/platforms.ts`), intersected with the plan's `platform_access`:
  - `perplexity-s` and `google-aio` search natively (`NATIVE_SEARCH`), so they
    are always in the manifest;
  - `gemini`, `gpt4o` and `claude` are only in the manifest when web search is
    requested (`grounding = 'web'`).
  - No platform outside the budget is added; Sonar Pro is not.
  - The manifest is 10 questions × 5 platforms = at most 50 answers per brand per
    week, 30 of them web-searched.
- No unsearched outreach answer, ever. An outreach item on `gemini`, `gpt4o` or
  `claude` is always collected with web search requested. Its allowance is decided
  per item from the outreach allowance (below), not from the monitoring
  `webSearchAllowance`. If the allowance is exhausted when the item is collected
  (only retries can do that, since the manifest fits the ceiling exactly), the
  item is failed with a closed reason `search_allowance_exhausted`. It is never
  answered without search, and it is not retried that week. This needs a
  purpose-aware branch where `collectWith(webSearchAllowed)` is decided
  (`lib/pulse/runs/service.ts`). *(Builder-check call.)*
- Search allowance:
  - Outreach has its own per-brand weekly ceiling,
    `OUTREACH_GROUNDED_ANSWERS_PER_BRAND_PER_WEEK = 30`. Each requested web search
    first claims a slot in `outreach_search_slots` (one conditional upsert per
    brand-week, like the page-check slots), immediately before the provider call,
    so overlapping consumers cannot pass it. Native platforms never claim; a failed
    search keeps its slot. It fails closed if the claim can't be made.
  - The existing account-wide `webSearchAllowance` query must **exclude**
    outreach-purpose attempts, so outreach can never crowd out monitoring's searches.
    A test pins this.
  - Outreach does not depend on `FEATURE_PULSE_GROUNDING`. Its own flag
    `FEATURE_CITATION_OUTREACH` is the spend switch, bounded by the 30-answer
    ceiling. Turning monitoring search off does not turn outreach into an
    unsearched run. *(Builder-check call.)*
- What counts toward the ranking: only cited URLs. An answer with no citations
  contributes nothing, whatever its `search_evidence.execution`. A cited URL is
  the evidence that a search ran, so no separate `confirmed` filter is needed.
  *(Builder-check call.)*
- Answers, attempts, citations and classification flow through the existing ledger
  unchanged (`processLeasedItem`, `commitAttempt`), so delete-before-write,
  retries and repair apply as they do today.
- Isolation of brand numbers: every existing reader already filters
  `purpose = 'canonical'`, except the ones below. The builder must verify each one
  and add the filter (or an equivalent join) where it is missing. A test must fail
  if an outreach run's rows change any of these:
  - `lib/pulse/summary.ts` (`computeWeeklySummary`),
  - `lib/pulse/share-of-voice.ts`,
  - `lib/pulse/runs/read-coverage.ts` and `readRunCoverage` in `store.ts`,
  - `lib/workspace/load-owned-pulse.ts`, `load-owned-workspace.ts`,
    `load-owned-portfolio.ts`,
  - `lib/opportunities/store.ts`,
  - `app/[lang]/dashboard/[clientId]/page.tsx` (reads `pulse_metrics` with **no**
    purpose filter today),
  - the brand-month snapshot and alert evaluation readers,
  - run reservation and quota counts (`store.ts` reservation, `user-dispatch.ts`).
    These should count outreach separately rather than share the monitoring quota.
  - The Citations report (`lib/citations/report.ts`) keeps reading canonical runs
    only. The target list (section 4) reads outreach runs.
- Summaries: an outreach run that completes writes **no** `pulse_weekly_summary`
  row. The completion hook (`worker.ts`) branches on purpose. Instead it enqueues
  the page check (section 3).

### 3. Judging cited pages

- Migration `121`: new table `outreach_page_checks`:
  - `id`, `account_id`, `client_id` (composite FK to `clients(id, account_id)`),
  - `url` (normalised the same way the Citations report normalises, `lib/citations/normalize.ts`), `domain`,
  - `checked_at`, `outcome` (`read|disallowed|blocked|login|not_html|too_large|timeout|error`),
  - `page_type` (`listicle|review|comparison|guide|news|homepage|directory|owned|competitor|other`, null unless `outcome = 'read'`),
  - `competitors_named text[]` (canonical competitor names from the `competitors` table),
  - `brand_named boolean` (null unless read), `title`, `excerpt` (≤ 500 chars, the part that names a competitor, for the tab's detail),
  - `model`, `cost_usd`, `prompt_version`.
  - Unique `(client_id, url)`, upserted on recheck. Per brand, because "names the
    brand" and "names its competitors" depend on the brand.
  - The tenancy posture is that of new tables since `036`: grants for `aeo_app`, no
    policies, every query filtered by `account_id`.
- When it runs: when an outreach run completes, an `after()` step takes that run's
  cited URLs and checks every URL the brand has no check for, or whose check is
  older than 30 days. A sweep in the existing daily Pulse cron (`17 4 * * *`, beside
  repair mode) catches runs whose `after()` didn't finish. No new Cloudflare trigger.
- What is skipped without fetching (recorded with the right `page_type` and no
  model call):
  - the brand's own domains (`owned`) and its competitors' domains (`competitor`),
    using `classifyDomain`;
  - a bare homepage (path `/` or empty).
- robots.txt is respected (**owner decision**):
  - Before fetching any page on a host, AISO reads that host's `/robots.txt`
    through `fetchPublicUrl`, cached per host for 24 hours.
  - It obeys the rules for its own user-agent token (e.g. `AISO-Outreach`), or `*`
    when there are none for that token.
  - A disallowed page is recorded as `disallowed` with no page fetch and no model
    call, and shown in the tab as "Site doesn't allow automated reading".
  - A missing robots.txt (404) means allowed. A robots.txt that can't be read
    (timeout, 5xx) means **not** checked this time: the page is retried on the next
    pass rather than treated as allowed.
  - The robots.txt fetch counts against no model ceiling, but only one is made per
    host per pass.
- What is fetched:
  - Fetching uses `fetchPublicUrl` only, as `GET` with an honest AISO user agent.
    The size and time limits are the fetcher's defaults or tighter, and the fetcher
    handles redirects.
  - A non-HTML response is recorded as `not_html`. A 401, 403 or login page is
    recorded as `login` or `blocked`, never as "brand not named".
  - Readable text comes from `visibleText` (`lib/checks/visibleText.ts`), capped at
    ~12,000 characters. The cap keeps the `<title>` and the start of the main
    content.
- Judging is one OpenRouter call per page with a strict JSON schema
  (`callOpenRouterWithEvidence`, a new `CallLabel`, a small model such as
  gpt-4o-mini). Inputs:
  - the page text,
  - the brand's name and aliases,
  - the competitor names and aliases.

  It returns `page_type`, the competitors named (constrained to the given list),
  `brand_named`, and a short excerpt.
- The name check must not rest on the model alone. A deterministic
  case-insensitive alias match over the page text runs first. The model may add a
  name the match missed only if it quotes the text that names it, and it may not
  remove a name the match found.
- Ceilings:
  - at most 60 page checks per brand per week (`OUTREACH_PAGE_CHECKS_PER_BRAND_PER_WEEK`);
  - pages are checked in order of how many outreach answers cite them, so the
    ceiling drops the least-cited pages first.
  - The weekly count is read from `outreach_page_checks.checked_at`, and the check
    fails closed if it can't be read.
- Page text is not stored, only the excerpt and the verdict.

### 4. The Outreach targets tab

- Route: `GET /api/dashboard/clients/[clientId]/citations/outreach-targets`.
  - Gate order: auth → entitlement (plan feature + flag) → ownership.
  - A failed ownership lookup is 503, not 404.
- Data: over the last 8 scan weeks of outreach runs for the brand, take each cited
  URL and its distinct outreach questions, joined to `outreach_page_checks`. Return
  per page:
  - URL, domain, title, `page_type`,
  - questions citing it, as "x of N active buying questions", with their texts,
  - platforms citing it,
  - competitors named, brand named, excerpt, check outcome and date.
- Ranking:
  - Status order:
    1. third-party pages that are read, name at least one competitor and don't name
       the brand;
    2. read pages that name neither;
    3. pages not yet checked or unreadable, shown honestly as "not checked" or
       "couldn't read";
    4. pages that name the brand.
    - `disallowed` pages are listed under group 3, labelled "Site doesn't allow automated reading", so a brand can still pitch them without AISO having read them.
  - Owned, competitor and homepage rows are excluded.
  - Within each group, pages are ranked by distinct questions citing them, then by
    platforms.
- UI: a tab on the existing Citations page (`CitationExplorer`, which has no tabs
  today), hidden for brands without the plan feature, which see an upgrade note
  instead. Empty states:
  - no buying questions yet, with a link to draft them;
  - questions on but no outreach run completed yet;
  - runs complete but nothing cited.
- Text sketch:

  ```
  Outreach targets · last 8 weeks · 10 buying questions
  Page                                   Cited by   Names           Brand
  "Best CRMs for HK agencies" — blog.x   7 of 10    CompA, CompB    missing
  "CompA alternatives 2026" — site.y     4 of 10    CompA           missing
  "Agency tools reviewed" — mag.z        3 of 10    —               not checked
  "Top HK agency tools" — mag.w          3 of 10    CompB, You      listed
  ```

### 5. Language and markets

Buying questions carry `language` and `market` like other questions. Drafts follow
the brand's language. Judging works on page text in any language, and the alias
match is case-insensitive and Unicode-normalised (NFKC).

### 6. Plan and rollout

- New `PlanFeatures.citation_outreach`: true for Pro, Enterprise and Partner, false
  for Free and Basic (`lib/plans/catalog.ts`). It is checked with
  `resolveCommercialEntitlement` on drafting, on saving or activating an outreach
  question, on creating outreach runs, on page checks and on the targets route.
- Feature flag `FEATURE_CITATION_OUTREACH=1`, off by default. While off, no outreach
  run is created and the tab and drafting are hidden.
- Downgrade: outreach questions stay saved but are not run. Existing checks remain
  readable only if the plan allows the tab.

## Testing expectations

- Unit:
  - caps by purpose at every enforcement site;
  - manifest selection (canonical excludes outreach; outreach is searching
    platforms only and never unsearched);
  - the outreach search allowance fails closed;
  - page-check skip rules and outcome mapping (never `brand_named=false` when
    unread);
  - robots.txt: disallow, allow, the `*` fallback, a missing file (allowed) and
    an unreadable file (deferred, not allowed);
  - the alias match and that the model can't remove a found name;
  - ranking order;
  - route gate order and tenancy.
- Isolation test: seed one canonical and one outreach run for the same brand and
  week, and assert every reader listed in section 2 returns the same numbers as with
  the canonical run alone.
- Integration: migration `121` applies on a fresh branch. The tenancy inventory test
  is updated for the new table and queries.
- E2E: the targets tab with fixtures (ranked rows, the three empty states, and the
  upgrade note on Basic) in en and zh-HK, desktop and mobile.

## Left to the builder

- Exact module layout (e.g. `lib/outreach/*`), names of constants and labels.
- The model choice for drafting and judging, within the ceilings.
- Whether the outreach run is created inside `initializeWeekly` or a sibling, as
  long as it is once per brand per scan week and idempotent.
- How the tab paginates (the Citations page already has a `CitationPage` shape).

## Open for later pieces

- Piece 2 reads `outreach_page_checks` (type, competitors named, excerpt) to draft
  pitches. Contact discovery limited to addresses published on the page or the
  site's contact page.
- Piece 3: sending-domain setup, Resend send and inbound, opt-outs, a member
  approves each send.
- Piece 4: "brand added" marking, plus re-checking a page's `brand_named` after a
  placement, using the same check.
