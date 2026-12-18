# Delivery Verification Everywhere — Phase 2C

**Design for review · 17 December 2026**

[Implementation plan](../plans/2026-12-17-delivery-verification.md) · [Phase 2 design](./2026-12-16-activation-data-trust-design.md) · [Trustworthy numbers design](./2026-12-16-trustworthy-numbers-design.md)

## Decision

Selected approach: **Approach A — verify delivery on every route.**

Phase 2B-1 gave an owner one trustworthy next action and a link to a saved answer. Phase 2B-2 made competitor counts agree wherever an owner reads them. Approved work already has frozen review versions, manual and exported delivery, developer handoff, a guarded point-in-time live-page check, and stored outcome windows. Those pieces do not yet form one clear delivery loop: live verification exists only for a developer-handoff job, while a self-reported delivery or an exported package cannot be checked against the live page.

This phase makes the existing frozen approved change verifiable on the live page no matter how it was delivered. It keeps the delivery claim and the verification evidence separate and truthful: a self-reported delivery stays self-reported, and a live check is a point-in-time observation.

## Why now

An owner can currently record “delivered” without any way to check whether the approved change reached the page. For a manual or export delivery, the product offers no live confirmation. A developer handoff can be checked, but the result lives inside that route's panel, and a version with a check and a new version or hash can be mistaken for a current state. This is the next trust gap after making the first answer and its numbers reliable.

The improvement is deliberately about **delivery evidence**, not another collection feature. A live check says whether the approved text, metadata, structured data or `llms.txt` was on the page at that time. It does not say whether an AI answer changed or whether the change caused a business result.

## Goals

- After any eligible delivery route — manual, export or developer handoff — an owner can run a guarded live-page check against the latest approved frozen change.
- A matching check is recorded as point-in-time live verification with its time and outcome. A miss or failed fetch is recorded honestly and never becomes “missing” proof when the page could not be loaded.
- The version workspace shows one progression: Approved → Delivery → Live page, with separate states for self-reported delivery, export, handoff, live confirmation, non-match and fetch failure.
- Tasks and Today carry the current live-confirmation state on delivered tasks that have an approved edit, without changing the existing task statuses, filters or ordering rules.
- Existing manual and developer handoff paths keep working. An already recorded delivery is never rewritten or silently upgraded. A first successful check may add a verified-live delivery record only when no delivery is active.
- The feature is dark by default, reversible by a server flag, account-scoped, bilingual and accessible.

## Non-goals and anti-goals

- No automatic publishing, CMS write, developer retry or collection. The only outbound side effect is one owner-initiated GET of the frozen target through the existing guarded public-page fetcher.
- No post-delivery AI-answer recheck, provider call or scheduled collection. That is a separate phase.
- No claim that a live page match caused an answer, citation, ranking or business improvement.
- No fuzzy matching, new URL input, browser-supplied account or browser-supplied target. The server derives everything from the frozen approved version and the session.
- No new TaskStatus values or filter semantics. No reordering of Tasks or Today; a check updates the verification label without promoting or demoting a task.
- No rewrite of historical delivery events, check outcomes, report snapshots, monthly records or raw evidence. Existing job checks get derived version identity in migration 125; their outcomes, times, actors and attestation links stay unchanged.
- No hosted migration or deployment as part of implementation. Apply migration 125 on an approved disposable or preview target first.

## Approaches considered

| Approach | What changes | Trade-off | Decision |
| --- | --- | --- | --- |
| **A · Verify delivery on every route** | Generalize the existing live-check ledger for checks without a developer job; add one route-independent verification panel and API; reuse the existing guarded page fetch and frozen edit spec. | Verifies the page only for supported edits and does not show answer impact. Smallest honest closure of the current delivery gap. | **Selected.** |
| B · Trigger an AI-answer recheck after delivery | A verified delivery starts or queues a fresh canonical Pulse run and shows a before/after comparison. | More customer value later, but adds paid calls, waiting, collection budgets, run-to-delivery linkage and causal limits. | Follow-up after A. |
| C · One guided delivery lane | Rebuild the Today → saved answer → recommendation → approval → delivery → verification journey as a new flow. | Broad UX change that still needs a verification source underneath. | Reject for this phase; layer on top of existing work-item pages. |

## Current behaviour that this builds on

- `lib/delivery` records append-only delivery attestations and withdrawals. A manual delivery is `self_reported`. A developer handoff live check can create `verified_live` only when no delivery is active.
- `lib/site-edit/live-check.ts` fetches one approved target through the SSRF-safe public fetcher with a 10-second timeout, a 2 MiB cap, content-type checks and exact `specOnPage` comparison. It supports `jsonld`, `jsonld_remove`, `meta` and `llms_txt` edit specs. Removal verifies by absence only after a page loads; a fetch failure never proves absence.
- `lib/site-edit/handoff-service.ts` gates checks on an open developer job, an approved latest version, a matching hash, a verified domain and 60-second spacing. `site_edit_live_checks` is insert-only with job, actor and optional attestation links.
- `work_item_export_events` records package downloads. `work_item_delivery_events` keeps manual delivery and handoff history. `lib/outcomes` evaluates stored scan/Pulse observations separately and does not trigger collection.
- `listTasks` derives one task status from the latest submitted version, approval and an active delivery. Today reuses those saved-work rows.

## Target owner experience

| Moment | Before | After with `FEATURE_DELIVERY_VERIFICATION=1` |
| --- | --- | --- |
| Approved version with no delivery route | The workspace shows delivery forms. There is no common verification status. | A Delivery verification section shows step 1 Approved, step 2 no delivery recorded and step 3 not checked. The check button is unavailable with one reason: record a delivery, export or hand off first. |
| Owner records a manual delivery | The record stays self-reported; there is no live check for this route. | Step 2 says delivery recorded by owner (self-reported). The owner can check the live page. A match says the approved change was confirmed at that time; the delivery record stays self-reported. A miss or failed fetch leaves the delivery record unchanged. |
| Owner exports a package | Export proves only that a package left AISO. | Step 2 says package exported. The owner can run a live check after export. When no delivery is active and the check matches, AISO records a verified-live delivery linked to that check; when it does not match, nothing is marked delivered. |
| Owner hands off to a developer | The handoff panel owns receipt and live-check display. | The handoff still sends and reconciles the executor receipt. With the flag on, the shared verification section is the one place for live checks, including checks triggered automatically after a completed receipt. |
| Check misses or page cannot load | A route-specific message only. | The workspace says the page loaded but did not match, or the page could not be loaded. `fetch_failed` explicitly does not mean the change is missing. The owner can check again after 60 seconds. |
| A task is delivered | Tasks and Today show recorded delivery without distinguishing live proof. | A delivered task with an approved edit shows a secondary live state: confirmed, not matched, unavailable or unchecked. Existing approval and delivery statuses remain unchanged. |

The panel does not compete with review or delivery actions. It is a secondary section in the version workspace with one Check live page button (disabled when blocked) and a refresh control.

### Progression and truth table

| Delivery evidence | Live check | Displayed progression |
| --- | --- | --- |
| No active delivery, no export, no open handoff | none | Approved → No delivery recorded → Not checked. Check unavailable (`no_delivery`). |
| Active manual delivery (`self_reported`) | none | Approved → Delivery recorded by owner (self-reported) → Not checked. |
| Active manual delivery | `found` for an add/meta/llms edit, or `missing` for a revert | Approved → Delivery recorded by owner (self-reported) → Approved change confirmed at `{time}`. The delivery record is not rewritten. |
| Active manual delivery | `missing` for an add/meta/llms edit, or `found` for a revert | Approved → Delivery recorded by owner (self-reported) → Page loaded, did not match at `{time}`. |
| Any route | `fetch_failed` | The route state stays as recorded. The newest check says the live page could not be loaded at `{time}`. This is not proof that the change is missing. |
| Export recorded, no active delivery | matching result | Approved → Package exported → Confirmed. The check also creates one `verified_live` delivery event linked to that check, so an active delivery exists after the check. |
| Open handoff with no active delivery | matching result | Approved → Handoff state (sent, completed or unknown) → Confirmed. The check creates one `verified_live` delivery event linked to that check. |
| Active `verified_live` delivery | later non-matching or failed check | The earlier delivery event remains a historical verified event at its recorded time. Step 3 shows the newest check result and time, never the old result. |

The live check is point-in-time evidence. A later check never rewrites an earlier record. The panel always shows both the delivery state and the newest check state.

## Eligibility and state contract

### Shared pure view

Create `lib/delivery/verification.ts` as the browser-safe source of truth for view types, eligibility, verification semantics and response decoding. It must not import a database, auth, crypto or network module.

```ts
type VerificationOutcome = 'found' | 'missing' | 'fetch_failed'
type VerificationBlock =
  | 'not_approved' | 'superseded' | 'no_edit_spec' | 'no_delivery'
  | 'domain_unverified' | 'too_soon' | null
type DeliveryRouteState =
  | 'none' | 'exported' | 'handoff_sent' | 'handoff_unknown'
  | 'handoff_completed' | 'self_reported' | 'verified_live'
type LiveState = 'unchecked' | 'confirmed' | 'not_matched' | 'unavailable'

type DeliveryVerificationView = {
  versionId: string
  contentHash: string
  block: VerificationBlock
  canCheck: boolean
  nextCheckAt: string | null
  delivery: { state: DeliveryRouteState; at: string | null }
  check: {
    outcome: VerificationOutcome
    checkedAt: string
    state: LiveState
    structuredData: 'pass' | 'warn' | 'fail' | null
  } | null
}

type TaskVerification = { state: LiveState; checkedAt: string | null }
```

Expose these exact pure functions:

- `liveCheckVerifies(kind: EditSpecKind, outcome: VerificationOutcome): boolean` — true only when an add/meta/llms edit is `found`, or a `jsonld_remove` edit is `missing`. `fetch_failed` is always false. A wrong result is recorded but not verification.
- `buildDeliveryVerification(input)` — takes the version id/hash/decision/edit spec, latest-version id, active attestation, latest export time, handoff state/receipt, latest check, `domainReady` and injected `now`; returns `DeliveryVerificationView`. The check-block precedence is `not_approved`, `superseded`, `no_edit_spec`, `no_delivery`, `domain_unverified`, `too_soon`, then `null`.
- `taskVerificationState(kind, outcome)` — returns `unchecked` when no check exists, `unavailable` for `fetch_failed`, `confirmed` when `liveCheckVerifies` is true, otherwise `not_matched`.
- `decodeDeliveryVerificationView(value, expected)` and `decodeDeliveryVerificationResult(value, expected)` — reject malformed data, wrong version ids or wrong hashes; the component never trusts an unscoped response.

`canCheck` is `block === null`. `nextCheckAt` is the latest check's `checkedAt + 60_000 ms` when that instant is in the future, otherwise `null`. Reuse the existing `LIVE_CHECK_SPACING_MS = 60_000` value rather than introducing a second cooldown.

### What counts as a delivery route

A version is eligible for a new check only when all of these are true:

1. It is the latest version for the owned work item, has an `approved` decision, and has a supported frozen `editSpec`.
2. At least one delivery route has been initiated: an active delivery attestation (not withdrawn), an export event for this exact version and content hash, or a handoff job whose latest state is `sent`/`unknown` with no rejected receipt, or a completed receipt.
3. The brand's current domain is verified and the frozen target still belongs to that verified domain (`checkEditSpecDomainPinned`). No page fetch occurs when this is false.
4. No check for this version ran within the last 60 seconds. The cooldown applies across manual, export and developer checks because they share one ledger.

`no_delivery` covers both “never started” and “the last delivery record was withdrawn with no remaining export or handoff route”. The owner can re-record a delivery or use a remaining route.

The 60-second cooldown is enforced before a normal blocked request fetches and again in the write transaction. It is not a distributed single-flight lock: two requests started before either records a result (for example, two tabs or a member check racing the automatic receipt check) may each perform one GET, but the version lock and write-time cooldown allow at most one new check and return `429` for the other. No request retries automatically. This bounded race is accepted because the page is public and the guarded GET is already a single request; a prefetch reservation would add a second mutable state machine and recovery path.

### Delivery and check state

The delivery state prefers an active attestation's provenance, then a completed handoff receipt, an accepted handoff send, an unknown handoff outcome, an export event and finally `none`. Delivery timestamps are stored with their existing precision and rendered as explicit UTC strings by the UI, matching the existing handoff convention.

The newest check is chosen from all checks for the version, including job-bound developer checks, ordered by `checked_at desc, recorded_at desc, id desc`. A check's `state` is derived from its frozen edit kind and raw outcome. The panel shows the newest result, not a remembered success from an older check.

### Read and write boundary

Add `lib/delivery/verification-store.ts` with server-only Neon access:

- `readDeliveryVerification(scope: DeliveryScope): Promise<{kind:'ok'; value: VerificationFacts} | {kind:'denied'|'not_found'}>` reads in one account/client-scoped statement: active member, owned item/client/version, version content/decision, latest version id, active and withdrawn attestations, export presence/latest time, handoff state/receipt, and newest check. It returns only authorized data and never writes.
- `recordDeliveryVerification(scope, contentHash, check)` writes atomically under `versionLocks` and a database transaction. `check` is the fetched result plus target URL, edit kind and the domain pin. The transaction re-establishes active membership, ownership, latest approved version, exact content hash/edit spec, route evidence, matching domain pin and cooldown after the fetch. It inserts the check row for every eligible outcome (`found`, `missing`, `fetch_failed`) into the existing live-check ledger.
- If the check verifies and there is no active delivery, the same transaction inserts one `verified_live` delivery event with `site_edit_live_check_id` set to the new check row, `delivered_at = checked_at`, the frozen target as destination, the existing kind-specific audit note and a fresh request id. If a self-reported or verified delivery is already active, it inserts only the check and returns `createdDelivery: false`; it never adds a second active delivery.
- A non-matching or failed check never creates a delivery event. A withdrawn delivery does not make an old check disappear; a new successful check can create a new active verified event only when a remaining route (export or open handoff) permits it.

The store returns safe discriminated results: `denied`, `not_found`, `ineligible`, `too_soon`, `domain_unverified` or `recorded` with `outcome`, `verified` and `createdDelivery`. Database exceptions propagate as unavailable, never as a fabricated result.

### Check service and API

Create `lib/delivery/verification-service.ts` following the existing service pattern and route `app/api/clients/[clientId]/work-items/[workItemId]/versions/[versionId]/delivery/verification/route.ts`.

`GET` returns `{ verification: DeliveryVerificationView }`. `POST` accepts only `{ contentHash }` (a 64-character lowercase hex SHA-256), reuses the frozen approved spec and verified domain, runs one guarded GET through `fetchLivePage`, records the result and returns `{ verification, check: { outcome, verified, createdDelivery } }` with status 201 after a record. `GET` never fetches the live page, writes or starts collection. A blocked POST performs no fetch.

Error mapping is `401` unauthenticated, `400` invalid input, `403` inactive/denied member, `404` missing/foreign version or unknown feature, `409` not approved/superseded/no edit/no route/domain/conflict, `429` cooldown, and `503` failed data or store read. All responses use `Cache-Control: no-store`. When `FEATURE_DELIVERY_VERIFICATION` is not exactly `1`, both handlers return the same non-enumerating 404 before any database, auth or network work.

The service logs only fixed error labels, never target URLs, page hashes, edit payloads, brand names or raw answers.

## Data model

Add one additive migration, `supabase/migrations/125_delivery_verification.sql`. Migration 124 remains untouched.

### Generalize `site_edit_live_checks`

- Allow `job_id` to be null so a route-independent check needs no developer job.
- Add `client_id uuid`, `work_item_id uuid`, `version_id uuid` and `content_hash text`; backfill those fields for existing rows from their matching `site_edit_jobs` row. Set the new columns `not null`. Existing outcome, HTTP status, page hash, checked time, actor, structured-data and `attestation_id` values remain byte-for-byte unchanged.
- Add a composite foreign key `(account_id, client_id, work_item_id, version_id, content_hash)` to `work_item_versions` (the existing unique key), and for job rows `(job_id, account_id, version_id, content_hash)` to `site_edit_jobs` (the existing 091 unique key). Keep the existing `(job_id, account_id)` and `(attestation_id, account_id)` foreign keys.
- Add a version check index `(account_id, client_id, work_item_id, version_id, checked_at desc, recorded_at desc, id desc)` and a unique constraint/index needed to reference `(id, account_id, version_id, content_hash)` from delivery events.
- Keep `site_edit_live_checks` insert-only: `SELECT, INSERT` for `aeo_app`, no update/delete grant, RLS enabled with no policies, and no new public or service-role grant. The new columns are covered by the existing table privileges.

The existing handoff `recordLiveCheck` writer must populate the new identity columns from its scope on job checks. Job check rows keep setting `attestation_id` to their delivery event as before.

To keep the currently deployed handoff writer working between migration 125 and the new application deploy, add an owner-created `BEFORE INSERT` trigger on `site_edit_live_checks` that derives the four identity columns from the matching `site_edit_jobs` row whenever `job_id` is present. A job insert with missing or stale identity values is filled from the authoritative job row before NOT NULL and foreign-key checks run; a direct check has no job and must supply identity columns itself. The trigger adds no grants and performs no history rewrite. This makes migration-first, rolling-compatible deployment safe without a separate downtime window.

### Bind verified-live delivery events to either a job or a check

Alter `work_item_delivery_events` additively:

- Add nullable `site_edit_live_check_id uuid`.
- Replace `delivery_provenance_check` so `verified_live` requires `kind = 'attest'` and exactly one of `site_edit_job_id` or `site_edit_live_check_id`; `self_reported` requires neither link. Existing withdrawals keep `self_reported` and no link.
- Add a composite foreign key `(site_edit_live_check_id, account_id, version_id, content_hash)` to the generalized live-check ledger and a partial unique index on `site_edit_live_check_id` where not null.
- Keep `work_item_delivery_events` append-only with `SELECT, INSERT` for `aeo_app`; no UPDATE/DELETE grant, no new public privileges and no changes to existing event fields.

The direct-check transaction inserts the check row first and then the delivery event that references its id. The check row's existing `attestation_id` remains null for direct checks; the event's `site_edit_live_check_id` is the link. Job checks keep the reverse link through `attestation_id`. A reader counts a check as having created a delivery when either link exists.

### Migration safety

The migration contains no data rewrite beyond derived identity backfill for existing checks. Test it on PGlite and on an approved disposable Neon target before rollout. Verify both tables remain insert-only for `aeo_app`, no public grants exist, and existing job checks still resolve through the existing handoff readers.

## Delivery workspace and copy

### New component

Create `components/delivery/DeliveryVerification.tsx` as a client component with an exported presentational `DeliveryVerificationPanelView`.

The client:

- loads `GET .../delivery/verification` on mount and on parent refresh;
- aborts and ignores stale responses when the version/client scope changes;
- never auto-POSTs a check; the user explicitly presses **Check live page**;
- disables the button while loading, busy or blocked and accepts at most one in-flight check;
- sends only `{ contentHash: version.contentHash }` and validates the response against the expected version and hash;
- schedules one read refresh after `nextCheckAt` when the server says `too_soon`, never a POST loop;
- refreshes delivery and outcome workspaces through a parent callback after an accepted check, because a first verified result may create a delivery event;
- uses 44px minimum targets, visible focus rings, a real heading and ordered progress list, `role="status"`/`aria-live="polite"` for outcome announcements, and `role="alert"` for failed actions.

### Finish delivery integration

In `components/change-sets/VersionWorkspace.tsx`, accept an optional server-provided `deliveryVerificationEnabled` prop (default `false`). Pass it from the versions page using `isFeatureEnabled('delivery_verification')`, never from a browser flag read.

When enabled and the selected version has a frozen edit spec and an approved decision, render `DeliveryVerification` in the downstream delivery area before `OutcomeWorkspace`. Other versions do not render the panel in the workspace; their `not_approved` and `no_edit_spec` states remain part of the service contract and presentational tests so direct callers still get honest reasons. A selected approved historical version renders the panel with `superseded` disabling the action. `HandoffPanel` gets a default-false `suppressLiveCheck` prop; when true it keeps handoff send, receipt and reconciliation but hides its own live-check UI, so there is only one check control. When the flag is off, all existing handoff/delivery output and behaviour remain unchanged.

The panel shows the progress list, the current block reason when any, the latest check message and time when any, a Refresh control and a primary-labeled Check live page action only when eligible. Use the new namespace `deliveryVerification` in `messages/en.json` and `messages/zh-HK.json`. Do not hardcode UI copy.

| Key | English | 繁體中文（香港） |
| --- | --- | --- |
| `deliveryVerification.title` | `Live page verification` | `線上頁面核實` |
| `deliveryVerification.intro` | `Check whether the approved change is on your live page now.` | `檢查已批准的變更目前是否已在你的線上頁面。` |
| `deliveryVerification.progressLabel` | `Delivery verification progress` | `交付核實進度` |
| `deliveryVerification.refresh` | `Refresh` | `重新整理` |
| `deliveryVerification.loading` | `Loading delivery verification…` | `正在讀取交付核實狀態…` |
| `deliveryVerification.unavailable` | `Delivery verification could not load. Try again.` | `暫時無法讀取交付核實狀態，請稍後再試。` |
| `deliveryVerification.check` | `Check live page` | `檢查線上頁面` |
| `deliveryVerification.checking` | `Checking the live page…` | `正在檢查線上頁面…` |
| `deliveryVerification.steps.approved` | `Approved` | `已批准` |
| `deliveryVerification.steps.delivery` | `Delivery` | `交付` |
| `deliveryVerification.steps.live` | `Live page` | `線上頁面` |
| `deliveryVerification.deliveryState.none` | `No delivery recorded` | `未記錄交付` |
| `deliveryVerification.deliveryState.exported` | `Package exported` | `已匯出套件` |
| `deliveryVerification.deliveryState.handoff_sent` | `Sent to developer` | `已傳送給開發人員` |
| `deliveryVerification.deliveryState.handoff_unknown` | `Developer delivery outcome unknown` | `未能確定開發人員的交付結果` |
| `deliveryVerification.deliveryState.handoff_completed` | `Developer reported completed` | `開發人員回報已完成` |
| `deliveryVerification.deliveryState.self_reported` | `Delivery recorded by owner (self-reported)` | `擁有人記錄了交付（自行申報）` |
| `deliveryVerification.deliveryState.verified_live` | `Delivery verified on the live page` | `已於線上頁面核實交付` |
| `deliveryVerification.checkState.unchecked` | `Live page not checked yet` | `尚未檢查線上頁面` |
| `deliveryVerification.checkState.confirmed` | `Approved change confirmed on the live page at {time}` | `已於 {time} 在線上頁面確認已批准的變更` |
| `deliveryVerification.checkState.not_matched` | `The page loaded, but it did not match the approved change at {time}` | `頁面已載入，但於 {time} 仍未符合已批准的變更` |
| `deliveryVerification.checkState.unavailable` | `The live page could not be loaded at {time}. This does not mean the change is missing` | `於 {time} 無法載入線上頁面。這不代表變更不存在` |
| `deliveryVerification.block.not_approved` | `This version is not approved yet.` | `此版本尚未批准。` |
| `deliveryVerification.block.superseded` | `This is not the latest version, so it cannot be checked.` | `此版本不是最新版本，因此無法檢查。` |
| `deliveryVerification.block.no_edit_spec` | `This version has no website change to check.` | `此版本沒有可檢查的網站變更。` |
| `deliveryVerification.block.no_delivery` | `Record a delivery, export the package, or send it to a developer before checking the live page.` | `請先記錄交付、匯出套件或傳送給開發人員，然後再檢查線上頁面。` |
| `deliveryVerification.block.domain_unverified` | `Verify this brand's domain before checking the live page.` | `請先核實此品牌的網域，然後再檢查線上頁面。` |
| `deliveryVerification.block.too_soon` | `Please wait a minute between live checks. You can check again at {time}.` | `兩次線上檢查之間請相隔一分鐘。你可以在 {time} 後再檢查。` |
| `deliveryVerification.limitation` | `A live check records the page at one point in time. It does not prove the change remains live or that results improved.` | `線上檢查只記錄頁面在該時間點的狀況，不能證明變更會一直維持，也不代表成效有所改善。` |
| `deliveryVerification.taskStatus.confirmed` | `Live confirmed` | `已於線上確認` |
| `deliveryVerification.taskStatus.not_matched` | `Live check did not match` | `線上檢查未符合` |
| `deliveryVerification.taskStatus.unavailable` | `Live check unavailable` | `無法檢查線上頁面` |
| `deliveryVerification.taskStatus.unchecked` | `Live check not run` | `尚未檢查線上頁面` |
| `deliveryVerification.errors.unauthenticated` | `Sign in again to verify this delivery.` | `請重新登入以核實此交付。` |
| `deliveryVerification.errors.denied` | `You no longer have permission to verify this delivery.` | `你已無權核實此交付。` |
| `deliveryVerification.errors.not_found` | `This version could not be found.` | `找不到此版本。` |
| `deliveryVerification.errors.not_open` | `A live check is not available for this version now. Refresh to see why.` | `此版本目前無法進行線上檢查。請重新整理以查看原因。` |
| `deliveryVerification.errors.domain_unverified` | `Verify this brand's domain before checking the live page.` | `請先核實此品牌的網域，然後再檢查線上頁面。` |
| `deliveryVerification.errors.too_soon` | `Please wait a minute between live checks.` | `兩次線上檢查之間請相隔一分鐘。` |
| `deliveryVerification.errors.conflict` | `This version changed. Refresh before checking again.` | `此版本已變更。請先重新整理再檢查。` |
| `deliveryVerification.errors.invalid` | `The verification request was invalid.` | `核實請求無效。` |
| `deliveryVerification.errors.unavailable` | `Live verification is temporarily unavailable. Try again later.` | `線上核實暫時不可用，請稍後再試。` |

## Tasks and Today

Keep `TaskStatus` and its five values unchanged. Add an optional `verification?: TaskVerification` to `TaskRow` only when the server flag is on and the task's latest approved version has a supported edit spec.

`lib/tasks/list.ts` uses the existing latest-version join and, only with the flag on, reads the latest check for that exact version and the edit-spec kind. Both new joins are account/client/item/version scoped. `taskVerificationState` converts the row into `confirmed`, `not_matched`, `unavailable` or `unchecked`; the checked timestamp is preserved. `taskStatus` and task ordering/gating are not rewritten. A failed verification read must not make the whole task list unavailable: the verification field is omitted or unavailable as appropriate, and existing saved-work errors remain separate.

`components/tasks/TaskList.tsx` renders the secondary `deliveryVerification.taskStatus.*` label on delivered tasks that carry the optional field, in both the SME and legacy renderings.

`lib/view-models/today.ts` carries the same optional verification data on a ready saved-work projection. `components/dashboard/today/BrandToday.tsx` shows it beside delivered saved-work titles using the shared task-status copy. Today does not gain a new primary action, does not reorder tasks, and does not infer verification from a delivery event alone.

## Outcomes and historical data

Outcome windows remain based on the active delivery anchor and stored scan/Pulse evidence. When a first successful verification creates a `verified_live` delivery event, existing outcome reads use that check time as the recorded anchor; an existing self-reported delivery remains its own anchor and outcome caveat. No collection, report snapshot, monthly record, raw evidence or historical delivery event is modified by this phase.

Monthly records continue to report delivery-event provenance. They are not backfilled or reclassified by a later live check in this phase. The version workspace, Tasks and Today show the current verification state directly.

## Security, tenancy and privacy

- Every read and write starts from the authenticated session account and filters account, client, work item, version and content hash. A foreign or missing version returns 404; an inactive member is denied. No caller-supplied account, client, version ID outside the path, target URL, kind or edit payload is trusted.
- The only outbound request is the existing SSRF-safe `fetchLivePage` GET of `spec.targetUrl` for the frozen approved spec, with existing method, content-type, 10s timeout, 2 MiB limit and redirect/transport protection. No GET of the status endpoint fetches the page.
- Revalidate membership, ownership, latest approved version/hash, delivery route, domain pin and cooldown under the version lock after the fetch. The domain pin must match `clients.domain` and a verified `client_domain_verifications` row.
- Keep both ledgers insert-only for `aeo_app`, RLS enabled with no policies on the check ledger, no `PUBLIC`/anon/service-role grants and no updates/deletes. No raw answer, prompt, page HTML, page URL payload or provider response is stored in the verification response or logs.
- Response bodies are no-store. Logs use fixed event labels only. No extra analytics/funnel event is added.

## Rollout, rollback and acceptance

Add server flag `delivery_verification` mapped to `FEATURE_DELIVERY_VERIFICATION`, default off; only the exact value `1` enables it. It is independent of `sme_copilot_ui`, `pulse_first_answer`, `pulse_competitor_trust` and `activation_continuity`.

Deploy with the flag off and confirm manual delivery, export, handoff, existing handoff auto-check and existing URLs are unchanged, with no new read or fetch from the verification path. Apply migration 125 to an approved disposable or preview Neon target before enabling. Verify old job checks resolve after the identity backfill, foreign-account denial, insert-only grants and `security_invoker`/RLS posture, then enable on an approved preview or pilot and exercise manual, export and developer routes.

Rollback is the flag: turning it off hides the panel and returns 404 from both new handlers without deleting or rewriting checks or delivery events. Existing job checks and verified-live events remain valid. No automatic regeneration, backfill or snapshot rollback is performed.

Acceptance criteria:

1. A manual delivery with a matching check shows `self_reported` delivery plus confirmed live state at the check time; the delivery event is not rewritten. With no active delivery but an export or open handoff, a first matching check creates one linked `verified_live` event and no duplicate active delivery.
2. A loaded page with the wrong result records `missing`/`found` but does not confirm. A non-2xx, wrong content type, oversized body or timeout records `fetch_failed` and never proves absence. Reverts verify only by absence from a loaded page.
3. A check requested after another recorded check within 60 seconds returns 429 without a write or fetch. Two requests that both pass eligibility before either records may each fetch once, but only one check is written; after 60 seconds a new check is allowed and the newest result wins for display.
4. Foreign-account, foreign-client, inactive-member, wrong-hash, superseded, unapproved, no-edit and no-route requests create no check and no delivery event; blocked and flag-off requests never fetch the page. `GET` performs no write.
5. Flag-off snapshots and existing handoff flow preserve their previous response shapes and UI. Migration 125 keeps existing check fields intact, restricts `verified_live` to exactly one job-or-check link, and leaves both ledgers insert-only.
6. `en` and `zh-HK` render every workspace state at 320/390/768/1440 px in light and dark with keyboard access, visible focus, 44px targets, no horizontal overflow, no page errors and zero serious/critical axe findings. Presentational tests cover every check-block reason, including `not_approved` and `no_edit_spec` that the workspace does not render directly. Terminal task labels render with the shared localized copy in both locales in component tests.
7. Tasks and Today show the verification label only for delivered tasks with an approved edit; no verification is inferred from self-reported delivery, and existing task statuses/filters and Today ordering remain intact.

## Deferred choices

- Post-delivery AI-answer recheck, scheduled revalidation, collection budget changes and before/after answer comparison.
- Automatic CMS/edit application and developer resend policy.
- Reclassifying or backfilling monthly records from later live checks.
- Multi-language matching beyond the frozen `EditSpecV1` kinds, or checking arbitrary pages without an approved edit spec.
- Fetching more than one page or verifying a change after the brand has lost its verified domain.

The implementer may choose internal SQL layout, component decomposition and helper names within these contracts. Changes to eligibility, the truth table, route authorization, the flag name, migration additive posture or the no-rewrite rule require a design revision.
