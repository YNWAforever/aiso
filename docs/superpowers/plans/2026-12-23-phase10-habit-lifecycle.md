# Phase 10.0 implementation plan — lifecycle contract and inventory

Spec: [Phase 10 specification](../specs/2026-12-23-phase10-habit-lifecycle.md)
· Baseline: `main` at `b35047b7` (PR #390, Phase 9.2)

> **Execution status (23 December 2026).** Direction 1 remains blocked, so the
> product owner approved Direction 2: write the Phase 10 spec and phased plan,
> then implement **10.0 only** while keeping **Pulse paused and production
> email disabled**. 10.1–10.4 are future phases requiring separate approval.

## Constraints

- No production lifecycle email, sender, schedule, in-app notification write, migration
  or preference UI in 10.0. `FEATURE_LIFECYCLE_EMAIL` defaults off and is not
  consumed by any sender. This concerns lifecycle email: existing transactional,
  alert, trial and enterprise senders keep their current behavior.
- No Pulse change; no hosted-test attempts; committed hosted register remains
  `0/6`.
- No changes to existing invitation, alert, trial or enterprise email senders.
- No DB reads/writes or external network from the lifecycle contract/inventory
  CLI.
- Each PR: draft → all checks green → merge → production release receipt
  VERIFIED.

## Sequence

| Step | Scope | Exit evidence |
| --- | --- | --- |
| 10.0 | This spec + plan; lifecycle inventory doc; contract/copy/inventory modules; read-only `lifecycle:inventory` CLI; exhaustive tests | default-off/no-sender CLI snapshot; unit/CLI tests green; full gates; receipt VERIFIED |
| 10.1 | Weekly next-move digest with preference storage/UI, ledger, sender | separate migration/email approval; dry-run + opted-in test delivery |
| 10.2 | Monthly close reminders / report-ready notice | preference/ledger + approved sender; state mapping tests |
| 10.3 | Approval and delivery nudges | version caps + owner/approver recipients validated |
| 10.4 | Lifecycle measurement window and automatic closeout | dated metrics receipt; no auto-expansion |

## 10.0 — Contract and inventory

**Files:**
- Add: `docs/superpowers/specs/2026-12-23-phase10-habit-lifecycle.md`
- Add: `docs/superpowers/plans/2026-12-23-phase10-habit-lifecycle.md`
- Add: `docs/ux/phase10-lifecycle-inventory.md`
- Add: `docs/runbooks/phase10-lifecycle.md`
- Add: `lib/lifecycle/contract.ts`
- Add: `lib/lifecycle/copy.ts`
- Add: `lib/lifecycle/inventory.ts`
- Add: `scripts/lifecycle/phase10-inventory.ts`
- Add: `__tests__/lifecycle/contract.test.ts`
- Add: `__tests__/lifecycle/inventory.test.ts`
- Add: `__tests__/scripts/phase10-lifecycle-inventory-cli.test.ts`
- Modify: `package.json` (`lifecycle:inventory`)
- Modify: `.env.example` (document default-off `FEATURE_LIFECYCLE_EMAIL=0`)
- Modify: `docs/runbooks/guided-operating-loop-rollout.md` (Phase 10.0 section)

### Interfaces

- `LIFECYCLE_TOUCHPOINTS = ['weekly_next_move','monthly_close','approval_nudge','delivery_nudge']`.
- `DEFAULT_LIFECYCLE_PREFERENCES` all false, `locale: null`.
- `lifecycleEmailMasterEnabled(env)` true only when `FEATURE_LIFECYCLE_EMAIL === '1'`.
- `lifecycleEmailDecision({touchpoint, preferences, env, now, suppressed})` returns
  `{allowed, reason}` with closed reasons `allowed`, `master_disabled`,
  `preference_missing`, `email_disabled`, `touchpoint_disabled`,
  `locale_unsupported`, `quiet_hours`, `suppressed`. Only explicit
  `suppressed: false` passes; `true`, `null`, missing or unavailable status
  fails closed.
- `isLifecycleSendWindow(nowMs)` true for 08:00 ≤ HKT < 20:00.
- `monthCloseReminderReason(state)`, `workReminderFor(state)`,
  `isWeeklyDigestActionKind(kind)`.
- `lifecycleCadenceScopeKey(input)` deterministic count/interval bucket;
  weekly is per recipient without a brand, monthly/work-version buckets are
  shared across recipients.
- `lifecycleDedupeKey(input, occurrence)` deterministic occurrence key with
  occurrence bounded by the touchpoint cap.
- `isAllowedLifecycleHref(href, locale)` internal dashboard/onboarding only;
  rejects encoded paths/queries, hashes, traversal and sensitive query keys.
- `renderLifecycleCopy(touchpoint, locale, values)` pure bilingual templates;
  validates trimmed display labels, month shape, length and link/control
  rejection.
- `LIFECYCLE_INVENTORY` + `LIFECYCLE_FINDINGS`; CLI `phase10-inventory.ts [--json]`.

### Steps

- [x] **Step 1: Spec, plan and inventory doc.** Write direction, contract,
  guardrails, future phased plan and dated inventory/gaps; state Direction 1
  remains blocked and Pulse/production lifecycle email stay off.
- [x] **Step 2: Pure lifecycle contract.** Implement touchpoints, Work/Monthly
  Close/Home mappings, fail-closed preferences and master flag, HKT quiet
  hours, cadence constants, dedupe key builder and href validation.
- [x] **Step 3: Bilingual copy and inventory catalogue.** Implement matching
  `en`/`zh-HK` templates and inventory covering all existing outbound channels
  plus gap findings.
- [x] **Step 4: Read-only inventory CLI and docs.** Add CLI with no DB/network/
  sender imports, package script `lifecycle:inventory`, runbook, `.env.example`
  default-off note and rollout section.
- [x] **Step 5: Tests.** Cover flag exactness, preferences/suppression/locale,
  quiet-hour millisecond boundaries, mappings, cadence, dedupe and href
  scope/occurrence validation, copy parity/rendering and bounded value
  rejection, inventory completeness/paths, source scan proving no sender/network
  imports, and CLI JSON/text/help output.
- [ ] **Step 6: Verification and release.** Run focused tests, typecheck, lint,
  text audit, full unit suite, production-mode fixture build; commit/push/open
  draft PR; wait checks green; merge; verify production receipt (125
  migrations, unchanged Worker schedules), hosted register `0/6`, Pulse paused.

## Future phases (not authorised in this PR)

- **10.1:** preference storage/UI + ledger + weekly digest dry-run and
  opted-in test-recipient delivery; approval before enabling flag.
- **10.2:** monthly close reminders/report-ready notices; no auto-send clients.
- **10.3:** approval/delivery nudges with version caps and suppression.
- **10.4:** dated lifecycle observation window and automatic operator closeout;
  no automatic expansion.

Deferred from the 10.0 contract and requiring explicit future scope: in-app
weekly digest, separate month-open/month-close pair, review-ready and
post-review follow-up, verification nudges and measured-outcome nudges.

## Verification commands

```powershell
npm run typecheck
npm run lint
npm run audit:text
npm run test:unit -- --maxWorkers=3
npm run build
npm run lifecycle:inventory -- --json
```
