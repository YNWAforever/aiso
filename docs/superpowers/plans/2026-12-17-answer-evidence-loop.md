# Answer-Evidence Recheck Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let an owner explicitly run one bounded, post-delivery answer recheck against the frozen Pulse baseline for an approved version, and show truthful matched/changed/awaiting/incomplete/not-comparable evidence without affecting regular monitoring numbers.

**Architecture:** Add a browser-safe recheck contract and deterministic baseline-plan builder, an append-only recheck header/subject ledger under a new `recheck` Pulse run purpose, and a versions API/panel. Reuse the existing durable Pulse worker, classification, retries and reservation wakeups, while excluding recheck items from `pulse_metrics`, summaries, monitoring budgets and reports.

**Tech Stack:** Node 24.x, Next.js 16 App Router, React 19, TypeScript, next-intl, Neon Postgres, Vitest, PGlite and Playwright/axe. No new runtime dependencies.

**Spec:** [Answer-Evidence Recheck design](../specs/2026-12-17-answer-evidence-loop-design.md). Read it with this plan before execution.

## Global Constraints

- Use Node 24.x, Next.js 16 App Router and the existing `proxy.ts`. Read `CLAUDE.md` and relevant `node_modules/next/dist/docs/` guides before coding. Add no runtime dependencies.
- Use Neon `db()` tagged-template SQL. Every read and write binds `account_id` and the owned client/item/version/content hash; account/client/baseline/manifest/identity values never come from the browser except path ids and bounded request fields. Use `resolveCommercialEntitlement` for entitlement/platform/budget inputs; do not invent a new paid gate.
- Add one additive migration, `126_answer_evidence_rechecks.sql` (confirm 126 is free). Leave 001–125 untouched. New recheck tables are append-only for `aeo_app`: `SELECT, INSERT` only, no update/delete, no public/anon/authenticated/service_role grant, RLS enabled with no policy.
- Add server flag `pulse_answer_recheck` → `FEATURE_PULSE_ANSWER_RECHECK`; default off, exact literal `1`, and it stays off unless existing `pulse_attempts` is enabled. No browser flag read. Flag-off API returns non-enumerating 404 before dependencies; flag-off worker claims/continues no recheck runs.
- Keep `en` and `zh-HK` in `messages/en.json` and `messages/zh-HK.json`. Use the exact `answerRecheck.*` copy in the spec. No hardcoded UI strings. Every control has a 44px target, visible focus, semantic status/alert and keyboard operation.
- `ANSWER_RECHECK_SUBJECT_LIMIT = 50`; `ANSWER_RECHECK_ANSWERS_PER_BRAND_PER_WEEK = 100`; `answerRecheckBudget(maxBrands) = Math.max(1, maxBrands) * 100`.
- One recheck row per exact approved version/content hash. No automatic/scheduled recheck, no second full run, no new provider/collector, no fallback platform, no reconstruction from current prompt-bank text/current brand identity/current aliases, and no legacy baseline reconstruction.
- Recheck items never project to `pulse_metrics` and never feed weekly summaries, canonical observations, competitor/SOV numbers, brand-month records, outcomes, reports or regular monitoring budgets. Preserve current canonical/retest/outreach behavior and historical rows.
- Keep `matched`, `changed`, `awaiting`, `incomplete` and `not_comparable` distinct from live-page confirmation and from each other. Never claim the delivery caused an answer change. No raw answers, provider bodies, emails, tokens, URLs or prompt snapshots in logs; no raw answers or provider bodies in new API responses. Frozen question labels appear only in the authorized view, never in logs.

## Review Focus

1. **Stale/foreign start and rollback.** A wrong account, inactive member, unapproved/superseded version, stale/foreign live-check ID, withdrawn delivery, unconfirmed live page, no entitlement/platform, flag off or quota refusal must create no header/run/item/reservation/subject and make no provider call. Turning the flag off must stop future recheck claims/continuation without deleting evidence.
2. **Purpose isolation and spend.** A recheck run must produce attempt rows and classifications but no `pulse_metrics` row, summary, monitor budget reduction, competitor number, report/monthly/outcome read or customer monitoring list. Canonical/retest/outreach behavior/snapshots remain unchanged. Replay/double click/concurrent starts produce one run; provider calls never occur inside the HTTP request.
3. **Frozen provenance.** Recheck question, language/market/context, platform/model request, baseline brand and baseline classification identity come from the frozen baseline. Later prompt-bank, client-entity, competitor or brand edits cannot alter them. Missing/legacy baseline context is not reconstructed.
4. **Truthful comparison.** Absent, failed, blocked, unclassified, exhausted, visible-name-review, unknown/mismatched actual model and identity/scope mismatch never become `matched` or `changed`. No baseline-after-change substitution, no later favorable reclassification of old rows, no inference from current aliases.
5. **UI confirmation and truth.** Opening or refreshing the panel never POSTs; the owner must confirm after seeing expected count/platforms/provider-allowance copy. Cancel/Escape restores focus, changed eligibility disables confirm, stale responses never render under another version, and both locales pass widths/themes, 44px, keyboard and axe checks.

---

## Execution base and file map

Start from the Phase 2C branch containing this spec (`codex/answer-evidence-loop`, stacked on `codex/delivery-verification` at `1e2d6ae5`). Confirm migration 125 is still the latest shipped file; do not edit earlier migrations. Use the repository root of the execution worktree for every command.

| Area | Files | Responsibility |
| --- | --- | --- |
| Contract | `lib/pulse/recheck/contract.ts` | Browser-safe types, state precedence, counts, confirmation signature, decoder |
| Plan compiler | `lib/pulse/recheck/plan.ts` | Pure frozen-baseline plan compiler and seeds |
| Schema and flag | `supabase/migrations/126_answer_evidence_rechecks.sql`, `lib/flags.ts`, `.env.example` | Recheck tables, purpose value, dark flag dependency |
| Persistence | `lib/pulse/recheck/store.ts` | Scoped read, atomic create/idempotency/quota/live-check validation |
| Pulse ledger | `lib/pulse/runs/{schema,store,queue,worker,service,continuation,user-dispatch,read-view}.ts` | Recheck purpose processing/isolation; no brand-number leakage |
| Classification | `lib/pulse/runs/classification.ts` | Recheck uses frozen per-subject identity/brand |
| API | `lib/pulse/recheck/service.ts`, `app/api/clients/[clientId]/work-items/[workItemId]/versions/[versionId]/answer-recheck/route.ts` | Session/flag/body/error mapping and continuation wake |
| UI and copy | `components/pulse/AnswerRecheck.tsx`, `components/change-sets/VersionWorkspace.tsx`, versions page, catalogues, parity test | Panelled explicit confirmation and truthful states |
| Proof | `__tests__/...`, `tests/e2e/answer-recheck.spec.ts`, `docs/ux/answer-evidence-loop-acceptance.md` | Unit, PGlite, API, bilingual accessible browser and rollback evidence |

---

### Task 1: Define the browser-safe recheck contract

**Files:**
- Create: `lib/pulse/recheck/contract.ts`
- Create: `__tests__/lib/pulse-recheck-contract.test.ts`

**Interfaces:**
- Produces the exact public types/functions in the spec's “Shared contract and state vocabulary”, plus:

  ```ts
  export type RecheckFollowUpInput =
    | { kind: 'not_started' }
    | { kind: 'missing' }
    | {
        kind: 'item'
        status: 'queued' | 'running' | 'retry_wait' | 'succeeded' | 'failed' | 'blocked' | 'absent'
        evidenceReadable: boolean
        classificationStatus: 'classified' | 'pending' | 'failed' | 'fallback' | 'legacy_unknown'
        classificationExhausted: boolean
        brandMentioned: boolean | null
        visibleNameConflict: boolean
        actualModel: string | null
        recordedAt: string | null
      }
  export type RecheckSubjectInput = {
    scheduled: boolean
    exclusionReason: RecheckReason | null
    baselineMentioned: boolean
    baselineActualModel: string | null
    storedScopeMatches: boolean
    identityMatches: boolean
    followUp: RecheckFollowUpInput
  }
  ```

- `recheckSubjectState` follows spec precedence: unscheduled → declared exclusion; missing linkage or succeeded unreadable raw evidence → `incomplete/evidence_missing`; stored scope mismatch → `not_comparable/question_scope_changed`; stored/attempt identity mismatch → `not_comparable/identity_changed`; not-started → `awaiting`; queued/running/retry-wait → `awaiting`; absent/failed/blocked → `incomplete` reason `no_overview`/`collection_failed`/`collection_blocked`; pending classification → `awaiting/classification_pending`; exhausted/failed/unknown classification → `incomplete/classification_unknown`; visible conflict → `incomplete/mention_needs_review`; baseline/follow-up model missing/changed → `not_comparable` reasons; equal verdicts → `matched`, opposite → `changed`.
- `recheckConfirmationSignature(view)` covers version, hash, confirmation, status, count, platforms and `planFingerprint`. It drives the UI. Only server-side recomputation and revalidation authorize the start.
- `decodeAnswerRecheckView(value, expected)` validates exact shape, expected version/hash, nonnegative safe-integer counts summing to `subjects.length`, contiguous ordinals from 1, valid timestamps/UUIDs, valid state/reason pairs, `canStart === (block === null && recheck === null)`, `recheck === null` iff `status === 'none'`, `confirmed` shape, unique subjects and no unexpected keys; invalid data throws `INVALID_ANSWER_RECHECK`.

- [ ] **Step 1: Write failing contract tests.**

  In `pulse-recheck-contract.test.ts` table-drive every branch above. Include exact assertions:

  ```ts
  expect(recheckSubjectState({ scheduled: false, exclusionReason: 'platform_unavailable', ... }))
    .toEqual({ state: 'not_comparable', reason: 'platform_unavailable' })
  expect(recheckSubjectState({ scheduled: true, baselineMentioned: false,
    baselineActualModel: 'gpt-4o', storedScopeMatches: true, identityMatches: true,
    followUp: { kind: 'item', status: 'succeeded', evidenceReadable: true,
      classificationStatus: 'classified', classificationExhausted: false,
      brandMentioned: true, visibleNameConflict: false, actualModel: 'gpt-4o', recordedAt: CHECKED_AT } }))
    .toEqual({ state: 'changed', reason: null })
  expect(recheckSubjectState({ ...input, followUp: { ...item, actualModel: 'gpt-4o-mini' } }))
    .toEqual({ state: 'not_comparable', reason: 'actual_model_changed' })
  expect(recheckSubjectState({ ...input, followUp: { kind: 'missing' } }))
    .toEqual({ state: 'incomplete', reason: 'evidence_missing' })
  expect(summarizeRecheckSubjects(subjects)).toEqual({ matched: 1, changed: 1, awaiting: 1, incomplete: 1, notComparable: 1 })
  expect(answerRecheckBudget(0)).toBe(100)
  expect(answerRecheckBudget(3)).toBe(300)
  ```

  Assert signature changes when liveCheckId/status/expectedAnswers/platforms changes. Assert decoder accepts a complete fixture and rejects wrong version/hash, counts mismatch, `canStart` mismatch, `status:'none'` with a recheck, duplicate ordinal, unknown reason/state and extra keys.

- [ ] **Step 2: Run RED.**

  `npm run test:unit -- __tests__/lib/pulse-recheck-contract.test.ts`

  Expected: FAIL because the module/functions do not exist.

- [ ] **Step 3: Implement `lib/pulse/recheck/contract.ts`.**

  Keep it free of `server-only`, database, auth, crypto or network imports. Use explicit allowlists for states/reasons/blocks/statuses, exhaustive switch in `recheckSubjectState`, and no browser storage/network logic in the decoder. Do not derive `canStart` from a block sent by a caller.

- [ ] **Step 4: Run GREEN and typecheck.**

  `npm run test:unit -- __tests__/lib/pulse-recheck-contract.test.ts`
  `npm run typecheck`

  Expected: all contract tests pass and TypeScript has no diagnostics.

- [ ] **Step 5: Commit.**

  `git add -- lib/pulse/recheck/contract.ts __tests__/lib/pulse-recheck-contract.test.ts`
  `git commit -m "feat(pulse): define answer recheck contract"`

---

### Task 2: Build deterministic frozen-baseline recheck plans

**Files:**
- Create: `lib/pulse/recheck/plan.ts`
- Create: `__tests__/lib/pulse-recheck-plan.test.ts`

**Interfaces:**
- Consumes `RecheckReason` from `contract.ts`, `PulseSnapshotEvidence`/`DraftEvidence` from `@/lib/opportunities/types`, and baseline facts selected by the store.
- Produces:

  ```ts
  export type RecheckBaselineFact = {
    ordinal: number
    observationId: string
    question: string
    platform: string
    promptId: string | null
    scanWeek: string | null
    recordedAt: string | null
    brandMentioned: boolean | null
    collectionOutcome: string | null
    classificationStatus: string | null
    conflictMatchedName: string | null
    runId: string | null
    runPurpose: string | null
    itemId: string | null
    itemStatus: string | null
    itemModelId: string | null
    itemPlatform: string | null
    promptSnapshotId: string | null
    itemSnapshot: Record<string, unknown> | null
    attemptId: string | null
    attemptRawAnswer: string | null
    attemptActualModel: string | null
    attemptFinishedAt: string | null
    attemptClassificationMethod: string | null
    classification: Record<string, unknown> | null
    manifestBrand: Record<string, unknown> | null
  }
  export type RecheckPlanSubject = {
    ordinal: number
    question: string
    platform: string
    baseline: { observationId: string; mentioned: boolean; recordedAt: string | null; week: string | null }
    exclusionReason: RecheckReason | null
  }
  export type RecheckRunItemSeed = {
    ordinal: number
    promptSnapshotId: string
    snapshot: Record<string, unknown>
    platform: string
    modelId: string
    baselineBrand: Record<string, unknown>
    baselineIdentity: { name: string; aliases: string[]; revision: number }
    baselineActualModel: string
  }
  export type RecheckPlan = {
    subjects: RecheckPlanSubject[]
    items: RecheckRunItemSeed[]
    expectedAnswers: number
    platforms: string[]
  }
  export function buildRecheckPlan(input: {
    snapshots: readonly PulseSnapshotEvidence[]
    facts: readonly RecheckBaselineFact[]
    deliveryAt: string | null
    webSearchEnabled: boolean
    allowedModels: readonly ModelVariant[]
  }): RecheckPlan
  ```

- Facts are keyed by snapshot `ordinal`. `snapshots` is already filtered to `pulse-metric` evidence in frozen order; `fact.observationId` must equal `snapshots[ordinal].evidence.id`. Use SHA-256 of `JSON.stringify(rawAnswer)` (same convention as opportunity snapshots), not a re-read answer or current prompt.
- Baseline facts pass only when observation/frozen question/platform/scanWeek/promptId, collection outcome, classification/mention verdict, accepted attempt, finish time, raw-answer digest, canonical run, run-item snapshot, classification identity and brand snapshot all agree and are present. Any missing/mismatched provenance becomes `baseline_not_reproducible`. A missing actual model after other provenance passes becomes `baseline_model_unknown`; a current-plan platform miss becomes `platform_unavailable`.
- Two different reproducible observation IDs resolving to the same `(promptSnapshotId, modelId)` target exclude **every** subject for that target as `conflicting_baseline`; never silently pick one. Duplicate references to the same observation ID dedupe to one subject.
- The baseline classification identity is authoritative for self brand name/aliases/revision; the baseline run manifest `brand` object is authoritative for competitors/industry/aliases in the brand snapshot. Copy both into the seed; do not require historical `brand.name` and identity name to match and never read current `client_entities` or `prompt_bank`.

- [ ] **Step 1: Write failing plan-unit tests.**

  Construct a valid baseline fact/snapshot fixture with `answerDigest = sha256(JSON.stringify(rawAnswer))`, exact question/platform/model/context, baseline identity `{ name: 'Baseline Brand', aliases: ['Old Alias'], revision: 1 }` and brand `{ name: 'Run Brand', competitors: ['Rival'], competitorRefs: [{ name: 'Rival', aliases: ['Rival HK'] }], industry: 'retail' }`. Assert:

  - valid input produces one subject + item; item snapshot deep-equals the baseline item snapshot, preserves question/context/platform/model, identity/brand and actual model; `expectedAnswers`/`platforms` are exact.
  - missing run/attempt/identity/finish/conflict/digest/mismatched question/platform/week/prompt produces the specified not-comparable exclusion and no item.
  - missing actual model → `baseline_model_unknown`; platform not in `allowedPlatforms` → `platform_unavailable`.
  - baseline identity name differing from manifest brand name is accepted; a later current brand/identity input cannot change the seed because none is accepted.
  - same observation repeated twice yields one subject; two different observations for same `(promptSnapshotId, modelId)` yield two subjects both excluded `conflicting_baseline` and zero items.
  - zero schedulable subjects yields no items and `expectedAnswers: 0`.

- [ ] **Step 2: Run RED.**

  `npm run test:unit -- __tests__/lib/pulse-recheck-plan.test.ts`

  Expected: FAIL because `plan.ts` is missing.

- [ ] **Step 3: Implement `lib/pulse/recheck/plan.ts`.**

  Use a pure `createHash('sha256')` helper for the digest comparison, validate every JSON field explicitly, assign stable ascending ordinals after observation-ID dedupe, compute target conflicts before scheduling, and return excluded entries in `subjects` while putting only scheduled entries in `items`. Do not import DB/server-only modules; keep no current prompt/entity inputs.

- [ ] **Step 4: Run GREEN and typecheck.**

  `npm run test:unit -- __tests__/lib/pulse-recheck-plan.test.ts __tests__/lib/pulse-recheck-contract.test.ts`
  `npm run typecheck`

  Expected: PASS.

- [ ] **Step 5: Commit.**

  `git add -- lib/pulse/recheck/plan.ts __tests__/lib/pulse-recheck-plan.test.ts`
  `git commit -m "feat(pulse): compile frozen baseline recheck plans"`

---

### Task 3: Add the recheck ledger migration and dependent feature flag

**Files:**
- Create: `supabase/migrations/126_answer_evidence_rechecks.sql`
- Create: `__tests__/migrations/answer-recheck-migration.test.ts`
- Modify: `lib/flags.ts`, `.env.example`, `__tests__/lib/flags.test.ts`

**Interfaces:**
- Extends `pulse_runs_purpose_check` with `'recheck'`.
- Adds `work_item_answer_rechecks` and `work_item_answer_recheck_subjects` exactly as specified (columns, nullability, composite FKs, unique target/request/ordinal/item constraints, shape checks, account-week index, append-only grants, RLS no policies).
- Adds `FeatureFlag` member `'pulse_answer_recheck'`; `isFeatureEnabled('pulse_answer_recheck')` is true only when its env is exactly `'1'` and `isFeatureEnabled('pulse_attempts')` is true. Add commented env documentation only.

- [ ] **Step 1: Write failing migration/flag tests.**

  In `answer-recheck-migration.test.ts` use PGlite and the existing minimal-schema/migration style. Assert:

  - existing canonical/retest/outreach rows still pass after migration; direct insert with purpose `recheck` succeeds and an unknown purpose fails.
  - header accepts valid scoped version/live-check/run links; rejects foreign account/client/item/version/hash/live-check/run IDs via composite FKs; rejects duplicate version/hash and duplicate account/request IDs; rejects reserved_units outside 1..50.
  - subject accepts scheduled and excluded shapes; scheduled requires baseline run/item/attempt, prompt/model, baseline identity/brand and unique `run_item_id`; excluded requires reason and no run item; rejects duplicate ordinal/scheduled target and foreign links.
  - `aeo_app` can SELECT/INSERT but UPDATE/DELETE fail with permission denied; anon/authenticated/service_role have no table privilege; both new tables have RLS enabled and no `pg_policies` rows. Migration leaves existing pulse-run/delivery rows unchanged.

  In `flags.test.ts` assert default off, exact `'1'` only, and `'1' + pulse_attempts off` is false for both exact/whitespace cases.

- [ ] **Step 2: Run RED.**

  `npm run test:unit -- __tests__/migrations/answer-recheck-migration.test.ts __tests__/lib/flags.test.ts`

  Expected: FAIL because migration/table/flag do not exist.

- [ ] **Step 3: Implement the additive migration and flag dependency.**

  Keep `pulse_runs` data/indexes/grants untouched except replacing the purpose check. Use `revoke all` plus explicit grants for both new tables and revoke update/delete from `aeo_app`. Add tenant/version/live-check/run/item composite FKs and shape checks; no raw-answer column. Do not insert `pulse_metrics` rows or backfill rechecks.

- [ ] **Step 4: Run GREEN and typecheck.**

  `npm run test:unit -- __tests__/migrations/answer-recheck-migration.test.ts __tests__/lib/flags.test.ts`
  `npm run typecheck`

  Expected: PASS with no diagnostics.

- [ ] **Step 5: Commit.**

  `git add -- supabase/migrations/126_answer_evidence_rechecks.sql __tests__/migrations/answer-recheck-migration.test.ts lib/flags.ts .env.example __tests__/lib/flags.test.ts`
  `git commit -m "feat(pulse): add answer recheck ledger and flag"`

---

### Task 4: Read and create rechecks atomically in the owned store

**Files:**
- Create: `lib/pulse/recheck/store.ts`
- Create: `__tests__/pulse/answer-recheck-sql.test.ts`

**Interfaces:**
- Consumes `contract.ts`, `plan.ts`, delivery/live-check facts, version/store helpers, `db()`, `versionLocks`, `liveCheckVerifies`, and `currentScanWeek`/ISO-week calculation.
- Produces:

  ```ts
  export type RecheckScope = { accountId: string; actorId: string; clientId: string; itemId: string; versionId: string }
  export type RecheckCreateInput = {
    contentHash: string
    liveCheckId: string
    planFingerprint: string
    requestId: string
  }
  export async function readAnswerRecheck(
    scope: RecheckScope,
    now?: Date,
  ): Promise<{ kind: 'ok'; value: AnswerRecheckView } | { kind: 'denied' | 'not_found' }>
  export async function createAnswerRecheck(
    scope: RecheckScope,
    input: RecheckCreateInput,
    now?: Date,
  ): Promise<
    | { kind: 'created' | 'replayed'; value: AnswerRecheckView; runId: string }
    | { kind: 'denied' | 'not_found' | 'not_open' | 'conflict' | 'quota_exceeded' }
  >
  ```

- `readAnswerRecheck` validates ids, reads active member/owned version/content/latest version, frozen Pulse snapshots, scoped baseline facts, current active delivery + newest live check, existing recheck + subjects + run items + accepted attempts + classification identities, and account-week reserved units. Build the plan with `buildRecheckPlan`, then view/block/preview with `contract.ts` functions. A failed DB read throws; only a successful owned read can return `denied`/`not_found`/ok.
- Preview for `scope_too_large` has block set, `expectedAnswers: 0`, empty `platforms`/`subjects` and zero counts; `no_pulse_baseline` likewise has no subject rows. For other blockers, compute the preview subjects with `awaiting` for scheduled and `not_comparable` for excluded so Get/Block explains what would be checked without creating rows. For persisted subjects, set `storedScopeMatches` by comparing the recheck item snapshot/platform/model/prompt to the baseline item/subject facts and set `identityMatches` by comparing the stored baseline identity/brand and any classified follow-up attempt identity to the frozen baseline identity; any mismatch maps to `question_scope_changed`/`identity_changed` before a verdict.
- `createAnswerRecheck` uses the account lock before `versionLocks`, then compares exact candidate facts in the write statement. Scope membership, ownership, latest approval and hash. Return existing scoped rechecks on replay and reject request-ID reuse for a different target. Require an active delivery, the current confirming check and an exact server-recomputed `planFingerprint`. Reject stale same-count workloads. Derive entitlement and allowance from the owned account and revalidate them under the lock. Insert the run, items, reservation, header and subjects atomically. Return the committed receipt even if a subsequent refresh fails.
- Existing recheck is returned even if the version later becomes historical or delivery changes. Preview subjects use `followUp: {kind:'not_started'}` for scheduled and `{kind:'missing'}` only for a broken persisted linkage. `status` is `none` or derived with `coverageFromCounts` (`queued` becomes `running` when any item is running); counts/subjects come from the same `recheckSubjectState` rules.
- The run manifest is `{ version: 'answer-recheck.v1', brand: <first scheduled baseline brand>, items: scheduled seeds with snapshot + platform + model }`; `pulse_run_items` receives exact `promptSnapshotId`, snapshot, platform, model; header `scan_week` is the UTC Monday of `now`, `reserved_units = expectedAnswers`; `pulse_run_reservations` receives same units. Subjects persist baseline identity/brand for Task 6.

- [ ] **Step 1: Write failing PGlite store tests.**

  Use the `__tests__/site-edit/delivery-verification-sql.test.ts` PGlite/Neon-template harness and load the minimal owned tables + migrations needed by 126 (057/065/119/121/125/126 or equivalent production SQL, plus minimal required base tables). Seed an active account/member/client/item/version/decision, canonical Pulse runs/items/attempts/classifications, baseline brand/identity, a confirmed active delivery and latest verifying `site_edit_live_checks` row. Use deterministic `now` and `budgetCap/options`.

  Assert:

  - foreign/missing/denied scopes return `not_found`/`denied` and read no cross-account rows (including through recheck/subjects/run items/attempts).
  - preview returns correct `block` precedence (`not_approved`, `superseded`, `no_pulse_baseline`, `scope_too_large`, `no_comparable_baseline`, `not_live_confirmed`, `no_platforms`, `quota_exceeded`), `confirmed` only for active delivery + newest matching check, and preview `awaiting`/`not_comparable` subject states without creating rows.
  - ready create writes one header/run/purpose recheck/items/reservation/subjects; copied baseline snapshot/identity/brand are exact; `pulse_metrics` row count unchanged; `reserved_units = items.length`; run manifest matches exact scheduled seeds.
  - replay with same version/new request returns `replayed` with same runId; same requestId on another version returns `conflict`; stale supplied liveCheckId returns `conflict`; withdrawn delivery/new nonmatching latest check returns `not_open`; quota off by one returns `quota_exceeded`; failed create leaves zero header/run/item/subject rows.
  - stored results map correctly through `recheckSubjectState` for pending, matched, changed, incomplete and not-comparable cases; existing recheck remains visible/canStart false after a newer version or withdrawn delivery.

- [ ] **Step 2: Run RED.**

  `npm run test:unit -- __tests__/pulse/answer-recheck-sql.test.ts`

  Expected: FAIL because the store/functions do not exist.

- [ ] **Step 3: Implement `lib/pulse/recheck/store.ts`.**

  Keep SQL account/client/item/version/hash bound on every join; use grouped queries rather than per-subject loops. Do not call `readUserPulseOptions` (it has monitor-specific assumptions). Build the plan from version frozen snapshots and one scoped baseline-facts query; never use current prompt bank or current entity for baseline values. Persist only after all eligibility/confirmation checks and budget fit. Use existing `retryWrite`/locking patterns and safe fixed errors.

- [ ] **Step 4: Run GREEN, related SQL tests and typecheck.**

  `npm run test:unit -- __tests__/pulse/answer-recheck-sql.test.ts __tests__/site-edit/delivery-verification-sql.test.ts __tests__/lib/pulse-recheck-contract.test.ts __tests__/lib/pulse-recheck-plan.test.ts`
  `npm run typecheck`

  Expected: PASS.

- [ ] **Step 5: Commit.**

  `git add -- lib/pulse/recheck/store.ts __tests__/pulse/answer-recheck-sql.test.ts`
  `git commit -m "feat(pulse): persist owner-confirmed answer rechecks"`

---

### Task 5: Isolate recheck runs in the durable Pulse ledger and worker

**Files:**
- Modify: `lib/pulse/runs/schema.ts`, `lib/pulse/runs/store.ts`, `lib/pulse/runs/queue.ts`, `lib/pulse/runs/worker.ts`, `lib/pulse/runs/service.ts`, `lib/pulse/runs/continuation.ts`, `lib/pulse/runs/user-dispatch.ts`, `lib/pulse/runs/read-view.ts`
- Modify/Create tests: `__tests__/lib/pulse-worker.test.ts`, `__tests__/lib/pulse-run-ledger.test.ts`, `__tests__/api/user-pulse-runs.test.ts`, `__tests__/lib/outreach/isolation.test.ts`, `__tests__/pulse/answer-recheck-ledger.test.ts`

**Interfaces:**
- Consumes `PulseRunPurpose`/`UserPulseRun` and existing `consumeDuePulseWork`, `claimDueItems`, `commitAttempt`, `runPulseChunk`, `advanceAcceptedPulse`, `readUserPulseOptions`.
- Produces recheck-safe purpose handling:

  ```ts
  export type PulseRunPurpose = 'canonical' | 'retest' | 'outreach' | 'recheck'
  // Customer monitoring run views remain:
  export type MonitoringRunPurpose = 'canonical' | 'retest'
  ```

- `commitAttempt` projection/declined inserts into `pulse_metrics` only for run purposes `canonical|retest`; recheck and outreach leave accepted attempts/items intact with no metric row.
- `worker`/`runPulseChunk`: summary only for `canonical`, never for recheck/retest/outreach; outreach page check only for outreach; recheck items use existing collector/lease/classification rules.
- `queue.listPendingRunPage` includes purpose recheck only when `isFeatureEnabled('pulse_answer_recheck')`; when off, no recheck run is claimed/continued. `readPulseTarget`/worker allowed platforms remain current plan platforms; downgrade blocks/does not substitute.
- `continuation.advanceAcceptedPulse` loads run purpose with reservation; if purpose is recheck and feature flag is off, return without claiming/collecting. Recheck reservations are used for wakeups but excluded from all manual monitoring reservation/budget sums and customer monitoring run lists.
- `user-dispatch` `UserPulseRun` type/methods remain canonical/retest only; recheck never appears in `/api/dashboard/.../pulse-runs` or manual monitoring budget remaining.

- [ ] **Step 1: Write failing worker/ledger/isolation tests.**

  In `answer-recheck-ledger.test.ts` (PGlite where SQL is involved) and existing suites assert:

  - inserting a recheck `pulse_runs` row accepted by migration 126; `listPendingRunPage` returns it with flag on and omits it with flag off; worker/continuation makes no claim/block mutation when flag off.
  - claiming a recheck item and committing a succeeded output creates item/attempt rows and **no `pulse_metrics` row** (also no declined metric row for absent output); canonical/retest behavior still creates its metric row.
  - `consumeDuePulseWork` processes a recheck run without calling `ports.summarize` or `ports.checkOutreachPages`; a canonical run still calls summarize only on completion.
  - a recheck `pulse_run_reservations` row does not reduce `readUserPulseOptions`/manual dispatch remaining or appear in `latest`/customer run lists; a manual canonical/retest reservation still counts as before; purpose filters keep reservation totals correct by account/week.
  - `advanceAcceptedPulse` wakes/processes recheck only with flag on; `runPulseChunk` returns `summary:null` for recheck.

- [ ] **Step 2: Run RED.**

  `npm run test:unit -- __tests__/pulse/answer-recheck-ledger.test.ts __tests__/lib/pulse-worker.test.ts __tests__/lib/pulse-run-ledger.test.ts __tests__/api/user-pulse-runs.test.ts __tests__/lib/outreach/isolation.test.ts`

  Expected: FAIL on missing recheck purpose handling/isolation.

- [ ] **Step 3: Implement recheck-safe purpose handling.**

  Make purpose checks explicit in every SQL/worker conditional. Never rely on a negative `purpose !== 'outreach'` now that multiple non-brand-number purposes exist. Update monitoring-only queries to positive `purpose in ('canonical','retest')` or explicit exclusions as appropriate. Do not add recheck to weekly schedule/seed logic. Keep reservation wakeup working for recheck and preserve existing purpose behavior.

- [ ] **Step 4: Run GREEN and regression suites.**

  `npm run test:unit -- __tests__/pulse/answer-recheck-ledger.test.ts __tests__/lib/pulse-worker.test.ts __tests__/lib/pulse-run-ledger.test.ts __tests__/api/user-pulse-runs.test.ts __tests__/lib/outreach/isolation.test.ts __tests__/api/cron-pulse.test.ts`
  `npm run typecheck`

  Expected: PASS.

- [ ] **Step 5: Commit.**

  `git add -- lib/pulse/runs/schema.ts lib/pulse/runs/store.ts lib/pulse/runs/queue.ts lib/pulse/runs/worker.ts lib/pulse/runs/service.ts lib/pulse/runs/continuation.ts lib/pulse/runs/user-dispatch.ts lib/pulse/runs/read-view.ts __tests__/lib/pulse-worker.test.ts __tests__/lib/pulse-run-ledger.test.ts __tests__/api/user-pulse-runs.test.ts __tests__/lib/outreach/isolation.test.ts __tests__/pulse/answer-recheck-ledger.test.ts`
  `git commit -m "fix(pulse): isolate recheck runs from monitoring numbers"`

---

### Task 6: Classify rechecks with the frozen baseline identity and brand

**Files:**
- Modify: `lib/pulse/runs/classification.ts`
- Create: `__tests__/pulse/answer-recheck-classification.test.ts`

**Interfaces:**
- Consumes `work_item_answer_recheck_subjects.baseline_identity` and `.baseline_brand` (created in Task 4) and `pulse_runs.purpose`.
- Produces `ClassificationLease` values for recheck items whose `brandName`/`brandAliases`/`identityRevision` and `competitors` come from the subject's frozen baseline values. Canonical/retest classification continues to use current `client_entities`/run-manifest brand as today.

- [ ] **Step 1: Write failing PGlite classification tests.**

  Seed a canonical baseline item/attempt with classification identity `{ name: 'Baseline Brand', aliases: ['Old Alias'], revision: 1 }`, manifest brand competitor refs and a recheck run/item + subject copied from it. Set current `client_entities` to `{ display_name: 'Current Brand', aliases: ['New Alias'], revision: 9 }` and update current competitors. Run `claimClassifications`/`classifySavedAnswers` for the recheck run and assert the lease uses `Baseline Brand`, `['Old Alias']`, revision `1`, and baseline competitor refs; after an edit to `client_entities` does not alter those values; commit classification preserves that identity in attempt/classification history. Assert a canonical run in the same fixture still uses `Current Brand`/current refs.

- [ ] **Step 2: Run RED.**

  `npm run test:unit -- __tests__/pulse/answer-recheck-classification.test.ts`

  Expected: FAIL because recheck classification still reads current entity/brand identity.

- [ ] **Step 3: Update `claimClassifications` SQL/lease mapping.**

  Join the recheck subject by `(run_item_id, account_id, client_id)` for `purpose='recheck'`; select its frozen identity and brand object. Use those values in the lease for recheck only; fall back to existing current entity/manifest behavior for canonical/retest/outreach. Keep tenant scoping and no cross-account subject join. Do not add raw answers or competitor lists to logs.

- [ ] **Step 4: Run GREEN and regression classification tests.**

  `npm run test:unit -- __tests__/pulse/answer-recheck-classification.test.ts __tests__/lib/pulse-classification.test.ts __tests__/lib/pulse-analysis-fallback.test.ts __tests__/pulse/answer-recheck-ledger.test.ts`
  `npm run typecheck`

  Expected: PASS.

- [ ] **Step 5: Commit.**

  `git add -- lib/pulse/runs/classification.ts __tests__/pulse/answer-recheck-classification.test.ts`
  `git commit -m "fix(pulse): classify rechecks with frozen baseline identity"`

---

### Task 7: Expose the authenticated recheck service and route

**Files:**
- Create: `lib/pulse/recheck/service.ts`
- Create: `app/api/clients/[clientId]/work-items/[workItemId]/versions/[versionId]/answer-recheck/route.ts`
- Create: `__tests__/api/answer-recheck.test.ts`

**Interfaces:**
- Consumes `readAnswerRecheck`/`createAnswerRecheck`, `getProfile`/session auth, `isFeatureEnabled('pulse_answer_recheck')` and `after`/`wakeAcceptedPulse`. The scoped store owns commercial authority.
- Produces:

  ```ts
  export async function getAuthenticatedAnswerRecheck(
    clientId: string,
    itemId: string,
    versionId: string,
  ): Promise<Response>
  export async function startAuthenticatedAnswerRecheck(
    clientId: string,
    itemId: string,
    versionId: string,
    request: Request,
  ): Promise<Response>
  ```

  Route exports GET/POST delegating with awaited params. Responses are `{ answerRecheck: view }` with `Cache-Control: no-store`; errors are `{ error: 'ANSWER_RECHECK_*' }` with the spec status mapping.

- [ ] **Step 1: Write failing service/route tests.**

  Mock auth/store/entitlement/wake dependencies following existing `__tests__/api/delivery-verification.test.ts`. Assert:

  - flag off returns 404 `ANSWER_RECHECK_NOT_FOUND` before auth/store/entitlement/wake; exact flag plus pulse_attempts off is same.
  - 401 unauthenticated, 403 inactive/denied member, 400 malformed ids/JSON/missing/extra/duplicate keys/wrong hash/uuid, 404 foreign/missing version, 409 `NOT_OPEN`/`CONFLICT`, 429 `QUOTA_EXCEEDED`, 503 store/read failure; no target/brand/question/raw answer/token in logs; no raw answer/provider body in response.
  - POST accepts exactly `{ contentHash, liveCheckId, planFingerprint, requestId }` and passes them to the owned store. Schedule a wake only on creation. GET and replay do not create or wake work. The HTTP handler makes no provider call.
  - replay/existing returns 200; created returns 201; no-store on all responses.

- [ ] **Step 2: Run RED.**

  `npm run test:unit -- __tests__/api/answer-recheck.test.ts`

  Expected: FAIL because service/route do not exist.

- [ ] **Step 3: Implement the thin route and service.**

  Use the existing verification-service auth and error pattern, a bounded strict JSON reader (1 KiB, four exact keys, duplicate-decoded-key rejection) and fixed logs. The store resolves entitlement and quota. Schedule `wakeAcceptedPulse` with `after` only for a created run. Map store rejections and replay without a wake.

- [ ] **Step 4: Run GREEN and typecheck.**

  `npm run test:unit -- __tests__/api/answer-recheck.test.ts __tests__/api/delivery-verification.test.ts __tests__/lib/pulse-recheck-contract.test.ts`
  `npm run typecheck`

  Expected: PASS.

- [ ] **Step 5: Commit.**

  `git add -- lib/pulse/recheck/service.ts app/api/clients/[clientId]/work-items/[workItemId]/versions/[versionId]/answer-recheck/route.ts __tests__/api/answer-recheck.test.ts`
  `git commit -m "feat(pulse): expose authenticated answer recheck API"`

---

### Task 8: Add the bilingual Answer recheck panel to the version workspace

**Files:**
- Create: `components/pulse/AnswerRecheck.tsx`
- Modify: `components/change-sets/VersionWorkspace.tsx`, `app/[lang]/dashboard/[clientId]/work-items/[workItemId]/versions/page.tsx`, `messages/en.json`, `messages/zh-HK.json`, `__tests__/lib/message-catalogue-parity.test.ts`
- Create: `__tests__/components/answer-recheck.test.tsx`, `__tests__/components/answer-recheck-interaction.test.tsx`, `__tests__/components/answer-recheck-render.test.tsx`
- Modify: `__tests__/components/change-set-pages.test.tsx`

**Interfaces:**
- Consumes `AnswerRecheckView`/decoders/`recheckConfirmationSignature`, `handoffTimestamp`, `useTranslations('answerRecheck')`, and `VersionWorkspaceProps`.
- Produces:

  ```ts
  export function AnswerRecheck(props: {
    clientId: string
    version: VersionDetail
    refreshKey?: number
  }): ReactNode
  export function AnswerRecheckPanelView(props: {
    view: AnswerRecheckView | null
    loading: boolean
    busy: boolean
    confirmationOpen: boolean
    confirmationChanged: boolean
    error: string | null
    onReview: () => void
    onConfirm: () => void
    onCancel: () => void
    onRefresh: () => void
  }): ReactNode
  ```

  `VersionWorkspaceProps` adds optional `answerRecheckEnabled?: boolean` default false; versions page passes `isFeatureEnabled('pulse_answer_recheck')`.

- Component lifecycle: GET on mount/refreshKey; abort/ignore stale scope/hash reads; no GET on every render; confirmation local; POST only on explicit `onConfirm`, fresh `requestId` per confirmation retained for an ambiguous retry; disabled if `confirmationChanged`; at most one in-flight POST; no automatic retry or poll; explicit Refresh only; decode every response against expected version/hash. Render the real panel once when enabled for selected approved edit-spec version, after `DeliveryVerification` and before `OutcomeWorkspace`; pass `refreshKey` from parent outcome/delivery refresh state so a newly accepted live check refreshes eligibility. Flag off renders identical legacy UI and no request.

- [ ] **Step 1: Write failing copy/component/wiring tests.**

  Add exact `answerRecheck` namespaces in both catalogue test asserts against the spec’s copy table, every key used (no raw `answerRecheck.*` text), and parity allowlist entry. In `answer-recheck.test.tsx` render `AnswerRecheckPanelView` in both locales for loading, unavailable/error, blocked (all eight block reasons), ready, confirmation open, confirmation changed, waiting, matched, changed, incomplete (each reason), not-comparable (each reason), completed/partial and failed/blocked run statuses. Assert roles (`status`/`alert`), `min-h-11`/44px targets, focus classes, semantic heading/list/time, exact localized copy, no raw keys, no colour-only state, and no confirmation/pay copy when blocked. Assert button disabled/enabled per state.

  Interaction tests mock fetch. GET runs on mount or refresh. Start opens and focuses confirmation. Cancel and Escape restore the trigger. A changed view disables confirmation. Confirm sends exactly `{ contentHash, liveCheckId, planFingerprint, requestId }`. A double click creates a single POST. Ambiguous retry keeps the original request ID and body, and stale responses cannot change another version's view.

  Render tests assert `VersionWorkspace` omits `AnswerRecheck` when prop omitted/false and includes exactly one for an approved edit-spec version when true; versions page passes server `isFeatureEnabled('pulse_answer_recheck')`; existing `deliveryVerificationEnabled` and `smeCopilot` combinations remain independent.

- [ ] **Step 2: Run RED.**

  `npm run test:unit -- __tests__/components/answer-recheck.test.tsx __tests__/components/answer-recheck-interaction.test.tsx __tests__/components/answer-recheck-render.test.tsx __tests__/components/change-set-pages.test.tsx __tests__/lib/message-catalogue-parity.test.ts`

  Expected: FAIL because component/copy/wiring are missing.

- [ ] **Step 3: Implement component, copy and wiring.**

  Follow the spec’s exact copy and lifecycle. Use `useTranslations('answerRecheck')`, `handoffTimestamp` for UTC formatting, `getBoundingClientRect`-safe 44px controls and focus ring classes. Do not fetch or expose raw answers. Use `VersionWorkspace` rendering condition `answerRecheckEnabled && selected.decision?.decision === 'approved' && selected.editSpec`. Keep `DeliveryVerification`, `HandoffPanel`, manual delivery and `OutcomeWorkspace` untouched apart from this optional insertion/prop.

- [ ] **Step 4: Run GREEN and regressions.**

  `npm run test:unit -- __tests__/components/answer-recheck.test.tsx __tests__/components/answer-recheck-interaction.test.tsx __tests__/components/answer-recheck-render.test.tsx __tests__/components/change-set-pages.test.tsx __tests__/components/delivery-render.test.tsx __tests__/components/delivery-verification.test.tsx __tests__/components/handoff-render.test.tsx __tests__/lib/message-catalogue-parity.test.ts`
  `npm run typecheck`

  Expected: PASS.

- [ ] **Step 5: Commit.**

  `git add -- components/pulse/AnswerRecheck.tsx components/change-sets/VersionWorkspace.tsx app/[lang]/dashboard/[clientId]/work-items/[workItemId]/versions/page.tsx messages/en.json messages/zh-HK.json __tests__/lib/message-catalogue-parity.test.ts __tests__/components/answer-recheck.test.tsx __tests__/components/answer-recheck-interaction.test.tsx __tests__/components/answer-recheck-render.test.tsx __tests__/components/change-set-pages.test.tsx`
  `git commit -m "feat(pulse): show answer recheck in the version workspace"`

---

### Task 9: Prove the journey in browsers and record acceptance

**Files:**
- Modify: `__tests__/components/c9e-fixtures.ts`, `__tests__/components/delivery-render.test.tsx` (if variant export needs coverage)
- Create: `tests/e2e/answer-recheck.spec.ts`
- Create: `docs/ux/answer-evidence-loop-acceptance.md`

**Interfaces:**
- Consumes the real `VersionWorkspace`/`AnswerRecheck` components, existing C9E hydration writer (`writeC9cFixture`), `C9E_HTML_DIR`/`C9E_CSS_PATH`, shared decoders and closed offline route interception. No new environment variable or production route.
- Produces a hydrated `smeAnswerRecheck` variant (`VersionWorkspaceProps` with `answerRecheckEnabled: true`, preserving existing `smeWebsiteProps`) and browser proof across `en`/`zh-HK`, `320/390/768/1440` px and `light`/`dark`.

- [ ] **Step 1: Add fixture variant and failing focused browser checks.**

  Extend `hydratedVariants` with `smeAnswerRecheck: { ...smeWebsiteProps, answerRecheckEnabled: true }`. In `tests/e2e/answer-recheck.spec.ts`, load the generated C9E fixture HTML/JS with a closed catch-all route and scoped interception for existing delivery/handoff/outcome reads plus `/answer-recheck` GET/POST. Never call a live service. For each locale/width/theme/project, walk the real UI through:

  - blocked `not_live_confirmed` and `no_pulse_baseline`: copy visible, Start disabled/absent, no POST, no verification request;
  - ready preview with expected count and platforms, confirmation copy and allowance notice, focus restoration on Cancel and Escape, and exactly one `POST` with `{ contentHash, liveCheckId, planFingerprint, requestId }` after explicit confirmation;
  - queued/running response, completed matched + changed response, incomplete (failed/no overview/classification), not-comparable (model mismatch) response, and error response: exact localized states/reasons, status/alert semantics, Refresh only, no raw answer text in page, no extra writes;
  - keyboard Tab/Enter, visible focus, 44px targets, no horizontal overflow, no page errors, no serious/critical axe findings; run axe for every rendered verification state (not only terminal);
  - flag-off `legacyWebsite`/`smeWebsite` fixtures render no Answer recheck heading/controls and make no `/answer-recheck` request.

- [ ] **Step 2: Run RED browser fixture command.**

  ```powershell
  npm run build
  node scripts/ci/prepare-component-fixtures.mjs
  $env:C9E_HTML_DIR = '.next/component-fixtures/C9E'
  $env:C9E_CSS_PATH = '.next/component-fixtures/build.css'
  npm run e2e -- --project=chromium --project=mobile --workers=3 --timeout=90000 --reporter=line tests/e2e/answer-recheck.spec.ts
  ```

  Expected: FAIL because the `smeAnswerRecheck` fixture/route is not wired; no production code is changed to make it pass.

- [ ] **Step 3: Implement fixture/test wiring and acceptance record.**

  Add only fixture data/HTML generation and browser assertions using real catalogue copy and shared decoders; no hardcoded UI strings. Write `docs/ux/answer-evidence-loop-acceptance.md` with candidate revision, migration 126 PGlite results, exact commands/results, locale/width/theme/browser/axe matrix, flag-off/rollback evidence, local-only limits (no hosted migration, RLS/grant inspection, real provider spend, live sign-in or actual worker contention) and stop conditions (cross-account read/write, provider call on GET/blocked/flag-off, recheck in canonical metrics/summary/reports/outcomes, auto-POST, false matched/changed on missing evidence, missing locale/a11y).

- [ ] **Step 4: Run full browser matrix and final verification.**

  ```powershell
  npm run build
  node scripts/ci/prepare-component-fixtures.mjs
  $env:C9E_HTML_DIR = '.next/component-fixtures/C9E'
  $env:C9E_CSS_PATH = '.next/component-fixtures/build.css'
  npm run e2e -- --project=chromium --project=mobile --workers=3 --timeout=90000 --reporter=line tests/e2e/answer-recheck.spec.ts tests/e2e/delivery-verification.spec.ts tests/e2e/c9e-delivery.spec.ts
  npm run typecheck
  npm run lint
  npm run audit:text
  $env:CI = '1'
  $env:STUDIO_BROWSER_CHECK = '1'
  npm run test:unit -- --exclude=__tests__/integration/** --maxWorkers=4 --reporter=dot --reporter=json --silent=passed-only
  git diff --check
  ```

  Expected: all tests/browser checks pass, TypeScript/lint/text audit/whitespace clean, only documented environment-gated skips remain, and existing delivery-verification/flag-off cases remain green.

- [ ] **Step 5: Commit.**

  `git add -- __tests__/components/c9e-fixtures.ts tests/e2e/answer-recheck.spec.ts docs/ux/answer-evidence-loop-acceptance.md`
  `git commit -m "test(pulse): prove answer recheck across the browser matrix"`

---

## Release sequence

1. Apply only `126_answer_evidence_rechecks.sql` on an approved disposable or preview Neon target first. Verify `aeo_app` append-only grants/RLS, existing `pulse_runs` rows, old check/run reads and FK behavior. Then deploy every app and queue/cron consumer of durable Pulse runs — the app routes, the durable worker, `/api/queues/pulse-run`, `/api/pulse/run` and `/api/cron/pulse` — with `FEATURE_PULSE_ANSWER_RECHECK` unset/off (and `FEATURE_PULSE_ATTEMPTS` as required); confirm no recheck UI/API/queue reads, claims or provider calls and existing monitoring/delivery/outcome flows are unchanged. Before enabling the flag, switch and verify the schedule and signed continuations are all running this new build; a pre-2D worker unaware of the `recheck` purpose must never receive recheck rows.
2. Enable both flags on an approved preview or pilot. Exercise approved-with-no-live-confirmation, ready/confirm, queued/running/matched/changed/incomplete/not-comparable, provider/platform loss, quota, replay, foreign-account denial and flag rollback in both locales/themes at 320/390/768/1440px. Confirm recheck rows never enter `pulse_metrics`, summaries, competitor numbers, outcomes, reports or monthly records and regular monitoring allowances are unchanged.
3. Roll back by setting `FEATURE_PULSE_ANSWER_RECHECK` off and restarting a Phase 2D-aware build. The section/API disappear (404 from handlers), future recheck claims/continuations are skipped and no rows/history are deleted/rewritten. In-flight leased attempts may finish and remain recorded. While any recheck rows exist, keep migration 126 in place and never roll back to a base/pre-2D worker or app build unaware of `recheck`; those consumers may process such rows unsafely. Do not run a backfill, regenerate snapshots or rewrite existing runs as rollback.
