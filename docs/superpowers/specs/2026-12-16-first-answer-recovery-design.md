# AISO Phase 2B-1 — First answer and recovery

**Design for review · 16 December 2026**

[Implementation plan](../plans/2026-12-16-first-answer-recovery.md) · [Phase 2 design](./2026-12-16-activation-data-trust-design.md) · [Phase 2 plan](../plans/2026-12-16-activation-data-trust.md)

## Decision and context

Phase 2A puts an owner on the right brand workspace with the selected scan. The next customer gap is inside that workspace: a brand may have usable saved answers, a run in progress, an incomplete run, a blocked run or no answers yet, while Today still falls back to generic setup or monitoring links.

Phase 2B-1 closes the first-answer loop without waiting for competitor canonicalization:

1. Derive a small, account-scoped contract for **usable answers** from existing durable rows.
2. Derive one **monitoring guidance state** from that evidence, setup and the current canonical run.
3. Use that state in Today and the guided monitoring panel, with a deep link to the exact saved answer.

This is the first slice of Phase 2B from the approved Phase 2 direction. Competitor identity canonicalization, weekly rollups, admin activation queues and cohort measurement remain in later slices. The migration is additive and read-only; no historical observation is rewritten.

## Goals

- A customer with a usable answer can open that exact saved answer from Today in one click, with its question, platform, week and verdict visible.
- A customer with a run in progress, an incomplete run, unclassified answers, all-absent completed run, blocked run or unavailable read sees one accurate next action instead of a generic prompt.
- Both Today and the guided monitoring panel derive their primary action from the same pure guidance rule, so the two surfaces cannot disagree.
- Failed reads, unknown state, empty state, measured zero and absence remain distinct.
- The feature can be disabled without changing the existing Today order, guided monitoring actions or API response shape.

## Non-goals and anti-goals

- No competitor alias resolver, canonical competitor bars, share-of-voice or `pulse_weekly_summary` changes. That is Phase 2B-2.
- No admin activation queue, cohort calculation or analytics event store. That is Phase 2C.
- No provider, scheduler, retry, repair, collection or classification implementation changes. Existing explicit confirmation still governs any collection or repair write.
- No new `first_result` milestone, no backfill and no change to the six existing activation milestones.
- No claim that an answer improved rankings, citations or revenue; no score recalculation.
- No raw answer, prompt text, brand data, token or URL in an API response, URL, log line or funnel event beyond existing authorised evidence.

## Approaches considered

| Approach | Trade-off | Decision |
| --- | --- | --- |
| **A · First answer and recovery first** | Delivers the customer-visible continuation immediately; competitor reports remain temporarily inconsistent until Phase 2B-2. | **Selected.** Build on Phase 2A with the smallest read model and one new guidance contract. |
| B · Bundle all of Phase 2B | One trust story and one flag, but a larger migration and review surface; competitor work blocks recovery improvements. | Defer competitor identity and rollups to Phase 2B-2. |
| C · Operations first | Improves internal triage, but leaves the customer with generic monitoring actions. | Keep for Phase 2C after the evidence contract is in use. |
| D · Collection reliability first | Attacks missing answers at the source but has a much larger, less certain infrastructure scope. | Out of scope for this increment. |

## Customer journey

### Today, before and after

| Situation | Current risk | Phase 2B-1 experience |
| --- | --- | --- |
| No questions / setup incomplete | Generic setup or a website suggestion competes with onboarding. | One questions action, with the same starter-question exception as today. |
| Monitoring ready to start | A generic monitoring status or site fix. | **Start first monitoring** with the existing explicit confirmation. |
| Run has pending items | “Check monitoring” without the run context. | **View monitoring progress** links to that canonical run. |
| Failed or blocked items remain | Could look like zero answers or send the owner back to edit questions. | **Review incomplete checks** links to that run’s failed filter; repair is only offered when server-authorised. |
| Saved answers await classification | Could look like no evidence. | **Review saved evidence** links to the unresolved run. |
| All checks finished, all absent | Could look like a 0% visibility result. | **Review incomplete checks** opens the no-overview filter and says “No AI overview was returned” context. |
| Completed with usable evidence | Only a broad “Review answers and citations” link. | **Open saved answer** opens the exact observation with `week`, `observation` and, when present, `run`. |
| Completed with answers but no usable verdict | Could imply zero mentions. | **Review saved evidence** links to the scoped run; no mention-rate claim. |
| Paused, quota, model or context blocker | Sending the owner to edit questions may not fix it. | Show **Check monitoring availability** with the confirmed blocker reason. |
| Monitoring or evidence read unavailable | Could look like no run. | Show an unavailable status and read-only refresh; never show a start button. |
| Stale legacy run or pending legacy dispatch | Could create a duplicate run. | Link to the existing monitoring record/evidence; never start a duplicate. |

Example of the action area while monitoring is healthy:

```text
Your next action
2 of 2 checks still running · 3 of 5 answers saved
[View monitoring progress]                 Review saved work →
```

The same area after the run completes with a usable answer:

```text
Your next action
4 answers · 1 no overview · completed
[Open saved answer]
```

Only one action is primary. Existing saved-work and saved-discussion links remain secondary. A pending source review or saved draft remains visible as a secondary link when monitoring needs progress, repair or unresolved review. When a usable saved answer exists but is not the primary action, Today keeps a secondary **Open saved answer** link to the latest usable observation; it is never hidden behind a disclosure just because another action wins.

### First-week priority

For a brand created within the first 168 hours with onboarding progress, a monitoring action that needs attention outranks generic website-fix or setup suggestions. This is a display priority only and never changes collection, billing or the checklist.

- `resume`, `configure`, `progress`, `incomplete` and `unclassified` outrank a pending source review or saved draft. The source/draft remains a secondary **Review saved work** link.
- With `answer`, `absent`, `review`, `ready`, `blocked`, `existing` or `unavailable` guidance, an existing pending source review or saved draft keeps its current primary continuation; the latest usable answer, when one exists, remains a secondary **Open saved answer** link.
- With no explicit source/draft work, any guidance action outranks generic setup or website-fix suggestions in the first week.
- After 168 elapsed hours, the existing established-brand order remains: explicit work first, then monitoring guidance when no higher-priority work exists.
- `firstWeek` is calculated from `clients.created_at` and the current instant. Missing or invalid creation time means `false`; no label claims a first week when it is unknown.

## Evidence contract

### Shared read model

Migration `123_pulse_usable_answers.sql` adds one read-only `security_invoker` view, `public.pulse_usable_answers`:

`account_id`, `client_id`, `observation_id`, `run_id`, `scan_week`, `platform`, `prompt_id`, `recorded_at`, `brand_mentioned`

- The view joins only canonical run items and legacy observations; retests and outreach runs are excluded from the benchmark/evidence set.
- An eligible observation has:
  - a brand owned by the session account (and, for run-backed rows, a succeeded canonical run item and matching accepted attempt owned by that same account and brand);
  - a nonblank effective answer (`attempt.raw_answer` for run-backed rows, `metrics.raw_answer` for legacy rows);
  - `collection_outcome = 'answered'`;
  - `classification_status = 'classified'` and a definite boolean `brand_mentioned`;
  - no unresolved `pulse_mention_conflicts.matched_name`.
- Ranking happens before usability filtering, using the existing Observations priority: run-backed before legacy, then `created_at desc`, then `id desc`, partitioned by brand, week, platform and prompt identity (`prompt_snapshot_id` when present, else `prompt_id`, else exact question).
- Only the rank-1 row for each partition may contribute. A newer unresolved result must not revive an older superseded verdict.
- The view exposes no raw answer text, prompts, tokens or URLs. `aeo_app` receives `SELECT` only; public receives no grants.

### Reader and reference shape

`lib/pulse/answer-evidence.ts` exports:

```ts
type AnswerRef = {
  observationId: string
  week: string
  runId: string | null
  recordedAt: string
}

type AnswerEvidence = {
  first: AnswerRef | null
  latest: AnswerRef | null
  current: AnswerRef | null
}

readAnswerEvidence(scope: PulseScope, week: string): Promise<AnswerEvidence | null>
```

- `null` means the client is not owned by the account (or does not exist). A missing-brand read is not an evidence error.
- `{ first: null, latest: null, current: null }` means the brand has no eligible evidence.
- A database error throws to the caller; it never becomes an empty evidence object.
- `first` and `latest` span all eligible weeks, ordered by `(recorded_at, observation_id)`.
- `current` is the latest eligible answer in the requested week for the current canonical run when one exists; otherwise it uses eligible legacy answers for that week.
- Returned `week` is the ISO week date and `recordedAt` is an ISO timestamp.

## Monitoring guidance contract

### Facts and result

`lib/view-models/monitoring-guidance.ts` exports pure types and a pure derivation:

```ts
type MonitoringSetup = {
  active: number
  contextConfirmed: boolean
  canEditPrompts?: boolean
  unfinishedOnboarding?: boolean
}

type MonitoringFacts = {
  week: string
  setup: MonitoringSetup
  availability: PulseAvailability
  currentCanonicalId: string | null
  run: Pick<UserPulseRun, 'id' | 'week' | 'coverage'> | null
  evidence: AnswerEvidence
}

type MonitoringGuidance = {
  state:
    | 'unavailable' | 'progress' | 'incomplete' | 'unclassified'
    | 'absent' | 'answer' | 'review' | 'existing'
    | 'blocked' | 'resume' | 'configure' | 'ready'
  reason?: PulseBlockReason | 'unknown'
  answer: AnswerRef | null
  latestAnswer: AnswerRef | null
}

deriveMonitoringGuidance(facts: MonitoringFacts | null): MonitoringGuidance
```

`facts === null` means a required server read failed and yields `{ state: 'unavailable', reason: 'unknown', answer: null, latestAnswer: null }`. `answer` is populated only for state `answer`. `latestAnswer` is the most recent usable saved observation for the brand whenever one exists (`current` in the requested week where available, otherwise `latest` across eligible weeks), including when another state or explicit work is primary. It is the source of the optional secondary Today answer link and never changes the primary state.

### Precedence

Read top to bottom; first match wins. `run` must identify the canonical run matching `week` and `currentCanonicalId`; another week, a retest or a mismatched ID is ignored as absent for guidance.

| Order | Condition | State | Primary destination |
| --- | --- | --- | --- |
| 1 | Facts unavailable | `unavailable` | Monitoring status, read-only refresh |
| 2 | No active questions and unfinished onboarding | `resume` | Prompts route (starter questions are included) |
| 3 | Questions missing or context unconfirmed | `configure` | Prompts route, or pricing when the server says editing is locked |
| 4 | Current run has pending items (including mixed pending/failed) | `progress` | `monitoringHref(lang, clientId, runId)` |
| 5 | Current run has failed or blocked items after settlement | `incomplete` | Exact run with failed filter |
| 6 | Succeeded answers exceed classified answers | `unclassified` | Exact run with unclassified filter |
| 7 | Completed, no succeeded answers, at least one absent response | `absent` | Exact run with `no_overview` filter |
| 8 | Completed with usable current evidence | `answer` | Exact `observation` link (`week`, `observation`, `run` when present) |
| 9 | Completed with succeeded answers but no usable verdict | `review` | Scoped run answers/status |
| 10 | Legacy review/dispatch or a known existing run without readable detail | `answer` if current evidence is eligible; otherwise `existing` | Exact answer or monitoring status/record |
| 11 | `paused`, `no_models`, `quota_exceeded`, remaining `context_missing`/`no_prompts` blocker | `blocked` | Monitoring status with that reason |
| 12 | Availability permits a start | `ready` | `#first-monitoring` with explicit confirmation |
| 13 | No earlier condition resolves | `blocked` with `unknown` | Monitoring status |

`AnswerEvidence.current` is used as the primary answer only for the `answer` state. Other states never manufacture a primary answer link; `latestAnswer` may still provide the exact secondary link described above.

### Shared action mapping

`lib/view-models/monitoring-guidance.ts` also exports a pure `monitoringAction(...)` used by both Today and guided monitoring. It returns:

- `kind`: existing-compatible values (`resume_questions`, `confirm_prompts`, `start_run`, `review_run`, `review_results`, `monitoring_status`);
- `labelKey`: `configure`, `configureNeedsPro`, `start`, `status`, `progress`, `savedAnswer`, `reviewChecks` or `reviewEvidence`;
- `href`, with `reasonKey` only for blockers or unknown;
- an optional `answerHref` when a secondary latest-answer link is needed (state is not `answer` and `latestAnswer` exists), built with `observationsHref`.

All destination builders use existing `monitoringHref`, `monitoringRunLinks`, `observationsHref` and `gettingStartedHref`; no ad hoc query strings and no external URLs.

New copy keys live in both message catalogues under `workspaceHome.nextStep` and `today` where applicable:

| Key | English | 繁體中文（香港） |
| --- | --- | --- |
| `progress` | View monitoring progress | 查看監測進度 |
| `savedAnswer` | Open saved answer | 查看已儲存的回答 |
| `reviewChecks` | Review incomplete checks | 查看未完成的檢查 |
| `reviewEvidence` | Review saved evidence | 查看已儲存證據 |

Reuse existing blocker, availability and saved-work copy rather than adding duplicate helper labels.

## Server reads and UI wiring

### Workspace/Today path

- `loadOwnedWorkspace({ ..., withActivation })` performs the first-answer reads only when `withActivation === true`.
- With activation enabled it reuses one `readUserPulseOptions` call, reads answer evidence once, selects the current canonical run explicitly (never a newer retest), and returns `activationGuidance?: MonitoringGuidanceRead`.
- `MonitoringGuidanceRead` is either `{ status: 'ready', facts, firstWeek }` or `{ status: 'unavailable', firstWeek }`. Unavailable is passed to the projector as null facts so the UI says unavailable rather than zero.
- `withActivation` is server-controlled from `FEATURE_PULSE_FIRST_ANSWER` and the existing SME Today surface; legacy `WorkspaceHome` output remains unchanged.
- `buildWorkspaceHome` passes guidance into `projectPrimaryNextStep`. A first-week guidance action sets `suppressesSiteFix` so the existing site-fix priority in `buildTodayView` cannot replace it.
- `TodayAction` and `PrimaryNextStep` carry an ordered optional `secondary` list of up to two links: latest saved answer first when needed, then pending source/draft work. `BrandToday` renders each once; existing saved-work/saved-discussion links remain secondary and are not duplicated.

### Guided monitoring path

- `GET /api/dashboard/clients/[clientId]/pulse-runs` keeps its authorisation, ownership and `no-store` contract.
- With `FEATURE_PULSE_FIRST_ANSWER` enabled, the GET response includes a validated `guidance` object derived by the same facts/guidance helper. A guidance read failure returns `{ state: 'unavailable', reason: 'unknown', answer: null, latestAnswer: null }` alongside the existing options/run response; it never fabricates a zero or a start action. Flag-off responses omit `guidance` and retain the existing options-only behavior.
- `readMonitoringOptions` validates `guidance` strictly (state, optional reason, optional answer reference IDs, week and timestamp). Malformed guidance throws `PULSE_STATUS_UNAVAILABLE`.
- `RunProgress`/`GuidedRunProgress` apply current guidance when no run is pinned and either no run is selected (ready/configure/unavailable) or the selected run is the current canonical run for the requested week. A pinned older run or retest ignores current guidance and keeps its own selected-run rendering and read-only links.
- When flag-on guidance is `unavailable` (regardless of which run is selected), start, repair and retest write actions are suppressed; existing confirmed run facts and pinned read-only links may remain visible, with a read-only refresh/status.
- When a latest answer exists but is not the primary action, guided monitoring exposes the exact answer as a secondary link without replacing the current run controls.
- Start, repair and retest remain behind the existing explicit confirmation and revalidation. Navigation never starts collection.

## Security, privacy and accessibility

- Every view/query joins on `account_id` and `client_id`; a caller-supplied account never selects scope.
- The view is `security_invoker`; existing RLS/role conventions apply and no new write grant is added.
- API payloads contain references and states only, never answer text, prompts, emails, tokens, provider errors or URLs.
- Log failures with fixed event names only; no raw brand, answer or email values.
- Every new action uses a 44 px minimum target, visible focus, semantic heading/landmark and announced loading/error state. Works in `en` and `zh-HK`, light/dark and 320/390/768/1440 px.
- No duplicated helper sentences. One primary action per surface; secondary work/evidence stays in existing disclosures or a clearly secondary link.

## Rollout and rollback

- Add `FEATURE_PULSE_FIRST_ANSWER` to server flags and `.env.example`; exact value `"1"` enables it. Default off.
- With the flag off:
  - `loadOwnedWorkspace` performs no answer-evidence/current-run guidance reads and returns no `activationGuidance`;
  - Today’s next-step order and markup remain identical to the current Phase 2A behaviour;
  - the pulse-runs GET response omits `guidance` and keeps the existing options/run fields;
  - guided monitoring uses only its existing run/coverage logic.
- The additive view remains applied during rollback; no data is deleted or mutated.
- If a guidance projection proves wrong, disable the flag first. Correct read-only SQL/projection in a follow-up; do not repair historical observations.
- Phase 2B-2 can add its own flag and extend the evidence model without changing the shape of existing answer references.

## Acceptance and measurement

### Acceptance

1. A fixture with one positive and one confirmed negative answer opens the exact saved observation from Today, with both answers contributing to the usable count and a non-mention never becoming a zero mention rate.
2. When another action is primary, a previous-week or partial-run usable answer remains one click away as an ordered secondary **Open saved answer** link, never duplicated and never replacing the primary action.
3. Every row of the precedence table has a unit assertion and a bilingual rendered state where user-visible.
4. Legacy/retest/outreach/conflict/pending rows produce the correct state; failed reads produce unavailable and never start collection. Flag-on guidance read failure in the pulse-runs API is an explicit unavailable object, distinct from flag-off omission.
5. The same guidance state produces the same primary destination on Today and guided monitoring; a pinned run ignores current guidance.
6. Flag-off tests show identical old next-step output and no additional database reads; API flag-off response has no `guidance` field.
7. TypeScript, full lint, unit suite, PGlite evidence tests, text audit, component fixtures and Playwright Today/guided-monitoring specs pass on a disposable preview matrix.
8. No competitor counts, reports, history, weekly summaries or published versions change in this release.

### Success signals

This increment is a product-quality correction, not an efficacy claim. Track the existing first-answer activation cohort later in Phase 2C: brands with a usable answer within seven days, time from onboarding completion to first answer view, and seven-day return in the opt-in usability follow-up. Do not add new funnel events for this release and do not report conversion lift from fixtures.

### Open implementation choices

The builder may choose component extraction, helper naming within the stated public contracts, SQL CTE layout and local fixture data. These require a design revision: evidence eligibility, account scope, state precedence, primary destinations, flag name or any competitor/report change.
