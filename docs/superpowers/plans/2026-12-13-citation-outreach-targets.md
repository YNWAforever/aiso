# Citation Outreach Targets Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let Pro and Enterprise brands keep up to 10 buying questions that Pulse asks weekly on searching platforms, judge every newly cited page (robots.txt respected), and rank those pages on an "Outreach targets" tab.

**Architecture:**
- Buying questions are `prompt_bank` rows with `purpose = 'outreach'`. They run in a separate `pulse_runs.purpose = 'outreach'` run, so every brand number, which reads canonical runs only, is untouched.
- Outreach items are collected through a purpose-aware collector with its own per-brand search allowance.
- When an outreach run completes, an `after()` step checks newly cited pages: robots.txt → `fetchPublicUrl` → `visibleText` → alias match + one strict-JSON model call. Results go to `outreach_page_checks`, which the targets route ranks.

**Tech Stack:** Next.js 16 App Router, Neon (`db()` tagged templates), next-intl, Vitest, Playwright, OpenRouter (`callOpenRouterWithEvidence`).

**Spec:** `docs/superpowers/specs/2026-12-13-citation-outreach-targets-design.md`

## Global Constraints

- Migration number `121`, file `supabase/migrations/121_citation_outreach.sql`. It must be applied and `--verify`'d as `recorded` before the PR that reads it merges.
- Every query filters by `account_id`. No `returning *` on a joined statement.
- Route gate order: auth → entitlement (`resolveCommercialEntitlement(profile.accounts).features.citation_outreach` + flag) → ownership. Ownership miss is 404, failed lookup is 503.
- Feature flag `FEATURE_CITATION_OUTREACH=1` (`isFeatureEnabled('citation_outreach')`), off by default. Outreach does **not** depend on `pulse_grounding`.
- Constants:
  - `OUTREACH_ACTIVE_QUESTIONS_PER_BRAND = 10`
  - `OUTREACH_GROUNDED_ANSWERS_PER_BRAND_PER_WEEK = 30`
  - `OUTREACH_PAGE_CHECKS_PER_BRAND_PER_WEEK = 60`
  - `OUTREACH_PAGE_RECHECK_DAYS = 30`
  - `OUTREACH_PAGE_TEXT_LIMIT = 12_000`
  - `OUTREACH_EXCERPT_LIMIT = 500`
  - `ROBOTS_CACHE_HOURS = 24`
  - user-agent token `AISO-Outreach`
- Vocabularies (DB CHECK = TS const, identical spelling):
  - purpose `monitor|outreach`
  - shape `best_for|alternatives|versus`
  - outcome `read|disallowed|blocked|login|not_html|too_large|timeout|error`
  - page_type `listicle|review|comparison|guide|news|homepage|directory|owned|competitor|other`
- `PULSE_ACTIVE_QUESTIONS_PER_BRAND` (10) counts `monitor` only, and `MAX_PROMPTS` (50) counts both.
- Outreach platforms come only from `PULSE_PLATFORM_BUDGET` ∩ plan access. `perplexity-s` and `google-aio` are native search. `gemini`, `gpt4o` and `claude` always run with `webSearch: true`. Never unsearched.
- Every user-facing string in both `messages/en.json` and `messages/zh-HK.json`.
- Commits: lowercase imperative with scope, ending `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **The brand's existing numbers must not move when an outreach run exists for the same week.** Mention rate, share of voice, Overview, portfolio, monthly snapshot, alerts and the Citations report should all read as if it isn't there. (Task 5 isolation test.)
2. **A page that couldn't be read must never say "brand not named".** Timeouts, 403s, login walls, non-HTML, robots.txt-disallowed and unreadable robots.txt (deferred) should all show as unread. (Task 7 and Task 8 tests.)
3. **Brand names in another script or form must still be found.** Chinese brand names, full-width characters, mixed case, and an alias inside punctuation like "（Brand）" should match. A substring inside a longer Latin word, like "Ace" in "Facebook", should not. (Task 8 test.)
4. **A brand that downgrades, or whose flag is off, must stop all outreach spend.** No outreach run, no page checks, and drafting and the tab hidden, while saved questions are kept. (Task 4 and Task 10 tests.)
5. **Retries must never push past the search ceiling or answer unsearched.** A 31st web-searched outreach attempt in a week should be blocked with `SEARCH_ALLOWANCE_EXHAUSTED`. (Task 4 test.)

---

### Task 1: Schema, plan feature, flag and constants

**Files:**
- Create: `supabase/migrations/121_citation_outreach.sql`
- Create: `lib/outreach/vocabulary.ts`
- Modify: `lib/pulse/limits.ts`, `lib/plans/catalog.ts`, `lib/flags.ts`, `.env.example`, `lib/pulse/provider-citations.ts` (comment), `CLAUDE.md` (a `121` line in the migration list)
- Test: `__tests__/migrations/citation-outreach-migration.test.ts`, `__tests__/integration/migrate.test.ts` (fresh-branch apply), `__tests__/lib/plan-catalog.test.ts` (or the existing catalog test)

**Interfaces:**
- Produces: `OUTREACH_*` constants, as listed in Global Constraints, from `lib/pulse/limits.ts`.
- Produces: from `lib/outreach/vocabulary.ts`:
  - `PROMPT_PURPOSES = ['monitor','outreach'] as const` and type `PromptPurpose`
  - `OUTREACH_SHAPES` and type `OutreachShape`
  - `PAGE_CHECK_OUTCOMES` and type `PageCheckOutcome`
  - `PAGE_TYPES` and type `PageType`
- Produces: `PlanFeatures.citation_outreach: boolean` and `FeatureFlag` member `'citation_outreach'`.

- [ ] **Step 1: Write the failing migration test.** It reads the SQL file and asserts that it:
  - adds `prompt_bank.purpose text not null default 'monitor'` with `check (purpose in ('monitor','outreach'))`;
  - adds `prompt_bank.outreach_shape` with a both-or-neither CHECK (`(purpose='outreach') = (outreach_shape is not null)`);
  - widens `pulse_runs` purpose to `('canonical','retest','outreach')`, drops the old constraint by name and adds the new one;
  - creates a unique index `pulse_run_outreach_week on pulse_runs(client_id,scan_week) where purpose='outreach'`;
  - creates `outreach_page_checks` with every spec column, a composite FK `(client_id, account_id) → clients(id, account_id)`, `unique(client_id,url)`, both CHECK vocabularies matching `lib/outreach/vocabulary.ts` exactly, `excerpt` length ≤ 500, `page_type`/`brand_named` null unless `outcome='read'`, and an index on `(client_id, checked_at)`;
  - grants `aeo_app` select/insert/update (no delete) and creates no policy.

  For the vocabulary assertions, import the TS consts and compare them to the parsed CHECK lists.
- [ ] **Step 2: Run** `npx vitest run __tests__/migrations/citation-outreach-migration.test.ts`. Expected: FAIL (file missing).
- [ ] **Step 3: Write the migration and `lib/outreach/vocabulary.ts`.** Find the existing `pulse_runs` purpose constraint name with `grep -n purpose supabase/migrations/065*.sql`. Its CHECK is inline, so name the drop via `pg_constraint` lookup in a `do $$` block, as earlier migrations do. Add the constants to `limits.ts`, and `citation_outreach` to `PlanFeatures` and every plan: false for free and basic, true for pro, enterprise and partner. Add the flag to `FeatureFlag`, and `FEATURE_CITATION_OUTREACH=` with a one-line explanation to `.env.example`. Change the `provider-citations.ts` doc comment to say cited links are displayed and, for outreach targets only, fetched through `fetchPublicUrl` after robots.txt.
- [ ] **Step 4: Extend the catalog test** so `citation_outreach` is false/false/true/true/true. Run `npx vitest run __tests__/migrations/citation-outreach-migration.test.ts __tests__/lib` → PASS. Run `npm run test:integration -- migrate` (needs neonctl) → PASS, with `outreach_page_checks` absent from the RLS-enabled set (it has no RLS, like other post-036 tables).
- [ ] **Step 5: Update the `__tests__/security/tenancy-inventory.test.ts` expectations** if it enumerates tables. Run it → PASS.
- [ ] **Step 6: Commit** `feat(outreach): add buying-question purpose, outreach runs and page checks schema`.

### Task 2: Question caps by purpose, and saving buying questions

**Files:**
- Modify:
  - `app/api/dashboard/clients/[clientId]/prompts/route.ts` (POST accepts `purpose`, `outreachShape`)
  - `app/api/dashboard/clients/[clientId]/prompts/[promptId]/route.ts` (toggle)
  - `lib/prompts/bulk.ts`, `lib/prompts/bulk-store.ts`
  - `lib/onboarding/store.ts`, `lib/prompts/demand.ts`, `app/api/dashboard/clients/[clientId]/prompts/demand/route.ts`
- Create: `lib/outreach/caps.ts`
- Test: `__tests__/lib/outreach/caps.test.ts`, plus the existing route tests for prompts, toggle, bulk, onboarding and demand.

**Interfaces:**
- Consumes: Task 1 vocabulary and constants.
- Produces: `activeCapFor(purpose: PromptPurpose): number`, which returns 10 for both purposes from the two constants.
- Produces: `parseOutreachFields(body: unknown): { purpose: PromptPurpose; outreachShape: OutreachShape | null } | { error: 'INVALID_PURPOSE' | 'SHAPE_REQUIRED' | 'SHAPE_NOT_ALLOWED' }`.

- [ ] **Step 1: Write failing tests:**
  - `caps.test.ts`: `parseOutreachFields({})` → `{purpose:'monitor',outreachShape:null}`; `{purpose:'outreach'}` → `SHAPE_REQUIRED`; `{purpose:'monitor',outreachShape:'versus'}` → `SHAPE_NOT_ALLOWED`; `{purpose:'x'}` → `INVALID_PURPOSE`.
  - Route tests: with 10 active monitor questions, adding an outreach question saves it active. With 10 active outreach questions, an 11th outreach add is saved paused (mirroring the monitor rule at route.ts:121), and toggling an 11th outreach question on → 409 `ACTIVE_LIMIT_REACHED`, while a monitor toggle still succeeds. An outreach add without plan feature `citation_outreach` or with the flag off → 403 `CITATION_OUTREACH_UNAVAILABLE`. Bulk apply re-checks the active count per purpose in SQL. Onboarding seed and demand drafts count and write `monitor` only.
- [ ] **Step 2: Run** those tests → FAIL.
- [ ] **Step 3: Implement.** Every active-count SQL adds `and pb.purpose = ${purpose}`. The total-count (50) SQL stays purpose-blind. Fix the bulk-store gap the recon found: the active cap is rechecked inside the apply statement, not only in the preview. The POST/insert writes `purpose` and `outreach_shape`.
- [ ] **Step 4: Run** the tests → PASS. Run `npm run test:unit` → no other failures.
- [ ] **Step 5: Commit** `feat(prompts): cap active questions per purpose and save buying questions`.

### Task 3: Drafting buying questions, and the editor section

**Files:**
- Create: `app/api/dashboard/clients/[clientId]/prompts/outreach-drafts/route.ts`, `lib/outreach/drafts.ts`
- Modify: `lib/openrouter.ts` (add `CallLabel` values `'outreach.draft_questions'` and `'outreach.page_judge'`), the question-bank editor component (`components/pulse/PromptBankEditor.tsx` or the component the dashboard prompts page renders today; find it with `grep -rln "ACTIVE_LIMIT_REACHED" components`), `messages/en.json`, `messages/zh-HK.json`
- Test: `__tests__/api/outreach-drafts.test.ts`, `__tests__/lib/outreach/drafts.test.ts`, the editor's component test

**Interfaces:**
- Produces: `OUTREACH_DRAFT_FORMAT` (strict JSON schema). Each item is `{ shape: OutreachShape; question: string (≤300); competitor: string | null }`, with at most 10 items.
- Produces: `parseOutreachDrafts(raw: string, ctx: { competitors: string[]; existing: string[] }): OutreachDraft[]`. It drops a `versus` or `alternatives` item whose `competitor` isn't in `ctx.competitors`, and drops items that duplicate an existing question case-insensitively after NFKC.
- Produces: `POST …/outreach-drafts` → `{ drafts: OutreachDraft[] }`, writing nothing. Gated: auth → `citation_outreach` + flag + `edit_prompts` → ownership.

- [ ] **Step 1: Write failing tests:**
  - `parseOutreachDrafts` filtering, covering an unknown competitor, a duplicate and a missing shape.
  - The route: Basic plan → 403, and nothing calls OpenRouter. Another account's client → 404. A success sends the brand's industry, active competitor names, market, language and the existing outreach questions as a do-not-repeat list, uses label `outreach.draft_questions`, and returns drafts without any `prompt_bank` write.
  - Editor test: a "Buying questions · x of 10 active" section, a "Draft buying questions" button visible only when `citationOutreach` is true, and saving a draft POSTs `purpose:'outreach'` with its shape.
- [ ] **Step 2: Run** them → FAIL.
- [ ] **Step 3: Implement**, modelled on `app/api/pulse/suggest-questions/route.ts` (same model family, strict `responseFormat`, `clampOutputTokens`). Write copy keys under `pulse.outreach.*`: section title, count, draft button, the three shape labels, and empty and error states. Write both languages.
- [ ] **Step 4: Run** them → PASS.
- [ ] **Step 5: Commit** `feat(outreach): draft buying questions and show them in the question bank`.

### Task 4: Outreach runs and the searched-only collector

**Files:**
- Modify:
  - `lib/pulse/runs/store.ts`: `createOrResumeRun` input gains `purpose?: 'canonical' | 'outreach'`; its prompt CTE filters `pb.purpose`; the candidate lookup matches the outreach purpose by `scan_week`; `claimDueItems` returns the run purpose.
  - `lib/pulse/runs/schema.ts` (`LeasedItem.runPurpose`)
  - `lib/pulse/runs/service.ts`: `processLeasedItem` picks the outreach collector when `runPurpose === 'outreach'`.
  - `lib/pulse/runs/worker.ts`: `initializeWeekly` also creates the outreach run; completion skips `summarize` for outreach and calls the page-check hook from Task 9 behind an injectable port.
  - `lib/pulse/schedule.ts`: pending clients include brands with active outreach questions, and the configured count stays monitor-only.
  - `lib/pulse/grounding.ts`: `webSearchAllowance` excludes outreach-run attempts.
- Create: `lib/outreach/allowance.ts`, `lib/outreach/manifest.ts`
- Test: `__tests__/lib/outreach/allowance.test.ts`, `__tests__/lib/outreach/manifest.test.ts`, `__tests__/pulse/runs/outreach-run.test.ts` (or beside the existing ledger tests), `__tests__/lib/pulse/grounding.test.ts`

**Interfaces:**
- Consumes: Task 1 flag, constants and plan feature.
- Produces: `outreachManifestFor(allowedPlatforms: string[]): ModelVariant[]`, which is `pulseManifestFor` restricted to `PULSE_PLATFORM_BUDGET`. It's identical in members but documented as searched-only, so the collector can rely on it.
- Produces: `outreachSearchAllowance(sql, accountId: string, clientId: string, scanWeek: string): Promise<{ allowed: boolean; used: number | null; cap: number }>`. It counts `pulse_item_attempts` joined to `pulse_runs where purpose='outreach'`, with `grounding='web'`, for that client and week. On a read error it returns `allowed:false`.
- Produces: `isOutreachEntitled(target): boolean`, meaning the flag is on and `resolveCommercialEntitlement(...).features.citation_outreach` is true.
- Produces: `PulseWorkerPorts.checkOutreachPages?: (run: DueRun) => Promise<unknown>`, called when an outreach run reaches `completed`.

- [ ] **Step 1: Write failing tests:**
  - `manifest`: Pro access gives all five budget platforms, and nothing outside `PULSE_PLATFORM_BUDGET`.
  - `allowance`:
    - 29 web attempts → allowed;
    - 30 → not allowed;
    - a query that throws → `allowed:false`;
    - canonical-run web attempts are not counted.
  - `grounding.test`: `webSearchAllowance` ignores outreach-run attempts.
  - `outreach-run`:
    - `initializeWeekly` for an entitled brand with 2 active outreach and 3 monitor questions creates one canonical run whose items reference only monitor prompts, and one outreach run with 2×5 items. A second pass in the same week creates nothing new (idempotent).
    - A brand with outreach questions but no monitor questions gets only the outreach run.
    - Basic plan or the flag off → no outreach run.
    - Collecting an outreach `gpt4o` item calls OpenRouter with `webSearch: true`, and a `perplexity-s` item records `grounding:'native'`.
    - With the allowance exhausted, an outreach `claude` item commits `{kind:'blocked', errorCode:'SEARCH_ALLOWANCE_EXHAUSTED'}` and makes no provider call.
    - A completed outreach run writes no `pulse_weekly_summary` row and calls `checkOutreachPages` once. A completed canonical run still summarises and never calls it.
- [ ] **Step 2: Run** them → FAIL.
- [ ] **Step 3: Implement.**
  - The outreach collector is a new `collectOutreach: CollectAnswer` in `service.ts`. Per item it awaits `outreachSearchAllowance` only for platforms that aren't native. When the allowance is used up it throws a typed `SearchAllowanceExhausted`, which `processLeasedItem` maps to the blocked commit above. Otherwise it calls OpenRouter exactly as `collectWith` does, with `webSearch: true`.
  - Add the outreach collector to `defaultCollectors`, so a missing key blocks rather than fails.
- [ ] **Step 4: Run** them → PASS, then run `npx vitest run __tests__/pulse __tests__/lib/pulse` → no regressions.
- [ ] **Step 5: Commit** `feat(pulse): run buying questions weekly in a searched-only outreach run`.

### Task 5: Brand-number isolation

**Files:**
- Modify (add `purpose='canonical'`, or the equivalent join, wherever missing): `lib/pulse/summary.ts`, `lib/pulse/share-of-voice.ts`, `lib/pulse/runs/read-coverage.ts`, `lib/pulse/runs/store.ts` (`readRunCoverage`, reservation counts), `lib/pulse/runs/user-dispatch.ts`, `lib/workspace/load-owned-pulse.ts`, `lib/workspace/load-owned-workspace.ts`, `lib/workspace/load-owned-portfolio.ts`, `lib/opportunities/store.ts`, `app/[lang]/dashboard/[clientId]/page.tsx`, the brand-month snapshot reader (`lib/brand-month/*`) and the alert evaluation reader (`lib/alerts/*`)
- Test: `__tests__/lib/outreach/isolation.test.ts`

**Interfaces:**
- Consumes: Task 4's outreach run shape.
- Produces: no new API. The guarantee is "readers ignore outreach runs".

- [ ] **Step 1: Write the failing isolation test.**
  - Use the SQL-recording mock pattern the existing reader tests use, or pglite if the repo's reader tests already use it. Check `__tests__/lib/pulse-view.test.ts` first.
  - Seed one brand and week with a canonical run (4 answers, 2 mentions) and an outreach run (10 answers, 0 mentions).
  - Assert that each reader listed under Files returns exactly what it returns with the canonical run alone. Use one `it` per reader, named after it.
  - Also assert that `lib/citations/report.ts` excludes outreach answers.
- [ ] **Step 2: Run** it → FAIL on at least `app/[lang]/dashboard/[clientId]/page.tsx`'s query (no purpose filter today).
- [ ] **Step 3: Add the missing filters.** Reservation and quota counts in `store.ts` and `user-dispatch.ts` exclude outreach runs, which are bounded by their own allowance.
- [ ] **Step 4: Run** it → PASS, then run `npm run test:unit` → PASS.
- [ ] **Step 5: Commit** `fix(pulse): keep outreach runs out of every brand number`.

### Task 6: robots.txt

**Files:**
- Create: `lib/outreach/robots.ts`
- Test: `__tests__/lib/outreach/robots.test.ts`

**Interfaces:**
- Produces: `parseRobots(text: string, agent: string): { allows(path: string): boolean }`. It uses the group for `agent` (case-insensitive token match), or else `*`. Longest-match `Allow`/`Disallow` with `*` and `$` wildcards; an empty `Disallow` allows everything.
- Produces: `robotsVerdict(url: string, fetcher: PublicUrlFetch, cache: Map<string, { at: number; rules: ReturnType<typeof parseRobots> | 'allow-all' | 'unreadable' }>, now?: number): Promise<'allowed' | 'disallowed' | 'unreadable'>`. Cache key is the origin, TTL `ROBOTS_CACHE_HOURS`. A 404 or 410 → allow-all. A 401, 403, 5xx, timeout or fetch error → `unreadable`.

- [ ] **Step 1: Write failing tests:**
  - the `AISO-Outreach` group overriding `*`;
  - `*` fallback;
  - longest match (`Disallow: /` with `Allow: /reviews/` → `/reviews/x` allowed);
  - `$` and `*` wildcards;
  - an empty `Disallow`;
  - 404 → allowed;
  - 503 → `unreadable`;
  - a second call within 24 h makes no fetch;
  - a call after 24 h refetches;
  - the fetcher is the injected `PublicUrlFetch`, never global `fetch`.
- [ ] **Step 2: Run** them → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** them → PASS.
- [ ] **Step 5: Commit** `feat(outreach): respect robots.txt before reading a cited page`.

### Task 7: Fetching a page

**Files:**
- Create: `lib/outreach/page-fetch.ts`
- Test: `__tests__/lib/outreach/page-fetch.test.ts`

**Interfaces:**
- Consumes: `robotsVerdict` (Task 6), `visibleText` (`lib/checks/visibleText.ts`), `fetchPublicUrl` (`lib/security/public-url.ts`) or `createPublicUrlFetcher`.
- Produces: `readCitedPage(url: string, deps: { fetcher: PublicUrlFetch; robots: typeof robotsVerdict; robotsCache: Map<…> }): Promise<{ outcome: Exclude<PageCheckOutcome,'read'>; deferred?: true } | { outcome: 'read'; title: string | null; text: string }>`.
  - `disallowed` comes from robots.
  - A robots `unreadable` result → `{outcome:'error', deferred:true}`. It isn't saved, so the page is retried next pass.
  - 401/403 → `blocked`.
  - A 200 whose HTML has a password input or a title or `h1` matching a login phrase list → `login`.
  - A non-`text/html` content type → `not_html`.
  - The fetcher's size error → `too_large`; abort or timeout → `timeout`; anything else → `error`.
  - `text` is `visibleText(html)` with `<title>` prepended, cut to `OUTREACH_PAGE_TEXT_LIMIT`.
  - The `User-Agent` is `AISO-Outreach/1.0 (+https://aiso-kappa.vercel.app)`; take the host from `appOrigin()`.

- [ ] **Step 1: Write failing tests**, one per outcome above, plus:
  - a `read` page whose text is ≤ 12,000 chars and starts with the title;
  - a robots-disallowed page makes no page fetch;
  - the User-Agent header is sent.
- [ ] **Step 2: Run** them → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** them → PASS.
- [ ] **Step 5: Commit** `feat(outreach): read cited pages safely with honest outcomes`.

### Task 8: Judging a page

**Files:**
- Create: `lib/outreach/judge.ts`
- Test: `__tests__/lib/outreach/judge.test.ts`

**Interfaces:**
- Produces: `matchNames(text: string, names: { name: string; aliases: string[] }[]): string[]`.
  - It applies NFKC and case-folds both sides.
  - Latin-script names need a non-letter or non-digit boundary on each side.
  - CJK names match as substrings.
  - It returns the canonical `name` of each match.
- Produces: `PAGE_JUDGE_FORMAT` (strict schema):
  - `page_type` ∈ `PAGE_TYPES` minus `owned`, `competitor` and `homepage` (those are decided before fetching);
  - `competitors_named: string[]`;
  - `brand_named: boolean`;
  - `evidence: { name: string; quote: string }[]`;
  - `excerpt: string`.
- Produces: `judgePage(input: { text: string; title: string | null; brand: { name: string; aliases: string[] }; competitors: { name: string; aliases: string[] }[] }, call?: typeof callOpenRouterWithEvidence): Promise<{ pageType: PageType; competitorsNamed: string[]; brandNamed: boolean; excerpt: string; model: string; costUsd: number | null }>`. It uses label `outreach.page_judge`.
- How the result is merged:
  - Names = the deterministic matches ∪ model names that appear in the given list **and** whose `quote` occurs verbatim (after NFKC) in `text`.
  - The model can never remove a deterministic match.
  - `brandNamed` is true if the deterministic match found the brand, or the model's brand claim is backed by a verbatim quote.
  - The excerpt is trimmed to `OUTREACH_EXCERPT_LIMIT`.

- [ ] **Step 1: Write failing tests:**
  - `matchNames`: "（Brand）" matches; "FACEBOOK" doesn't match the alias "Ace"; the full-width alias "ＢＲＡＮＤ" matches "brand"; a Chinese alias matches mid-sentence.
  - `judgePage`:
    - the model omitting a deterministically found competitor → it's still present;
    - the model claiming a competitor with a quote not in the text → dropped;
    - the model claiming the brand with a verbatim quote → `brandNamed: true`;
    - a competitor name outside the list → dropped;
    - an excerpt of 900 chars → trimmed to 500.
- [ ] **Step 2: Run** them → FAIL.
- [ ] **Step 3: Implement** with `responseFormat`, a small model (gpt-4o-mini), `clampOutputTokens`, and temperature 0.
- [ ] **Step 4: Run** them → PASS.
- [ ] **Step 5: Commit** `feat(outreach): judge cited pages with a quote-backed name check`.

### Task 9: Page-check orchestration and store

**Files:**
- Create: `lib/outreach/page-checks.ts` (orchestration), `lib/outreach/page-check-store.ts` (SQL)
- Modify: `lib/pulse/runs/worker.ts` (wire `checkOutreachPages` into default ports with `after()`), `app/api/cron/pulse/route.ts` or `lib/pulse/runs/cron.ts` (repair-mode sweep), `__tests__/security/tenancy-inventory.test.ts`
- Test: `__tests__/lib/outreach/page-checks.test.ts`, `__tests__/lib/outreach/page-check-store.test.ts`

**Interfaces:**
- Consumes: Tasks 4, 6, 7 and 8, plus `classifyDomain`/`normalizeCitationUrl` (`lib/citations/*`).
- Produces from `page-check-store.ts`:
  - `citedUrlsForRun(sql, scope, runId): Promise<{ url: string; domain: string; answers: number }[]>`: normalised and deduped, ordered by answers desc, then url.
  - `urlsNeedingCheck(sql, scope, urls: string[], now: Date): Promise<string[]>`: no row, or `checked_at` older than `OUTREACH_PAGE_RECHECK_DAYS`.
  - `pageChecksThisWeek(sql, scope, weekStart: string): Promise<number | null>`: null on a read error.
  - `upsertPageCheck(sql, scope, row: PageCheckRow): Promise<void>`: `on conflict (client_id,url) do update`, filtered by `account_id`.
- Produces: `checkOutreachPages(scope: PulseScope, runId: string, deps?): Promise<{ checked: number; skipped: number; deferred: number; ceilingReached: boolean }>`.
  - Ordering: in `citedUrlsForRun` order.
  - Skipped without a fetch or model call, and saved with outcome `read`, so they are recorded and not retried:
    - `owned` (by `classifyDomain`): `page_type='owned'`, `brand_named=true`, `competitors_named='{}'`;
    - `competitor`: `page_type='competitor'`, `brand_named=false`, `competitors_named=[that competitor]`;
    - a bare homepage (path `/` or empty): `page_type='homepage'`, `brand_named=false`, `competitors_named='{}'`.

    The tab removes all three page types (Task 10), so their name fields are never shown.
  - Stops when `pageChecksThisWeek + checked` reaches `OUTREACH_PAGE_CHECKS_PER_BRAND_PER_WEEK`, or the count is null (fail closed).
  - A deferred result is not saved.
  - It re-checks entitlement first: not entitled → `{checked:0, …}` and no I/O.
- Cron sweep: repair mode also lists outreach runs completed in the last 7 days and runs `checkOutreachPages` on each, bounded by the deadline.

- [ ] **Step 1: Write failing tests:**
  - order by citation count;
  - the 60-per-week ceiling, with 58 already this week → 2 checked, `ceilingReached: true`;
  - a null weekly count → nothing checked;
  - owned, competitor and homepage → no fetch and no model call;
  - deferred → no upsert;
  - a check 31 days old is rechecked, one 29 days old isn't;
  - not entitled → no fetch;
  - every store query includes `account_id`;
  - the worker completion hook runs it inside `after()` only for outreach runs;
  - the sweep picks up an outreach run completed yesterday with no checks.
- [ ] **Step 2: Run** them → FAIL.
- [ ] **Step 3: Implement.** Add the new account-scoped queries to the tenancy inventory test, so none are account-blind. The sweep's run listing is account-blind by design: declare it in `ACCOUNT_BLIND_BY_DESIGN`, with the reason, as `loadDueBindings` does.
- [ ] **Step 4: Run** them → PASS, then run `npm run test:unit` → PASS.
- [ ] **Step 5: Commit** `feat(outreach): check newly cited pages after each outreach run`.

### Task 10: Targets query and route

**Files:**
- Create: `lib/outreach/targets.ts`, `app/api/dashboard/clients/[clientId]/citations/outreach-targets/route.ts`
- Test: `__tests__/lib/outreach/targets.test.ts`, `__tests__/api/outreach-targets.test.ts`

**Interfaces:**
- Produces: `type OutreachTarget = { url; domain; title: string | null; pageType: PageType | null; questions: { id: string; question: string }[]; activeQuestions: number; platforms: string[]; competitorsNamed: string[]; brandNamed: boolean | null; excerpt: string | null; outcome: PageCheckOutcome | 'unchecked'; checkedAt: string | null; group: 'gap' | 'neither' | 'unread' | 'listed' }`.
- Produces: `rankTargets(rows: OutreachTarget[]): OutreachTarget[]`, a pure function, separate for testing.
  - Group order: `gap` (read, ≥1 competitor, brand not named) → `neither` → `unread` (unchecked, or any non-read outcome including `disallowed`) → `listed` (brand named).
  - Within a group: distinct questions desc, then platforms desc, then url.
  - Rows with page_type `owned`, `competitor` or `homepage` are removed.
- Produces: `loadOutreachTargets(sql, scope, now?): Promise<{ weeks: string[]; activeQuestions: number; runsCompleted: number; targets: OutreachTarget[] }>`. It covers the last 8 scan weeks of outreach runs, and only cited URLs count.
- Produces: `GET …/citations/outreach-targets` → `{ targets: …, state: 'no_questions' | 'no_runs' | 'nothing_cited' | 'ready' }`, with an optional `page`/`pageSize` (default 50, max 100). Gate order is as in Global Constraints. Not entitled → 403 `CITATION_OUTREACH_UNAVAILABLE`.

- [ ] **Step 1: Write failing tests:**
  - `rankTargets`: one row per group, in shuffled order → gap, neither, unread, listed. A `disallowed` row lands in unread. Homepage, owned and competitor rows are removed. Ties sort by questions, then platforms, then url.
  - `loadOutreachTargets`: answers from a canonical run are ignored, and weeks older than 8 are ignored.
  - Route:
    - Basic → 403 with no query;
    - flag off → 403;
    - another account's client → 404;
    - a lookup throwing → 503;
    - each of the four states.
- [ ] **Step 2: Run** them → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** them → PASS.
- [ ] **Step 5: Commit** `feat(outreach): rank outreach targets from buying-question citations`.

### Task 11: The Outreach targets tab

**Files:**
- Modify: `components/dashboard/CitationExplorer.tsx` (add tabs: "All citations" keeps today's content, "Outreach targets"), `app/[lang]/dashboard/[clientId]/citations/page.tsx` (pass `citationOutreach` entitlement), `messages/en.json`, `messages/zh-HK.json`
- Create: `components/dashboard/OutreachTargets.tsx`
- Test: `__tests__/components/outreach-targets.test.tsx`, `tests/e2e/outreach-targets.spec.ts`, the e2e fixture data the Citations page fixtures use (`grep -rln "citations" tests/e2e`)

**Interfaces:**
- Consumes: Task 10's route and the `OutreachTarget` type.
- Produces: `<OutreachTargets clientId lang entitled />`.

- [ ] **Step 1: Write failing tests:**
  - Component:
    - rows show the title linking to the URL (`rel="noopener noreferrer"`, new tab), "Cited by x of N", competitor names, and a brand status of "missing", "listed", "not checked", "couldn't read" or "Site doesn't allow automated reading";
    - the three empty states each have their action (`no_questions` links to the question bank's buying section);
    - not entitled → an upgrade note, and no fetch;
    - the tabs are keyboard reachable, with `role="tablist"`/`tab`/`tabpanel` and arrow keys.
  - e2e (chromium + mobile, en + zh-HK): a ranked fixture list, the upgrade note on a Basic fixture, axe clean, and no horizontal overflow at 375 px.
- [ ] **Step 2: Run** them → FAIL.
- [ ] **Step 3: Implement**, using design tokens (`tone-*`, `neutral-*`) and the existing table styles from `CitationExplorer`. Copy keys go under `citations.outreach.*`, in both languages.
- [ ] **Step 4: Run** the component test, then the e2e build: `CI=true E2E_FIXTURE_MODE=1 npm run build && node scripts/ci/prepare-component-fixtures.mjs`, then `CI=true E2E_FIXTURE_MODE=1 npx playwright test tests/e2e/outreach-targets.spec.ts --project=chromium --project=mobile` → PASS.
- [ ] **Step 5: Commit** `feat(outreach): add the outreach targets tab to citations`.

### Task 12: Whole-branch verification

- [ ] **Step 1:** Run `npm run typecheck` → exit 0.
- [ ] **Step 2:** Run `npm run lint` → 0 errors, 0 warnings.
- [ ] **Step 3:** Run `npm run test:unit` → all pass.
- [ ] **Step 4:** Run `REQUIRE_INTEGRATION_TESTS=1 npm run test:integration` → all pass, including migration `121` on a fresh branch.
- [ ] **Step 5:** Run the Studio and Citations e2e suites (`tests/e2e/outreach-targets.spec.ts` plus any spec that renders the Citations page) → all pass.
- [ ] **Step 6:** Record in the PR body that migration `121` must be applied with `npm run migrate` and show `recorded` in `--verify` before merge, and that `FEATURE_CITATION_OUTREACH` stays unset in production until the owner turns it on.
