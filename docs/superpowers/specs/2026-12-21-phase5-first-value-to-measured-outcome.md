# AISO Phase 5 — First value to measured outcome

**Design for implementation · 21 December 2026**

Related: [Guided Operating Loop Phase 4](2026-12-20-guided-convergence-phase4.md) ·
[guided route map](../../ux/guided-route-map.md) ·
[release and recovery runbook](../../runbooks/guided-operating-loop-rollout.md) ·
[activation and data trust](2026-12-16-activation-data-trust-design.md) ·
[first-answer and recovery acceptance](../../ux/first-answer-recovery-acceptance.md) ·
[delivery verification acceptance](../../ux/delivery-verification-acceptance.md)

Baseline: `main` at `e5137ef3c806faf1c1d4a6fb830a0debcd4e8657` (PR #376, Phase 4.4b). The guided shell is the only
customer shell. There are five persistent destinations (Home, Monitor, Actions,
Reports, Account), one `Work` record, one `ReportDocument` renderer, a shared
operator console, permanent redirect adapters and no presentation flag. Pulse's
scheduled collection is paused. Phase 5 adds no destination, no module and no
analytics vendor.

## 1. Why this phase exists

Phase 4 fixed the structural UX problem: customers no longer move through three
shells, competing labels or retired renderers. The remaining question is whether
each customer job finishes with trustworthy evidence, and whether we can tell
which part of the journey is failing without guessing.

Four gaps define the work:

1. **First value is not yet a measured outcome.** Fixtures prove deterministic
   handling under synthetic data. They do not prove that an isolated hosted
   account can scan, claim, sign in, finish onboarding, receive an approval, get
   an email or complete a payment test. Those journeys are still unobserved.
2. **A concrete handoff loses the scan.** `lib/onboarding/continuation.ts`
   currently returns `?step=overview&scanId=…`, and the brand root sends any
   `step` value through `legacyStepRedirect`; its `overview` case returns the
   bare brand URL without the scan ID. The chosen scan does not reach Home.
3. **The Work record is deeper than its visible history.** `WorkEventKind`
   already declares `delivered`, `verification` and `outcome_recorded`, but
   `buildWorkTimeline` only reads drafts and versions. Delivery, verification
   and outcome appends are not assembled into one continuous record.
4. **Measurement is split between durable rows and light logs.** Activation
   milestones and first-useful-answer cohorts are derived from stored rows;
   journey steps and redirects are allow-listed `[funnel]` logs. Neither is yet
   recorded as a dated Phase 5 baseline, so improvement claims would be
   guesswork.

Several capabilities already implement the hard parts and must be reused:

- First useful answer is defined in the [activation and data trust design](2026-12-16-activation-data-trust-design.md)
  and read from `pulse_usable_answers` by `lib/telemetry/activation-cohorts.ts`.
- `lib/telemetry/activation.ts` derives `first_scan`, `first_workspace`,
  `first_source`, `first_approved_work`, `first_export` and
  `first_declared_delivery`; `firstResults` is a separate older measure.
- `lib/funnel-schema.ts` is the sealed, redacted journey-event vocabulary.
- `components/operating/*`, `lib/operating-loop/work.ts` and `lib/operating-loop/contracts.ts`
  own the shared Home, evidence, status and Work contracts.
- `lib/delivery/*` and `lib/outcomes/*` own manual attestations, withdrawal,
  verified-live checks and stored outcome windows.
- `components/reports/*`, `lib/monthly-report/*` and `brand-month/queue.ts` own
  the report library, monthly review, publish/revoke and cross-brand month queue.

## 2. Goals and non-goals

**Goals**

- A new scan reaches the correct owned brand Home after onboarding with the
  selected scan preserved; onboarding ends with one concrete move, not a tour.
- Every Work item shows one continuous, authoritative history from suggestion
  through approval, delivery, verification and stored outcome.
- Every evidence state, empty state, partial state, error and paused state has
  honest wording and one useful next action. No screen ends in a dead end.
- The monthly close is visible across brands in Reports, with the next action
  when a report is missing, awaiting review, approved or published.
- Establish a dated baseline from existing derived metrics and light telemetry,
  then compare against it with declared limits. Never invent a denominator,
  backfill a milestone or claim causality from a beacon.
- Keep Pulse's operational pause truthful. Do not infer paused collection from
  absent data or promise a future run without a server-owned signal.
- Prove the written journeys on isolated hosted test accounts before calling
  them observed, and record any blocked step explicitly.

**Non-goals**

- No sixth destination, no renamed modules, no new report renderer, no second
  Work object, no new analytics SDK or warehouse.
- No automatic approval, automatic publishing, live charge or production write
  on a real customer workspace.
- No Pulse collection restart, provider spending, Worker schedule edit or
  migration unless a later approved slice demonstrates a need.
- No claim that a technical change caused revenue, leads or AI visibility.
- No new presentation flag. Existing capability flags stay independent and
  keep their server-side gates.

## 3. The five journeys and done states

| Journey | Path | Done when |
| --- | --- | --- |
| First value | scan → result → claim/sign-in → onboarding → brand Home | The same owned scan is loaded on Home, one primary move is offered, and its evidence label is truthful. |
| Operate | Home → Monitor → Actions → Work | One prioritized recommendation leads to a Work record; the current state, evidence and next action agree everywhere. |
| Close the loop | Work draft → submit → independent decision → delivery → verification → outcome | The history shows every authoritative event in order; only stored evidence earns `Measured`; the next move is clear. |
| Monthly close | Reports library / this-month queue → monthly report → review → publish / share | A cross-brand queue shows what is due and each brand opens directly into the correct report step. |
| Learn and return | derived milestones + funnel logs + usability review | A dated baseline exists; blocked steps are named; post-change evidence is comparable and drives the next fix list. |

## 4. Shared contracts

### 4.1 Canonical handoff

- New URLs use the target route map. The brand root is canonical; an explicit
  scan is `/{lang}/dashboard/{clientId}?scanId={uuid}`. No new URL emits `step`.
- `workspaceAfterSetup(lang, clientId, scanId)` returns the canonical brand root
  and includes only a valid UUID `scanId`. Invalid or absent values are omitted.
- Permanent adapters keep old bookmarks working. `?step=overview&scanId=…` and a
  bare `?step=overview` redirect to the same canonical Home; a valid opaque scan
  ID is preserved. Unknown or malformed values fall back to the safe parent.
- The workspace read scopes the scan by `id`, `client_id` and `account_id`. An
  unowned or missing explicit ID stays an empty scan state with its recovery
  action; it never falls back to another scan or reveals whether an ID exists in
  another tenant. New handoff links carry a server-verified owned ID; the
  redirect adapter drops invalid context before the workspace read.
- `safeReturnTo` keeps the validated canonical scan context through authentication
  and drops ambiguous or cross-route context.

### 4.2 Evidence, Work and paused language

`EvidenceState` stays exactly `measured | partial | not_measured | unavailable`
and every surface renders the shared `EvidenceBadge` vocabulary with an icon and
text: `Measured`, `Partial`, `Not yet measured`, `Couldn’t check`. Colour alone
never carries the state. A number always has its period, denominator or evidence
source available through the existing `EvidenceDrawer`/source link. An
unavailable check is not a zero and a saved observation is not proof that a
person read it.

`WorkState` stays `suggested | drafting | awaiting_review | changes_requested |
approved | delivered | outcome_recorded | dismissed` with one primary move:

| State | Primary move the record leads to |
| --- | --- |
| `suggested` | Decide or start the draft from the evidence. |
| `drafting` | Continue the saved draft and submit it for review. |
| `awaiting_review` | Open review. If the viewer is the submitter, state that another eligible reviewer must decide; never offer self-approval. |
| `changes_requested` | Read the recorded reason and revise the draft. |
| `approved` | Record delivery or open the approved version. |
| `delivered` | Check verification and the stored outcome windows. |
| `outcome_recorded` | Read the result and its limits, then choose the next useful move. |
| `dismissed` | Stay out of the active queue; no new action is invented for it. |

**Paused collection is not an evidence state.** It is an operational state shown
alongside evidence: scheduled collection is paused, existing evidence and Work
remain usable, and the suggested move does not promise a future run. Its source
is an explicit server-owned setting (a non-secret boolean configuration, not a
presentation flag), never a guess from missing rows or an old week. When the
setting is not enabled the UI is unchanged. For `zh-HK` the same state is
translated, not inferred from English copy.

Every empty, partial, unavailable, paused and error state uses the shared
`EmptyState`/`ActionCard` patterns and names one next action. A retryable read
failure offers retry; a scope failure offers the safe parent; a blocked action
keeps the user's input where the existing form contract already does.

### 4.3 One Work history

`buildWorkTimeline` becomes the single projection from authoritative records to
`WorkEvent[]`. Its input adds the delivery history, delivery verification view
and outcome summary loaded by the existing readers for the selected version; no
new table or duplicated fetch is created. It emits the declared `delivered`,
`verification` and `outcome_recorded` kinds alongside draft, version and decision
events.

- Manual `attest` events remain labelled self-reported unless an existing
  verified-live check supports the stronger provenance. Withdrawal events stay
  visible as history and do not leave an active delivery claim.
- Verification uses the existing outcome states. `unchecked`, unavailable or
  not-yet-due checks are `Not yet measured`/`Couldn’t check`, never `Partial`
  invented from absence.
- Outcome events use stored `OutcomeResponse` windows: not due, awaiting
  evidence, missing evidence and observation available are distinct. Only an
  observed, comparable, admissible window can support a measured claim.
- Events sort newest first with stable identity; history is immutable and
  version-bound. Authorisation, approval separation, delivery and outcome APIs
  remain the only writers.
- The timeline shows only fields already authorised on the corresponding Work
  screen. It does not expose prompts, raw provider output, reviewer notes from
  unrelated scopes or credentials.

### 4.4 Monthly close

Reports stays one destination and the existing `/reports?view=this-month` view
is the cross-brand close queue. It reuses `readMonthQueue`, `QueueRow`,
`needsAttention` and the existing month record, report library, wizard,
`ReportDocument`, monthly review and publish/revoke contracts.

- Extend the queue read model with a closed `monthlyClose` state derived from
  the existing monthly report and version-bound review records:
  `not_started`, `draft`, `changes_requested`, `awaiting_review`, `approved`,
  `published` or `revoked`. Do not store a second status field.
- The queue uses the shared responsive `DataTable` contract (mounting actions
  once, stacked mobile rows). Ordering keeps attention items first. Each row
  names its next action and opens the correct brand/month report without a new
  chooser layer.
- A report is publishable only from an approved latest version through the
  existing server check. A client review applies only to the version it names;
  a newer draft is never shown as approved because an older version was.
- Published/revoked share state, public slug and version number are visible in
  the report view. Sharing is never described as "client read" or "delivered"
  without separate delivery evidence.

## 5. Measurement contract

The baseline is observed, not targeted. No threshold is invented before the
first dated baseline; after it, targets are recorded with their denominator and
window in the baseline document.

| Measure | Source of truth | Definition and limit |
| --- | --- | --- |
| First useful answer rate | `pulse_usable_answers`, `readActivationCohorts` | Share of eligible brands with a qualifying saved observation within 7 days of `clients.created_at`, using the activation design's qualifying rules. Saved evidence, not proof of a human read. |
| Median hours to first useful answer | `readActivationCohorts` | Median hours for brands in that cohort that reached a qualifying observation; null when none reached it. Never zero for no data. |
| Activation milestones | `readActivation` | Six named milestones in their existing order (`first_scan` through `first_declared_delivery`). Do not rename, backfill or substitute `firstResults`. |
| Step friction | sealed `[funnel]` events, `lib/funnel-schema.ts` | Counts and coarse durations by event, locale and day. Light, sampled/droppable logs; directional only, no cross-session identity or causality. |
| Work progression | existing work item, version, decision, delivery and outcome records | Count per `WorkState` and per state transition; version-bound. No free text. |
| Outcome coverage | existing `OutcomeResponse` windows | Count observation-available windows separately from not due, awaiting evidence, missing evidence and unavailable reads. Never collapse them. |
| Monthly close | monthly report latest status + `readReviewState` + publish state | Counts per `monthlyClose` state; approval is per version; published share is not delivery by email. |
| Dead-end inventory | deterministic state/route audit in fixtures and hosted checks | Every listed state must have a primary action or an explicit safe terminal. Count zero unexplained dead ends. |
| Return activity | derived durable records by brand/account and date window | Report only for mature cohorts (for example 7 or 28 days); no new cross-session tracking. |
| Usability | moderated task notes from test accounts | Task completion, time and observed friction for a small sample; qualitative, never presented as market prevalence. |

Existing guided events are the starting set: `guided_home_viewed`,
`guided_next_move_opened`, `guided_work_viewed`, `guided_review_started`,
`guided_decision_recorded`, `guided_delivery_viewed`, `guided_outcome_viewed`,
report/assistant events and `guided_legacy_redirect`, plus the existing core
scan, onboarding, claim and report events. If the baseline cannot answer a
specific question from these, add a closed enum event only with a redaction test
and an explicit statement of what it cannot prove. Never emit URLs, names,
prompts, answers, emails or raw identifiers.

The baseline record `docs/ux/phase5-baseline.md` contains the observation window
(UTC), affected build, data source/query, count denominator, observed values and
an explicit missing/unobserved list. Fixture values are labelled `fixture` and
never fill a production baseline cell. Hosted tests are labelled separately
from production observations.

## 6. Phased delivery

| PR | Scope | Exit evidence | Rollback |
| --- | --- | --- | --- |
| **5.0 Evidence baseline and hosted harness** | Record metric contract and dated baseline; extend the release runbook with isolated hosted steps for scan creation, onboarding, approvals, emails and payments | Baseline document; redacted query/source notes; hosted checklist and blocked/unobserved register | Docs-only; no runtime change |
| **5.1 First value in one sitting** | Canonical scan-preserving onboarding handoff; legacy redirect preserves scan; Home/Monitor decision queue and explicit collection-paused state; empty/partial/error moves | Unit, fixture and hosted scan → onboarding → Home checks in `en`/`zh-HK`; no lost context; one primary move | Previous deployment; existing capability flags unchanged |
| **5.2 Action to measured outcome** | Extend `buildWorkTimeline` with delivery, verification and outcome records; make every Work state's next move explicit; tighten measured/unavailable copy | Unit projections + browser scenarios covering separation of duties, delivery, verification, outcome; timeline authoritative | Previous deployment; delivery/outcome APIs unchanged |
| **5.3 Monthly deliverable** | Extend month queue with `monthlyClose`, migrate queue to shared table, connect review/publish state to month record; keep one report flow | Queue/report/review/publish browser tests both locales and widths; version-bound review and revoked share checks | Previous deployment; report API/signing untouched |
| **5.4 Learn and iterate** | Post-change aggregate review, usability tasks on test accounts, prioritized evidence-backed fixes; decide any new event or later-phase scope | Dated post-change comparison; dead-end count zero; prioritized issue list with evidence; all gates green | Individual small PRs; no new module |

Each PR ships through a draft PR, must have all required checks green before
merge, and records its verification in the PR description. A production merge
is verified with the release receipt (tested merge tree, 13 CI checks, production
alias READY, 124 migrations, unchanged Worker schedules). The Phase 5 baseline
does not authorize changing the paused schedule.

## 7. Hosted test conditions

Hosted write-side evidence is collected only when all conditions are true:

- An isolated dedicated test owner account, never the shared production account
  that contains real customer brands. A distinct approver identity is invited
  through the supported flow and granted approval access only for the test
  workspace.
- The designated test mailbox is accessible for sign-in and delivery receipt; no
  unrelated mailbox messages are read and no credentials or session tokens are
  copied into the repository or logs.
- Stripe is confirmed in **test mode** before any checkout; use only test cards
  and test prices with no live charge. Payment simulation or unverified mode is
  labelled as such, not as completed production billing.
- Scan creation uses a controlled test domain or approved fixture target, not a
  real customer property or a hostile target.
- Pulse collection stays paused unless the user separately authorizes a run.
  The pause is recorded as an operating condition, not a product failure.

When a condition is missing, the journey row stays `unobserved` with its
blocker. A local fixture pass or a read-only production check never upgrades a
hosted write step to "passed".

## 8. Acceptance and exit criteria

- `npm run typecheck`, `npm run lint` (no new warnings), `npm run audit:text`,
  full unit suite, production-mode build and regenerated fixture suite pass.
- Affected Playwright suites pass on Chromium and mobile, in `en` and `zh-HK`;
  a11y checks have zero critical/serious axe violations, keyboard/focus return,
  44 px controls, 320 px and 200% text reflow, and print stays within one A4 page
  for the scan report.
- No regression in approver separation, tenant/brand scoping, signed report
  review/share, delivery withdrawal, outcome admissibility or billing authority.
- Every Phase 5 journey is either observed with a dated evidence row or marked
  unobserved with its exact blocker; the baseline and post-change documents
  distinguish fixture, hosted test and production observation.
- `docs/ux/guided-route-map.md` stays accurate; no new presentation flag, no
  removed redirect, no migration (unless separately approved), and Worker
  schedules and Pulse's paused state stay unchanged.
- Phase 5 ends with a short written recommendation for the next phase based on
  observed evidence. It does not silently start a sixth module or an
  infrastructure expansion.
