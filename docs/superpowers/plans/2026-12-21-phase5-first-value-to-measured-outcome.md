# AISO Phase 5 — First Value to Measured Outcome implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make every customer journey reach a clear next action and a trustworthy, stored outcome, then measure the change against a dated baseline.

**Architecture:** Extend existing Guided Operating Loop projections and records only. Preserve the five-destination shell, route map, capability gates, approval boundaries, delivery/outcome APIs and report renderer. Use durable rows for milestones and outcomes, and the sealed funnel log only for light step counts.

**Tech Stack:** Next.js 16 App Router, TypeScript, Tailwind CSS, next-intl, Neon tagged SQL, Vitest, Playwright.

**Spec:** [Phase 5 specification](../specs/2026-12-21-phase5-first-value-to-measured-outcome.md)

## Global Constraints

- `en` and `zh-HK` have equal coverage; copy lives in `messages/en.json` and `messages/zh-HK.json`.
- Never add a presentation flag; existing capability flags (`pulse_first_answer`, `pulse_attempts`, `delivery_verification`, `outcome_integrations`, `conversation_studio`, `admin_activation_*`, etc.) keep their server-side checks.
- No new destination, module, report renderer, Work object or analytics vendor. No migration is expected; if one becomes necessary, stop and obtain explicit approval.
- Keep canonical URLs and permanent redirect adapters. `scanId` is preserved only after ownership validation.
- Never claim `Measured` without stored evidence; never turn unavailable or absent into zero; never promise a future run while collection is paused.
- No live charge, real-customer write, unrelated mailbox access, secret/session capture or Pulse schedule change. Hosted write tests require isolated test accounts and test mode.
- Run the full PR gate before every merge and verify the production release receipt. Keep the paused Worker schedule unchanged.
- No new inline comments unless needed for a non-obvious invariant; match surrounding code style and use `apply_patch` for edits.

## Review Focus

- A valid scan ID from another tenant, a malformed ID or a stale bookmark must never leak data or blank an owned brand Home.
- A client event, redirect hit or missing observation must not become a measured outcome or a future-run promise.
- A submitter must never approve their own version; old review tokens must stay bound to their version.
- A delivery withdrawal, unavailable live check or not-yet-due outcome must remain visibly distinct from success.
- A failed hosted precondition or unavailable dashboard must be recorded as unobserved/unavailable, not patched around or reported as passed.

## PR map and sequencing

| PR | Main deliverable | Depends on | Exit gate |
| --- | --- | --- | --- |
| 5.0 | Baseline contract, dated baseline record and hosted acceptance register | 4.4 merged | Docs reviewed; every metric either observed with source or marked blocked |
| 5.1 | Canonical scan handoff, decision queue states, explicit paused collection | 5.0 metric definitions | Unit, fixture and hosted first-value checks in both locales |
| 5.2 | Complete Work timeline and state-to-next-move contract | 5.1 | Timeline/evidence tests plus separated-approval hosted check |
| 5.3 | Monthly close queue and report state continuity | 5.1 | Queue/report/review/publish browser and server tests |
| 5.4 | Post-change measurement, usability tasks and prioritized fixes | 5.0–5.3 evidence | Dated comparison, zero unexplained dead ends, recommendation |

Run the verification matrix after each PR:

```text
npm run typecheck
npm run lint
npm run audit:text
npm run test:unit
CI=true E2E_FIXTURE_MODE=1 npm run build
node scripts/ci/prepare-component-fixtures.mjs
npx playwright test <affected specs> --project=chromium --project=mobile
node scripts/release/receipt.mjs --app-sha <merge-sha> --pr <number> --scope ynwaforevers-projects
```

For a real-server Playwright check, start `next start` inside the same command
that runs Playwright and stop it in `finally`; an orphan server in another tool
call is not reachable from the test sandbox.

## PR 5.0 — Evidence baseline, hosted harness and measurement contract

**Files:**
- Create: `docs/ux/phase5-baseline.md`
- Modify: `docs/runbooks/guided-operating-loop-rollout.md` (Phase 5 hosted-acceptance section and evidence classes)
- Reference-only: `lib/telemetry/activation.ts`, `lib/telemetry/activation-cohorts.ts`, `lib/funnel-schema.ts`, `lib/operating-loop/contracts.ts`, `lib/monthly-report/review.ts`
- Test: no runtime change; docs pass `npm run audit:text`

**Interfaces:**
- `readActivation(accountId, now)` returns six milestones and the separate `firstResults` record.
- `readActivationCohorts(accountId, observedAt)` returns weekly `ActivationCohort` rows including `usefulWithin7d`, `medianHours`, `noStart`, `matureRuns` and completion counts.
- `GUIDED_EVENT_SPECS` in `lib/funnel-schema.ts` is the only accepted guided event vocabulary.

- [ ] **Step 1: Write the baseline template.** Add `docs/ux/phase5-baseline.md` with sections: observation window (UTC), build SHA, evidence class (`fixture`, `hosted-test`, `production-observation`, `unobserved`), metric table and blocker register. Each metric row names its source and denominator. Use `—` and `unobserved` where no observed value exists.
- [ ] **Step 2: Record the measurement definitions from spec §5 verbatim.** Include the qualifying first-useful-answer rule and its `pulse_usable_answers` source, the six immutable activation names, the four evidence states, and the distinction between saved evidence and human reading. State that `[funnel]` counts are directional and cannot prove causality.
- [ ] **Step 3: Extend the rollout runbook.** Add hosted rows for scan creation, onboarding completion to Home, independent approval, delivery/outcome and email/payment test-mode checks. Name the prerequisites: isolated owner/approver identities, test mailbox access, confirmed Stripe test mode, controlled scan target, and Pulse paused. Record blocked steps as unobserved.
- [ ] **Step 4: Collect the first dated baseline.** Use only read-only queries or approved aggregate exports against the production data source available to the release operator. Fill observed metrics with their UTC window, account/brand eligibility rule, count/denominator and timestamp. Leave unobserved metrics blocked with the exact missing access or account. Never substitute fixture counts or emit prompts, answers, emails, URLs or secrets.
- [ ] **Step 5: Verify docs.** Run `npm run audit:text` and `git diff --check`. Re-read the baseline against spec §5 and confirm every cell is either sourced or explicitly unobserved.

**Exit:** baseline and hosted checklist are committed; no code, schema, flag or schedule change.

## PR 5.1 — First value in one sitting

**Files:**
- Modify: `lib/onboarding/continuation.ts`
- Modify: `lib/operating-loop/redirects.ts`
- Verify: `lib/workspace/load-owned-workspace.ts` keeps explicit `scanId` reads scoped and fail-closed
- Create: `lib/pulse/collection-status.ts`
- Modify: `components/workspace/BrandHomeScreen.tsx`, `components/operating/GuidedBrandHome.tsx`, `components/dashboard/MonitorStep.tsx`
- Create: `components/operating/CollectionPausedNotice.tsx`
- Modify: `messages/en.json`, `messages/zh-HK.json`
- Update: `.env.example` (document `PULSE_COLLECTION_PAUSED=0` as a non-secret server configuration, not a feature flag)
- Test: `__tests__/lib/onboarding-continuation.test.ts`, `__tests__/lib/operating-loop.test.ts`, `__tests__/lib/workspace-home.test.ts`, `__tests__/components/guided-core-loop.test.tsx`, `__tests__/components/guided-monitoring.test.tsx`, `__tests__/components/onboarding-wizard-bilingual.test.tsx`; Playwright `tests/e2e/onboarding-recovery.spec.ts`, `tests/e2e/guided-core-loop.spec.ts`, `tests/e2e/guided-monitoring.spec.ts`, and the hosted checklist row

**Interfaces:**
- `workspaceAfterSetup(lang, clientId, scanId): string` returns `/${locale}/dashboard/${clientId}` with at most one validated `?scanId=<uuid>`.
- `isPulseCollectionPaused(env = process.env): boolean` is true only when `PULSE_COLLECTION_PAUSED === '1'`.
- `CollectionPausedNotice({ lang })` renders one localized notice and a link to existing evidence; it makes no collection promise.

- [ ] **Step 1: Write failing continuation tests.** In `__tests__/lib/onboarding-continuation.test.ts`, expect canonical targets `/en/dashboard/${clientId}?scanId=${scanId}` and `/zh-HK/dashboard/${clientId}?scanId=${scanId}`. Keep cases for null/invalid scan (no query) and invalid client ID (`/en/dashboard`). Assert `safeReturnTo` keeps the canonical scan context and strips extra query values.
- [ ] **Step 2: Update handoff implementation.** Change `workspaceAfterSetup` to omit `step`; use the existing UUID check for `scanId`. Update `legacyStepRedirect`/`guidedStepRedirect` so `overview` preserves one valid opaque `scanId` to the canonical brand URL; malformed or duplicate values fall back safely. Update the existing redirect expectations and add a test for old `?step=overview&scanId=…`.
- [ ] **Step 3: Preserve the explicit-scan fail-closed contract.** Confirm `load-owned-workspace.ts` keeps every explicit `scanId` read scoped by `id`, `client_id` and `account_id`, and that an unowned/missing explicit ID stays empty with its recovery move rather than falling back to another scan. Keep the existing `workspace-home.test.ts` regression and add a malformed-ID case if absent.
- [ ] **Step 4: Add the explicit collection state.** Add `lib/pulse/collection-status.ts` with exact-value parsing and tests for `undefined`, `0`, `true`, `1 ` and `1`. Render `CollectionPausedNotice` in `GuidedBrandHome` and `MonitorStep` when true; it says collection is paused and links to existing evidence/work without promising a future run. Keep the default off so existing screens are unchanged until the environment is explicitly configured; record that configuration action in the rollout note.
- [ ] **Step 5: Audit the first-move states.** For each Home/Monitor state (no scan, scan in progress, partial evidence, unavailable read, no Work, awaiting review, paused collection) verify `ActionCard` receives exactly one primary action and a concrete result of clicking it. Fix only missing next actions using existing `ActionQueue`/`WorkSummary` and localized copy; do not add a new surface. Add fixture assertions for both locales.
- [ ] **Step 6: Verify.** Run the focused unit tests, `npm run audit:text`, `npm run typecheck`, the fixture build/preparation and the affected Playwright specs in both Chromium and mobile. Record hosted scan → result → claim/sign-in → onboarding → Home as passed only under the §7 prerequisites; otherwise mark its baseline cell unobserved with the blocker.

**Exit:** the selected scan survives onboarding and sign-in, Home leads with one concrete move, paused collection is explicit and truthful, and no tested state is a dead end.

## PR 5.2 — Action to measured outcome

**Files:**
- Modify: `lib/operating-loop/work.ts` (`buildWorkTimeline`)
- Modify: `lib/operating-loop/contracts.ts` only if an input projection needs a type; keep existing `WorkEventKind` values
- Modify: `components/change-sets/VersionWorkspace.tsx`, `components/delivery/DeliveryWorkspace.tsx`, `components/delivery/DeliveryVerification.tsx`, `components/outcomes/OutcomeWorkspace.tsx` (report the last authorised snapshot for the selected version to the parent, keyed by version/content hash)
- Update: `messages/en.json`, `messages/zh-HK.json` timeline labels for delivered/verification/outcome events
- Test: `__tests__/lib/operating-loop.test.ts`, `__tests__/components/change-set-render.test.tsx`, `__tests__/components/delivery-verification.test.tsx`, `__tests__/components/outcomes-render.test.tsx`, `tests/e2e/c9d-change-sets.spec.ts`, `tests/e2e/c9e-delivery.spec.ts`, `tests/e2e/c9f-outcomes.spec.ts`

**Interfaces:**
- `buildWorkTimeline({ draft, versions, delivery, verification, outcomes, lang, clientId, translate })` returns `WorkEvent[]` sorted newest first.
- It consumes existing `DeliveryPage` (`events`, `activeAttestationId`), `DeliveryVerificationView` and `OutcomeResponse` windows; it never writes.

- [ ] **Step 1: Add projection tests first.** Extend `__tests__/lib/operating-loop.test.ts` with fixtures for: draft/version/decision sequence; self-reported attestation; verified-live attestation; withdrawal; verification confirmed/not_matched/unavailable/unchecked; outcome not due vs awaiting vs missing vs observation-available. Assert exact `WorkEventKind`s and that `delivered`/`verification`/`outcome_recorded` appear only for their authoritative records.
- [ ] **Step 2: Extend `buildWorkTimeline`.** Accept optional delivery/verification/outcome data and emit the existing kinds with localized titles/details, stable IDs and tones. Keep the existing sort order. Do not invent a `Measured` outcome for an unobserved window or a `verified_live` provenance for a self-reported attestation. Keep all detail fields limited to what the Work screen already reads.
- [ ] **Step 3: Wire the read data in `VersionWorkspace`.** Give `DeliveryWorkspace`, `DeliveryVerification` and `OutcomeWorkspace` optional `onSnapshot` callbacks carrying their last loaded, authorised response for the selected version (including error/loading state without stale values). Keep the existing dirty-state, abort and refresh fences; parent state must discard any snapshot whose version/content hash no longer matches `selected`. Pass the current snapshots to `buildWorkTimeline`; do not add duplicate fetches.
- [ ] **Step 4: Check every Work state move.** In the component tests, assert the visible primary action for each `WorkState`: suggested→draft, drafting→submit/continue, awaiting_review→review (submitter sees no approval button), changes_requested→revise, approved→delivery, delivered→verification/outcome, outcome_recorded→read result/next move, dismissed→not in active queue. Preserve approver separation and reason retention.
- [ ] **Step 5: Verify the loop.** Run focused unit/component tests and the three Playwright suites in both projects. Under hosted prerequisites, verify with two distinct test identities: submit, request changes, revise, approve as the other identity, record delivery, read verification and outcome. Record anything not executable as unobserved with its blocker; do not use the shared real-brand account.

**Exit:** one continuous immutable Work history shows suggestion through stored outcome, and every state has one truthful next move.

## PR 5.3 — Monthly deliverable

**Files:**
- Modify: `lib/brand-month/queue-rules.ts` (`MonthCloseState` and `QueueRow.monthlyClose`)
- Modify: `lib/brand-month/queue.ts` (`readMonthQueue` adds monthly report/review/publish state; batch read, no N+1)
- Modify: `components/brand-month/MonthQueue.tsx` to use `DataTable` (`singleTable`) and one next-action affordance per row
- Modify: `components/workspace/MonthQueueScreen.tsx` to pass the `monthlyClose` copy and report links
- Modify: `components/brand-month/MonthRecord.tsx` and/or `components/monthly-report/MonthlyReviewStatus.tsx` only where the existing report view needs the same close state
- Modify: `messages/en.json`, `messages/zh-HK.json`
- Test: `__tests__/brand-month/queue-sql.test.ts`, `__tests__/brand-month/month-queue.test.tsx`, `__tests__/lib/monthly-review.test.ts`, `__tests__/monthly-report/reports-page.test.tsx`, `__tests__/monthly-report/publish.test.ts`, `tests/e2e/month-record.spec.ts`, `tests/e2e/monthly-report-editor.spec.ts`, `tests/e2e/monthly-review.spec.ts`

**Interfaces:**
- `MonthCloseState = 'not_started' | 'draft' | 'changes_requested' | 'awaiting_review' | 'approved' | 'published' | 'revoked'` derives from existing latest monthly report + version-bound review/publish state.
- `QueueRow` keeps existing attention fields and adds `monthlyClose`, `reportHref` (or an equivalent existing link contract) without storing a duplicate status.

- [ ] **Step 1: Write failing queue-state tests.** Cover each `MonthCloseState` from existing fixtures: no monthly report; draft with no review; latest version with changes requested; latest version awaiting review; approved latest; published latest; revoked. Add a regression where an older version was approved but a newer draft exists: the row must not read approved.
- [ ] **Step 2: Extend the queue read model.** In `readMonthQueue`, batch-read current monthly report and review state using existing tables/helpers; do not add writes or a migration. Keep `needsAttention` ordering and include report state in the attention predicate only where the next action is clear.
- [ ] **Step 3: Migrate the queue presentation.** Replace the hand-written table in `MonthQueue.tsx` with `DataTable` using `singleTable`, preserving links to the monthly report and month record. Each row names its next action from `monthlyClose`; empty/all-clear states remain explicit and localized. Verify 320 px/200% text reflow and keyboard/focus behavior.
- [ ] **Step 4: Connect review/publish without duplicating the flow.** Ensure the report view shows the same version-bound state and share/revoked distinction as the queue. Keep the existing review token, reviewer name/comment, publish/revoke API and entitlement gate. Do not add a second report wizard/renderer.
- [ ] **Step 5: Verify.** Run queue/report/review unit tests and browser checks in `en`/`zh-HK` at desktop/mobile; include publish, revoke and stale-version conflict cases. Hosted test of a monthly review link uses a designated test mailbox/client only if available; otherwise record unobserved.

**Exit:** `/reports?view=this-month` is a usable cross-brand close queue with one action per brand and truthful report/review/share state.

## PR 5.4 — Learn, iterate and close Phase 5

**Files:**
- Modify: `docs/ux/phase5-baseline.md` (append post-change window; never overwrite the original baseline)
- Modify: `docs/runbooks/guided-operating-loop-rollout.md` (evidence links and decision notes)
- Modify: only files named by evidence-backed fixes from the findings; each fix is a small PR with its own regression test
- Test: affected unit/component/browser/a11y suites for each fix; full verification matrix for the phase close

**Interfaces:**
- The post-change record uses the same metric definitions and `evidence class` values as 5.0; incomparable windows are labelled incomparable.
- A finding record has: observed evidence, affected state/route, severity, proposed smallest fix and verification method.

- [ ] **Step 1: Write the aggregate comparison.** After a mature observation window, append observed metrics with UTC bounds, denominator, build SHA and source. Compare only like-for-like; explain sampling/retention changes and never present correlation as causality. Leave any unavailable number blank with a reason.
- [ ] **Step 2: Run task-based usability checks.** Use isolated test accounts/synthetic data in both locales and at desktop/mobile widths for three tasks: first scan to Home next move; draft to independent approval then delivery/outcome; monthly report review and publish. Record completion, elapsed time, friction and dead ends; no customer account writes.
- [ ] **Step 3: Audit dead ends against the state contract.** Walk every Home, Monitor, Work and monthly-close state in spec §4 and confirm a primary action or explicit safe terminal. Record the count and exact route/state for any exception.
- [ ] **Step 4: Prioritize and merge only justified fixes.** For each high-impact friction or dead end, add a failing test first, implement the smallest existing-primitive change, run the full affected gates and record the before/after observation. Do not reopen retired presentation flags or add an unrelated module.
- [ ] **Step 5: Close the phase and recommend next scope.** Publish the Phase 5 result, unresolved blockers and a written recommendation. Verify every merged PR's production receipt, confirm job/schedule state (Pulse paused unless separately authorized), and stop before implementing the next phase pending approval.

**Exit:** baseline and post-change evidence are comparable; dead-end audit is zero or explicitly bounded; prioritized findings are merged or recorded; the next-phase recommendation is evidence-based.
