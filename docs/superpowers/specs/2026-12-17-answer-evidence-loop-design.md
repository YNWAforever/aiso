# Answer-Evidence Recheck — Phase 2D

**Design for review · 17 December 2026**

[Phase 2C delivery verification](./2026-12-17-delivery-verification-design.md) · [First answer and recovery](./2026-12-16-first-answer-recovery-design.md) · [Trustworthy competitor numbers](./2026-12-16-trustworthy-numbers-design.md)

## Decision

Selected approach: **A — close the answer-evidence loop with an owner-confirmed post-delivery recheck.**

Phase 2C confirms that an approved change reached the live page at a point in time. It deliberately does not claim that an AI answer, citation or ranking changed. The next missing step is a bounded follow-up answer check after a live-page match.

After an approved version with live-page confirmation is visible to its owner, the owner may explicitly request one answer recheck. AISO asks the same frozen baseline questions on the same platforms and compares each new brand-mention verdict with the saved baseline. It shows what evidence is available and never says the delivery caused the result.

## Why now

The customer journey now reaches **Approved → Delivered → Confirmed on the live page**. Stored outcomes can evaluate later evidence when it exists, but no product action yet initiates a matched follow-up answer check after a confirmed delivery. The live-page check and stored-answer proof therefore remain separate.

Rechecking in this phase means one explicit, bounded owner action:

- reuse the exact frozen baseline questions, platforms, model requests and brand identity;
- schedule one collection item per selected baseline subject, subject to existing per-item attempt limits;
- use the existing durable Pulse collection, classification, retries, leases and budgets;
- explain missing, incomplete and non-comparable evidence without claiming a change where it cannot be proved.

## Goals

- Offer a clear **Answer recheck** section in the version workspace after live-page confirmation, with an explicit confirmation before any paid provider call.
- Start one bounded recheck run for an eligible approved version. Never start a scheduled, automatic or second full recheck from this feature.
- Build the recheck from the version's frozen Pulse baseline: exact question snapshot, platform, requested model, language/market context and brand identity. Do not read current prompt-bank text to reconstruct the question.
- Keep each baseline subject immutable and show one of five truthful states: **matches baseline**, **changed from baseline**, **awaiting recheck**, **incomplete** or **not comparable**, with explicit reasons.
- Keep recheck evidence out of weekly brand numbers, canonical observations, competitor evidence, outcomes, reports, monthly records and regular monitoring budgets.
- Preserve tenancy, provider-spend controls, append-only history, dark-flag rollback, bilingual copy and accessible controls.

## Non-goals and anti-goals

- No automatic or scheduled recheck; no alerts; no retry beyond the existing durable per-item attempt policy; no second full recheck for one version.
- No causal claim, ranking claim, guaranteed citation claim, significance test or score calculation. A recheck reports observed stored answers at separate times.
- No claim that a live-page confirmation means answers changed. The live-page section and answer-recheck section remain visually and textually distinct.
- No new prompt editor, baseline question generation, outreach question, arbitrary provider target or browser-supplied question/platform/manifest.
- No change to current prompt-bank questions when the baseline used a previous frozen snapshot.
- No recheck of a version that is not approved, is superseded, has no Pulse baseline, lacks reproducible baseline context, or has no current active delivery with a matching confirming live check.
- No legacy baseline reconstruction from current brand aliases or current prompt-bank content. If a baseline lacks explicit frozen provenance, it is shown as not comparable rather than reconstructed.
- No recheck evidence in `pulse_metrics`, weekly summary, brand-month figures, competitor shares, monthly reports, outcome windows or existing observation lists. Recheck evidence remains a separate run ledger.
- No new collection prompt/scheduler/CMS action. The only provider action is the owner-confirmed durable Pulse recheck run.

## Constraints

- Node 24.x, Next.js 16 App Router, React 19, TypeScript, next-intl, Neon Postgres, Vitest, PGlite and Playwright. No new runtime dependencies.
- Use Neon `db()` tagged-template SQL only. Every read and write binds `account_id`, and ownership is rechecked in the write transaction. Never trust a browser-supplied account, brand, baseline manifest or identity.
- Gate the feature with a server flag: `pulse_answer_recheck` → `FEATURE_PULSE_ANSWER_RECHECK`, default off, exact literal `1`. It requires the existing durable Pulse ledger flag (`pulse_attempts`); without that dependency it stays unavailable. No browser flag read.
- Keep one additive migration for this phase, `126_answer_evidence_rechecks.sql` (confirm migration 125 is still the latest at implementation). Leave 001–125 untouched. New recheck header/subject rows are append-only; no update/delete grant for `aeo_app`.
- Preserve bilingual `en` and `zh-HK` copy in `messages/en.json` and `messages/zh-HK.json`; no hardcoded UI strings.
- Keep unknown, unavailable, awaiting, incomplete and not-comparable distinct. An absent answer, failed collection or unknown classification is never “matches baseline” or “changed”.
- Every control is keyboard operable, has at least a 44px target, visible focus and semantic status/alert messaging. Do not rely on colour alone.
- Keep current delivery verification, outcomes, data trust, activation and monitoring semantics intact. This phase extends the durable run ledger but does not rewrite existing runs or observations.

## Approaches considered

| Approach | What changes | Trade-off | Decision |
| --- | --- | --- | --- |
| **A · Owner-confirmed recheck on the durable Pulse ledger** | Add an immutable recheck record linked to the approved version and confirming live check, create one bounded `pulse_runs` row with purpose `recheck`, and render source-matched states in the version workspace. | Needs careful purpose isolation, spend confirmation and frozen identity handling, but reuses proven collection, leases, retries, classification and run continuation. | **Selected.** |
| B · Extend the existing generic retest | Reuse user-visible retest runs and point them at a saved answer. | A retest copies a whole source run, not the version's frozen baseline subset; it can query unrelated or current questions and already exists for monitoring. It also lacks delivery/version linkage and clear confirmation semantics. | Reject for this phase. |
| C · Synchronous provider check in the version action | Call providers directly from the version request and display the answer immediately. | Paid calls inside an HTTP action lack durable retries, leases and classification repair; concurrent clicks spend twice; provider outage and rate-limit handling would be invented again. | Reject. |
| D · Scheduled D7/D28 rechecks | Automatically schedule follow-up checks after delivery. | Higher future value, but needs new consent, recurring spend, notification policy and ambiguous attribution rules. | Defer until the owner-initiated loop is proven. |

## Current behaviour that this builds on

- `pulse_runs` and `pulse_run_items` are durable manifests with leased item attempts, accepted raw answers, per-item retries, classification attempts and source snapshots. A run has purpose `canonical`, `retest` or `outreach`. Outreach runs already prove a purpose-specific path that does not feed brand numbers.
- `pulse_run_reservations` records accepted workload and wakes continuation. `pulse_answer_recheck` will use the same reservation/continuation mechanism, under a separate accounting category.
- `pulse_usable_answers` reads run-backed canonical answers and applies classification and mention-conflict rules. It does not include retests, outreach or future rechecks.
- A frozen Pulse work-item snapshot contains the retained observation ID, question, platform, scan week, recorded time, an answer digest and the baseline verdict. Current work items are brand-absent opportunities, so their frozen baseline says the brand was not mentioned. The baseline may be a v1 single-source or v2 multi-source version.
- `readDeliveryVerification`/`site_edit_live_checks` provides the confirming check for an approved version and `site_edit_live_checks` is immutable. Delivery verification uses `liveCheckVerifies(kind, outcome)` to decide presence/removal confirmation.
- Existing Pulse runs skip weekly summary for retests and use the same worker for public collection. A recheck must be isolated from canonical numbers.
- `client_entities` can change over time. Baseline classification identity, not the later live identity, must be frozen into the recheck so comparisons use the same brand definition.

## Target owner experience

### Before and after

| Moment | Before Phase 2D | After Phase 2D with `FEATURE_PULSE_ANSWER_RECHECK=1` |
| --- | --- | --- |
| Approved website edit, not delivered | Workspace shows review and delivery steps. | Answer recheck section states it is unavailable until the live page is confirmed; no action and no provider call. |
| Delivered and live page confirmed | Workspace confirms the approved change on the page. Outcomes may later read stored evidence, but nothing starts a matched check. | Workspace shows a distinct **Answer recheck** section. If frozen Pulse baseline evidence exists, the owner can review the saved baseline subject count, select **Run answer recheck**, confirm the bounded workload and start one run. |
| Owner confirms | No answer check is started. | The confirmation states how many saved baseline answers will be checked again, that provider allowance may be used, and that no automatic or scheduled recheck is created. Only after confirmation does the server create the recheck and run. |
| Recheck queued/running | Not available. | Section shows which question/platform rows are waiting, and updates after the owner refreshes. No baseline-vs-follow-up verdict is shown before evidence is classified. |
| Follow-up matches baseline verdict | No before/after presentation. | Row says **Matches baseline** with baseline and follow-up times. Section states this is an observed stored comparison, not causality. |
| Follow-up differs from baseline verdict | No before/after presentation. | Row says **Changed from baseline**, separated from the earlier live-page confirmation, with no claim that the page edit caused it. |
| Follow-up missing or unclassified | No before/after presentation. | Row says **Recheck incomplete** with a specific reason (no overview, collection failed/blocked, classification pending/unknown, mention review or missing evidence). |
| Baseline lacks reproducible context, or models differ | Not applicable. | Row says **Not comparable** with a specific reason (baseline not reproducible, conflicting baseline, platform unavailable, model unknown/changed, identity or scope mismatch). No misleading verdict. |
| Feature flag off | No new UI, table reads or provider action. | Legacy UI/API behaviour is unchanged; recheck data is not read or mutated by customer surfaces. |

### Truth table for one baseline subject

The unit shown is a **baseline subject**: one frozen question snapshot on one platform/model target from the version's Pulse evidence. The UI groups or lists subjects so every one gets an explicit state; platform disagreement is never hidden behind a single “question changed” claim.

| Baseline evidence | Follow-up evidence | Displayed state |
| --- | --- | --- |
| Scheduled, no completed follow-up collection yet | Item queued, running or retry-wait | **Awaiting recheck** |
| Scheduled, usable comparable answer | Succeeded, classified, same brand verdict | **Matches baseline** (`matched`) |
| Scheduled, usable comparable answer | Succeeded, classified, opposite brand verdict | **Changed from baseline** (`changed`) |
| Scheduled, answer not usable | Failed, blocked, no overview, classification unknown or unresolved visible-name mention | **Recheck incomplete** (`incomplete`) |
| Baseline not reproducible/conflicting, platform not granted, or model/identity/scope cannot be matched | Not collected, or collected but comparison cannot be proved | **Not comparable** (`not_comparable`) |

**Important distinctions.** `changed` means only that the stored brand-mention verdict differs from the frozen baseline verdict under the compared context. It is not a page-change impact claim. `matched` is not the live-page “confirmed” state. `no_overview` means the platform returned no AI overview; it is not an absent brand in a usable answer.

## Shared contract and state vocabulary

Create browser-safe `lib/pulse/recheck/contract.ts` with no database, auth, crypto, server-only or network imports. It owns the types, copy enum values, pure state derivation, summary counts, confirmation signature and response decoder.

```ts
export const ANSWER_RECHECK_SUBJECT_LIMIT = 50
export const ANSWER_RECHECK_ANSWERS_PER_BRAND_PER_WEEK = 100
export function answerRecheckBudget(maxBrands: number): number

export type RecheckBlock =
  | 'not_approved' | 'superseded' | 'no_pulse_baseline' | 'scope_too_large'
  | 'no_comparable_baseline' | 'not_live_confirmed' | 'no_platforms' | 'quota_exceeded'

export type RecheckState =
  | 'matched' | 'changed' | 'awaiting' | 'incomplete' | 'not_comparable'

export type RecheckReason =
  | 'baseline_not_reproducible' | 'conflicting_baseline' | 'platform_unavailable'
  | 'baseline_model_unknown' | 'recheck_model_unknown' | 'actual_model_changed'
  | 'identity_changed' | 'question_scope_changed' | 'collection_context_changed' | 'no_overview'
  | 'collection_failed' | 'collection_blocked' | 'classification_pending'
  | 'classification_unknown' | 'mention_needs_review' | 'evidence_missing'

export type RecheckRunStatus =
  | 'none' | 'queued' | 'running' | 'partial' | 'completed' | 'failed' | 'blocked'

export type RecheckCounts = {
  matched: number
  changed: number
  awaiting: number
  incomplete: number
  notComparable: number
}

export type RecheckSubjectView = {
  ordinal: number
  question: string
  platform: string
  state: RecheckState
  reason: RecheckReason | null
  baseline: {
    observationId: string
    runId: string | null
    week: string | null
    recordedAt: string | null
    mentioned: boolean
  }
  followUp: { mentioned: boolean | null; recordedAt: string | null } | null
}

export type AnswerRecheckView = {
  versionId: string
  contentHash: string
  planFingerprint: string | null
  block: RecheckBlock | null
  canStart: boolean
  status: RecheckRunStatus
  expectedAnswers: number
  platforms: string[]
  confirmed: { liveCheckId: string; checkedAt: string } | null
  recheck: { id: string; runId: string; createdAt: string; updatedAt: string } | null
  counts: RecheckCounts
  subjects: RecheckSubjectView[]
}

export function summarizeRecheckSubjects(subjects: readonly RecheckSubjectView[]): RecheckCounts
export function recheckSubjectState(input: RecheckSubjectInput): { state: RecheckState; reason: RecheckReason | null }
export function recheckConfirmationSignature(view: AnswerRecheckView): string
export function decodeAnswerRecheckView(
  value: unknown,
  expected: { versionId: string; contentHash: string },
): AnswerRecheckView
```

`RecheckSubjectInput` contains the baseline verdict/model, whether the subject was scheduled, any exclusion reason, and nullable follow-up item facts (status, classification status/attempt exhaustion, definite brand mention, visible-name review flag, actual model, finish time). Its exact shape is fixed by the server read model and tests; no raw answers or provider bodies enter it.

`canStart` is true only when `block === null && recheck === null`. For a first-time view, scheduled subjects show `awaiting` and excluded subjects show `not_comparable` with their reason; `status` is `none`. Once a recheck exists, subjects and counts come from the stored run and attempts. `expectedAnswers` is the scheduled subject count; `platforms` is the sorted unique scheduled platform list.

`recheckSubjectState` applies this precedence:

1. Unscheduled subject → `not_comparable` with its exclusion reason.
2. A scheduled subject with no persisted item linkage, an unreadable run item, or a succeeded item without an accepted raw attempt → `incomplete` reason `evidence_missing`.
3. Stored run-item link scope/snapshot/prompt/platform/model differs from the immutable subject → `not_comparable` reason `question_scope_changed`. A stored subject identity/brand is malformed or differs from its creation facts, or a classified follow-up attempt lacks/mismatches the frozen classification identity → `not_comparable` reason `identity_changed`.
4. A readable item queued/running/retry-wait → `awaiting`. No verdict is shown while evidence is pending.
5. Item absent → `incomplete` reason `no_overview`; item failed → `incomplete` reason `collection_failed`; item blocked → `incomplete` reason `collection_blocked`.
6. Item succeeded but classification not settled: attempts still available or pending → `awaiting` reason `classification_pending`; exhausted/failed → `incomplete` reason `classification_unknown`.
7. Classified follow-up has no definite brand-mention boolean → `incomplete` reason `classification_unknown`; literal-absence false with a visible frozen baseline identity name → `incomplete` reason `mention_needs_review`.
8. Baseline actual model is unknown → `not_comparable` reason `baseline_model_unknown`; follow-up actual model unknown → `not_comparable` reason `recheck_model_unknown`; both known but different → `not_comparable` reason `actual_model_changed`.
9. Require the baseline to precede delivery and the new accepted attempt to follow the confirming check. Require matching collector version, grounding and compatible classifier policy and version. Use `baseline_not_reproducible` for a baseline chronology failure and `collection_context_changed` when follow-up chronology or collection context cannot be verified. The same classifier policy can use different methods for a confirmed mention and confirmed non-mention.
10. A timed follow-up verdict equal to the baseline yields `matched`. The opposite verdict yields `changed`.

Steps 2–3 are structural integrity checks: they take priority over pending/terminal collection state so a corrupted or cross-scope link is never reported as an ordinary failure or a verdict. `evidence_missing` is for missing persisted evidence, not for an expected pending item.

The decoder rejects wrong version/hash, malformed states/reasons/statuses/counts, inconsistent `canStart`, duplicate ordinals, invalid timestamps/IDs, or a count mismatch against `subjects`. A malformed or unavailable response is rendered as an unavailable error, never as zeroes.

## Eligibility and blockers

The server derives eligibility; the browser sends no account, client, baseline or block state. Block precedence for a new recheck is:

1. `not_approved` — the selected version has no approved decision.
2. `superseded` — the version is not the latest version of its owned work item.
3. `no_pulse_baseline` — the frozen version content has no Pulse evidence subject.
4. `scope_too_large` — the version references more than `ANSWER_RECHECK_SUBJECT_LIMIT` unique Pulse baseline subjects. Never silently truncate a paid recheck: return the blocker with no subjects/plan counts and no run.
5. `no_comparable_baseline` — no subject has reproducible baseline context. If all subjects are excluded only because their platforms are not on the current plan, use `no_platforms` instead.
6. `not_live_confirmed` — there is no active delivery and current confirming live check for this exact version and hash. The confirming check must be at or after the active delivery time. A latest `fetch_failed`, non-match, pending or absent check cannot establish confirmation. A self-reported delivery with a matching live check is eligible and retains its provenance.
7. `no_platforms` — current commercial entitlement platforms do not include any runnable subject platform. Resolve through `resolveCommercialEntitlement`.
8. `quota_exceeded` — adding the scheduled subjects would exceed the account's weekly answer-recheck operational cap.

If a recheck already exists for the version/hash, return its view with `canStart: false` regardless of later versions or delivery changes. Existing evidence remains readable. Do not create a second recheck for a new live check or a later delivery event on the same version.

## Frozen baseline and comparison contract

### Which baseline subjects are reproducible

Read the approval-frozen version content, not current draft items. For v1 use `evidenceSnapshot`; for v2 use every `evidenceSnapshots` entry. Keep only `pulse-metric` evidence; scan-only work items have `no_pulse_baseline`.

For each frozen Pulse snapshot, the baseline fact must prove:

- The retained observation belongs to the same account/client and matches the frozen observation ID, exact question, platform, scan week and prompt ID when the snapshot carries one.
- It is a canonical, run-backed, succeeded item with a matching accepted attempt, nonblank raw answer, `collection_outcome = 'answered'`, `classification_status = 'classified'`, a definite baseline brand-mention verdict, and no unresolved `pulse_mention_conflicts` visible-name marker.
- The SHA-256 answer digest of the accepted raw answer matches the frozen `answerDigest`. Do not substitute a later answer or reconstructed prompt text.
- The baseline run item supplies a nonblank question snapshot, platform, model ID, prompt snapshot ID and language/market context. Copy the full baseline item snapshot into the recheck item; current `prompt_bank` content is never consulted.
- The accepted attempt supplies the actual model and collection time. Use the scoped classification history for that attempt at version submission time to establish the saved verdict, classifier policy and identity `{ name, aliases, revision }`. This includes a completed identity review within that scope. Exclude a baseline whose original assessment cannot be established. A missing actual model uses `baseline_model_unknown`. Missing assessment provenance uses `baseline_not_reproducible`.
- The baseline finish time must precede the active delivery time. The collector, requested model and classifier policy must be reproducible using the current build. Replay recorded grounding. Web-grounded rechecks also require the Pulse grounding flag and use the bounded recheck allowance. Exclude a platform or model unavailable to the account before collection.
- The baseline run manifest supplies the frozen brand snapshot (including competitor references/aliases in its saved shape). Copy it into the recheck subject. Do not use post-delivery brand name, aliases, competitors or domain edits to reframe the baseline comparison.

Deduplicate exact repeated snapshot references by observation ID; one observation produces one subject. If two different baseline observation IDs resolve to the same `(promptSnapshotId, modelId)` target, exclude every such subject as `conflicting_baseline` and do not collect the target, even if their facts appear to agree. One follow-up answer cannot belong to two different baseline times/provenances, and choosing one would be a hidden preference. Never infer a new identity mapping, fuzzy alias, translation or domain match.

The historical classification's identity is authoritative for the self brand. The baseline run manifest supplies the competitor configuration and optional industry. Both are required for a new comparison. They can carry different brand display names. Later edits to the current brand, a later identity reassessment or a classifier upgrade leave completed comparisons pinned to their accepted baseline and policy.

The baseline `mentioned` value in the view is the frozen baseline verdict (`snapshot.evidence.brandMentioned`); existing `pulse-brand-absent.v1` items are `false`. The view shows the baseline recorded time/week from the retained observation for orientation, but comparison uses the frozen verdict and exact baseline identity/model, not a later reclassification of an old row.

### Scheduling subjects

The plan is built from frozen Pulse evidence and server facts in this deterministic order: frozen snapshot ordinal ascending, then deduplicated target order. For a given subject:

- Exclude as not comparable if baseline provenance/integrity checks fail (`baseline_not_reproducible`), including missing classification identity, missing accepted attempt/finish time, digest mismatch or non-canonical source.
- Exclude as `conflicting_baseline` if baseline mention conflict exists or duplicate baseline targets conflict.
- Exclude as `baseline_model_unknown` if baseline actual model is missing.
- Exclude as `platform_unavailable` if the baseline platform is not in the current entitled Pulse platform set.
- Otherwise schedule exactly one recheck item. The scheduled item copies the baseline snapshot, platform, model ID, prompt snapshot ID, baseline brand and baseline identity. Never query current prompt-bank wording, current competitors or current self aliases.

The plan records every excluded baseline subject too, so it is shown as **Not comparable** with its reason rather than disappearing. `expectedAnswers` is the scheduled count; excluded subjects cost no provider call.

The snapshot limit is checked before a recheck is created. A version with more than 50 unique baseline subjects gets `scope_too_large`; it is not truncated.

### Run manifest, identity and collection

A recheck is one new `pulse_runs` row with `purpose = 'recheck'`, the current ISO scan week for operational accounting, a new UUID, and a manifest containing:

- `version: 'answer-recheck.v1'`
- `brand`: the first scheduled subject's frozen baseline brand snapshot
- `items`: one item per scheduled subject, copying the baseline item snapshot with exact question/category/language/market/context version/monitoring/AIO context, plus platform and requested model ID

Each `pulse_run_items` row copies the baseline `prompt_snapshot_id` and item snapshot; never use the current prompt-bank question as the recheck prompt. `model_id` is the baseline requested model.

Classification for a recheck uses the baseline identity and brand snapshot stored on that subject, not `client_entities` at classification time. This makes an owner's later brand-name/alias edit unable to rewrite the meaning of the recheck. The recheck item's manifest snapshot, subject identity/brand and attempt classification identity are checked for equality before a verdict is emitted.

The existing durable Pulse worker claims recheck items through the same lease, attempt and classification machinery. Collection, retry intervals and classification retry caps remain unchanged. Both the scoped header and its matching reservation must exist before the worker can advance a recheck. Recheck answers and classifications remain in their run ledger and stay outside `pulse_metrics`, regular monitoring, weekly summaries, competitor numbers, brand-month records, outcomes and reports.

### No automatic second check

There is at most one recheck row per `(account, client, work item, version, content hash)`. A POST for an existing row never creates new items or a second run. The durable worker may resume or repair the same accepted run according to existing item attempt/classification rules, but there is no new trigger, no retry button for a new run and no scheduled D7/D28 collection. Starting a different recheck requires a future explicitly designed feature.

## Spend, confirmation and concurrency

The browser shows an explicit confirmation before POST, with the scheduled subject count and a provider allowance notice. If eligibility changes while confirmation is open, the owner reviews the details again. The ready view includes an opaque `planFingerprint` for the exact reviewed workload, delivery and confirmation. The browser echoes it in the POST. The server recomputes it from owned data and revalidates exact evidence and eligibility under the create transaction locks. A same-count change to the reviewed workload returns a conflict.

- `ANSWER_RECHECK_SUBJECT_LIMIT = 50`
- `ANSWER_RECHECK_ANSWERS_PER_BRAND_PER_WEEK = 100`
- `answerRecheckBudget(maxBrands) = Math.max(1, maxBrands) * ANSWER_RECHECK_ANSWERS_PER_BRAND_PER_WEEK`

The creation transaction locks the account budget row, version/item ownership and actor membership, re-reads the current plan/version/live check, and reserves one unit per scheduled recheck item in the recheck header for the current ISO week. Sum of reserved units for that account/week plus scheduled count must fit `answerRecheckBudget(maxBrands)`; otherwise refuse with quota and create nothing. Recheck reservations do not count against normal manual/retest monitoring allowance, and existing monitoring reservations do not count against recheck allowance.

A `pulse_run_reservations` row for the new run stores the same scheduled units so existing continuation wakeups can advance accepted work. Recheck rows are immutable; no UPDATE/DELETE grant.

One recheck per version/hash plus one unique request ID makes POST replay and duplicate clicks harmless. Reusing a request ID for a different version target returns `conflict` without writes. Simultaneous first starts serialize on the account/version locks: one creates the run and the other receives the existing view. No provider call occurs in the HTTP request; a successful create/response only schedules the existing durable continuation. The response is 201 on first creation and 200 on replay/existing, both with the decoded view.

## Data model

Add one additive migration, `supabase/migrations/126_answer_evidence_rechecks.sql` (confirm 126 is free at implementation). Do not edit earlier migrations.

### Extend Pulse run purpose

Replace the `pulse_runs_purpose_check` constraint to allow `recheck` alongside `canonical`, `retest` and `outreach`. Do not change existing row values, unique indexes or grants.

### `public.work_item_answer_rechecks`

One immutable header per approved version/hash:

- `id uuid primary key default gen_random_uuid()`
- `account_id uuid`, `client_id uuid`, `work_item_id uuid`, `version_id uuid`, `content_hash text` (64 lowercase hex)
- `live_check_id uuid`, `delivery_event_id uuid`, `plan_fingerprint text` (64 lowercase hex), `actor_id uuid`, `run_id uuid`, `request_id uuid`, `scan_week date` (Monday ISO week), `reserved_units integer` (1..50), `created_at timestamptz not null default now()`
- Composite foreign keys bind header to the owned version `(account_id, client_id, work_item_id, version_id, content_hash)`, the confirming live check `(live_check_id, account_id, version_id, content_hash)`, the owned run `(run_id, client_id, account_id)` and tenant rows. `run_id` is unique.
- Unique one recheck per version target `(account_id, client_id, work_item_id, version_id, content_hash)`; unique replay key `(account_id, request_id)`.
- Index `(account_id, scan_week)` for weekly budget sums.
- `aeo_app` gets `SELECT, INSERT` only; no update/delete; revoke public/anon/authenticated/service_role and inherited destructive grants; RLS enabled with no permissive policy, consistent with other append-only ledgers.

### `public.work_item_answer_recheck_subjects`

One immutable row for every baseline subject in that recheck, including excluded subjects:

- `id uuid primary key default gen_random_uuid()`
- `recheck_id uuid`, `account_id uuid`, `client_id uuid`, `ordinal smallint` (1..50), `question text`, `platform text`
- `baseline_observation_id uuid`, `baseline_run_id uuid null`, `baseline_run_item_id uuid null`, `baseline_attempt_id uuid null`, `baseline_mentioned boolean not null`, `baseline_recorded_at timestamptz null`, `baseline_scan_week date null`
- `prompt_snapshot_id uuid null`, `model_id text null`, `baseline_actual_model text null`, `baseline_identity jsonb null`, `baseline_brand jsonb null`
- `baseline_snapshot jsonb null`, `baseline_finished_at timestamptz null` and `baseline_provenance jsonb null` retain the frozen scheduled input and collection and classifier evidence.
- `scheduled boolean not null`, `exclusion_reason text null` (allowed reason vocabulary), `run_item_id uuid null`
- Constraints: `scheduled = true` requires baseline run/item/attempt, prompt snapshot, model, identity/brand and non-null `run_item_id`; `scheduled = false` requires a non-null exclusion reason and null `run_item_id`; `run_item_id` unique when not null. Tenant/scope composite foreign keys bind subject to its header, client/account, baseline/run items where present, and the unique Pulse run item identity. No raw answer is duplicated into this table.
- Unique `(recheck_id, ordinal)` and `(recheck_id, prompt_snapshot_id, model_id)` where scheduled; append-only grants/RLS like the header.

No table stores provider responses, raw answers, emails, tokens or target URLs. Logs contain neither question labels nor raw answers; the raw answer remains only in the existing accepted-attempt ledger.

### Existing table index/constraint needs

Keep `pulse_run_items` and `pulse_item_attempts` unchanged except where existing unique keys already satisfy composite foreign keys. If the implementation needs a supporting unique index for the above FKs, add it only in migration 126 and document it in PGlite tests. Do not add recheck rows to `pulse_metrics`.

## Store, service and API contract

### `lib/pulse/recheck/plan.ts` (pure, server-safe)

Create the deterministic plan builder used by store and tests:

```ts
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

`RecheckBaselineFact` is the safe row shape the store selects for each snapshot ordinal: observation fields, run/item/attempt ids and statuses, frozen item snapshot, baseline actual model, classification identity/method/status, conflict marker and baseline brand snapshot. No current entity or prompt-bank values enter it.

### `lib/pulse/recheck/store.ts` (server-only)

```ts
export type RecheckScope = { accountId: string; actorId: string; clientId: string; itemId: string; versionId: string }
export async function readAnswerRecheck(
  scope: RecheckScope,
  now?: Date,
): Promise<{ kind: 'ok'; value: AnswerRecheckView } | { kind: 'denied' | 'not_found' }>
export async function createAnswerRecheck(
  scope: RecheckScope,
  input: { contentHash: string; liveCheckId: string; planFingerprint: string; requestId: string },
  now?: Date,
): Promise<
  | { kind: 'created' | 'replayed'; value: AnswerRecheckView; runId: string }
  | { kind: 'denied' | 'not_found' | 'not_open' | 'conflict' | 'quota_exceeded' }
>
```

`readAnswerRecheck` performs one bounded account-scoped read path (related queries may run in one transaction) for membership/ownership, frozen version snapshots, baseline facts, latest live confirmation, current recheck/subjects/run items/attempts and weekly reserved units. Build plan and view with pure functions. Failed reads throw as unavailable; they never become empty states or zero counts. Never read raw answers into the view.

`createAnswerRecheck` compiles a candidate plan, then takes the account budget and version and item locks in a Neon transaction. The write re-establishes membership, ownership, latest approval, content hash, active delivery and current confirmation. It verifies that exact candidate facts and the reviewed fingerprint still match and that allowance remains. A single dependent write inserts the run, items, reservation, header and subjects. The committed receipt remains available if a later view refresh fails.

### `lib/pulse/recheck/service.ts` and route

Add `app/api/clients/[clientId]/work-items/[workItemId]/versions/[versionId]/answer-recheck/route.ts` delegating GET/POST to:

```ts
export async function getAuthenticatedAnswerRecheck(clientId: string, itemId: string, versionId: string): Promise<Response>
export async function startAuthenticatedAnswerRecheck(clientId: string, itemId: string, versionId: string, request: Request): Promise<Response>
```

GET returns `{ answerRecheck: AnswerRecheckView }`. POST accepts exactly `{ contentHash, liveCheckId, planFingerprint, requestId }` with lowercase 64-character hex values for the hash and fingerprint and UUIDs for both IDs. Limit the body to 1 KiB and reject duplicate, missing and extra keys. Resolve session membership, entitlement and allowance with existing helpers. Schedule `wakeAcceptedPulse` via Next `after` for a newly accepted start. Replay reads the existing run. The durable worker can recover an accepted run when the initial wake fails.

Error codes and statuses: `ANSWER_RECHECK_UNAUTHENTICATED` 401, `ANSWER_RECHECK_INVALID_INPUT` 400, `ANSWER_RECHECK_DENIED` 403, `ANSWER_RECHECK_NOT_FOUND` 404, `ANSWER_RECHECK_NOT_OPEN` 409, `ANSWER_RECHECK_CONFLICT` 409 (stale/foreign live check or changed version), `ANSWER_RECHECK_QUOTA_EXCEEDED` 429, `ANSWER_RECHECK_UNAVAILABLE` 503. All responses use `Cache-Control: no-store`. When `FEATURE_PULSE_ANSWER_RECHECK` (or its `pulse_attempts` dependency) is not enabled, both handlers return the same non-enumerating 404 before database, auth or provider work.

Logs use fixed labels only; never question text, raw answer, brand name, email, URL, token or provider body.

## Existing Pulse run integration

`recheck` is a fourth `pulse_runs.purpose` value. This is a cross-cutting contract, not a new collector:

- `lib/pulse/runs/schema.ts`: add `recheck` to purpose types; keep separate purpose types for customer monitoring runs (`canonical|retest`) so recheck never appears as a monitor run.
- `lib/pulse/runs/store.ts`: only `canonical`/`retest` project items into `pulse_metrics` (including declined rows); with the flag on, recheck items still create attempt/lease rows but no metric projection. Do not alter canonical behavior. Exclude recheck reservations from manual monitoring allowance calculations.
- `lib/pulse/runs/worker.ts`, `service.ts`, `continuation.ts`: process recheck items through existing collection/classification/lease retries; never compute weekly summary for recheck, never call outreach page checks for recheck, and never allow recheck to feed summary. Existing continuation may advance an accepted recheck run; if the recheck flag is off, skip recheck run claiming/continuation entirely so rollback never spends or mutates them.
- `lib/pulse/runs/queue.ts`: discover recheck runs only when the flag is on. Keep current plan platforms as the allowed set; a downgraded platform blocks the subject as incomplete rather than substituting a provider.
- `lib/pulse/runs/classification.ts`: for recheck items, use each subject's frozen baseline identity (name, aliases, revision) and baseline brand snapshot; do not use mutable current `client_entities`/brand config. Persist the classification identity with the attempt as existing code does.
- `lib/pulse/runs/user-dispatch.ts`, `read-view.ts`: customer monitoring run lists/options exclude recheck; manual monitoring budgets exclude recheck reservations. Existing `canonical`, `retest` and `outreach` semantics remain unchanged.
- `lib/pulse/runs/reservations` usage: a recheck run gets one `pulse_run_reservations` row so continuation wakes it, but budget sums in monitoring code must filter by purpose so recheck units never reduce monitor allowance.

## Version workspace UI

Create `components/pulse/AnswerRecheck.tsx` client component with exported presentational `AnswerRecheckPanelView` for SSR tests.

In `components/change-sets/VersionWorkspace.tsx`, add optional `answerRecheckEnabled?: boolean` default false. The versions page passes `isFeatureEnabled('pulse_answer_recheck')` from the server. Render exactly one `AnswerRecheck` for the selected approved version with an edit spec when enabled, after `DeliveryVerification` and before `OutcomeWorkspace`; do not render it when disabled. Its `refreshKey` follows the parent's outcome/delivery refresh counter so a newly accepted live check reloads eligibility.

Client lifecycle:

- Load `GET .../answer-recheck` on mount/refresh; abort and ignore stale responses when version/hash/scope changes; never display another version's state.
- Never auto-POST. The **Run answer recheck** button opens an in-component confirmation; **Confirm and run recheck** POSTs only after explicit owner action and is disabled while busy or when the confirmation signature changes. Cancel/Escape closes confirmation and restores focus to the trigger.
- Send only `{ contentHash, liveCheckId, planFingerprint, requestId }`. Create a fresh request ID per confirmation, retain the exact request for ambiguous retry, and decode responses against expected version and hash.
- Keep at most one POST in flight; ignore stale completions on scope change/unmount. No polling, tile, or refresh loop POSTs. `Refresh` is explicit GET only; the owner can refresh to see worker progress.
- Render heading, explanatory copy, blocker copy when blocked, confirmation copy, status/counts and a semantic list of subjects. Each subject shows question, platform, state, reason if any, and baseline/follow-up times when available; do not rely on colour alone. Show a loading status until the first valid read; show an alert on read/action errors while retaining known confirmed content separately.
- No raw answers, provider responses, prompt snapshots or emails in the API payload, DOM attributes or status announcements. Question labels appear only as authorized view data, never as log messages.

### Exact bilingual copy

Use new namespace `answerRecheck` in `messages/en.json` and `messages/zh-HK.json`. Exact entries to add:

| Key | English | 繁體中文（香港） |
| --- | --- | --- |
| `title` | `Answer recheck` | `答案複查` |
| `intro` | `Compare the answers saved for this change with one new check after live confirmation.` | `將此變更儲存的答案與線上確認後的一次新檢查作比較。` |
| `loading` | `Loading answer recheck…` | `正在讀取答案複查…` |
| `unavailable` | `Answer recheck could not load. Try again.` | `暫時無法讀取答案複查，請稍後再試。` |
| `refresh` | `Refresh` | `重新整理` |
| `start` | `Run answer recheck` | `執行答案複查` |
| `starting` | `Starting answer recheck…` | `正在啟動答案複查…` |
| `confirmTitle` | `Confirm this answer recheck` | `確認此次答案複查` |
| `confirmWorkload` | `{count} saved baseline answers will be checked again. No automatic or scheduled recheck will start from this confirmation.` | `將再次檢查 {count} 個已儲存的基線答案。此確認不會啟動自動或排程複查。` |
| `confirmNotice` | `This may use provider allowance. Only this bounded recheck is started.` | `這可能使用供應商額度。只會啟動此次有限複查。` |
| `confirm` | `Confirm and run recheck` | `確認並執行複查` |
| `cancel` | `Cancel` | `取消` |
| `changed` | `The confirmation details changed. Review them again.` | `確認內容已變更，請重新檢視。` |
| `progressLabel` | `Rechecked saved answers` | `已複查的儲存答案` |
| `summary` | `{matched} match baseline · {changed} changed · {awaiting} awaiting · {incomplete} incomplete · {notComparable} not comparable` | `{matched} 項與基線一致 · {changed} 項已改變 · {awaiting} 項等待中 · {incomplete} 項未完成 · {notComparable} 項無法比較` |
| `expected` | `{count} saved baseline answers` | `{count} 個已儲存的基線答案` |
| `limitations` | `A recheck compares saved answers for the same frozen questions and platforms. It does not prove the change caused the result.` | `答案複查只比較相同已凍結問題及平台的已儲存答案，不能證明變更導致了結果。` |
| `liveConfirmedAt` | `Live page confirmed at {time}` | `已於 {time} 確認線上頁面` |
| `status.queued` | `Recheck queued` | `複查已排隊` |
| `status.running` | `Recheck in progress` | `複查進行中` |
| `status.partial` | `Recheck partially complete` | `複查部分完成` |
| `status.completed` | `Recheck complete` | `複查完成` |
| `status.failed` | `Recheck failed` | `複查失敗` |
| `status.blocked` | `Recheck blocked` | `複查受阻` |
| `block.not_approved` | `This version is not approved yet.` | `此版本尚未批准。` |
| `block.superseded` | `This is not the latest version, so it cannot be rechecked.` | `此版本不是最新版本，因此無法複查。` |
| `block.no_pulse_baseline` | `This version has no saved Pulse answers to recheck.` | `此版本沒有可複查的已儲存 Pulse 答案。` |
| `block.scope_too_large` | `This version references too many saved answers for one recheck.` | `此版本引用的已儲存答案過多，無法一次複查。` |
| `block.no_comparable_baseline` | `The saved answers do not have enough reproducible context to compare.` | `已儲存的答案缺少足夠的可重現內容作比較。` |
| `block.not_live_confirmed` | `Confirm the live page before running an answer recheck.` | `執行答案複查前，請先確認線上頁面。` |
| `block.no_platforms` | `No current plan platform can rerun these saved questions.` | `目前的方案平台無法重新查詢這些已儲存的問題。` |
| `block.quota_exceeded` | `This account has reached its weekly answer-recheck allowance.` | `此帳戶已用完本週的答案複查額度。` |
| `state.matched` | `Matches baseline` | `與基線一致` |
| `state.changed` | `Changed from baseline` | `與基線不同` |
| `state.awaiting` | `Awaiting recheck` | `等待複查` |
| `state.incomplete` | `Recheck incomplete` | `複查未完成` |
| `state.not_comparable` | `Not comparable` | `無法比較` |
| `reason.baseline_not_reproducible` | `The saved baseline lacks reproducible run context.` | `儲存的基線缺少可重現的執行內容。` |
| `reason.conflicting_baseline` | `Saved baseline answers for this question and platform conflict.` | `此問題及平台的已儲存基線答案互相矛盾。` |
| `reason.platform_unavailable` | `This saved question's platform is not included in the current plan.` | `此已儲存問題的平台不包含在目前方案中。` |
| `reason.baseline_model_unknown` | `The model used for the saved baseline is unknown.` | `未能確定儲存基線所使用的模型。` |
| `reason.recheck_model_unknown` | `The model used for the recheck is unknown.` | `未能確定複查所使用的模型。` |
| `reason.actual_model_changed` | `The recheck used a different model from the baseline.` | `複查使用了與基線不同的模型。` |
| `reason.identity_changed` | `The recheck's brand identity does not match the saved baseline.` | `複查使用的品牌身分與儲存的基線不一致。` |
| `reason.question_scope_changed` | `The recheck question context does not match the saved baseline.` | `複查的問題內容與儲存的基線不一致。` |
| `reason.collection_context_changed` | `The recheck used a different collection context from the baseline.` | `複查使用了與基線不同的收集設定。` |
| `reason.no_overview` | `The platform returned no AI overview.` | `平台沒有傳回 AI 摘要。` |
| `reason.collection_failed` | `The recheck could not collect this answer.` | `複查未能收集此答案。` |
| `reason.collection_blocked` | `This platform could not run the recheck.` | `此平台無法執行複查。` |
| `reason.classification_pending` | `The recheck answer is still being reviewed.` | `正在審核複查答案。` |
| `reason.classification_unknown` | `The recheck answer could not be classified.` | `無法分類複查答案。` |
| `reason.mention_needs_review` | `The recheck answer needs a brand-mention review.` | `複查答案需要品牌提及審核。` |
| `reason.evidence_missing` | `The saved recheck answer could not be read.` | `無法讀取已儲存的複查答案。` |
| `errors.unauthenticated` | `Sign in again to recheck answers.` | `請重新登入以複查答案。` |
| `errors.denied` | `You no longer have permission to recheck answers.` | `你已無權複查答案。` |
| `errors.not_found` | `This version could not be found.` | `找不到此版本。` |
| `errors.not_open` | `An answer recheck is not available for this version now. Refresh to see why.` | `此版本目前無法進行答案複查。請重新整理以查看原因。` |
| `errors.conflict` | `This version or live confirmation changed. Refresh before starting the recheck.` | `此版本或線上確認已變更。請重新整理後再開始複查。` |
| `errors.quota_exceeded` | `This account has reached its weekly answer-recheck allowance.` | `此帳戶已用完本週的答案複查額度。` |
| `errors.invalid` | `The answer recheck request was invalid.` | `答案複查請求無效。` |
| `errors.unavailable` | `Answer recheck is temporarily unavailable. Try again later.` | `答案複查暫時不可用，請稍後再試。` |

Add `answerRecheck` to the message-catalogue parity allowlist only where required for the new namespace. Every key is used in both locales or covered by a presentational state test; no raw translation key reaches the DOM.

## Security, tenancy and privacy

- GET/POST start from the authenticated session; path ids are normalized and bound to the session account. Wrong account/client/item/version/hash returns 404; inactive member is 403 after the re-read too. No browser-manipulated baseline snapshot, identity, platform, question, target or manifest is accepted.
- Flag-off returns non-enumerating 404 before database/auth/provider work and is verified for both handlers. Read failures map 503; unavailable never displays as zero/empty.
- Creation rechecks current membership, ownership, latest approved version, hash, active delivery, confirming live-check ID/outcome, baseline provenance, platform entitlement and quota in the transaction under locks. Recheck run creation never trusts confirmations or IDs from prior reads.
- Only current plan-authorized Pulse platforms are used; no fallback to a cheaper/different platform. Provider retries remain capped by the existing item attempt policy; no new provider, target or secret is introduced.
- The route returns no raw answer text, prompt snapshots, provider bodies, auth details, emails, tokens or URLs. The raw recheck answer stays in the existing accepted attempt ledger; UI shows only state/reason/times. Tests inspect logs/DOM/API bodies for accidental content.
- New tables are append-only for `aeo_app`, grant nothing to public/anon/authenticated/service_role, enable RLS with no policy and never expose direct update/delete. Scoped reads and writes include account/client/version/hash checks.
- No analytics/funnel event with questions, answers or brand data; no new raw provider or PII logging. Fixed `ANSWER_RECHECK_*` labels are safe to log.

## Rollout, rollback and acceptance

Add server flag `pulse_answer_recheck` mapped to `FEATURE_PULSE_ANSWER_RECHECK`, default off and exact literal `1`. The feature resolver keeps it off unless `FEATURE_PULSE_ATTEMPTS=1` too. Add it to `.env.example` documentation. The flag is independent apart from that worker dependency.

Deploy database migration 126 before deploying the code that can create recheck runs. With the flag off, no recheck UI/API runs, no recheck run is claimed or continued, no provider spend occurs and canonical/retest/outreach behavior plus all existing monitoring, delivery, outcomes and reports remain unchanged. Turning the flag off after creation hides the UI/API and stops future recheck claims/continuation without deleting or rewriting already recorded recheck evidence; re-enabling reveals the same history. In-flight workers may finish a currently leased provider attempt, and recorded results remain valid.

**Deployment overlap.** Migrate first, then deploy every durable Pulse consumer — the app routes, the durable worker, the queue consumer (`/api/queues/pulse-run`), `/api/pulse/run` and `/api/cron/pulse` — with `FEATURE_PULSE_ANSWER_RECHECK` disabled. Before enabling the flag, switch and verify the schedule and signed continuations are all running the new build: a pre-2D worker does not understand the `recheck` purpose and may process such rows unsafely. While any recheck rows exist, rollback must run a Phase 2D-aware build with the flags off, keep migration 126 in place and never roll back to a base/pre-2D worker or app build unaware of `recheck`. Turning rechecks off stops new recheck work without deleting or rewriting recheck evidence.

Acceptance criteria:

1. A ready version with an approved frozen Pulse baseline and a current confirming live check lets the owner see the expected subject count and platforms and explicitly confirm once. POST sends only `{ contentHash, liveCheckId, planFingerprint, requestId }`. A replay, second click or newer check for the same version creates zero additional runs.
2. Every 409/429/non-ready path creates no recheck header, run, item, reservation or subject and makes no provider call: not approved, superseded, no baseline, no reproducible baseline, too large, live not confirmed, no platform, quota, stale/foreign live check.
3. Recheck item manifests are exact copies of baseline question/context/platform/model and per-subject baseline identity/brand; current prompt-bank/identity edits after start do not alter them. Recheck attempts, raw answers and classifications stay in the run ledger and never appear in `pulse_metrics`, weekly summaries, competitor/SOV numbers, outcomes, monthly records, reports or regular monitoring reserves.
4. Subject states follow the truth table exactly: queued/running/retry → awaiting; succeeded+classified same verdict → matched; opposite verdict → changed; failed/blocked/no overview/classification exhausted/visible-name mention → incomplete; baseline provenance/model/identity/scope/platform mismatch or actual model difference → not comparable. Missing evidence is never a zero or fabricated match.
5. Opening, refreshing, loading a different locale, switching versions, pressing Cancel/Escape or clicking Refresh never starts a provider run or POST. Confirmation changes disable Confirm; no automated polling/POST exists; stale responses never render on another version.
6. Both `en` and `zh-HK` render blocker, ready/confirmation, queued/running, matched, changed, incomplete, not comparable and error states at 320/390/768/1440px in light/dark with keyboard focus, 44px targets, semantic status/alert, no horizontal overflow, no page errors and zero serious/critical axe findings. Flag-off fixtures render no answer-recheck section and make no answer-recheck request. Worker flag-off tests claim no recheck items or reservation continuation.
7. Migration 126 PGlite tests prove purpose constraint extension, tenant/version/live-check/run FKs, one header per version/hash and request ID, subject bounds/uniques, append-only grants/RLS and no writes to existing rows. Local PGlite/browser proof is not a hosted migration or production provider/cost proof.

### Success signals

Read from stored recheck rows/run items, never from new funnel payloads: started rechecks that reach usable `matched` or `changed` verdicts, subject-level complete vs excluded/awaiting/incomplete counts, and time from confirmation to first subject outcome. Report numerator/denominator and excluded reasons; do not present a low completion rate as a business win or infer causality. No automatic expansion of eligibility based on adoption.

## Deferred choices

- Scheduled D7/D28 rechecks, alerts/notifications, repeated rechecks for the same version, automatic retry after a terminal run, and a new version-triggered campaign.
- Comparing citation, rank, sentiment, answer-text quality, page position or multi-language paraphrases beyond the frozen baseline question and brand-mention verdict.
- Automatic baseline refresh, legacy baseline reconstruction from current prompts/brand aliases, or backfilling historical work items.
- Raw follow-up answer detail/diff UI and export/download of rechecks.
- Cross-brand dashboards, cohort/causal reporting, per-customer pricing or variable provider budget changes beyond the operational cap.

The implementer may choose internal file splits, CTE layout, helper names and component decomposition within these contracts. Changes to the selected owner-confirmed approach, truth table, no-auto-run rule, purpose isolation, flag name, append-only posture or copy semantics require a design revision.
