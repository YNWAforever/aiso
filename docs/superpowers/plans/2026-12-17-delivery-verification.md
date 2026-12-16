# Delivery Verification Everywhere Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make an approved website change checkable against the live page after any delivery route, record a point-in-time live result for every outcome, and show accurate delivery/live-confirmation progress in the version workspace, Tasks and Today.

**Architecture:** Generalize the existing insert-only `site_edit_live_checks` ledger so a check can be bound to an approved version without a developer job. Reuse the existing guarded live-page fetch and frozen `EditSpecV1` matcher through one authenticated GET/POST endpoint and one delivery verification panel. Keep delivery events immutable; a successful check may create one linked `verified_live` event only when no delivery is active.

**Tech Stack:** Node 24.x, Next.js 16 App Router, React 19, TypeScript, next-intl, Neon Postgres, Vitest, PGlite, Playwright and axe.

**Spec:** [Delivery verification everywhere design](../specs/2026-12-17-delivery-verification-design.md). Read it with this plan before execution.

## Global Constraints

- Use Node 24.x, Next.js 16 App Router and the existing `proxy.ts`. Add no runtime dependencies. Read `CLAUDE.md` and the relevant local Next guides before coding.
- Use Neon `db()` tagged-template SQL. Every read and write binds `account_id`, `client_id`, `work_item_id`, `version_id` and `content_hash` as required. Account/client/version scope comes from the session and path, never a browser-supplied account. Use `resolveCommercialEntitlement` for any entitlement gate; this phase adds no new paid gate.
- Keep one additive migration, `125_delivery_verification.sql`; leave 001–124 untouched. Both live-check and delivery-event ledgers remain append-only with no update/delete grant for `aeo_app`, no `PUBLIC`/anon/service-role grant and no raw HTML, answers, prompts, emails or URLs in logs.
- Add server flag `delivery_verification` → `FEATURE_DELIVERY_VERIFICATION`; default off, only the exact literal `1` enables it. No browser flag reads. Independent of `sme_copilot_ui`, `pulse_first_answer`, `pulse_competitor_trust` and `activation_continuity`.
- Keep `en` and `zh-HK` in `messages/en.json` and `messages/zh-HK.json`. Use the exact `deliveryVerification.*` copy in the spec. No hardcoded UI copy. Every action has a 44px target, visible focus, semantic status and keyboard operation.
- Keep unknown, unavailable, not checked, not matched, no route and measured zero distinct. `fetch_failed` never proves absence. `self_reported` delivery is never rewritten as `verified_live`. A live check is point-in-time and never claims impact.
- No new collection, scheduler, provider, CMS write, automatic publisher or paid call. The only outbound request is one guarded GET of the frozen approved target after explicit owner action.
- Keep `TaskStatus` and task filters/order unchanged. Do not change outcome formulas, stored outcomes, report snapshots, monthly records or historical delivery/check outcomes.

## Review Focus

1. **Authorization and stale identity.** A wrong account, client, work item, version, content hash, unapproved/superseded version or lost domain must create no check, delivery event, page fetch or write; inactive members must be denied after the fetch too.
2. **Concurrent delivery/check races.** A manual attestation, handoff auto-check, two check requests or a withdrawal happening together must leave at most one active delivery and at most one new check under the 60-second rule; a later check must never rewrite an earlier record.
3. **False verification.** `found`/`missing` only confirms for the matching spec kind; removal needs a loaded page with absence; non-2xx, wrong content type, oversized body, redirect/timeout and fetch failure never create `verified_live`; a missed fetch never means absent.
4. **Rollback and compatibility.** Flag-off routes/UI preserve previous responses and no new reads/fetch occur; migration 125 lets an old deployed handoff writer insert safely, keeps existing check values/links intact, preserves insert-only grants and keeps old job checks readable.
5. **State truth across surfaces.** Version work area, Tasks and Today distinguish `confirmed`, `not_matched`, `unavailable`, `unchecked` and no-route states; a self-reported delivery with a successful check remains self-reported plus live-confirmed; no state is inferred from a delivery event alone.

---

## Execution base and file map

Start from the branch containing this spec (`codex/delivery-verification`, stacked on `054b43f9`). Confirm migration 125 is still free before creating it; do not edit 001–124:

```powershell
git ls-tree -r --name-only HEAD supabase/migrations | Select-Object -Last 4
```

| Area | Files | Responsibility |
| --- | --- | --- |
| Schema and flag | `supabase/migrations/125_delivery_verification.sql`, `lib/flags.ts`, `.env.example`, `lib/site-edit/live-check-store.ts` | Generalize live checks, preserve old-writer compatibility, add the dark flag |
| Pure contract | `lib/delivery/verification.ts` | Types, eligibility/progress builder, check semantics, response decoders |
| Persistence | `lib/delivery/verification-store.ts` | Scoped read and atomic check/delivery write |
| API | `lib/delivery/verification-service.ts`, `app/api/clients/[clientId]/work-items/[workItemId]/versions/[versionId]/delivery/verification/route.ts` | Session/flag/input gates and guarded fetch orchestration |
| Workspace UI | `components/delivery/DeliveryVerification.tsx`, `components/change-sets/VersionWorkspace.tsx`, `components/site-edit/HandoffPanel.tsx`, versions page, both catalogues | One route-independent progress/check panel and one check control |
| Saved work | `lib/tasks/status.ts`, `lib/tasks/list.ts`, `components/tasks/TaskList.tsx`, `lib/view-models/today.ts`, `components/dashboard/today/BrandToday.tsx` | Optional live state on delivered saved tasks without changing task statuses/order |
| Proof | `__tests__/...`, `tests/e2e/delivery-verification.spec.ts`, `docs/ux/delivery-verification-acceptance.md` | PGlite, API, bilingual/accessible browser and rollback evidence |

Use the repository root in the execution worktree for every command. Follow each task's RED failure before implementing. Commit only the files named in that task. Never use a customer database for tests.

## Task 1 · Generalize the live-check ledger and add the flag

**Files:**
- Create: `supabase/migrations/125_delivery_verification.sql`
- Create: `__tests__/migrations/delivery-verification-migration.test.ts`
- Modify: `lib/flags.ts`
- Modify: `.env.example`
- Modify: `lib/site-edit/live-check-store.ts`
- Modify: `__tests__/lib/flags.test.ts`
- Modify: `__tests__/site-edit/live-check-sql.test.ts`
- Modify: `__tests__/site-edit/handoff-sql.test.ts`

**Interfaces:**
- Consumes existing `FeatureFlag`, the live-check module's kind-specific audit notes, and the existing `recordLiveCheck` insert scope `{ accountId, clientId, itemId, versionId, actorId }`.
- Produces migration 125, flag name `delivery_verification` (`FEATURE_DELIVERY_VERIFICATION`), and the live-check row shape with `client_id/work_item_id/version_id/content_hash`. Export a shared `LIVE_CHECK_NOTES` map from `lib/site-edit/live-check-store.ts` for Task 3.

- [ ] **Step 1: Write failing migration and flag tests.**

  In `delivery-verification-migration.test.ts`, apply the real migrations `043_delivery_attestations`, `045_export_events`, `089_site_edit_jobs`, `090_site_edit_receipts`, `091_site_edit_live_checks`, `092_site_edit_revert_checks`, `094_site_edit_live_check_aeo`, `095_site_edit_meta_spec_kind`, `096_site_edit_llms_txt_spec_kind` to PGlite with minimal parent tables, seed one old job/check/verified event, then apply `125_delivery_verification` and assert:

  ```ts
  expect(row).toMatchObject({ client_id: CLIENT, work_item_id: ITEM, version_id: VERSION, content_hash: HASH })
  expect(oldCheck).toMatchObject({ outcome: 'found', checked_at: originalTime, actor_id: MEMBER, attestation_id: eventId })
  ```

  Assert a post-125 old-style insert that supplies only `job_id` is filled by the trigger; a direct insert with `job_id = null` and valid identity columns succeeds; a direct insert missing identity fails; a job insert with mismatched supplied identity values is corrected from the job row; a `verified_live` event with neither or both links fails `delivery_provenance_check`; `aeo_app` still has only `SELECT`/`INSERT` and an update/delete is denied. In `flags.test.ts` add `it.each([undefined, '', '0', 'true', '1 ', '1'])` expecting true only for `'1'`; in both SQL test files add migration 125 to the fixture migration list and assert `recordLiveCheck` stores all four identity columns.

- [ ] **Step 2: Run the RED command.**

  ```powershell
  npm run test:unit -- __tests__/lib/flags.test.ts __tests__/site-edit/live-check-sql.test.ts __tests__/site-edit/handoff-sql.test.ts __tests__/migrations/delivery-verification-migration.test.ts
  ```

  Expected: the new flag is rejected/missing, migration 125 is missing, and the old writer does not populate identity columns.

- [ ] **Step 3: Implement the additive migration and flag.**

  Migration 125 must:

  - Allow `site_edit_live_checks.job_id` null. Add nullable `client_id uuid`, `work_item_id uuid`, `version_id uuid` and `content_hash text`; backfill them from `site_edit_jobs` for existing rows; then set them `not null`.
  - Add composite FKs to `work_item_versions (account_id, client_id, work_item_id, id, content_hash)` and, for job rows, to `site_edit_jobs (id, account_id, version_id, content_hash)`. Add the version check index and a unique key/index on live-check `(id, account_id, version_id, content_hash)`.
  - Add the owner-created `BEFORE INSERT` trigger/function that fills the four identity values from the matching `site_edit_jobs` row whenever `job_id` is present, before NOT NULL/FK checks. It must not rewrite historical rows and must not add grants.
  - Add nullable `work_item_delivery_events.site_edit_live_check_id`; replace `delivery_provenance_check` so `verified_live` requires `kind = 'attest'` and exactly one of `site_edit_job_id` / `site_edit_live_check_id`; `self_reported` requires neither job nor check; add the composite FK and partial unique index for the new check link.
  - Keep existing table grants: `SELECT, INSERT` for `aeo_app` only, no public/anon/service-role grants; RLS remains enabled with no policies. Do not add grants to `site_edit_jobs`, version tables or public roles.

  Add `'delivery_verification'` to the server feature union and document `FEATURE_DELIVERY_VERIFICATION=0` in `.env.example` with the exact-`1` rule. Update `recordLiveCheck`'s check insert to populate identity columns from its scope and export `LIVE_CHECK_NOTES` using the existing four kind-specific audit notes.

- [ ] **Step 4: Run GREEN and migration/security checks.**

  ```powershell
  npm run test:unit -- __tests__/lib/flags.test.ts __tests__/site-edit/live-check-sql.test.ts __tests__/site-edit/handoff-sql.test.ts __tests__/migrations/delivery-verification-migration.test.ts __tests__/migrations/rls-policy-freeze.test.mjs __tests__/migrations/neon-role-portability.test.mjs __tests__/security/tenancy-inventory.test.ts
  ```

  Expected: PASS. Existing handoff check SQL returns the same outcomes and new identity columns are populated.

- [ ] **Step 5: Commit only this task.**

  ```powershell
  git add -- supabase/migrations/125_delivery_verification.sql lib/flags.ts .env.example lib/site-edit/live-check-store.ts __tests__/lib/flags.test.ts __tests__/site-edit/live-check-sql.test.ts __tests__/site-edit/handoff-sql.test.ts __tests__/migrations/delivery-verification-migration.test.ts
  git commit -m "feat(delivery): generalize live checks for every route"
  ```

## Task 2 · Define the pure verification contract

**Files:**
- Create: `lib/delivery/verification.ts`
- Create: `__tests__/lib/delivery-verification.test.ts`

**Interfaces:**
- Consumes `EditSpecKind` from `lib/site-edit/edit-spec` and `LIVE_CHECK_SPACING_MS = 60_000` from the existing live-check policy (or a browser-safe shared constant; do not duplicate the value).
- Produces browser-safe types and functions used by Tasks 3–7:

  ```ts
  export type VerificationOutcome = 'found' | 'missing' | 'fetch_failed'
  export type VerificationBlock = 'not_approved' | 'superseded' | 'no_edit_spec' | 'no_delivery' | 'domain_unverified' | 'too_soon' | null
  export type DeliveryRouteState = 'none' | 'exported' | 'handoff_sent' | 'handoff_unknown' | 'handoff_completed' | 'self_reported' | 'verified_live'
  export type LiveState = 'unchecked' | 'confirmed' | 'not_matched' | 'unavailable'
  export type DeliveryVerificationCheck = { outcome: VerificationOutcome; checkedAt: string; state: LiveState; structuredData: 'pass' | 'warn' | 'fail' | null }
  export type DeliveryVerificationView = { versionId: string; contentHash: string; block: VerificationBlock; canCheck: boolean; nextCheckAt: string | null; delivery: { state: DeliveryRouteState; at: string | null }; check: DeliveryVerificationCheck | null }
  export type TaskVerification = { state: LiveState; checkedAt: string | null }
  export type DeliveryVerificationInput = {
    version: { id: string; contentHash: string; editSpec?: { kind: EditSpecKind } | null; decision: { decision: 'approved' | 'changes_requested' } | null }
    latestVersionId: string
    activeAttestation: { provenance: 'self_reported' | 'verified_live'; deliveredAt: string; recordedAt: string } | null
    exportedAt: string | null
    handoff: { state: 'none' | 'sending' | 'sent' | 'failed' | 'unknown'; receipt: { status: 'completed' | 'rejected'; completedAt: string } | null }
    latestCheck: { outcome: VerificationOutcome; checkedAt: string; structuredData: 'pass' | 'warn' | 'fail' | null } | null
    domainReady: boolean
    now: Date
  }
  export type DeliveryVerificationResult = { verification: DeliveryVerificationView; check: { outcome: VerificationOutcome; verified: boolean; createdDelivery: boolean } }
  export function liveCheckVerifies(kind: EditSpecKind, outcome: VerificationOutcome): boolean
  export function buildDeliveryVerification(input: DeliveryVerificationInput): DeliveryVerificationView
  export function taskVerificationState(kind: EditSpecKind, outcome: VerificationOutcome | null): LiveState
  export function decodeDeliveryVerificationView(value: unknown, expected: { versionId: string; contentHash: string }): DeliveryVerificationView
  export function decodeDeliveryVerificationResult(value: unknown, expected: { versionId: string; contentHash: string }): DeliveryVerificationResult
  ```

- [ ] **Step 1: Write failing pure tests.**

  Cover in `__tests__/lib/delivery-verification.test.ts`:

  ```ts
  expect(liveCheckVerifies('jsonld', 'found')).toBe(true)
  expect(liveCheckVerifies('jsonld_remove', 'missing')).toBe(true)
  expect(liveCheckVerifies('jsonld_remove', 'found')).toBe(false)
  expect(liveCheckVerifies('meta', 'fetch_failed')).toBe(false)
  expect(taskVerificationState('llms_txt', null)).toBe('unchecked')
  expect(taskVerificationState('llms_txt', 'found')).toBe('confirmed')
  expect(taskVerificationState('jsonld_remove', 'found')).toBe('not_matched')
  expect(taskVerificationState('meta', 'fetch_failed')).toBe('unavailable')
  ```

  Test block precedence (`not_approved` → `superseded` → `no_edit_spec` → `no_delivery` → `domain_unverified` → `too_soon`), route evidence (active attestation, export, open handoff, failed/rejected handoff, withdrawn-only, no route), delivery state priority, the exact 60-second boundary (59,999 ms blocked; 60,000 ms allowed), `nextCheckAt`, confirmed/not-matched/unavailable checks, and decoders rejecting missing fields, wrong ids/hashes, invalid outcomes/states and non-date timestamps.

- [ ] **Step 2: Run RED.**

  ```powershell
  npm run test:unit -- __tests__/lib/delivery-verification.test.ts
  ```

  Expected: FAIL because `lib/delivery/verification.ts` does not exist.

- [ ] **Step 3: Implement the pure module.**

  Make it browser-safe (types, pure functions, no `server-only`, DB, auth, crypto or network imports). Use `block = null` only when all eligibility checks pass. Compute the newest check state from the frozen edit kind; convert fetch failures to `unavailable`, wrong matches to `not_matched`, and matching results to `confirmed`. Validate decoded objects exactly and return copies with only public fields.

- [ ] **Step 4: Run GREEN and typecheck.**

  ```powershell
  npm run test:unit -- __tests__/lib/delivery-verification.test.ts
  npm run typecheck
  ```

  Expected: PASS; no TypeScript diagnostics.

- [ ] **Step 5: Commit.**

  ```powershell
  git add -- lib/delivery/verification.ts __tests__/lib/delivery-verification.test.ts
  git commit -m "feat(delivery): define route-independent verification contract"
  ```

## Task 3 · Read facts and record checks atomically

**Files:**
- Create: `lib/delivery/verification-store.ts`
- Create: `__tests__/site-edit/delivery-verification-sql.test.ts`

**Interfaces:**
- Consumes `DeliveryScope`, `versionLocks`, `versionDTO`, `retryWrite`, `HandoffState`/`handoffState`, `LIVE_CHECK_NOTES`, `EditSpecKind`, `EditSpecDomainPin`, `liveCheckVerifies`.
- Produces:

  ```ts
  export type VerificationFacts = {
    version: VersionDetail
    latestVersionId: string
    activeAttestation: { provenance: 'self_reported' | 'verified_live'; deliveredAt: string; recordedAt: string } | null
    exportedAt: string | null
    handoff: { state: HandoffState; receipt: { status: 'completed' | 'rejected'; completedAt: string } | null }
    latestCheck: { outcome: VerificationOutcome; checkedAt: string; structuredData: 'pass' | 'warn' | 'fail' | null } | null
  }
  export type VerificationRead = { kind: 'ok'; value: VerificationFacts } | { kind: 'denied' | 'not_found' }
  export type VerificationWrite =
    | { kind: 'denied' | 'not_found' | 'ineligible' | 'too_soon' | 'domain_unverified' }
    | { kind: 'recorded'; outcome: VerificationOutcome; verified: boolean; createdDelivery: boolean }
  export async function readDeliveryVerification(scope: DeliveryScope, now?: Date): Promise<VerificationRead>
  export async function recordDeliveryVerification(
    scope: DeliveryScope,
    contentHash: string,
    check: { outcome: VerificationOutcome; httpStatus: number | null; pageSha256: string | null; checkedAt: Date; structuredData: { status: 'pass' | 'warn' | 'fail'; message: string } | null; targetUrl: string; kind: EditSpecKind; pin: EditSpecDomainPin },
  ): Promise<VerificationWrite>
  ```

- [ ] **Step 1: Write failing PGlite tests.**

  Apply real migrations `043`, `045`, `089`, `090`, `091`, `092`, `094`, `095`, `096`, `125` to a minimal schema covering accounts, profiles, clients, domain verification, evidence work items, versions with `content`/`decision`, decisions, delivery events, job/job events/receipts, exports and live checks. Test:

  - `readDeliveryVerification` returns owned facts; denied for an inactive member and `not_found` for another account/client.
  - It exposes active self-reported/verified attestation, export time, open/completed/rejected handoff and the newest check across job and direct rows, scoped to account/client/item/version/hash.
  - From an export-only or open-handoff route with no active delivery, a matching add/meta/llms `found` or revert `missing` inserts one live-check row with a null `job_id` and one `verified_live` event whose `site_edit_live_check_id` equals the check id; `createdDelivery` is true and `site_edit_job_id` is null.
  - With an active self-reported (or verified) delivery, a matching check inserts the check but no second active event; `createdDelivery` is false and the existing event is unchanged.
  - `missing` for an add/meta/llms, `found` for a revert and every `fetch_failed` insert the check but no delivery event and return `verified: false`.
  - Wrong hash, non-latest/superseded/unapproved, no edit spec, no route, a withdrawn-only delivery with no export/open handoff, inactive member and foreign scope return denied/not_found/ineligible with zero check and event rows. Domain pin mismatch/changed domain returns `domain_unverified` with no rows. A check within 60 seconds of the newest check for the version returns `too_soon` without a row.
  - Two overlapping check attempts with the same/within-60-second check time produce at most one new check and one `recorded`/`too_soon` pair; a check racing an active manual attestation never creates a second active delivery event.
  - An update/delete attempt on either ledger is denied for `aeo_app`, and wrong-account scope cannot read or write.

- [ ] **Step 2: Run RED.**

  ```powershell
  npm run test:unit -- __tests__/site-edit/delivery-verification-sql.test.ts
  ```

  Expected: FAIL because the store module is missing.

- [ ] **Step 3: Implement the store.**

  `readDeliveryVerification` must use one account/client/item/version-scoped statement, return only public fields/ISO UTC timestamps, use `versionDTO` for the version, compute handoff state from scoped job events/receipt and choose the newest check by `checked_at desc, recorded_at desc, id desc`. A failed DB read throws for the service to map to 503.

  `recordDeliveryVerification` must acquire `versionLocks` and run all writes in one transaction. After the fetch it must re-establish active membership, ownership, latest approved version/hash, matching frozen edit kind/target URL, route evidence, matching domain pin (`clients.domain`, verified `client_domain_verifications.domain`/`verified_at`) and the 60-second cooldown across all checks for the version. Insert the check row first with all identity fields and `attestation_id null`. If and only if `liveCheckVerifies(kind, outcome)` is true and no active delivery exists, insert one `verified_live` delivery event with `site_edit_job_id null`, `site_edit_live_check_id = checkId`, destination `targetUrl`, `delivered_at = checkedAt`, shared note, approved decision id and a fresh request id. Return the exact discriminated results; never catch away denial or synthesize success. Check insert failures must not leave a delivery event.

- [ ] **Step 4: Run GREEN and existing live-check SQL checks.**

  ```powershell
  npm run test:unit -- __tests__/site-edit/delivery-verification-sql.test.ts __tests__/site-edit/live-check-sql.test.ts __tests__/site-edit/handoff-sql.test.ts __tests__/site-edit/receipt-sql.test.ts
  ```

  Expected: PASS.

- [ ] **Step 5: Commit.**

  ```powershell
  git add -- lib/delivery/verification-store.ts __tests__/site-edit/delivery-verification-sql.test.ts
  git commit -m "feat(delivery): persist live verification from every route"
  ```

## Task 4 · Expose the authenticated verification endpoint

**Files:**
- Create: `lib/delivery/verification-service.ts`
- Create: `app/api/clients/[clientId]/work-items/[workItemId]/versions/[versionId]/delivery/verification/route.ts`
- Create: `__tests__/api/delivery-verification.test.ts`

**Interfaces:**
- Consumes `getProfile`, `readDeliveryVerification`, `recordDeliveryVerification`, `checkEditSpecDomainPinned`, `fetchLivePage`, `buildDeliveryVerification`, `isFeatureEnabled('delivery_verification')`, `deliveryId`.
- Produces `getAuthenticatedDeliveryVerification(clientId, itemId, versionId)` and `verifyAuthenticatedDelivery(clientId, itemId, versionId, request)`, plus GET/POST exports in the route. Responses use:

  ```ts
  type ErrorCode =
    | 'DELIVERY_VERIFICATION_UNAUTHENTICATED' | 'DELIVERY_VERIFICATION_INVALID_INPUT'
    | 'DELIVERY_VERIFICATION_NOT_FOUND' | 'DELIVERY_VERIFICATION_DENIED'
    | 'DELIVERY_VERIFICATION_NOT_OPEN' | 'DELIVERY_VERIFICATION_DOMAIN_UNVERIFIED'
    | 'DELIVERY_VERIFICATION_TOO_SOON' | 'DELIVERY_VERIFICATION_CONFLICT'
    | 'DELIVERY_VERIFICATION_UNAVAILABLE'
  ```

- [ ] **Step 1: Write failing service/route tests.**

  Mock auth/store/domain/live fetch with the existing handoff-service test pattern. Assert:

  - Flag off returns 404 `DELIVERY_VERIFICATION_NOT_FOUND` before auth, store, domain or fetch.
  - Anonymous 401, malformed ids/JSON/keys/hash 400, foreign/missing 404, inactive/denied 403 and dependency failure 503; errors never include a target URL, page HTML, brand name or edit payload in logs.
  - GET performs no page fetch and no write, returns `{ verification }`, 200 and `Cache-Control: no-store`.
  - POST rejects wrong/missing/extra content hash before fetch; a mismatched hash returns 409. `not_approved`, `superseded`, `no_edit_spec`, `no_delivery` map to 409, `domain_unverified` to 409, and `too_soon` to 429, all before `fetchLivePage`.
  - Eligible POST checks the pinned domain, calls `fetchLivePage(frozenSpec.targetUrl, frozenSpec)` exactly once, passes the exact hash/kind/target/pin to `recordDeliveryVerification`, and returns 201 with `{ verification, check: { outcome, verified, createdDelivery } }`. A miss/failed fetch returns the recorded outcome without claiming verified. Store failures return 503.

- [ ] **Step 2: Run RED.**

  ```powershell
  npm run test:unit -- __tests__/api/delivery-verification.test.ts
  ```

  Expected: FAIL because the service/route are missing.

- [ ] **Step 3: Implement the service and thin route.**

  The service authenticates, normalizes ids, checks the flag, reads facts, builds the view with a current domain check, and maps only safe errors. After an eligible fetch it re-reads/returns the new view. `POST` uses `readLimitedJson(request, 1024)` and accepts exactly the one 64-char lowercase hex `contentHash` key. `fetchLivePage` is only called when `canCheck` is true; `GET` never calls it. Use fixed error labels in logs and `Cache-Control: no-store` on every response.

- [ ] **Step 4: Run GREEN and neighboring API/security tests.**

  ```powershell
  npm run test:unit -- __tests__/api/delivery-verification.test.ts __tests__/api/delivery.test.ts __tests__/site-edit/live-check.test.ts __tests__/security/tenancy-inventory.test.ts
  ```

  Expected: PASS.

- [ ] **Step 5: Commit.**

  ```powershell
  git add -- lib/delivery/verification-service.ts app/api/clients/[clientId]/work-items/[workItemId]/versions/[versionId]/delivery/verification/route.ts __tests__/api/delivery-verification.test.ts
  git commit -m "feat(delivery): expose guarded live verification API"
  ```

## Task 5 · Add the shared verification panel and workspace integration

**Files:**
- Create: `components/delivery/DeliveryVerification.tsx`
- Create: `__tests__/components/delivery-verification.test.tsx`
- Modify: `components/change-sets/VersionWorkspace.tsx`
- Modify: `components/site-edit/HandoffPanel.tsx`
- Modify: `app/[lang]/dashboard/[clientId]/work-items/[workItemId]/versions/page.tsx`
- Modify: `messages/en.json`
- Modify: `messages/zh-HK.json`
- Modify: `__tests__/components/handoff-render.test.tsx`
- Modify: `__tests__/components/delivery-render.test.tsx`

**Interfaces:**
- Consumes `DeliveryVerificationView`, `DeliveryVerificationResult` decoders, `handoffTimestamp`, `useTranslations('deliveryVerification')` and the server flag.
- Produces:

  ```ts
  export function DeliveryVerification(props: {
    clientId: string; version: VersionDetail; refreshKey?: number; onRecordedChange?: () => void
  }): ReactNode
  export function DeliveryVerificationPanelView(props: {
    view: DeliveryVerificationView | null; loading: boolean; busy: boolean; error: string | null
    onCheck: () => void; onRefresh: () => void
  }): ReactNode
  ```

  `VersionWorkspaceProps` adds optional `deliveryVerificationEnabled?: boolean` (default false). `HandoffPanelProps` adds optional `suppressLiveCheck?: boolean` (default false).

- [ ] **Step 1: Write failing render/copy tests.**

  In `delivery-verification.test.tsx` render `DeliveryVerificationPanelView` in both locales for loading, error, no route, ready, too_soon, domain-unverified, no_edit_spec, not_approved, confirmed, not_matched, fetch_failed and superseded. Assert exact copy keys from the spec, one ordered progress list, limitation text, enabled/disabled check state, role/status and role/alert semantics, `min-h-11`, focus classes and no raw message keys. In `HandoffPanel` tests assert omitted/false `suppressLiveCheck` output is identical and true hides its live-check controls while keeping send/receipt/refresh. In `delivery-render.test.tsx` assert `VersionWorkspace` omits the panel by default and renders it once for an approved edit-spec version when enabled; the versions page passes `isFeatureEnabled('delivery_verification')`.

- [ ] **Step 2: Run RED.**

  ```powershell
  npm run test:unit -- __tests__/components/delivery-verification.test.tsx __tests__/components/handoff-render.test.tsx __tests__/components/delivery-render.test.tsx __tests__/lib/message-catalogue-parity.test.ts
  ```

  Expected: FAIL because the component/props/copy are missing.

- [ ] **Step 3: Implement the component and integration.**

  Load `GET /api/clients/{clientId}/work-items/{workItemId}/versions/{versionId}/delivery/verification`; `POST` only `{ contentHash }` to the same path. Decode with the expected version id/hash. Abort and ignore stale scope responses; never render another scope's state; keep at most one in-flight check; no automatic POST. After an accepted check call `onRecordedChange` so the parent refreshes delivery and outcome reads. Refresh via an explicit button and one timer read after `nextCheckAt` when blocked by cooldown; cancel on unmount. Render `DeliveryVerificationPanelView` with the exact bilingual keys from the spec. The check action is enabled only when `view.canCheck && !busy && !loading`. Show `too_soon` with the formatted next-check timestamp, and map `checkState` time placeholders with `handoffTimestamp`.

  In `VersionWorkspace`, render `<DeliveryVerification>` when `deliveryVerificationEnabled && selected?.editSpec && selected.decision?.decision === 'approved'`, before `OutcomeWorkspace`; pass `suppressLiveCheck={deliveryVerificationEnabled}` to `HandoffPanel`. Add a `verificationRefresh` counter incremented by manual delivery and handoff changes and a callback for checks that refreshes delivery/outcome reads. The versions page reads the server flag and passes it as a prop; no browser flag read.

- [ ] **Step 4: Run GREEN, typecheck and Lint.**

  ```powershell
  npm run test:unit -- __tests__/components/delivery-verification.test.tsx __tests__/components/handoff-render.test.tsx __tests__/components/delivery-render.test.tsx __tests__/lib/message-catalogue-parity.test.ts
  npm run typecheck
  npm run lint
  ```

  Expected: PASS with no diagnostics.

- [ ] **Step 5: Commit.**

  ```powershell
  git add -- components/delivery/DeliveryVerification.tsx __tests__/components/delivery-verification.test.tsx components/change-sets/VersionWorkspace.tsx components/site-edit/HandoffPanel.tsx app/[lang]/dashboard/[clientId]/work-items/[workItemId]/versions/page.tsx messages/en.json messages/zh-HK.json __tests__/components/handoff-render.test.tsx __tests__/components/delivery-render.test.tsx
  git commit -m "feat(delivery): show live confirmation for every delivery route"
  ```

## Task 6 · Carry live-confirmation state into Tasks and Today

**Files:**
- Modify: `lib/tasks/status.ts`
- Modify: `lib/tasks/list.ts`
- Modify: `components/tasks/TaskList.tsx`
- Modify: `lib/view-models/today.ts`
- Modify: `components/dashboard/today/BrandToday.tsx`
- Modify: `__tests__/lib/tasks/list.test.ts`
- Modify: `__tests__/components/task-list.test.tsx`
- Modify: `__tests__/lib/today.test.ts`
- Modify: `__tests__/components/today-saved-work-render.test.tsx`

**Interfaces:**
- Consumes `isFeatureEnabled('delivery_verification')`, `taskVerificationState`, `LiveState`, and the existing `TaskRow`/`TodaySavedWork` shapes.
- Produces optional `verification?: TaskVerification` on `TaskRow` and `TodaySavedWork` ready state; `TaskStatus` and `taskStatus()` remain unchanged.

- [ ] **Step 1: Write failing list/projection/render tests.**

  With `vi.stubEnv('FEATURE_DELIVERY_VERIFICATION', '1')` assert the flag-on task query scopes a latest-check lateral by `account_id`, `client_id`, `work_item_id`, `version_id` and `content_hash`, selects the latest check and frozen edit kind, and maps delivered approved edit tasks to `confirmed` (`found` for add/meta/llms or `missing` for remove), `not_matched`, `unavailable` or `unchecked`. Assert no `verification` is emitted for unapproved/non-edit tasks or when the flag is off, and the flag-off SQL/value list is unchanged. Render delivered rows in both locales with `deliveryVerification.taskStatus.*` labels in `TaskList` and Today's saved-work block, while filter counts and status chips remain unchanged. Test that `projectSavedWork` carries the optional field without changing selection or ordering.

- [ ] **Step 2: Run RED.**

  ```powershell
  npm run test:unit -- __tests__/lib/tasks/list.test.ts __tests__/components/task-list.test.tsx __tests__/lib/today.test.ts __tests__/components/today-saved-work-render.test.tsx
  ```

  Expected: FAIL because no verification field/labels exist.

- [ ] **Step 3: Implement the optional task verification projection.**

  Keep `listTasks(accountId, clientId)`'s signature. For flag-off, retain the current query exactly. For flag-on, add the scoped latest-check lateral and `v.content->'editSpec'->>'kind'`; return `verification` only when the latest version is approved and has a supported edit kind. A failed verification read must not promote a delivered task to verified or turn the whole task list into an error; omit/return unavailable as appropriate. Map `taskVerificationState` and preserve `checkedAt`. `TaskList` renders `deliveryVerification.taskStatus.<state>` only on delivered rows with verification. `lib/view-models/today.ts` passes the optional verification to `TodaySavedWork`; `BrandToday` appends the same translated label to delivered saved-work text without changing its link, primary action or row order. These reads are server-only and do not accept an account from the browser.

- [ ] **Step 4: Run GREEN and Today/Task regressions.**

  ```powershell
  npm run test:unit -- __tests__/lib/tasks/list.test.ts __tests__/components/task-list.test.tsx __tests__/lib/today.test.ts __tests__/components/today-saved-work-render.test.tsx __tests__/components/tasks-page.test.tsx __tests__/security/tenancy-inventory.test.ts
  npm run typecheck
  ```

  Expected: PASS; flag-off test snapshots are unchanged.

- [ ] **Step 5: Commit.**

  ```powershell
  git add -- lib/tasks/status.ts lib/tasks/list.ts components/tasks/TaskList.tsx lib/view-models/today.ts components/dashboard/today/BrandToday.tsx __tests__/lib/tasks/list.test.ts __tests__/components/task-list.test.tsx __tests__/lib/today.test.ts __tests__/components/today-saved-work-render.test.tsx
  git commit -m "feat(tasks): surface live confirmation on delivered work"
  ```

## Task 7 · Prove the journey in browsers and record acceptance

**Files:**
- Modify: `__tests__/components/c9e-fixtures.ts`
- Modify: `__tests__/components/delivery-render.test.tsx`
- Create: `tests/e2e/delivery-verification.spec.ts`
- Create: `docs/ux/delivery-verification-acceptance.md`

**Interfaces:**
- Consumes the real `VersionWorkspace`/`DeliveryVerification` components, `C9E_HTML_DIR`/`C9E_CSS_PATH` component artifacts and closed in-memory route interception; no new environment variable or production route.
- Produces a hydrated `smeVerification` fixture variant (`VersionWorkspaceProps` with `deliveryVerificationEnabled: true`) and a browser proof for `en`/`zh-HK`, `320/390/768/1440` px and `light`/`dark`.

- [ ] **Step 1: Add the fixture variant and focused browser checks.**

  Extend `hydratedVariants` with `smeVerification: { ...smeWebsiteProps, deliveryVerificationEnabled: true }`. In `tests/e2e/delivery-verification.spec.ts`, load the existing C9E fixture HTML and JS with a closed route for the new `/delivery/verification` GET/POST plus existing delivery/handoff/outcome reads. For each locale/width/theme, verify:

  - approved version shows the three-step progress and `no_delivery` block copy before any route; the check button is unavailable and no POST occurs;
  - after a fixture route is offered, clicking **Check live page** sends exactly `{ contentHash }` once, shows the busy label and then `checkState.confirmed` with a live status region, calls the delivery/outcome refresh reads and does not create a duplicate check on re-render;
  - reloading with `self_reported` delivery or export route shows the correct delivery state; a `not_matched` or `fetch_failed` response shows its exact copy, never a confirmed label, and keeps the page usable;
  - `too_soon` disables the button, shows the next-check time and does not POST; the check button and refresh control have at least 44px targets and visible keyboard focus; keyboard Tab/Enter works; no horizontal overflow, page errors, unexpected writes or serious/critical axe findings;
  - the existing flag-off `legacyWebsite`/`smeWebsite` fixture renders no verification panel and makes no `/delivery/verification` request.

  Also assert the existing `c9e-delivery.spec.ts` handoff behavior still passes when the flag is off.

- [ ] **Step 2: Run the RED browser fixture command.**

  ```powershell
  npm run build
  node scripts/ci/prepare-component-fixtures.mjs
  $env:C9E_HTML_DIR = '.next/component-fixtures/C9E'
  $env:C9E_CSS_PATH = '.next/component-fixtures/build.css'
  npm run e2e -- --project=chromium --project=mobile --workers=3 --timeout=90000 --reporter=line tests/e2e/delivery-verification.spec.ts
  ```

  Expected: the new fixture/spec fails until the hydration variant and route are wired; no production code change is made to make the fixture pass.

- [ ] **Step 3: Implement the fixture wiring and acceptance record.**

  Add only the `smeVerification` data/HTML generation and the browser assertions. Use the real catalogue copy and shared response decoder; do not hardcode UI text or replace axe. Ensure the fixture files are written with the existing `writeC9cFixture` path and `prepare-component-fixtures.mjs` picks up `delivery-render.test.tsx`. Create `docs/ux/delivery-verification-acceptance.md` recording the candidate revision, migration 125 PGlite results and hosted limits, exact commands/results, the full locale/width/theme/browser/axe matrix, flag-off rollback, concurrency caveat (one write despite at most two racing GETs), and stop conditions: any cross-account read/write, any fetch on GET/blocked/flag-off, any false `verified_live`, duplicate active delivery, rewritten history, false confirmation on fetch failure, missing locale/accessibility, or changed outcome/report data. State that local PGlite/browser proof does not establish production adoption, hosted migration or impact.

- [ ] **Step 4: Run the browser matrix and final verification.**

  ```powershell
  npm run build
  node scripts/ci/prepare-component-fixtures.mjs
  $env:C9E_HTML_DIR = '.next/component-fixtures/C9E'
  $env:C9E_CSS_PATH = '.next/component-fixtures/build.css'
  npm run e2e -- --project=chromium --project=mobile --workers=3 --timeout=90000 --reporter=line tests/e2e/delivery-verification.spec.ts tests/e2e/c9e-delivery.spec.ts
  npm run typecheck
  npm run lint
  npm run audit:text
  $env:CI = '1'
  $env:STUDIO_BROWSER_CHECK = '1'
  npm run test:unit -- --exclude=__tests__/integration/** --maxWorkers=4 --reporter=dot --reporter=json --silent=passed-only
  git diff --check
  ```

  Use the fixture environment already described in the repository for `npm run build` and component fixtures; never point tests at production or a customer branch. Expected: all tests and browser checks pass, TypeScript/lint/text audit/whitespace are clean, and only documented environment-gated skips remain.

- [ ] **Step 5: Commit.**

  ```powershell
  git add -- __tests__/components/c9e-fixtures.ts __tests__/components/delivery-render.test.tsx tests/e2e/delivery-verification.spec.ts docs/ux/delivery-verification-acceptance.md
  git commit -m "test(delivery): prove verification across delivery routes"
  ```

## Release sequence

1. Apply only `125_delivery_verification.sql` on an approved disposable or preview Neon target first. Verify both ledgers remain insert-only for `aeo_app`, no public grants exist, and existing job checks/events still read correctly. Deploy code with `FEATURE_DELIVERY_VERIFICATION` unset/off; confirm manual, export, handoff and existing handoff check flows are unchanged and no verification route/read/fetch is active.
2. Enable `FEATURE_DELIVERY_VERIFICATION=1` on an approved preview or pilot. Exercise manual, export and developer routes in both locales/themes at 320/390/768/1440 px: `no_delivery`, `self_reported`, export-only, handoff, confirmed, not-matched, fetch-failed, cooldown, domain loss and foreign-account denial. Confirm Task/Today labels match the version workspace and existing delivery history/outcomes stay intact.
3. Roll back by setting the flag off and restarting. The verification panel and API disappear (404 from new handlers) with no deletion or rewrite of checks or delivery events. Existing handoff live check, delivery history and outcome windows continue to read the stored ledgers. Do not run a backfill or regenerate snapshots as rollback.
