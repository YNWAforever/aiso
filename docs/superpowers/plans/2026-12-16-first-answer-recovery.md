# First Answer and Recovery (Phase 2B-1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give an owner one trustworthy next action from Today and guided monitoring, and open the exact usable saved answer in one click.

**Architecture:** One additive read-only Postgres view exposes eligible answer references; a pure guidance rule turns those references, setup and the current canonical run into one state and shared action mapping. Server loaders and the read-only monitoring options API use the same facts, and Today/guided monitoring render the same action without adding writes or changing competitor/report data.

**Tech Stack:** Node 24.x, Next.js 16 App Router, React 19, TypeScript, next-intl, Neon Postgres, Vitest, PGlite, Playwright and axe.

**Spec:** [First answer and recovery design](../specs/2026-12-16-first-answer-recovery-design.md). Read it with this plan before execution.

## Global Constraints

- Use Node 24.x, Next.js 16 App Router and `proxy.ts`. Read `CLAUDE.md` and the relevant local Next guides before coding. Add no runtime dependencies.
- Use Neon `db()` tagged templates. Bind `account_id` and `client_id` on tenant joins and effects. Use `resolveCommercialEntitlement` for gates. Never trust a browser-supplied account.
- Keep `en` and `zh-HK` in `messages/en.json` and `messages/zh-HK.json`. Use one primary action, 44 px targets, visible focus and announced status changes.
- Keep unknown, unavailable, locked, absent and measured zero distinct. Never start, repair, retest or purchase on navigation.
- Read flags on the server. Only the exact value `1` enables a flag. Never send raw answers, prompts, brand data, emails, tokens or URLs to funnel diagnostics.
- Phase 2B-1 adds no competitor canonicalization, rollup, report, admin, scheduler or activation-milestone changes. Migration `123_pulse_usable_answers.sql` and `FEATURE_PULSE_FIRST_ANSWER` are the only new schema/flag additions.

## Review Focus

1. **Ranking before eligibility.** A newer unresolved canonical answer must not revive an older superseded verdict. Task 1.
2. **Current week versus retest/legacy.** `current` and guidance use the current canonical run for the requested week, never a retest or another week's run. Tasks 1, 2, 5.
3. **Failed reads are not empty.** Missing setup, monitoring, current run or evidence must produce unavailable guidance, not zero counts, start buttons or answer links. Tasks 2–3, 5.
4. **First-week priority.** First-week guidance outranks generic site fixes, but pending source/draft work remains reachable as a secondary link when monitoring needs progress/repair. Tasks 3–4.
5. **Flag-off rollback.** Disabling `FEATURE_PULSE_FIRST_ANSWER` produces the previous Today/guided actions and no new evidence/guidance reads or API fields. Tasks 4–6.

---

## Execution base and file map

Start only after the Phase 2A branch `codex/phase-2a-activation` (head `50d16440` in the local worktree) is merged or the new branch is created from that exact head. `origin/main` at `f708675a` does not contain Phase 2A. Confirm with:

```powershell
git log -1 --oneline
git ls-tree -r --name-only HEAD supabase/migrations | Select-Object -Last 4
```

At the reference, `122_outreach_pitch_drafts.sql` is the last migration. Reserve `123_pulse_usable_answers.sql` only if still free. Do not copy unrelated dirty files from the main checkout.

| Area | Files | Responsibility |
| --- | --- | --- |
| Evidence | `supabase/migrations/123_pulse_usable_answers.sql`, `lib/pulse/answer-evidence.ts` | Eligibility and answer references only |
| Guidance | `lib/view-models/monitoring-guidance.ts`, `lib/pulse/runs/monitoring-guidance-read.ts` | Pure state/action rules and scoped server facts |
| Projection | `lib/workspace/load-owned-workspace.ts`, `lib/view-models/{workspace-home,primary-next-step,today}.ts` | Optional activation facts and one next step |
| Today UI | `components/dashboard/today/BrandToday.tsx`, dashboard pages, message catalogues | Render one primary and optional secondary link |
| Guided UI | `lib/pulse/runs/read-view.ts`, pulse-runs GET route, `RunProgress.tsx`, `GuidedRunProgress.tsx` | Validate guidance and render the same action |
| Proof | component fixtures, `tests/e2e/first-answer-recovery.spec.ts`, `tests/e2e/guided-monitoring.spec.ts`, acceptance note | Bilingual, responsive, rollback evidence |

Use the repository root in the execution worktree for PowerShell commands. Run each command before and after the change; the expected RED failure must be caused by the missing behaviour, not a typo. Commit only the listed paths. The commit commands below assume the clean execution worktree.

## Task 1 · Establish the usable-answer contract

**Files**
- Create: `supabase/migrations/123_pulse_usable_answers.sql`
- Create: `lib/pulse/answer-evidence.ts`
- Modify: `lib/flags.ts`, `.env.example`, `__tests__/lib/flags.test.ts`
- Test: `__tests__/lib/answer-evidence-sql.test.ts`, `__tests__/lib/pulse-evidence-boundaries.test.ts`, `__tests__/security/tenancy-inventory.test.ts`

**Interfaces**
- Consume `PulseScope = { accountId: string; clientId: string }` from `lib/pulse/runs/schema.ts`.
- Produce `AnswerRef = { observationId: string; week: string; runId: string | null; recordedAt: string }`
- Produce `AnswerEvidence = { first: AnswerRef | null; latest: AnswerRef | null; current: AnswerRef | null }`
- Produce `readAnswerEvidence(scope: PulseScope, week: string): Promise<AnswerEvidence | null>` in `lib/pulse/answer-evidence.ts`.
- Add `pulse_first_answer` to `FeatureFlag`; env name is `FEATURE_PULSE_FIRST_ANSWER=0`.

- [ ] **Write** a PGlite fixture matching the existing `pulse-evidence-boundaries.test.ts` pattern: minimal clients/accounts, pulse runs/items/attempts/metrics and migration `119_pulse_mention_conflicts.sql`, then `123_pulse_usable_answers.sql`. Seed two tenants, one canonical run with a positive and a negative definite answer, a legacy answered row, a newer unresolved conflict, a retest, an outreach run, a failed attempt, an unanswered/declined row and a foreign brand.
- [ ] **Write** `returns first latest and current usable answer references`. Assert `expect(evidence?.first?.observationId).toBe(oldestUsableId)`, `expect(evidence?.latest?.observationId).toBe(newestUsableId)`, `expect(evidence?.current?.runId).toBe(canonicalRunId)` and `expect(evidence?.current?.week).toBe(week)`. A confirmed non-mention must qualify; a blank or unresolved verdict must not.
- [ ] **Write** `ranks evidence before deciding usability`. Give a legacy usable row and a newer canonical row in the same week/platform/prompt where the canonical row has an unresolved literal conflict; assert `expect(evidence?.first).toBeNull()`. Assert a retest or outreach run with the same prompt cannot enter `current`, and a foreign client returns `null`, not an empty object. Assert a failing SQL call rejects.
- [ ] **Write** `shares only the tenant-owned view` in the PGlite/security check. Assert the view uses `security_invoker = true`, exposes no raw answer column, grants `SELECT` to `aeo_app` only, and every reader query constrains `account_id` and `client_id`.
- [ ] **Fail** with `npm run test:unit -- __tests__/lib/answer-evidence-sql.test.ts __tests__/lib/flags.test.ts __tests__/lib/pulse-evidence-boundaries.test.ts __tests__/security/tenancy-inventory.test.ts`. Expect missing `readAnswerEvidence`/view or wrong eligibility.
- [ ] **Implement** the additive view using the ranking rule in the spec: `row_number()` over brand, week, platform and prompt identity ordering run-backed rows first, `created_at desc`, `id desc`; filter to rank 1 before applying answered/classified/definite/conflict/accepted-attempt rules. Use effective answer text for legacy rows and accepted attempts for run-backed rows, then omit raw text from the final projection. Mirror migration 119's revoke/grant pattern.
- [ ] **Implement** `readAnswerEvidence` as one scoped statement returning `null` only when the brand is absent/foreign, empty references when no row qualifies, and throwing on database failure. Order `first`/`latest` by `(recorded_at, observation_id)`; select `current` from the week's current canonical run when present, else eligible legacy rows for that week.
- [ ] **Pass** the red command plus `npm run test:unit -- __tests__/lib/pulse-evidence-boundaries.test.ts __tests__/lib/activation.test.ts __tests__/observations/store.test.ts __tests__/api/observation-detail.test.ts __tests__/security/tenancy-inventory.test.ts`. Use a disposable integration branch only when available and verify the migration is recorded.
- [ ] **Commit**

```powershell
git add -- supabase/migrations/123_pulse_usable_answers.sql lib/pulse/answer-evidence.ts lib/flags.ts .env.example __tests__/lib/flags.test.ts __tests__/lib/answer-evidence-sql.test.ts __tests__/lib/pulse-evidence-boundaries.test.ts __tests__/security/tenancy-inventory.test.ts
git commit -m "feat(pulse): derive scoped usable answer references"
```

## Task 2 · Derive one monitoring guidance contract

**Files**
- Create: `lib/view-models/monitoring-guidance.ts`, `lib/pulse/runs/monitoring-guidance-read.ts`
- Test: `__tests__/lib/monitoring-guidance.test.ts`, `__tests__/lib/monitoring-guidance-read.test.ts`

**Interfaces**
- Produce `MonitoringSetup` and `MonitoringFacts` exactly as in the spec.
- Produce `MonitoringGuidance = { state: MonitoringState; reason?: PulseBlockReason | 'unknown'; answer: AnswerRef | null; latestAnswer: AnswerRef | null }`. `answer` is the primary current answer only for state `answer`; `latestAnswer` is `evidence.current ?? evidence.latest` for optional secondary links in every state.
- Produce `MonitoringGuidanceRead = { status: 'ready'; facts: MonitoringFacts; firstWeek: boolean } | { status: 'unavailable'; firstWeek: boolean }`.
- Produce `deriveMonitoringGuidance(facts: MonitoringFacts | null): MonitoringGuidance` in `lib/view-models/monitoring-guidance.ts`.
- Produce `MonitoringAction` with `kind`, `labelKey`, `href`, optional `reasonKey` and optional `answerHref` for a secondary latest-answer link when state is not `answer`.
- Produce `monitoringAction({ lang, clientId, guidance, setup, run }): MonitoringAction`, using `monitoringHref`, `monitoringRunLinks`, `observationsHref` and `gettingStartedHref` only.
- Produce `readMonitoringSetupContext(scope: PulseScope): Promise<{ setup: MonitoringSetup; brandCreatedAt: string }>` and `readMonitoringGuidanceFor(scope: PulseScope, options: Awaited<ReturnType<typeof readUserPulseOptions>>, context: { setup: MonitoringSetup; brandCreatedAt: string }, now?: Date): Promise<MonitoringGuidanceRead>` in `lib/pulse/runs/monitoring-guidance-read.ts`.
- Export `isFirstWeekWindow(brandCreatedAt: string, now?: Date): boolean`; true only for `0 <= elapsed < 168 hours`.

- [ ] **Write** `chooses one monitoring action` in `monitoring-guidance.test.ts`. Cover every row of the precedence table, all eight `PulseBlockReason` values, all-absent completion, partial with usable evidence, mixed pending/failed, unclassified answers, completed answers with no usable verdict, legacy evidence, and `facts === null`. Assert exact `state`, `reason` and `answer` values.
- [ ] **Write** `keeps the latest usable answer reachable`. With evidence only from the previous week, `latestAnswer` is that exact reference while primary state is `ready`, `blocked`, `progress` or `review`; `answerHref` is populated for those non-answer states and absent for state `answer` where `answer` is primary. With no eligible evidence, both fields are null.
- [ ] **Write** `maps guidance to the exact destination` in the same file. Assert:
  - `answer` → `monitoringAction(...).labelKey === 'savedAnswer'` and `href` contains exactly `observation=`, `week=` and `run=` when `runId` is non-null;
  - `incomplete` → exact run with `runStatus=failed`; `unclassified` → exact run with `runStatus=unclassified`;
  - `absent` → exact run with queued no-overview link; `progress` → `monitoringHref` with run ID;
  - `resume` → `gettingStartedHref(base, 'questions')` even when `canEditPrompts === false`; `configure` with locked prompts → `/pricing`;
  - `ready` → `#first-monitoring`; blocked/unavailable → reason-bearing monitoring status with no start.
  - every returned href starts with `/${lang}/dashboard/${clientId}` or `/${lang}/pricing`, never `//` or another client.
- [ ] **Write** `uses the same week and run` in `monitoring-guidance-read.test.ts` with PGlite/mocked reads. Assert a newer retest is ignored when the current canonical ID points to another run; `readAnswerEvidence` receives the requested week; a failed evidence/run/setup read returns `{ status: 'unavailable', firstWeek }`, never zeros. Assert `167h` is first-week, `168h` is not, and absent/invalid `created_at` is not first-week.
- [ ] **Fail** with `npm run test:unit -- __tests__/lib/monitoring-guidance.test.ts __tests__/lib/monitoring-guidance-read.test.ts`. Expect missing exports or a generic monitoring action.
- [ ] **Implement** the pure derivation in the exact precedence order in the spec. `run` contributes only when it is canonical, matches `week`, and matches `currentCanonicalId`; ignore other weeks, retests, malformed coverage and mismatched IDs. Evidence `current` may create an `answer` only in the answer cases.
- [ ] **Implement** the server helper using one scoped setup/account/prompt query, `resolveCommercialEntitlement`, `readUserPulseRun` only when the current canonical ID differs from `options.latest`, and `readAnswerEvidence` once. Return unavailable on read failure; do not start or repair anything.
- [ ] **Pass** the red command plus `npm run test:unit -- __tests__/lib/pulse-monitoring-read-view.test.ts __tests__/lib/workspace-home.test.ts __tests__/lib/primary-next-step.test.ts`. Assert all old callers compile without importing the new flag.
- [ ] **Commit**

```powershell
git add -- lib/view-models/monitoring-guidance.ts lib/pulse/runs/monitoring-guidance-read.ts __tests__/lib/monitoring-guidance.test.ts __tests__/lib/monitoring-guidance-read.test.ts
git commit -m "feat(pulse): derive one first-answer monitoring guidance rule"
```

## Task 3 · Project guidance into Workspace and Today

**Files**
- Modify: `lib/workspace/load-owned-workspace.ts`, `lib/view-models/workspace-home.ts`, `lib/view-models/primary-next-step.ts`, `lib/view-models/today.ts`
- Test: `__tests__/lib/workspace-home.test.ts`, `__tests__/lib/primary-next-step.test.ts`, `__tests__/lib/today.test.ts`

**Interfaces**
- Extend `loadOwnedWorkspace` options with `withActivation?: boolean` (default `false`).
- Extend `OwnedWorkspace` with optional `activationGuidance?: MonitoringGuidanceRead`.
- Extend `WorkspaceHome` with optional `activationGuidance?: MonitoringGuidanceRead` for internal projection/tests.
- Extend `projectPrimaryNextStep` input with `guidance?: MonitoringGuidanceRead | null`.
- Extend `PrimaryNextStep` with `labelKey` members `progress | savedAnswer | reviewChecks | reviewEvidence`, optional ordered `secondary?: { href: string; labelKey: 'work' | 'savedAnswer' }[]` (at most two: answer then work), and optional `suppressesSiteFix?: true`.
- Extend `TodayAction`'s `next` variant with the same optional `secondary` array.

- [ ] **Write** `uses one read for activation facts` in `workspace-home.test.ts`/loader fixture. With `withActivation` true, reuse one `readUserPulseOptions`, call evidence once, select only the canonical run for the current week, and return unavailable if any required read fails. With `withActivation` false/omitted, assert no answer-evidence or current-run guidance reads and no `activationGuidance` field.
- [ ] **Write** `keeps first-week guidance ahead of generic fixes` in `primary-next-step.test.ts` and `today.test.ts`. Seed a scan fix with a first-week `progress`/`answer` guidance; assert the guide is primary, `suppressesSiteFix` prevents the site-fix override, and a pending source/draft becomes a secondary `{ labelKey: 'work' }`. Assert for `answer`, `absent`, `review`, `ready`, `blocked`, `existing` and `unavailable` that first-week source/draft work stays primary, with latest answer secondary when present. Assert at `168h` the existing fix/work order returns, and `resume/configure/progress/incomplete/unclassified` outrank work.
- [ ] **Write** `maps every guidance state to one exact action`. For all `MonitoringState` values assert kind, labelKey, href and reason; assert answer links use `observationsHref` with exact `week`, `observation` and `run`; assert old input without `guidance` produces byte-identical `PrimaryNextStep` objects and Today actions.
- [ ] **Write** `never invents a usable answer`. `state: 'review'|'incomplete'|'unclassified'|'absent'` must not include a primary `savedAnswer` label or primary observation href; only an actual `latestAnswer` may supply the secondary observation link. A failed evidence read must be `monitoring_status` with `reasonKey: 'unknown'`.
- [ ] **Write** `keeps a secondary saved answer`. When guidance is `progress`, `review`, `blocked` or `ready` with a previous-week `latestAnswer`, assert `secondary` starts with exact `savedAnswer` href followed by `work` when both exist; when state is `answer`, assert no duplicate answer secondary. Ensure both links are same-origin dashboard paths and never duplicate the primary href.
- [ ] **Fail** with `npm run test:unit -- __tests__/lib/workspace-home.test.ts __tests__/lib/primary-next-step.test.ts __tests__/lib/today.test.ts`. Expect missing guidance wiring or the site fix replacing the guide.
- [ ] **Implement** the loader without changing `workspaceOverview()` or existing public `WorkspaceHome` consumers. The setup read returns the existing monitoring setup; the client query supplies `created_at`; the single options read supplies availability/week/current/latest; `readMonitoringGuidanceFor` supplies facts/firstWeek. If `withActivation` is false, return no new reads or fields.
- [ ] **Implement** `projectPrimaryNextStep` using `monitoringAction` and `deriveMonitoringGuidance`, keeping the old branch untouched when `guidance` is absent. In first week, apply the priority rules in the spec; after the week, retain the existing setup/daily/work order and replace only the generic no-work monitoring fallback with guidance. Build `secondary` from exact `answerHref` when state is not `answer` and from a safe existing `daily` source/draft path (`base + path` validation), capped at two and deduped against primary/existing links.
- [ ] **Implement** `buildWorkspaceHome` passing guidance to the projector and preserving `activationGuidance`; update `buildTodayView` so `suppressesSiteFix` blocks only the automatic site-fix replacement, carries the ordered `secondary` array, and keeps existing saved-work/saved-discussion dedupe. Do not add another metric or change checklist completion.
- [ ] **Pass** the red command plus `npm run test:unit -- __tests__/lib/daily-work.test.ts __tests__/lib/pulse-availability.test.ts __tests__/components/today-saved-work-render.test.tsx __tests__/components/today-render.test.tsx`. Run the old `primary-next-step` and `today` suites unchanged to prove the no-guidance path.
- [ ] **Commit**

```powershell
git add -- lib/workspace/load-owned-workspace.ts lib/view-models/workspace-home.ts lib/view-models/primary-next-step.ts lib/view-models/today.ts __tests__/lib/workspace-home.test.ts __tests__/lib/primary-next-step.test.ts __tests__/lib/today.test.ts
git commit -m "feat(today): project first-answer guidance without changing legacy order"
```

## Task 4 · Show the new Today actions and secondary links

**Files**
- Modify: `app/[lang]/dashboard/page.tsx`, `app/[lang]/dashboard/[clientId]/page.tsx`, `components/dashboard/today/BrandToday.tsx`, `messages/en.json`, `messages/zh-HK.json`
- Test: `__tests__/account-today-page.test.tsx`, `__tests__/workspace-home-page.test.tsx`, `__tests__/components/today-saved-work-render.test.tsx`, `__tests__/lib/message-catalogue-parity.test.ts`

**Interfaces**
- Pages pass `withActivation: smeCopilot && isFeatureEnabled('pulse_first_answer')` to `loadOwnedWorkspace`.
- `BrandToday` renders each `action.secondary` item once in order after the primary action, with `prefetch={false}` and a minimum 44 px target; it does not render an item when its href equals the primary `action.href` or when `savedWork` already renders the same href.
- Add the four `workspaceHome.nextStep` keys in both catalogues with the spec table.

- [ ] **Write** page tests: with `FEATURE_SME_COPILOT_UI=1` and `FEATURE_PULSE_FIRST_ANSWER=1`, both single-brand account Today and brand Today call `loadOwnedWorkspace` with `withActivation: true`; with either flag `0`, the option is absent/false and existing calls are unchanged. Assert no new read happens for the legacy WorkspaceHome path.
- [ ] **Write** render tests in both locales for `progress`, `savedAnswer`, `reviewChecks`, `reviewEvidence` labels and exact links. Assert one primary link, up to two ordered secondary links (answer then work) rendered once, no `workspaceHome.nextStep.*` raw keys, no duplicate primary/saved-work href, and 44 px/min-height markup on each new link.
- [ ] **Fail** with `npm run test:unit -- __tests__/account-today-page.test.tsx __tests__/workspace-home-page.test.tsx __tests__/components/today-saved-work-render.test.tsx __tests__/lib/message-catalogue-parity.test.ts`. Expect missing labels, no secondary link or flag ignored.
- [ ] **Implement** flag-passing in both dashboard entry points. Keep `withActivation` server-only; the browser never reads `FEATURE_*`.
- [ ] **Implement** `BrandToday` secondary-link rendering and wording in `messages/en.json`/`messages/zh-HK.json`. Do not add explanatory helper paragraphs; let the action labels and existing hierarchy explain the choice.
- [ ] **Pass** the red command plus `npm run test:unit -- __tests__/components/workspace-home-render.test.tsx __tests__/components/today-render.test.tsx __tests__/lib/message-catalogue-parity.test.ts` and `npm run audit:text`.
- [ ] **Commit**

```powershell
git add -- 'app/[lang]/dashboard/page.tsx' 'app/[lang]/dashboard/[clientId]/page.tsx' components/dashboard/today/BrandToday.tsx messages/en.json messages/zh-HK.json __tests__/account-today-page.test.tsx __tests__/workspace-home-page.test.tsx __tests__/components/today-saved-work-render.test.tsx __tests__/lib/message-catalogue-parity.test.ts
git commit -m "feat(today): show verified first-answer and monitoring actions"
```

## Task 5 · Use the same guidance in guided monitoring

**Files**
- Modify: `lib/pulse/runs/read-view.ts`, `app/api/dashboard/clients/[clientId]/pulse-runs/route.ts`, `components/pulse/RunProgress.tsx`, `components/pulse/GuidedRunProgress.tsx`
- Test: `__tests__/lib/pulse-monitoring-read-view.test.ts`, `__tests__/api/user-pulse-runs.test.ts`, `__tests__/components/guided-monitoring.test.tsx`, `__tests__/components/first-pulse-fixture.test.tsx`

**Interfaces**
- Extend `MonitoringOptions` with optional `guidance?: MonitoringGuidance`.
- `readMonitoringOptions(value: unknown)` validates optional guidance strictly; malformed state/reason/answer/week/ID throws `PULSE_STATUS_UNAVAILABLE`.
- `GuidedRunProgress` accepts optional `guidance?: MonitoringGuidance | null`; `RunProgress` passes `options?.guidance`.
- GET remains read-only and `no-store`. With `pulse_first_answer` off it returns the existing response exactly. With it on it returns validated `guidance` on success or explicit unavailable guidance on failure alongside the existing options.

- [ ] **Write** validation tests in `pulse-monitoring-read-view.test.ts`: valid guidance (all states, nullable answer, optional reason) passes; unknown state, invalid reason, wrong answer week/timestamp, malformed observation/run UUIDs and extra invalid fields reject. Assert absent guidance remains valid for old callers.
- [ ] **Write** API tests in `user-pulse-runs.test.ts`: flag off does not call guidance helpers and omits `guidance`; flag on returns the guidance result from the same session scope and still 401/403/404/503 on the existing gates. A guidance read failure returns explicit `{ state: 'unavailable', reason: 'unknown', answer: null, latestAnswer: null }` with existing options, never a 500 or a fabricated zero/start. Assert no POST/wake/after runs on GET.
- [ ] **Write** component tests in `guided-monitoring.test.tsx` for both locales:
  - completed canonical answer → one primary link to exact `observation` with week/run;
  - progress/incomplete/unclassified/absent → exact run links from the shared action, no start button, no repair offered without server eligibility;
  - blocked/unavailable → reason/status, no start;
  - flag-on guidance unavailable suppresses start/repair/retest even when options alone would allow a start; flag-off still has the old start behaviour;
  - non-answer guidance with a previous-week latest answer renders the exact secondary answer link without replacing the run controls;
  - a pinned run or retest ignores current guidance and keeps its read-only links; when guidance is available its existing selected-run rendering remains, and when guidance is unavailable all start/repair/retest write actions are suppressed;
  - `options.guidance` off/absent leaves the existing markup unchanged; start still requires confirmation and never writes on render.
- [ ] **Fail** with `npm run test:unit -- __tests__/lib/pulse-monitoring-read-view.test.ts __tests__/api/user-pulse-runs.test.ts __tests__/components/guided-monitoring.test.tsx __tests__/components/first-pulse-fixture.test.tsx`. Expect missing `guidance` or wrong primary link.
- [ ] **Implement** GET enrichment with `isFeatureEnabled('pulse_first_answer')`, `readUserPulseOptions` once, `readMonitoringSetupContext`, and `readMonitoringGuidanceFor`; on guidance read failure return explicit unavailable guidance alongside options/run. Flag-off omits the field. Log a fixed event without brand/answer data.
- [ ] **Implement** `RunProgress` pass-through and `GuidedRunProgress` shared action rendering. Apply current guidance when `!pinnedRun` and either no run is selected (ready/configure/unavailable) or the selected run matches `options.currentCanonicalId`; pinned/retest run rendering ignores current guidance. When flag-on guidance is unavailable suppress start/repair/retest in every case and show read-only status/refresh; keep confirmed run facts and pinned read-only links. Render the exact secondary answer link when needed. Keep existing confirmation/cancel focus and explicit start/repair/retest guards.
- [ ] **Pass** the red command plus `npm run test:unit -- __tests__/components/guided-monitoring.test.tsx __tests__/lib/pulse-availability.test.ts __tests__/api/user-pulse-runs.test.ts __tests__/lib/pulse-monitoring-read-view.test.ts`. Under flag off, compare the old fixture snapshot and API body unchanged.
- [ ] **Commit**

```powershell
git add -- lib/pulse/runs/read-view.ts 'app/api/dashboard/clients/[clientId]/pulse-runs/route.ts' components/pulse/RunProgress.tsx components/pulse/GuidedRunProgress.tsx __tests__/lib/pulse-monitoring-read-view.test.ts __tests__/api/user-pulse-runs.test.ts __tests__/components/guided-monitoring.test.tsx __tests__/components/first-pulse-fixture.test.tsx
git commit -m "feat(monitor): use shared first-answer guidance in guided monitoring"
```

## Task 6 · Prove bilingual recovery, accessibility and rollback

**Files**
- Modify: `__tests__/components/today-saved-work-render.test.tsx` (add fixture states), `tests/e2e/guided-monitoring.spec.ts` (add guidance API cases)
- Create: `tests/e2e/first-answer-recovery.spec.ts`, `docs/ux/first-answer-recovery-acceptance.md`
- Reuse: `scripts/ci/prepare-component-fixtures.mjs`, `__tests__/components/first-pulse-fixture.test.tsx`, existing `tests/e2e/sme-activation-today.spec.ts` fixture directory.

**Interfaces**
- Fixture states: `first-answer`, `first-progress`, `first-incomplete`, `first-absent`, `first-blocked`, `first-unavailable`, `first-work-secondary`, `first-sitefix-suppressed`. Each is a complete `WorkspaceHome` fixture with the real `BrandToday` renderer, labels and hrefs.
- New Playwright spec reads the existing `C8A_HTML_DIR` files and `AISO_FIRST_PULSE_HTML_DIR` fixtures. No new production route or flag behavior is invented for fixtures.

- [ ] **Write** fixture assertions in `today-saved-work-render.test.tsx` for each new state in both locales: exact action label, href, ordered secondary answer/work links, one primary link and no raw translation keys. Extend `guided-monitoring.spec.ts` API route stubs with guidance objects to prove the same action in the live component.
- [ ] **Write** `first-answer-recovery.spec.ts`: for each new Today state in both locales, 390 and 1440 px, light/dark (plus existing 320 px reflow check for long labels), run axe and assert no serious/critical findings, 44 px action targets, keyboard reachability, one primary link, focus visibility, no overflow and exact href. Assert `first-unavailable` has no start link, `first-absent` has no percentage claim, and `first-sitefix-suppressed` keeps monitoring ahead of a scan fix.
- [ ] **Fail** with `npm run test:unit -- __tests__/components/today-saved-work-render.test.tsx __tests__/components/guided-monitoring.test.tsx __tests__/ci/component-fixtures.test.ts` (add the new fixture state assertions to the existing component suite; the browser spec must fail until fixtures exist). Expect missing fixture files/markup.
- [ ] **Implement** fixture states and browser assertions only; do not change production behavior to satisfy fixtures. Use the existing production build CSS and component bundle preparation:

```powershell
npm run build
node scripts/ci/prepare-component-fixtures.mjs
$env:C8A_HTML_DIR = '.next/component-fixtures/C8A'
$env:C8A_CSS_PATH = '.next/component-fixtures/build.css'
$env:AISO_FIRST_PULSE_HTML_DIR = '.next/component-fixtures/AISO_FIRST_PULSE'
npm run e2e -- --project=chromium --project=mobile tests/e2e/first-answer-recovery.spec.ts tests/e2e/guided-monitoring.spec.ts
```

- [ ] **Write** `docs/ux/first-answer-recovery-acceptance.md` with: candidate revision/flags, migration ledger check (`123_pulse_usable_answers.sql` recorded and only `SELECT` granted), preview route smoke checks for Today + guided monitoring, browser command, both-locale/theme/width matrix, axe result, rollback exercise with `FEATURE_PULSE_FIRST_ANSWER=0`, and the explicit limitation that no production conversion lift or disposable Neon run is claimed unless executed. Include the no-go criteria from the spec.
- [ ] **Pass** the component command plus `npm run typecheck`, `npm run lint`, `npm run audit:text`, `CI=1 npm run test:unit -- --maxWorkers=4`, `git diff --check`. In an approved disposable integration environment apply migration 123 and verify the view/grants; do not point tests at production or a copied customer branch. Run Playwright only against generated fixtures or an approved preview.
- [ ] **Commit**

```powershell
git add -- __tests__/components/today-saved-work-render.test.tsx tests/e2e/first-answer-recovery.spec.ts tests/e2e/guided-monitoring.spec.ts docs/ux/first-answer-recovery-acceptance.md
git commit -m "test(recovery): cover first-answer states, accessibility and rollback"
```

## Release sequence

1. Merge/push Phase 2A first; start the Phase 2B-1 branch from that exact base. Confirm the migration number is still free.
2. Apply `123_pulse_usable_answers.sql` on the approved preview database and run `npm run migrate -- --verify`; confirm `security_invoker`, role grants and no data rewrite. Production builds should be blocked by the existing schema gate until the ledger records it.
3. Keep `FEATURE_PULSE_FIRST_ANSWER=0` while deploying code; verify Today, legacy WorkspaceHome and guided monitoring are unchanged.
4. Enable on an approved pilot/preview, run the bilingual/320–1440/theme/axe matrix and exercise each guidance state with controlled rows. Stop if a failed read shows zero, a retest appears as current, a competitor/node count changes, or a navigation triggers a write.
5. Rollback is the flag only. The additive view remains; no observation, run, report or published version is altered. A bad guidance rule is corrected in code or projection, not in historical data.
