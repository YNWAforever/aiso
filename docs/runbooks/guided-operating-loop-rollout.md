# Guided Operating Loop release and recovery

All customer pages use one shell. The legacy renderers were removed in PR #374.
Changing a presentation flag or allow-list cannot restore them. Leave capability
flags, billing, account permissions, database records and Worker schedules alone.
Scheduled Pulse collection remains paused.

## Deployment rollback

1. For a high-severity regression, unauthorized approval, shared-report exposure or
   extended outage, stop promotion and notify the incident owner. Record UTC time,
   affected route class, locale, current deployment and commit. Restrict incident data.
2. In Vercel, select the `aiso` project under `ynwaforevers-projects`. Match the
   production alias to the failing SHA. Identify the last healthy **production**
   deployment using its [release receipt](release-receipt.md). Check rollback eligibility,
   schema compatibility, active environment requirements and old bookmark support.
   If incompatible, escalate for a forward fix. Avoid reverting data or changing grants.
3. With incident authorization, choose **Instant Rollback** to that exact deployment.
   Time the operation. Confirm `aiso-kappa.vercel.app` serves the intended SHA and is
   READY. A previous build can also use the guided shell.
4. Check both locales on desktop and mobile. Open a saved bookmark, Home, Work,
   Reports and one approved test share. Check app errors and access boundaries.
   Record elapsed time, operator, two deployment IDs and results in the incident log.
   Escalate any exposure separately. A deployment rollback leaves writes in place.
5. Fix on main through a green PR. Confirm the target deployment is eligible for
   promotion, restore the alias intentionally and verify the receipt again.
   Rehearse with two compatible builds on an isolated preview alias. Record preview
   duration separately from any real production recovery.

## Release evidence

For each release run `npm run release:receipt -- --app-sha <merge-sha> --pr <number> --scope ynwaforevers-projects`.
Require the tested merge tree, all checks, production alias, migration ledger and
Worker schedules to match. At Phase 4.4 the baseline is 124 recorded migrations and
three UTC schedules, `0 9 * * *`, `17 16 * * *` and `47 7 * * 1`. A receipt verifies
the deployment. Record user acceptance and observation windows separately.

Run the following on isolated accounts with separate author and approver sessions.
Use `en` and `zh-HK` on desktop and mobile. For every row record build, time, locale,
viewport, expected and observed result, and evidence class (`fixture`,
`hosted-test`, `production-observation` or `unobserved`). Mark unexercised rows
**unobserved**. Store evidence privately.

| Journey | Pass condition |
| --- | --- |
| Scan, result, sign-in and onboarding | Original scan survives recovery and points to the intended brand. |
| Home, Monitor and Assistant | One next move, honest evidence, correct brand after a switch and useful recovery when paused. |
| Actions and Work | Save a draft, request changes, revise, approve with another identity, record delivery and read the outcome without inferring improvement. |
| Reports | Library, wizard, signed view and print agree. Expired or revoked access fails closed. |
| Operator console | Admin-only reads, scoped approver edits and billing controls work. No live charge or customer edit. |
| Compatibility | Old bookmarks land in one hop. Invalid context never crosses brand boundaries. |
| Accessibility | 320–1440 px, 200% text, keyboard/focus return, zero serious or critical axe issues, print and visual checks, Lighthouse and bundle budgets. |

## Journey telemetry

`lib/funnel-schema.ts` owns the closed event vocabulary. `lib/funnel-client.ts` sends
`POST /api/funnel-events` to the redacted `[funnel]` log. Count `guided_home_viewed`,
`guided_next_move_opened`, `guided_work_viewed` by view, `guided_review_started`,
`guided_decision_recorded`, `guided_delivery_viewed` and `guided_outcome_viewed`.
Reports use `guided_report_library_viewed`, `guided_report_wizard_step`,
`guided_report_wizard_completed` and `guided_report_document_viewed`. Assistant uses
`guided_assistant_dock_opened` and `guided_assistant_panel_opened`. Redirect adapters
emit `guided_legacy_redirect` server-side with sealed route names and locale only.

Count per-tab attempts within a bounded window. Use the existing duration buckets.
Views only show navigation. Check stored records separately for completed work.
Client beacons can be dropped or rate-limited. Record retention and sampling limits.
Avoid identity joins or adding URLs, names, prompts, answers, email, report contents
or raw identifiers. Never estimate accounts from browser attempts.

## Observation record

The original [Phase 4 gates](../superpowers/specs/2026-12-20-guided-convergence-phase4.md#7-gono-go-and-soak-gates-before-deletion)
remain **unobserved** where no dated evidence exists. No waiver or historical pass is
implied. The flag-off drill is obsolete. Track a timed deployment drill separately.

| Evidence | Original threshold | At closeout |
| --- | --- | --- |
| Hosted acceptance | All applicable journeys in both locales and form factors | Full write journey unobserved |
| Account observation | At least 14 days and 10 active guided accounts | Unobserved |
| Incidents and errors | No P1/P2, approval or share incidents, error rate within +0.5 percentage points of legacy | Historical comparison unobserved |
| Redirects | Below 1% of dashboard views for 7 consecutive days and no unknown route IDs | Unobserved |
| Timed recovery | Restore a compatible deployment and verify its alias | Unobserved |

For each new window record UTC bounds, affected build, distinct eligible accounts
from approved aggregate data, incident count, error numerator and denominator, and
redirect count divided by dashboard page views for each day. Missing denominators or
legacy baselines stay unknown. A proxy based on logged views is directional only.
Keep the post-convergence window distinct from the original allow-listed pilot.

## Phase 5 hosted acceptance

The initial Phase 5 baseline and its dated observations live in
[`docs/ux/phase5-baseline.md`](../ux/phase5-baseline.md). The rows below are the
hosted write-side checks that baseline cannot supply. They remain **unobserved**
until the prerequisites are met and the evidence is recorded.

### Prerequisites

- Isolated test owner account(s), never the shared production account containing
  real customer brands. A second distinct test identity is invited through the
  supported flow and granted approver access only for that test workspace.
- Designated test mailbox access for sign-in and email receipt. Do not read
  unrelated mailbox messages or copy session tokens, magic links or passwords
  into the repository, logs or PR descriptions.
- Stripe is confirmed in **test mode** before checkout. Use test cards and test
  prices with no live charge; record simulation or an unconfirmed mode as
  `unobserved`, never as completed production billing.
- A controlled scan domain or approved fixture target for scan creation; never a
  real customer property or hostile target.
- Record the locale (`en`, `zh-HK`), desktop/mobile viewport, build SHA and UTC
  time for every attempt. A fixture or read-only production check never upgrades
  a hosted write row.
- Scheduled Pulse collection remains paused unless separately authorized. Record
  the paused state as an operating condition, not a product failure.
- The Home/Monitor pause notice reads the non-secret server setting
  `PULSE_COLLECTION_PAUSED=1`. Set it only when the deployed Worker schedule
  actually excludes Pulse; leave it unset or `0` otherwise. From Phase 8.0
  (23 December 2026) `1` is also the hard runtime stop for every Pulse
  collection/classification path, not only display text; it still never edits
  a schedule or starts collection. See
  [bounded monitoring pilot](pulse-monitoring-pilot.md).

### Hosted rows

| Journey | Pass condition | Status at 21 December 2026 |
| --- | --- | --- |
| Scan creation | Controlled domain produces an owned scan result on the deployed build and the scan ID is retained. | `unobserved` — no dedicated test-owner session/target recorded |
| Onboarding to Home | Scan → result → claim/sign-in → onboarding completion lands on the owned brand Home with the selected scan preserved and one concrete next move. | `unobserved` — fresh test-owner sign-in/mail access required |
| Independent approval | Test author submits; distinct granted test approver requests changes or approves; submitter cannot decide own version; reasons survive refresh/conflict. | `unobserved` — two test identities required |
| Delivery and outcome | Approved version records manual delivery, shows verification state honestly and renders stored outcome windows without claiming improvement. | `unobserved` — approval journey prerequisite |
| Email delivery | Designated test inbox receives the intended flow email (sign-in, notification or report) and sender/link target matches the released origin. | `unobserved` — designated test mailbox not connected |
| Payment test mode | Test-mode checkout and webhook produce the expected entitlement without a live charge; a simulation is labelled simulated. | `unobserved` — production Stripe mode unconfirmed, no test checkout |

Update this register and `docs/ux/phase5-baseline.md` with the dated evidence class
after each hosted check. A missing prerequisite stays a named blocker; it is not
worked around by reading unrelated mail, borrowing a real customer account or
submitting a live transaction.

## Phase 5 closeout — 22 December 2026

Phase 5 (First value to measured outcome) closes after the Phase 5.3 release
`bbdd1b9b` (PR #381). Evidence and decisions:

- Spec and plan: [Phase 5 specification](../superpowers/specs/2026-12-21-phase5-first-value-to-measured-outcome.md)
  and [phased plan](../superpowers/plans/2026-12-21-phase5-first-value-to-measured-outcome.md).
- Baseline and post-change window: [Phase 5 evidence baseline](../ux/phase5-baseline.md).
  Original baseline 21 December 2026 (build `e5137ef3`); dated post-change window
  22 December 2026 `03:19:13Z` (build `bbdd1b9b`, about 14 hours after the baseline
  cutoff — every cohort row is labelled incomparable for effect claims).
- Releases: #377 (spec and plan), #378 (baseline and hosted register), #379 (5.1
  first value in one sitting), #380 (5.2 Work timeline), #381 (5.3 monthly close
  queue and report view). Each merged with all required checks green and a
  recorded production receipt; production at closeout runs `bbdd1b9b` with 124
  migrations and the unchanged Worker schedules `0 9 * * *`, `17 16 * * *`,
  `47 7 * * 1`.
- Dead-end audit: 32 state rows (Home 15, Monitor 2, Work 8, monthly close 7)
  walked in fixtures in `en` and `zh-HK`: **0 unexplained dead ends**, one
  explicit safe terminal (`dismissed` Work state excluded from the active queue).
  Test: `__tests__/lib/phase5-dead-end-audit.test.tsx`. Fixture audit only — the
  hosted state walk is `unobserved`.
- Usability tasks: the three tasks were walked in synthetic fixtures (completion
  and friction recorded in the baseline); hosted test-account sessions are
  `unobserved` (no isolated test owner, second approver identity, designated test
  mailbox or confirmed Stripe test mode).
- Post-change measures: no durable count moved in the 14-hour window. Targets
  with denominators and windows are recorded in the baseline; none is claimed met
  from this window. No improvement or regression claim is made.

Decisions:

- No further code change was opened in 5.4: the deterministic audit found no dead
  end and the observation window is too short for an evidence-backed fix. Do not
  add a new event, module, destination, migration or schedule change.
- Pulse scheduled collection stays paused. `PULSE_COLLECTION_PAUSED` remains a
  display setting only and is set only when the deployed Worker actually excludes
  Pulse.
- Hosted acceptance rows remain `unobserved` with their named blockers in the
  baseline; do not work around them with real customer accounts, unrelated
  mailboxes or live payments.

Next scope recommendation: a narrow **hosted acceptance and measurement pass** —
provision the isolated test owner, distinct approver, designated test mailbox
and confirmed Stripe test mode; run the six hosted rows; take a mature
post-release cohort read — before any Phase 6 product change. See the baseline's
“Recommendation for the next phase”.

## Phase 6 — 22 December 2026

The user approved Direction 1: write the Phase 6 spec and phased plan, then
proceed with 6.0 (hosted acceptance kit) and 6.1 (sealed daily funnel
aggregates). The monitoring pilot (6.2) is **not authorised**, and Pulse
scheduled collection remains paused throughout.

- Spec and plan: [Phase 6 specification](../superpowers/specs/2026-12-22-phase6-prove-and-operate-the-loop.md)
  and [phased plan](../superpowers/plans/2026-12-22-phase6-prove-and-operate-the-loop.md).
- 6.0 hosted acceptance kit: [hosted acceptance runbook](hosted-acceptance.md),
  [six-row register](../ux/phase6-hosted-acceptance.md) and its machine-readable
  twin `docs/ux/phase6-hosted-acceptance.json`. At the `2026-12-22T10:02:00Z`
  cutoff, **0 of 6 rows observed**; all rows `blocked` with named prerequisites
  (isolated test owner, distinct approver, designated mailbox, confirmed Stripe
  test mode, controlled scan target). The kit's `status` output separates
  observed rows from full locale × viewport coverage (4 cells per row).
- 6.1 sealed funnel aggregates: migration `127_funnel_daily_aggregates.sql`
  creates the tenant-less daily aggregate table (no identifiers; RLS enabled
  with no policies; `aeo_app` select/insert/update only). `/api/funnel-events`
  upserts accepted beacons best-effort after validation and rate limiting; a
  limiter failure keeps the runtime log line but skips the aggregate write.
  Server-emitted `guided_legacy_redirect` log lines are not aggregated in 6.1.
  The read-only operator view is
  `node scripts/observability/friction-report.mjs --from YYYY-MM-DD --to YYYY-MM-DD [--json]`.
  First dated read and limits: [Phase 6 step-friction baseline](../ux/phase6-friction-baseline.md).
  Migration 127 was applied under explicit approval on 22 December 2026 and
  recorded (125 shipped migrations; table/constraints/RLS/grants verified
  read-only). PR #384 merged at `d4273af7`; release receipt VERIFIED with
  deployment `dpl_CAtHPCi9PGCec89Cw55C7kyTXJPu` READY on
  `aiso-kappa.vercel.app`, all 13 checks green, schema gate recording all 125
  shipped migrations, and Worker schedules unchanged. The first dated read at
  `2026-12-22T12:33:10.472Z` returned 0 rows for the UTC day `2026-12-22`
  (newly created table; read with the read-only app role; aggregate-only).
- Hosted acceptance rows stay `blocked`/`unobserved` with their named
  prerequisites; fixtures and read-only checks never upgrade them. No live
  charge, no real-customer write, no unrelated mailbox access.
- Pulse scheduled collection stays paused. No Worker schedule or configuration
  change is part of 6.0 or 6.1. 6.2 needs a separate decision plus a budget cap,
  bounded cohort, coverage/failure metrics and a verified stop path.
- 6.3 reviewed competitor identity: PR #386 merged at `020ee709`; release
  receipt VERIFIED (deployment `dpl_Egsyoxjg7nnYTERhogDmc3vSJgSx` READY on
  `aiso-kappa.vercel.app`, 13 checks, all 125 shipped migrations recorded,
  Worker schedules unchanged). A reviewed merge folds a duplicate source
  competitor's name/aliases/domains into a canonical target within the existing
  5-alias/5-domain caps, archives the source and mirrors one live name; PGlite
  and Chromium/mobile browser tests prove both spellings count once per answer
  and raw answer arrays/saved summaries are untouched. Production competitor
  rows were not rewritten.
- 6.4 closeout: [Phase 6 closeout](../ux/phase6-closeout.md) records the
  `2026-12-22T15:14:02Z` read-only production snapshot, the dated Phase 5
  comparison, prioritized findings and recommendation. Pulse remains paused;
  6.2 is not authorised. No destination, module, flag, event or migration was
  added by 6.3/6.4; migration 127 stays the latest applied migration.

## Phase 7 — 22 December 2026

The user approved Direction 1: write the Phase 7 spec and phased plan, then
proceed with **7.0 — hosted readiness and measurement proof**. **Pulse stays
paused**; 6.2 monitoring remains not authorised. 7.1 hosted journeys do not
begin until all five prerequisites are `met` and
`node scripts/acceptance/hosted-kit.mjs preflight` reports `READY`.

- Spec and plan: [Phase 7 specification](../superpowers/specs/2026-12-22-phase7-hosted-readiness.md)
  and [phased plan](../superpowers/plans/2026-12-22-phase7-hosted-readiness.md).
- Measurement proof: `__tests__/integration/funnel-aggregates.test.ts` runs in
  the CI integration job against a disposable Neon branch with every migration
  (including 127) as `aeo_app`, proving the real route → rate limit → redaction
  → aggregate table → read helper/CLI path and that rejected events write
  nothing.
- Readiness gate: `node scripts/acceptance/hosted-kit.mjs preflight` returns
  `NOT READY` (exit 2) while any prerequisite is missing, refuses observed rows
  recorded against unmet prerequisites, and is `READY` only when all five are
  `met`; the committed register remains **0/6 observed, all blocked**.
- Provisioning checklist: [hosted acceptance runbook](hosted-acceptance.md) now
  covers isolated test owner, distinct never-signed-in approver, designated
  mailbox, confirmed Stripe test mode and controlled scan target, with the
  private-evidence rule for updating prerequisite state.
- No new destination, module, flag, event vocabulary or migration; migration
  127 stays the latest applied migration. No hosted row is upgraded by fixture,
  disposable-branch or read-only evidence.

## Phase 9 — 23 December 2026

The user approved Direction 1 with the **hosted evidence pass deferred** and
the **pilot kept paused**. Phase 9.0–9.2 delivers read-only operator tooling,
closed guardrails and an automatic evidence-window/closeout runner; no hosted
test attempt, pilot configuration, provider spend, schedule change or
migration is part of it.

- Spec and plan: [Phase 9 specification](../superpowers/specs/2026-12-23-phase9-operator-tooling-closeout.md)
  and [phased plan](../superpowers/plans/2026-12-23-phase9-operator-tooling-closeout.md).
- Operator runbook: [operator console and automatic closeout](phase9-operator-closeout.md).
- `npm run phase9:status` / `phase9:closeout` read the committed hosted
  register and optional read-only facts, then emit a secret-free snapshot with
  one closed outcome: `paused`, `pending`, `hold`, `stop` or `widen`. With no
  pilot window configured the outcome is `paused` (`pilot_not_configured`) and
  no database is contacted.
- Decision guardrails are fail-closed: missing facts or evidence can only
  produce `hold` (or `paused`/`pending`), never `widen`; any guard/budget or
  hosted failure produces `stop`. The decision cannot activate or widen the
  pilot.
- `.github/workflows/phase9-closeout.yml` runs the closeout daily (read-only,
  `contents: read`) and on demand, writing `phase9-closeout` artifact and job
  summary. Repository variables for the pilot window and a read-only DB secret
  are optional and remain unset while the pilot is paused; the scheduled run
  reports `paused` until then.
- The hosted register remains `0/6`; Pulse remains paused with unchanged
  Worker schedules and migration 127 as the latest recorded migration.

## Phase 8 — 23 December 2026

The user approved Direction 1: **two internal test brands, 8 questions, Gemini
Flash only and a $25 total budget over four weeks**. **8.0 is the guard and
readiness PR only**; Pulse stays paused, no collection starts, no Worker
schedule or configuration changes and no migration is added.

- Spec and plan: [Phase 8 specification](../superpowers/specs/2026-12-23-phase8-monitoring-pilot.md)
  and [phased plan](../superpowers/plans/2026-12-23-phase8-monitoring-pilot.md).
- Operation: [bounded monitoring pilot runbook](pulse-monitoring-pilot.md).
- `pulseExecutionGate` in `lib/pulse/pilot/gate.ts` defaults to the existing
  behavior only when no pilot variable and no pause is configured. Partial or
  invalid pilot configuration, missing ledger flag, missing/shared dedicated
  key, `PULSE_PILOT_START_AT` outside its fixed 28-day window, or
  `PULSE_COLLECTION_PAUSED=1` all fail closed.
- The existing attempt tables are the durable budget ledger: admission takes a
  transaction-scoped advisory lock, computes the shared $25 commitment across
  both brands and both call kinds, and inserts attempt rows before egress with
  positive reported cost or the $0.30 collection / $0.05 classification
  ceiling per row. No migration 128 exists.
- `npm run pulse:pilot:preflight` is read-only; production 8.0 has no pilot
  configuration, so it reports `NOT READY` (`pilot_not_configured`) with exit
  2. 8.1 requires explicit brand UUIDs, start timestamp and dedicated provider
  key before activation.

## Phase 10 — 23 December 2026

Direction 1 remains blocked on hosted/pilot prerequisites. The product owner
approved **Direction 2 — Habit and lifecycle automation** and instructed Phase
**10.0 contract and inventory only**, keeping **Pulse paused and production
email disabled**.

- Spec and plan: [Phase 10 specification](../superpowers/specs/2026-12-23-phase10-habit-lifecycle.md)
  and [phased plan](../superpowers/plans/2026-12-23-phase10-habit-lifecycle.md).
- Inventory: [lifecycle inventory](../ux/phase10-lifecycle-inventory.md) and
  [Phase 10 runbook](phase10-lifecycle.md).
- `lib/lifecycle/contract.ts` defines four future touchpoints, closed Work /
  monthly-close / Home due-state mappings, default-off preferences, HKT quiet
  hours, fail-closed suppression, cadence scopes/occurrence keys and
  one-internal-action validation.
  `lib/lifecycle/copy.ts` provides matching `en`/`zh-HK` templates and
  `lib/lifecycle/inventory.ts` catalogues existing senders, preferences,
  dedupe and locale gaps.
- `npm run lifecycle:inventory` is read-only and reports
  `senderImplemented: false`; no sender, email send, notification write,
  schedule, preference table or migration is added. `FEATURE_LIFECYCLE_EMAIL`
  defaults off in `.env.example` and is not consumed by any sender.
- `PULSE_COLLECTION_PAUSED=1`, hosted register `0/6` and Worker schedules are
  unchanged. 10.1–10.4 remain future work requiring separate approval.

## Phase 11 — 23 December 2026

The product owner approved **Direction 1 — In-app habit loop, email-ready**
and instructed Phase **11.0 selection and dry run only**, keeping Pulse paused
and production email disabled.

- Spec and plan: [Phase 11 specification](../superpowers/specs/2026-12-23-phase11-in-app-habit-loop.md)
  and [phased plan](../superpowers/plans/2026-12-23-phase11-in-app-habit-loop.md).
- Runbook: [in-app habit loop runbook](phase11-in-app-digest.md).
- `lib/lifecycle/in-app.ts` defines a separate default-off in-app flag and
  fail-closed recipient/preference eligibility. `lib/lifecycle/weekly-selection.ts`
  picks one account-level weekly next move from existing Home actions using
  portfolio order and the Phase 10 weekly cadence scope; alternative brands
  cannot bypass one weekly digest per recipient.
- `npm run lifecycle:weekly-dry-run -- --input <snapshot.json>` is a read-only
  dry run over an explicit local snapshot. It reports
  `writesEnabled:false`, `inAppDeliveryImplemented:false` and
  `emailSenderImplemented:false`; it contacts no database or network.
- No migration, preference table, reminder ledger, UI, notification write,
  schedule or email sender is added. `FEATURE_LIFECYCLE_INAPP` and
  `FEATURE_LIFECYCLE_EMAIL` remain default off. 11.1–11.4 require separate
  approval.
- `PULSE_COLLECTION_PAUSED=1`, hosted register `0/6` and Worker schedules are
  unchanged.

## Phase 11.1 — 23 December 2026

The product owner approved Direction 1 and the additive migration for durable
habit state. 11.1 implements preferences, the reminder ledger, atomic weekly
reservation and a flag-gated Settings preference panel only.

- Spec and plan: [Phase 11.1 specification](../superpowers/specs/2026-12-23-phase11.1-durable-habit-state.md)
  and [phased plan](../superpowers/plans/2026-12-23-phase11.1-durable-habit-state.md).
- Runbook: [Phase 11.1 habit state](phase11.1-habit-state.md).
- Migration 128 adds two empty tables, constraints, indexes, one reservation
  function and explicit least-privilege grants. No backfill or default rows.
- `FEATURE_LIFECYCLE_INAPP` remains off by default; with it off the preference
  API returns 404 and Settings renders no reminder panel. No notification,
  digest, schedule or sender is added. Lifecycle email remains disabled.
- Pulse remains paused; hosted register stays `0/6`; Worker schedules stay
  unchanged.

## Phase 12.0 — 24 December 2026

The product owner approved **Direction 1 — lifecycle proof and go/no-go** and
instructed Phase **12.0 measurement and receipt only**.

- Spec and plan: [Phase 12 specification](../superpowers/specs/2026-12-24-phase12-lifecycle-proof.md)
  and [phased plan](../superpowers/plans/2026-12-24-phase12-lifecycle-proof.md).
- Runbook: [Phase 12 lifecycle proof](phase12-lifecycle-proof.md).
- `lib/lifecycle/proof.ts` defines the fixed `2026-12-24.v1` thresholds and
  fail-closed per-touchpoint `hold / widen / retire` decision.
  `lib/lifecycle/proof-db.ts` is a SELECT-only aggregate loader over the
  existing reminder ledger, preferences and profiles.
- `npm run lifecycle:receipt -- --since <time> --until <time>` is read-only:
  no migration, no reminder write, no activation, no sender or schedule.
- `FEATURE_LIFECYCLE_INAPP` and `FEATURE_LIFECYCLE_EMAIL` remain default off,
  `PULSE_COLLECTION_PAUSED=1`, hosted register `0/6` and Worker schedules are
  unchanged. 12.1–12.3 remain future work requiring separate approval.
