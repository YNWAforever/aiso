# AISO Activation and Data Trust Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Take an owner from a free scan to an inspectable saved answer, explain stalled monitoring and count reviewed competitor identities consistently.

**Architecture:** Keep the existing signed claim, onboarding transaction, Pulse ledger and guided confirmation. Add scoped read-only Postgres views for usable evidence and competitor identities, then use the same facts in Today, live comparisons, weekly summaries and the admin directory. Keep account milestones and published reports unchanged.

**Tech Stack:** Node 24.x, Next.js 16 App Router, React 19, TypeScript, next-intl, Neon Postgres, Vitest, PGlite, Playwright and axe.

**Spec:** [Activation and data trust design](../specs/2026-12-16-activation-data-trust-design.md). Read both documents before execution.

> **Execution status:** Phase 2A (Tasks 1–3) is implemented and verified. Tasks 4–11 remain planned.

## Global Constraints

- Use Node 24.x, Next.js 16 App Router and `proxy.ts`. Read `CLAUDE.md` and the relevant local Next guides before coding. Add no runtime dependencies.
- Use Neon `db()` tagged templates. Bind `account_id` and `client_id` on tenant joins and effects. Use `resolveCommercialEntitlement` for gates. Never trust a browser-supplied account.
- Keep `en` and `zh-HK` in `messages/en.json` and `messages/zh-HK.json`. Use one primary action, 44 px targets, visible focus and announced status changes.
- Keep unknown, unavailable, locked, absent and measured zero distinct. Never start, repair, retest or purchase on navigation.
- Read flags on the server. Only the exact value `1` enables a flag. Never send raw answers, prompts, brand data, emails, tokens or URLs to funnel diagnostics.

## Review Focus

1. **Two tabs or slow authentication.** Each tab returns to its own scan. A late cookie cannot save the wrong result or loop on 403. Task 1.
2. **Lost response between claim and setup.** Retry binds the same account, scan and brand once even after the cookie is gone. Task 2.
3. **Overlapping legacy and canonical history.** A newer unresolved result cannot revive a stale verdict. Retests and outreach stay isolated. Task 4.
4. **Shared or self-referential aliases.** A label collision never credits two rivals or counts the owner's own brand as a rival. Task 5.
5. **Week rollover with a newer retest.** Today follows the current canonical run. A pinned historical run remains readable and cannot start a new one. Tasks 7–8.

---

## Execution base and file map

This is a proposed sequence. Begin after design review, in a clean checkout tracking the then-current `main`. The reference is `origin/main` at `f708675a`. The audit branch `39c84151` has 270 fewer upstream commits. Compare the eventual disposition of PR #353 with the current files before porting any UI changes. Do not reset, stage or stash unrelated work.

| Increment | Code boundaries | Deliverable |
| --- | --- | --- |
| A · Tasks 1–3 | `components/result/`, `lib/onboarding/`, `app/api/onboarding/complete/`, `components/onboarding/` | Sign in, attach the right scan once, resume and open its workspace. |
| B · Tasks 4–8 | `supabase/migrations/`, `lib/pulse/`, `lib/workspace/`, `lib/view-models/`, `components/pulse/`, `components/dashboard/today/` | Shared evidence, comparable totals and a safe next action. |
| C · Tasks 9–11 | `lib/admin/`, `app/admin/`, `lib/telemetry/`, `tests/e2e/`, `docs/ux/` | Account-scoped triage, cohort measurement and release evidence. |

Check `git status --short --branch`, `git log -1 --oneline` and `git ls-tree -r --name-only HEAD supabase/migrations | Select-Object -Last 3`. At the reference, `122_outreach_pitch_drafts.sql` is last. Reserve `123_pulse_evidence_projections.sql` only if still free. Update all fixture references together if the number changes. Follow [development procedures](../../development.md) for prerequisites and disposable database tests.

Each task includes a failing assertion, the expected failure, a minimal change, a verification command and a scoped commit. Run commands from the repository root in PowerShell. The snippets express test assertions for the named fixtures. Run the same command before and after the change. Any unrelated failure or skipped suite is a separate result. Commit only the listed paths in the clean execution checkout. For tasks touching copy, `messages/en.json` and `messages/zh-HK.json` travel together. Use the spec's bilingual copy table for assertions.

## Increment A — Scan continuity

### Task 1 · Sign in even if saving fails

**Files** — Modify `lib/flags.ts`, `.env.example`, `app/[lang]/result/[id]/page.tsx`, `components/result/ResultClient.tsx`, `components/result/AccountUnlockCard.tsx`, `components/result/ClaimScanOnReturn.tsx` and both catalogues. Test `__tests__/lib/flags.test.ts`, `__tests__/result-page-access.test.ts`, `__tests__/components/account-unlock-continuation.test.ts`, `__tests__/components/claim-scan-on-return.test.ts`, `__tests__/components/scan-claim-retry.test.ts` and `__tests__/components/result-layout.test.tsx`.

**Interfaces** — Consume `prepareAccountUnlock(scanId: string, lang: string): Promise<AccountUnlockContinuation>` and `requestScanClaim(scanId: string, lang: string, renewIntent?: boolean): Promise<Response>`. Add `ResultContinuation = 'signed_out' | 'save' | 'owner' | 'inaccessible' | 'unavailable'` and optional `continuation?: ResultContinuation` to `ResultClient`. Add `unlockNext(lang: string, scanId: string, prepared: AccountUnlockContinuation | null): string` to the card. Omission preserves the old experience.

- [ ] **Write** `uses plain result before readiness` for both providers, both locales, a blocked popup and a preparation promise resolved after the click. Verify `expect(unlockNext('en', scanId, null)).toBe('/en/result/' + scanId)`. A ready claim alone appends `?claim=1`. Simulate tab B replacing tab A's cookie. Assert `expect(automaticClaims).toEqual([scanA])`, `expect(renewals).toEqual([])` until an explicit retry. Cover 401, 403, 404, owned 409, 429, 500, 503 and malformed responses.
- [ ] **Fail** with `npm run test:unit -- __tests__/components/account-unlock-continuation.test.ts __tests__/components/claim-scan-on-return.test.ts __tests__/components/scan-claim-retry.test.ts __tests__/components/result-layout.test.tsx __tests__/result-page-access.test.ts __tests__/lib/flags.test.ts`. Expect missing `unlockNext`, disabled sign-in or incorrect 403 recovery.
- [ ] **Implement** server flag `activation_continuity` (`FEATURE_ACTIVATION_CONTINUITY`). Distinguish missing scan, failed lookup and unavailable profile in the cached result loader and metadata. Use `canViewFullResult` and send no owner data in public states. Only the signed-out card prewarms the intent. Freeze the click destination, retain authentication busy and email validity guards, and keep popup launch synchronous.
- [ ] **Implement** the spec's claim matrix in `ClaimScanOnReturn`. One active request per scan, one automatic attempt on `?claim=1` for a signed-in unowned result, explicit renewal after 403 and a read-only reload after an uncertain write. Respect `Retry-After`. Do not manufacture `signup_succeeded` from claim statuses. Keep the existing signed cookie format, rate limit, auth allowlist and claim endpoints.
- [ ] **Pass** the failing command and `npm run test:unit -- __tests__/components/account-unlock-card.test.ts __tests__/api/scan-claim-recovery.test.ts __tests__/api/scan-claim-intent.test.ts __tests__/api/scan-claim.test.ts __tests__/lib/auth-return-to.test.ts`. Require one successful effect at most and no private props across accounts.
- [ ] **Commit** in the clean execution checkout.

```powershell
git --literal-pathspecs add -- lib/flags.ts .env.example 'app/[lang]/result/[id]/page.tsx' components/result/ResultClient.tsx components/result/AccountUnlockCard.tsx components/result/ClaimScanOnReturn.tsx messages/en.json messages/zh-HK.json __tests__/lib/flags.test.ts __tests__/result-page-access.test.ts __tests__/components/account-unlock-continuation.test.ts __tests__/components/claim-scan-on-return.test.ts __tests__/components/scan-claim-retry.test.ts __tests__/components/result-layout.test.tsx
git commit -m "fix(auth): keep sign-in available and recover scan saves explicitly"
```

### Task 2 · Resume a claimed scan without spending another intent

**Files** — Modify `app/api/onboarding/complete/route.ts`, `lib/onboarding/store.ts`, `__tests__/api/onboarding-flow.test.ts`, `__tests__/lib/onboarding-store-sql.test.ts` and `__tests__/integration/first-run-journey.test.ts`.

**Interfaces** — Keep `ownedOnboardingScan(scope: OnboardingScope, scanId: string): Promise<boolean>` and `completeOnboarding(scope: OnboardingScope, input: OnboardingInput, generate?: ((input: OnboardingInput) => Promise<string>) | null)`. Add `readOnboardingScan(scope: OnboardingScope, scanId: string, allowUnowned: boolean): Promise<OnboardingScan | null>` in the store. `OnboardingScan` has nullable string fields `clientId`, `domain`, `industry`, `region`. The server alone decides `allowUnowned` using the verified intent. A failed read throws.

- [ ] **Write** `continues after claim cleared cookie`. Given a session-owned unassigned scan, assert `expect(response.status).toBe(200)`, `expect(consume).not.toHaveBeenCalled()` and `expect(claim).not.toHaveBeenCalled()`. For an unowned scan, missing, replayed or cross-scan intent still yields 403. Verify `consume → claim → complete` for a valid intent. A failed ownership read yields 503 without a write.
- [ ] **Write** `keeps association atomic on retry` in PGlite and the disposable first-run suite. Assert `expect([brands, links, progressRows]).toEqual([1, 1, 1])` after a lost response. A second client, a changed host or a foreign account cannot rebind the scan. `expect(trialAfter).toEqual(trialBefore)` on refusal. Test identical intent replay, different request hash and two concurrent attempts on disposable Postgres.
- [ ] **Fail** with `npm run test:unit -- __tests__/api/onboarding-flow.test.ts __tests__/lib/onboarding-store-sql.test.ts`. Expect 403 after an already successful claim or acceptance of a mismatched host.
- [ ] **Implement** matching saved-progress recovery first, then session-owned readback. Only an unowned-to-owned transition may call the existing intent verifier, one-use consumer and claim helper. Keep 401, opaque 403, 404, 409, 500 and 503 meanings. Preserve `BRAND_LIMIT_REACHED` and existing conflict codes. Keep ownership readback valid across presentation flag rollback.
- [ ] **Implement** scan/client validation and the final association guard within `initializeOnboarding`'s existing transaction. Compare normalized hosts using `onboardingDomain` for a new attachment. Reject mismatched or missing hosts as `409 SCAN_DOMAIN_MISMATCH` before trial, brand and seed effects. Never change an existing association or invalidate an exact saved replay. Return an authorized existing link only after verifying the joined client account. Keep the mismatch recovery option available to an older draft even when presentation rolls back.
- [ ] **Pass** both unit files plus `npm run test:unit -- __tests__/api/onboarding.test.ts __tests__/lib/onboarding-store-contract.test.ts __tests__/security/scan-claim-attempt.test.ts`. Run `node scripts/ci/run-exact-target-suites.mjs` in the approved disposable CI environment and require the first-run journey suite to execute.
- [ ] **Commit** the ownership boundary and regression tests.

```powershell
git --literal-pathspecs add -- app/api/onboarding/complete/route.ts lib/onboarding/store.ts __tests__/api/onboarding-flow.test.ts __tests__/lib/onboarding-store-sql.test.ts __tests__/integration/first-run-journey.test.ts
git commit -m "fix(onboarding): resume session-owned scans and guard the brand association"
```

### Task 3 · Confirm missing identity and open the exact workspace

**Files** — Create `lib/onboarding/continuation.ts`. Modify `app/[lang]/result/[id]/page.tsx`, `components/result/ResultClient.tsx`, `app/[lang]/onboarding/page.tsx`, `components/onboarding/OnboardingWizard.tsx`, `lib/auth-return-to.ts`, both catalogues and the test files in the commit.

**Interfaces** — Consume Task 2's `readOnboardingScan`, `onboardingDomain(value: string): string | null` and `OnboardingProgress`. Produce `workspaceAfterSetup(lang: string, clientId: string, scanId: string | null): string` and `stepAfterName(initialDomain: string, editedDomain: string, includeScan: boolean): 2 | 3` in the new helper. Pass an owner-only `workspaceHref?: string` to `ResultClient`. The onboarding page passes `scanState?: 'available' | 'missing' | 'unavailable'` to the wizard.

- [ ] **Write** `confirms brand before skipping a known site`. Assert `expect(initialBrand).toBe('')`, `expect(stepAfterName('example.hk','example.hk',true)).toBe(3)` and `expect(stepAfterName('example.hk','other.hk',true)).toBe(2)`. Check invalid site, no scan, missing prefill, stale draft, assistant review, keyboard Enter and Back. Preserve existing `draft.step`, edited text, partial state and attempt identity for valid drafts.
- [ ] **Write** `returns to the associated scan after authentication`. Expect `safeReturnTo(workspaceAfterSetup('zh-HK', clientId, scanId),'zh-HK')` to equal `` `/zh-HK/dashboard/${clientId}?step=overview&scanId=${scanId}` ``. Reject repeated parameters. Test owner-linked and unassigned results, cross-tenant IDs and an intentionally omitted scan.
- [ ] **Fail** with `npm run test:unit -- __tests__/onboarding-page.test.ts __tests__/components/onboarding-wizard-bilingual.test.tsx __tests__/components/onboarding-server-errors.test.ts __tests__/lib/auth-return-to.test.ts __tests__/components/result-layout.test.tsx __tests__/result-page-access.test.ts`. Expect the generic dashboard link, lost `overview` or redundant domain step.
- [ ] **Implement** the owner routes and prefill in the two pages using the same scoped lookup. Route a verified linked scan to its workspace. Otherwise start with the editable name and visible site. Skip the unchanged known site only after confirmation. Keep the assistant, domain checks and manual fallback. Restore or omit an edited scan before submission and translate `SCAN_DOMAIN_MISMATCH`. Never silently clear an ambiguous submitted payload.
- [ ] **Implement** the success, recovered-ready and deferred destinations using server-confirmed IDs. On a reload, use the server's verified scan association from Task 2. With a saved draft and an uncertain submission, reuse the wizard's original-payload recovery path with `deferQuestions: true` and the original key. Never post automatically on page load. Preserve the safe explicit `overview` alias on brand routes in `safeReturnTo`. Accept a single valid `no_overview` result filter on Observations links, which the served page reads as v2.
- [ ] **Pass** the failing command plus `npm run test:unit -- __tests__/lib/onboarding-browser-draft.test.ts __tests__/lib/onboarding-schema.test.ts __tests__/components/portfolio-activation.test.tsx __tests__/lib/message-catalogue-parity.test.ts` and `npm run audit:text`. Require both locale paths and no duplicate completion action.
- [ ] **Commit** the scan-aware handoff.

```powershell
git --literal-pathspecs add -- lib/onboarding/continuation.ts 'app/[lang]/result/[id]/page.tsx' components/result/ResultClient.tsx 'app/[lang]/onboarding/page.tsx' components/onboarding/OnboardingWizard.tsx lib/auth-return-to.ts messages/en.json messages/zh-HK.json __tests__/onboarding-page.test.ts __tests__/components/onboarding-wizard-bilingual.test.tsx __tests__/components/onboarding-server-errors.test.ts __tests__/lib/auth-return-to.test.ts __tests__/components/result-layout.test.tsx __tests__/result-page-access.test.ts
git commit -m "feat(onboarding): confirm missing identity and retain the selected scan"
```

## Increment B — Evidence, comparison and recovery

### Task 4 · Establish the usable answer contract

**Files** — Create `supabase/migrations/123_pulse_evidence_projections.sql`, `lib/pulse/answer-evidence.ts` and `__tests__/lib/answer-evidence-sql.test.ts`. Modify `lib/flags.ts`, `.env.example`, `__tests__/lib/flags.test.ts` and `__tests__/lib/pulse-evidence-boundaries.test.ts`. Complete the same unshipped migration in Task 5 before applying it outside disposable fixtures.

**Interfaces** — Consume `PulseScope = { accountId: string, clientId: string }` and `currentScanWeek(now?: Date): string`. Export `AnswerRef = { observationId: string, week: string, runId: string | null, recordedAt: string }`, `AnswerEvidence = { first: AnswerRef | null, latest: AnswerRef | null, current: AnswerRef | null }` and `readAnswerEvidence(scope: PulseScope, week: string): Promise<AnswerEvidence | null>`. A missing brand returns null. Read failures throw to the caller's unavailable boundary.

- [ ] **Write** `returns an inspectable non-mention` with one definite negative, one positive and two tenants. Assert `expect(evidence.first?.observationId).toBe(negativeId)`, `expect(evidence.current?.runId).toBe(canonicalId)` and `expect(foreign).toBeNull()`. Empty success returns `{ first: null, latest: null, current: null }`. Exercise equal timestamps, no current answer and failed SQL.
- [ ] **Write** `ranks evidence before deciding usability`. Seed a legacy success masked by an unresolved canonical row, a blank body, declined observation, missing or mismatched accepted attempt, unclassified answer, null verdict, unresolved literal conflict, retest and outreach. Assert `expect(usableIds).toEqual([])`. Compare selected IDs with `loadObservationSnapshot` v2 and open each qualifying detail through `loadObservationDetail`. Preserve existing account activation tests.
- [ ] **Fail** with `npm run test:unit -- __tests__/lib/answer-evidence-sql.test.ts __tests__/lib/pulse-evidence-boundaries.test.ts __tests__/lib/flags.test.ts`. Expect the missing view or reader.
- [ ] **Implement** `pulse_usable_answers` with `security_invoker = true`. Project `account_id, client_id, observation_id, run_id, scan_week, platform, prompt_id, recorded_at, brand_mentioned, competitors_mentioned`. Follow the ranking in `lib/observations/store.ts` and the eligibility conditions in the spec. Require the accepted attempt to match item, tenant, client and saved body. Avoid exposing raw text to consumers. Mirror migration 119's public revocation and `aeo_app` select-only grants.
- [ ] **Implement** the three references in one scoped statement with deterministic `(recorded_at, observation_id)` ordering. Within the requested week, use that week's canonical run ID when present, otherwise select eligible legacy rows. A current run without a usable answer returns `current: null` even if earlier evidence exists. Add `pulse_data_trust` (`FEATURE_PULSE_DATA_TRUST`) default off. Keep `readActivation` and the public overview contract unchanged. Use fixtures based on `__tests__/lib/pulse-evidence-boundaries.test.ts` with migration 119 applied first.
- [ ] **Pass** the failing command plus `npm run test:unit -- __tests__/lib/activation.test.ts __tests__/lib/activation-progress.test.ts __tests__/observations/store.test.ts __tests__/api/observation-detail.test.ts __tests__/security/tenancy-inventory.test.ts`. Verify a failed read never creates empty evidence.
- [ ] **Commit** the local projection and fixtures. Keep the migration private to the feature branch until Task 5 completes.

```powershell
git add -- supabase/migrations/123_pulse_evidence_projections.sql lib/pulse/answer-evidence.ts lib/flags.ts .env.example __tests__/lib/flags.test.ts __tests__/lib/answer-evidence-sql.test.ts __tests__/lib/pulse-evidence-boundaries.test.ts
git commit -m "feat(pulse): derive scoped first and latest usable answer references"
```

### Task 5 · Resolve identities once for Monitor, benchmark, combined report and CSV

**Files** — Complete `supabase/migrations/123_pulse_evidence_projections.sql`. Create `lib/pulse/competitor-evidence.ts` and `__tests__/lib/competitor-evidence-sql.test.ts`. Modify `lib/workspace/load-owned-pulse.ts`, `lib/pulse/share-of-voice.ts`, `lib/view-models/pulse.ts`, `components/pulse/MonitorSignals.tsx`, `components/pulse/ShareOfVoiceBenchmark.tsx`, both catalogues and the tests listed below.

**Interfaces** — Create `readCompetitorEvidence(sql: ReturnType<typeof db>, scope: PulseScope, weeks: 4 | 8): Promise<CompetitorEvidence | null>`. `CompetitorEvidence` has `brandName: string`, `refs: CompetitorRef[]`, `weeks: string[]`, `answers: SovAnswer[]` and `ambiguous: boolean`. Return one row per eligible answer with distinct resolved labels, including an empty array for answers without rivals. Retain `readShareOfVoice(sql, accountId, clientId): Promise<ShareOfVoiceView | null>` and `shareOfVoiceCsv(view: ShareOfVoiceView): string`. Add optional `weeks` and `ambiguous` to the Monitor comparison read and `ambiguous` to `ShareOfVoiceView`.

- [ ] **Write** `counts a bilingual rival once per answer` in PGlite. Use the three-answer fixture in the spec. Assert `expect(cell).toEqual({ mentions: 2, answers: 3, share: 66.7 })`, `expect(csv).toContain('Morgan Stanley,competitor,2,3,66.7')` and the same combined report counts via `buildCombinedPulseView`. With the alias removed, expect counts `[1, 2]`. Store original answer arrays and compare them after the alias edit.
- [ ] **Write** `resolves competing keys independently of order`. Cover full-width forms, whitespace, mixed case, self aliases, an exact name also used as an alias, two aliases with the same key, archived aliases, a legacy-only name and a second tenant with different configuration. Expect `ambiguous === true` only for an encountered shared alias, no double credit, no self entry and an unchanged denominator. Check missing week, four versus eight weeks, zero denominator, genuine 0%, CSV formula escaping and failed reads.
- [ ] **Fail** with `npm run test:unit -- __tests__/lib/competitor-evidence-sql.test.ts __tests__/lib/share-of-voice.test.ts __tests__/components/monitor-signals.test.tsx __tests__/components/share-of-voice-benchmark.test.tsx __tests__/reports/combined.test.ts`. Expect split labels or missing SQL views.
- [ ] **Implement** two invoker views with the same grants as Task 4. `pulse_competitor_forms(account_id, client_id, form_key, subject_key, label, kind)` resolves one row per key, with `kind` in `self`, `name`, `alias`, `ambiguous`. Apply the spec priority and the existing caps of 10 names and 5 aliases. Order active rows by `(created_at, id)`, then legacy names by array position. Deduplicate normalized names before the cap. Verify parity with `mergeCompetitorRefs` on unambiguous input. Test that a legacy spelling already covered by a reviewed alias adds no second row.
- [ ] **Implement** `pulse_answer_competitors(account_id, client_id, observation_id, scan_week, platform, subject_key, label, kind)` from `pulse_usable_answers`. Deduplicate by observation and subject, omit self and retain an ambiguous marker without an attributed subject. For an unknown key select the minimum trimmed observed spelling under `COLLATE "C"` across the requested scope. Group on keys before applying display names. Do not include markers in counts.
- [ ] **Wire** the flagged readers to the same scoped projection. Obtain configured names even when they have no hits. Join question text only in the eight-week owner read. Avoid running the old alias map a second time on resolved labels. Keep `withSignals=false` cheap. Show measured dates, denominator and the translated review hint. The combined report and CSV already consume `readShareOfVoice`. Leave `lib/monthly-report/narrative.ts` unchanged.
- [ ] **Pass** the failing command plus `npm run test:unit -- __tests__/lib/monitor-signals.test.ts __tests__/lib/pulse-view.test.ts __tests__/api/share-of-voice.test.ts __tests__/components/combined-report.test.tsx __tests__/lib/pulse-evidence-boundaries.test.ts __tests__/scripts/schema-gate.test.ts`. Validate that both flag states render and that changing an alias only regroups live reads.
- [ ] **Commit** the complete migration and consumers together. Freeze the migration after first shared application.

```powershell
git add -- supabase/migrations/123_pulse_evidence_projections.sql lib/pulse/competitor-evidence.ts lib/workspace/load-owned-pulse.ts lib/pulse/share-of-voice.ts lib/view-models/pulse.ts components/pulse/MonitorSignals.tsx components/pulse/ShareOfVoiceBenchmark.tsx messages/en.json messages/zh-HK.json __tests__/lib/competitor-evidence-sql.test.ts __tests__/lib/share-of-voice.test.ts __tests__/components/monitor-signals.test.tsx __tests__/components/share-of-voice-benchmark.test.tsx __tests__/reports/combined.test.ts
git commit -m "fix(pulse): count reviewed competitor identities once per saved answer"
```

### Task 6 · Align weekly rollups without changing the brand score

**Files** — Modify `lib/pulse/summary.ts` and its five production callers in the commit. Update every direct test caller listed there. Add parity assertions to `__tests__/lib/competitor-evidence-sql.test.ts` and `__tests__/integration/pulse-summary.test.ts`.

**Interfaces** — Change `computeWeeklySummary(sql: ReturnType<typeof db>, input: PulseScope & { scanWeek: string }): Promise<WeeklySummaryResult>`. Consume Task 5's `pulse_answer_competitors`. Preserve `scanWeek`, `platformRows` and `aggregateRows` in the result.

- [ ] **Write** `weekly and live mention counts agree`. Seed the same three usable answers over two platforms. Assert `expect(aggregate.top_competitors).toEqual({ 'Morgan Stanley': 2 })`, `expect(platformCounts).toEqual([1, 1])` and a second invocation leaves one aggregate. Use a nonblank fixture body for classified rows. Check `total_queries`, `brand_mentions`, `sov_score` and `avg_sentiment_score` before and after the flag change for equality.
- [ ] **Write** `wrong account cannot refresh a summary`. Assert `expect(foreign.aggregateRows).toBe(0)` and unchanged data for the real account. Check a Wednesday input maps to Monday, empty competitors stay empty, disabled mode preserves old grouping, and only one tagged statement executes per rollup.
- [ ] **Fail** with `npm run test:unit -- __tests__/lib/competitor-evidence-sql.test.ts __tests__/lib/pulse-summary.test.ts`. Expect duplicate tallies or an unscoped write.
- [ ] **Implement** account binding on both code paths. Source it from `client.account_id` in the cron route, `run.accountId` in the worker and `scope.accountId` in the other callers. Gate the new aggregation on the server. Group distinct eligible observations per key, week and platform with the existing all-platform grouping set. Join the resulting JSON to the untouched brand rollup. Preserve null-safe platform joins and the existing conflict target. Never unnest names into the brand denominator.
- [ ] **Pass** the failing command plus `npm run test:unit -- __tests__/lib/pulse-evidence-boundaries.test.ts __tests__/lib/outreach/isolation.test.ts __tests__/lib/pulse-worker.test.ts __tests__/lib/pulse-saved-repair.test.ts __tests__/api/pulse-run.test.ts __tests__/monthly-report/movement.test.ts __tests__/monthly-report/snapshot-view.test.tsx`. Run `npm run test:integration -- __tests__/integration/pulse-summary.test.ts __tests__/integration/pulse-runs.test.ts __tests__/integration/share-of-voice.test.ts` only against the disposable harness. Verify both flag modes and no snapshot changes.
- [ ] **Commit** the signature and all callers in one change.

```powershell
git add -- lib/pulse/summary.ts app/api/pulse/run/route.ts lib/pulse/runs/identity-repair.ts lib/pulse/runs/saved-repair.ts lib/pulse/runs/service.ts lib/pulse/runs/worker.ts __tests__/lib/competitor-evidence-sql.test.ts __tests__/lib/pulse-summary.test.ts __tests__/lib/pulse-evidence-boundaries.test.ts __tests__/lib/outreach/isolation.test.ts __tests__/integration/pulse-summary.test.ts __tests__/integration/pulse-runs.test.ts __tests__/local-persistence/audit-remediation.test.ts
git commit -m "fix(pulse): scope weekly competitor rollups to eligible answers and account"
```

### Task 7 · Derive the next action from current evidence

**Files** — Create `lib/view-models/monitoring-guidance.ts` and `__tests__/lib/monitoring-guidance.test.ts`. Modify `lib/workspace/load-owned-workspace.ts`, `lib/view-models/workspace-home.ts`, `lib/view-models/primary-next-step.ts`, `lib/view-models/today.ts` and the three existing view-model tests in the commit.

**Interfaces** — Export the existing non-null setup shape as `MonitoringSetup`. Define `MonitoringFacts` with `week: string`, `setup: MonitoringSetup`, `availability: PulseAvailability`, `currentCanonicalId: string | null`, `run: Pick<UserPulseRun, 'id' | 'week' | 'coverage'> | null` and `evidence: AnswerEvidence`. Export `deriveMonitoringGuidance(facts: MonitoringFacts | null): MonitoringGuidance`. Return `{ state: MonitoringState, reason?: PulseBlockReason | 'unknown', answer: AnswerRef | null }`. `MonitoringState` is `unavailable | progress | incomplete | unclassified | absent | answer | review | existing | blocked | resume | configure | ready`. These values follow the spec table in order. `null` facts mean unavailable. Omit the optional field entirely for legacy callers.

- [ ] **Write** one parameterized case per table row in `chooses one monitoring action`. Assert `expect(deriveMonitoringGuidance(allAbsent).state).toBe('absent')`, `expect(deriveMonitoringGuidance(mixedPendingFailed).state).toBe('progress')` and `expect(deriveMonitoringGuidance(null).reason).toBe('unknown')`. A partial run with usable evidence retains an answer reference. All eight `PulseBlockReason` values have cases. Cover a confirmed 0% verdict and a mismatch between counts and manifest.
- [ ] **Write** `respects the UTC week and brand age`. Use Monday `2026-12-14` and a canonical run followed by a retest, then advance to `2026-12-21`. Expect no previous-week completion as this week's answer. At 167 hours with onboarding progress, guidance outranks a generic site fix. At 168 hours, ordinary work priority resumes. Test the source, draft, saved-work, specific blocker and included starter-question exceptions.
- [ ] **Fail** with `npm run test:unit -- __tests__/lib/monitoring-guidance.test.ts __tests__/lib/primary-next-step.test.ts __tests__/lib/workspace-home.test.ts __tests__/lib/today.test.ts`. Expect missing projection or a generic destination where a scoped one is required.
- [ ] **Implement** `withActivation?: boolean` on `loadOwnedWorkspace`. When enabled after ownership, retain week, current ID and availability from the existing options read, and brand creation time and onboarding presence from the existing scoped reads. Use `readAnswerEvidence` once. Match `maintenance.latestRun` against the same current ID and week. Validate `coverageFromCounts` and detect inconsistent snapshots. Never infer no run from a read failure or fall back to a retest.
- [ ] **Implement** `guidance?: { facts: MonitoringFacts | null, firstWeek: boolean }` as an internal input to `projectPrimaryNextStep` and a compact presentation result on `WorkspaceHome`. Keep the existing kinds. Map progress to `review_run`, recovery to scoped run filters, answer to `review_results`, and blockers to `monitoring_status`. Use `monitoringHref`, `monitoringRunLinks`, `observationsHref` and `gettingStartedHref`. Add display keys `progress`, `savedAnswer`, `reviewChecks` and `reviewEvidence`. Update `NextStepKey` and Today priority selection together. No additional public overview fields.
- [ ] **Pass** the failing command and `npm run test:unit -- __tests__/lib/daily-work.test.ts __tests__/lib/pulse-availability.test.ts __tests__/lib/pulse-monitoring-read-view.test.ts __tests__/components/today-saved-work-render.test.tsx`. Assert exact localized destinations and identical legacy output for omitted guidance.
- [ ] **Commit** the producer and projection before enabling the UI.

```powershell
git add -- lib/view-models/monitoring-guidance.ts lib/workspace/load-owned-workspace.ts lib/view-models/workspace-home.ts lib/view-models/primary-next-step.ts lib/view-models/today.ts __tests__/lib/monitoring-guidance.test.ts __tests__/lib/primary-next-step.test.ts __tests__/lib/workspace-home.test.ts __tests__/lib/today.test.ts
git commit -m "feat(today): derive one monitoring action from the current run and saved evidence"
```

### Task 8 · Connect Today, guided progress and answer detail

**Files** — Modify the two dashboard landing pages, `components/dashboard/today/BrandToday.tsx`, the Pulse options GET, `lib/pulse/runs/read-view.ts`, `components/pulse/RunProgress.tsx`, `components/pulse/GuidedRunProgress.tsx`, both catalogues and the tests in the commit.

**Interfaces** — Both SME pages opt into Task 7 via `withActivation`. The authorized options GET may add `guidance?: MonitoringGuidance` for the current canonical scope only. `readMonitoringOptions(value: unknown): MonitoringOptions` validates its discriminant, reason, IDs, dates and matching week/run. Retain existing `UserPulseRun`, `start`, `repair` and confirmation interfaces. No additional write endpoint.

- [ ] **Write** `opens the saved answer from either brand landing` and `does not spend on navigation`. Expect `primaryLinks` to have length one, `href` to contain the exact run, week and observation and `expect(writeRequests).toHaveLength(0)` on initial display and refresh. Simulate a changed allowance, a superseded response, a pinned older run and a later retest. Confirm malformed evidence never yields a link or spend.
- [ ] **Fail** with `npm run test:unit -- __tests__/workspace-home-page.test.tsx __tests__/portfolio-page.test.tsx __tests__/components/today-render.test.tsx __tests__/components/guided-monitoring.test.tsx __tests__/api/user-pulse-runs.test.ts __tests__/lib/pulse-monitoring-read-view.test.ts`. Expect the old generic link or missing blocker.
- [ ] **Implement** the optional owner read on both Today entry points. In the options GET, run `authorizeUserPulse` first. Use `options.prompts` and `options.contextConfirmed` plus the scoped onboarding prompt status and entitlement for `MonitoringSetup`. Read the current canonical run with `readUserPulseRun` only when its ID exists and differs from `latest`. Combine with Task 4's answer read. Keep polling bounded and `no-store`. Match new guidance to the selected run in `RunProgress`. Do not apply current evidence to a pinned run, a retest or a stale response. Preserve the existing abort and backoff behavior.
- [ ] **Render** the hero and guided panel with one primary action, real counts, the dated secondary answer link when applicable, and an explicit blocker. Use the existing confirmation signature and revalidate eligibility at execution. Keep an all-absent completion separate from a confirmed non-mention. Translate action labels and status copy in both locales. Preserve focus on confirmation cancel and restore it to the panel heading after work completes.
- [ ] **Pass** the failing command plus `npm run test:unit -- __tests__/components/observation-page.test.tsx __tests__/components/observation-sme.test.tsx __tests__/lib/message-catalogue-parity.test.ts __tests__/lib/auth-return-to.test.ts` and `npm run audit:text`. Require the closed flag to issue no new queries.
- [ ] **Commit** both Today paths and the existing run controller together.

```powershell
git --literal-pathspecs add -- 'app/[lang]/dashboard/page.tsx' 'app/[lang]/dashboard/[clientId]/page.tsx' components/dashboard/today/BrandToday.tsx 'app/api/dashboard/clients/[clientId]/pulse-runs/route.ts' lib/pulse/runs/read-view.ts components/pulse/RunProgress.tsx components/pulse/GuidedRunProgress.tsx messages/en.json messages/zh-HK.json __tests__/workspace-home-page.test.tsx __tests__/portfolio-page.test.tsx __tests__/components/today-render.test.tsx __tests__/components/guided-monitoring.test.tsx __tests__/api/user-pulse-runs.test.ts __tests__/lib/pulse-monitoring-read-view.test.ts
git commit -m "feat(monitor): guide owners to progress, recovery or a verified saved answer"
```

## Increment C — Operations and release

### Task 9 · Show activation health within one authorized account

**Files** — Create `lib/admin/activation-health.ts` and `__tests__/lib/admin-activation-health.test.ts`. Modify `lib/admin/directory-schema.ts`, `lib/admin/directory.ts`, `app/admin/page.tsx`, `app/api/admin/directory/route.ts`, `components/admin/AdminDirectory.tsx`, both catalogues and the test files listed in the commit.

**Interfaces** — Keep `DIRECTORY_VIEWS` as the unscoped list. Extend `DirectoryView` with `'activation'` and add `directoryViewsFor(accountId: string | null, enabled: boolean): readonly DirectoryView[]`. `readActivationHealth(query: DirectoryQuery & { accountId: string }, now: Date): Promise<DirectoryResult | null>` is internal to the guarded directory. Null means unknown account. Export only `id`, `account_id` and `DIRECTORY_COLUMNS.activation` fields `brand`, `state`, `reason`, `week`, `active`, `expected`, `saved`, `classified`, `unresolved`, `first_useful_at`, `last_useful_at`.

- [ ] **Write** `limits activation health to an authorized scope`. Assert `expect(statuses).toEqual([401, 403, 400, 404, 503])` for anonymous, member, missing account ID, unknown account and failed store. Also cover duplicate and malformed scope, flag-off 404, admin-session outage, unscoped navigation, `no-store`, and page-level denial before SQL. Ensure `expect(read).not.toHaveBeenCalled()` on denials.
- [ ] **Write** `paginates before loading evidence`. Seed 26 active brands with tied timestamps and a second account. Expect page lengths `[25, 1]`, no duplicate IDs, literal `%` search, bounded statement count independent of page length and no other account's data. Compare the states with Task 7 for the same facts. A count mismatch marks only its brand unavailable. Inspect serialized keys and access logs for forbidden content.
- [ ] **Fail** with `npm run test:unit -- __tests__/lib/admin-activation-health.test.ts __tests__/api/admin-directory.test.ts __tests__/admin-page.test.tsx __tests__/components/admin-directory.test.tsx __tests__/lib/admin-directory-sql.test.ts`. Expect a rejected view or missing scope guard.
- [ ] **Implement** the explicit account-only view after `requireAdmin` and `requireApiAdmin`. Preserve duplicate parameters until validation. Keep `DIRECTORY_VIEWS` behavior on existing pages. Pass server availability into the client. Reset to `accounts` when clearing scope. Use the existing error envelope, translated loading, empty and unavailable states, metadata-only audit logging and the same account filter on the Runs link.
- [ ] **Implement** bounded batch reads for commercial state, active monitoring prompts, weekly reservations, canonical manifests and item counts, legacy presence, and Task 4's first and last usable references. Select the account's active brands by `(created_at desc, id desc)` with `PAGE_SIZE + 1` before expanding facts. Use `resolveCommercialEntitlement`, `pulseManifestFor`, `pulsePlatformsFor`, `userPulseBudget`, `coverageFromCounts`, `derivePulseAvailability` and `deriveMonitoringGuidance`. Reuse the reservation and unreserved-run rules in `readUserPulseOptions`. Do not call it once per brand.
- [ ] **Pass** the failing command and `npm run test:unit -- __tests__/lib/admin-guard.test.ts __tests__/security/tenancy-inventory.test.ts __tests__/lib/message-catalogue-parity.test.ts`. For a run, `saved = succeeded`, `unresolved = succeeded - classified`. Without a current manifest, actual run counts are null. Keep eligibility and usable evidence distinct from completion.
- [ ] **Commit** the read-only admin view.

```powershell
git add -- lib/admin/activation-health.ts lib/admin/directory-schema.ts lib/admin/directory.ts app/admin/page.tsx app/api/admin/directory/route.ts components/admin/AdminDirectory.tsx messages/en.json messages/zh-HK.json __tests__/lib/admin-activation-health.test.ts __tests__/api/admin-directory.test.ts __tests__/admin-page.test.tsx __tests__/components/admin-directory.test.tsx __tests__/lib/admin-directory-sql.test.ts
git commit -m "feat(admin): show account-scoped activation and monitoring health"
```

### Task 10 · Measure mature cohorts without counting clicks as success

**Files** — Create `lib/telemetry/activation-cohorts.ts` and `__tests__/lib/activation-cohorts.test.ts`. Modify `lib/admin/directory-schema.ts`, `app/api/admin/directory/route.ts`, `components/admin/AdminDirectory.tsx`, both catalogues and their API and component tests.

**Interfaces** — `readActivationCohorts(accountId: string, observedAt: Date): Promise<ActivationCohort[]>`. Each row has `week: string`, counts `brands`, `usefulWithin7d`, `noStart`, `matureRuns`, `completed`, `allAbsent`, `pending`, `partial`, `failed`, `blocked`, `unknown`, and `medianHours: number | null`. Add optional `cohorts?: { observedAt: string, rows: ActivationCohort[] } | 'unavailable'` to `DirectoryResult` for the first unfiltered activation page only. Show it under a translated disclosure.

- [ ] **Write** `uses mature creation weeks independently of paging`. Freeze the clock at `2026-12-14T00:00:00Z`. For four brands created in the same eligible week, use answers at hour 1, hour 3, exactly hour 168 and never. Assert `expect(cohort).toMatchObject({ brands: 4, usefulWithin7d: 2, medianHours: 2 })`. Add a newer incomplete week, a second tenant and a deferred brand. Verify numerator, denominator and no-start counts independently.
- [ ] **Write** `reports completed runs with no answers separately`. Given one all-absent run, one partial and one later retest, expect `{ matureRuns: 2, completed: 1, allAbsent: 1, partial: 1 }`. Include malformed manifests in `unknown` and suppress the rate when outcomes cannot be established. No denominator means null. Confirm a failed cohort read leaves the directory rows available and the disclosure unavailable.
- [ ] **Fail** with `npm run test:unit -- __tests__/lib/activation-cohorts.test.ts __tests__/api/admin-directory.test.ts __tests__/components/admin-directory.test.tsx`. Expect a missing cohort query or incorrectly inferred success.
- [ ] **Implement** one scoped read over the last eight fully mature Monday UTC creation weeks. Use the half-open interval `[currentScanWeek(observedAt) − 63 days, currentScanWeek(observedAt) − 7 days)`. Include every retained brand created in each week, including those now inactive. Use `pulse_usable_answers` and the earliest nonempty canonical run per brand by `(created_at, id)`. Apply the separate 168-hour maturity test to that run. Compute medians only among timely successes. Report active directory counts and historical cohort counts under separate labels.
- [ ] **Implement** the optional disclosure after successful account authorization. Show dates and fractions before percentages. Keep first-run and first-answer rates separate. A missed start means no nonempty canonical run by observation time. Keep seven-day human return in the usability record only. Do not join diagnostic beacons, emit new success events or infer return from scheduled work.
- [ ] **Pass** the failing command and `npm run test:unit -- __tests__/lib/activation.test.ts __tests__/lib/funnel-client.test.ts __tests__/api/funnel-events.test.ts __tests__/api/scan-funnel-contract.test.ts __tests__/lib/message-catalogue-parity.test.ts`. Verify search and page changes cannot recalculate the global denominator from visible rows.
- [ ] **Commit** the measurement query and its presentation.

```powershell
git add -- lib/telemetry/activation-cohorts.ts lib/admin/directory-schema.ts app/api/admin/directory/route.ts components/admin/AdminDirectory.tsx messages/en.json messages/zh-HK.json __tests__/lib/activation-cohorts.test.ts __tests__/api/admin-directory.test.ts __tests__/components/admin-directory.test.tsx
git commit -m "feat(admin): measure first answers and completion in mature brand cohorts"
```

### Task 11 · Exercise the journey and rehearse rollback

**Files** — Create `__tests__/components/activation-journey-fixture.test.tsx`, `tests/e2e/activation-data-trust.spec.ts` and `docs/ux/activation-data-trust-acceptance.md`. Modify `scripts/ci/prepare-component-fixtures.mjs`, `__tests__/ci/component-fixtures.test.ts`, `__tests__/components/today-saved-work-render.test.tsx` and the four existing browser suites in the commit.

**Interfaces** — Reuse `AISO_SCAN_UX_HTML_DIR` for the new `activation-journey.js` component bundle and existing CSS. Keep `AISO_ONBOARDING_HTML_DIR`, `AISO_FIRST_PULSE_HTML_DIR`, `AISO_ADMIN_HTML_DIR`, `C8A_HTML_DIR` and `C8A_CSS_PATH`. Use the real components with deterministic navigation, session and API fixtures. Block all unexpected network traffic.

- [ ] **Write** `continues from a failed preparation to a verified answer`. Start with a slow intent, sign in through a stub, explicitly save, confirm the prefilled site, defer questions, resume on Today, inspect the run confirmation, then follow a saved answer deep link. Assert `expect(claimWrites).toHaveLength(1)`, `expect(startWritesBeforeConfirm).toEqual([])` and `expect(selectedObservation).toBe(negativeId)`. Cover lost responses, anonymous and foreign ownership, alternate sign-in method, failed collection, newer retest, duplicate alias, unknown read and admin denial.
- [ ] **Write** `keeps the action reachable` for `en` and `zh-HK`, light and dark themes, and widths `320, 390, 768, 1440`. Check one recommended primary action, 44 px targets, keyboard-only navigation, IME Enter, focus restoration, polite status announcements, no page overflow, no serious or critical axe findings and no uncaught errors. Assert all fixture requests are allowlisted.
- [ ] **Fail** with `npm run test:unit -- __tests__/ci/component-fixtures.test.ts __tests__/components/activation-journey-fixture.test.tsx`. Expect the journey bundle to be absent from the fixture manifest. Do not treat missing browser setup as a failed product assertion.
- [ ] **Implement** the bundle alongside existing `AISO_SCAN_UX` fixtures using a distinct filename. Register the renderer with `prepare-component-fixtures.mjs`. Extend the real Today, onboarding, guided-run and admin fixtures for new and previous states. Generate the final CSS before fixture rendering. Run these commands in order from an isolated local build.

```powershell
npm run build
node scripts/ci/prepare-component-fixtures.mjs
$env:AISO_SCAN_UX_HTML_DIR = '.next/component-fixtures/AISO_SCAN_UX'
$env:AISO_ONBOARDING_HTML_DIR = '.next/component-fixtures/AISO_ONBOARDING'
$env:AISO_FIRST_PULSE_HTML_DIR = '.next/component-fixtures/AISO_FIRST_PULSE'
$env:AISO_ADMIN_HTML_DIR = '.next/component-fixtures/AISO_ADMIN'
$env:C8A_HTML_DIR = '.next/component-fixtures/C8A'
$env:C8A_CSS_PATH = '.next/component-fixtures/build.css'
npm run e2e -- --project=chromium --project=mobile tests/e2e/activation-data-trust.spec.ts tests/e2e/onboarding-recovery.spec.ts tests/e2e/sme-activation-today.spec.ts tests/e2e/guided-monitoring.spec.ts tests/e2e/admin-directory.spec.ts
```

- [ ] **Pass** the failing unit command and all named browser cases. Run `npm run typecheck`, `npm run lint`, `npm run audit:text`, `npm run test:unit -- --maxWorkers=4` and `git diff --check`. Use the repository's disposable CI workflow for `npm run test:integration`, `node scripts/ci/run-exact-target-suites.mjs` and `npx vitest run --config vitest.local-persistence.config.mjs __tests__/local-persistence/audit-remediation.test.ts` with its provisioned loopback database. Require executed suites with no unexpected skips. Record each independent result.
- [ ] **Rehearse** on an approved preview with synthetic tenants. Verify the additive migration in the ledger and invoker grants before enabling the evidence flag. Compare query plans for one brand and a full 25-brand admin page. Confirm no unscoped history expansion, per-brand query loop or raw text in responses outside authorized evidence. Test both flags off, continuity only, trust only, both on and SME off. Disable each flag mid-flow and prove ownership, drafts, original evidence and frozen reports remain intact.
- [ ] **Record** the candidate revision, flags, migration status, tested locales and widths, discrepancies, denied writes and remaining unverified outcomes in the acceptance file. Keep controlled UI, disposable SQL, real provider sign-in and human observations separate. Use the five-owner pilot and day 2–7 follow-up in the spec. Do not count absent participants as successes or claim a production conversion lift.
- [ ] **Commit** the fixtures and release checklist. Publishing, production migration, real customer contact and paid provider runs are outside this plan's execution.

```powershell
git add -- __tests__/components/activation-journey-fixture.test.tsx tests/e2e/activation-data-trust.spec.ts docs/ux/activation-data-trust-acceptance.md scripts/ci/prepare-component-fixtures.mjs __tests__/ci/component-fixtures.test.ts __tests__/components/today-saved-work-render.test.tsx tests/e2e/onboarding-recovery.spec.ts tests/e2e/sme-activation-today.spec.ts tests/e2e/guided-monitoring.spec.ts tests/e2e/admin-directory.spec.ts
git commit -m "test(activation): cover bilingual recovery, evidence parity and rollback"
```

## Release decisions

| Candidate | Required evidence | Rollback |
| --- | --- | --- |
| A · Continuity | Tasks 1–3, targeted browser cases from Task 11, recovery after cookie deletion and one-brand persistence | Disable `FEATURE_ACTIVATION_CONTINUITY`. Retain safe ownership readback. |
| B · Trust | Tasks 4–8, migration recorded and grants verified, parity example and monitoring matrix green | Disable `FEATURE_PULSE_DATA_TRUST` across readers and workers. Preserve views, snapshots and recorded answers. Review generated tallies separately. |
| C · Operations | Tasks 9–11, scoped admin isolation, mature cohort arithmetic, full preview matrix and audit-branch reconciliation | Revert the admin increment independently if needed. Preserve the existing directory. The trust switch also hides the new view. |

Run Task 11's sign-in and onboarding cases as soon as Increment A is ready, then extend the matrix as B and C land. Do not ship the trust flag with only some readers converted. Record the activation and trust enablement dates separately. Compare complete pre-release and post-release cohorts with the same definition. Exclude a mixed rollout week. Stop expansion on a cross-account result, an unconfirmed spend, an incorrect measurement or an unexplained count mismatch.
