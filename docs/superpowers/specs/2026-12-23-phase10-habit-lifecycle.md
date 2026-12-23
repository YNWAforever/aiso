# AISO Phase 10 — Habit and lifecycle automation

**Design for implementation · 23 December 2026**

Related: [Phase 9 specification](2026-12-23-phase9-operator-tooling-closeout.md) ·
[Phase 9 plan](../plans/2026-12-23-phase9-operator-tooling-closeout.md) ·
[Phase 8 specification](2026-12-23-phase8-monitoring-pilot.md) ·
[Phase 6 closeout](../../ux/phase6-closeout.md) ·
[Phase 10 lifecycle inventory](../../ux/phase10-lifecycle-inventory.md) ·
[Phase 10 runbook](../../runbooks/phase10-lifecycle.md)

Baseline: `main` at `b35047b77535d6c51f6c74c9b3d531a803e862a1` (PR #390,
Phase 9.2). Production receipt VERIFIED: deployment
`dpl_DoVHRYpgR3gWYTevN7M4iVJNXJwU` READY on `aiso-kappa.vercel.app`, all 125
shipped migrations recorded (migration 127 latest), Worker schedules
`0 9 * * *`, `17 16 * * *`, `47 7 * * 1` unchanged and **Pulse collection
paused**. Hosted acceptance remains **0/6 observed**, and Direction 1 (hosted
evidence pass + pilot) remains blocked on the five missing prerequisites and
two unconfigured pilot brands.

The product owner approved **Direction 2 — Habit and lifecycle automation**
while Direction 1 remains blocked, and instructed: write the Phase 10 spec and
phased plan, then implement **10.0 only**, keeping **Pulse paused and
production email disabled**.

## 1. Why this phase exists

The Guided Operating Loop is built and instrumented, but it depends on a user
remembering to open the product. There is no repeat-use layer that tells an
owner or approver that one concrete next move is due. The existing outbound
channels are also fragmented:

- trial emails, alert emails, member invitations, enterprise report delivery
  and in-app notifications each have their own trigger, copy, preference model,
  dedupe mechanism and locale support;
- `alert_configs` holds only per-brand `notify_email` / `notify_inapp` toggles;
  trial emails have a bitmask and no opt-out; enterprise delivery has its own
  scheduled-report recipients; invitations have no preference (transactional);
- there is no shared lifecycle preference/consent record, no shared reminder
  ledger, no quiet-hours contract, and no lifecycle sender or schedule.

Adding a digest or reminder directly onto an existing sender would duplicate
emails, ignore preferences or ship unapproved production mail. **10.0 defines
the contract and inventory first and sends nothing.**

## 2. Goals and non-goals

**Goals (10.0 only)**

- A pure, closed-vocabulary **lifecycle contract** for future reminders:
  touchpoints, exact existing due-state mappings, one primary action,
  frequency caps, dedupe keys, consent/opt-out rules, quiet hours and bilingual
  copy templates.
- A read-only **lifecycle inventory** of every existing email, notification and
  review-link channel, including its preference, dedupe and locale gaps.
- A read-only inventory CLI (`npm run lifecycle:inventory`) and tests proving
  the contract is default-off, fail-closed, secret-free and has no sender or
  network code.
- Keep **production lifecycle email disabled**: no sender consumes
  `FEATURE_LIFECYCLE_EMAIL` in 10.0 and its default is off. Existing
  transactional, alert, trial and enterprise senders are unchanged.

**Non-goals**

- **No production lifecycle email, digest, nudge or new schedule in 10.0.** No Resend
  call, no Worker/Vercel cron change, no in-app notification write.
- **No Pulse start or change.** `PULSE_COLLECTION_PAUSED=1` remains; no
  lifecycle candidate may claim monitoring will run while paused.
- **No hosted evidence pass and no hosted register edit.** Direction 1 stays
  blocked and all six rows stay `blocked`/`0 observed`.
- **No new database table, migration or preference UI in 10.0.** The contract
  states what 10.1+ must add; preference persistence and any reminder ledger
  require a separate approved migration before activation.
- No change to existing transactional, invitation, alert, trial or enterprise
  email behavior.

## 3. Lifecycle contract

### 3.1 Touchpoints

Four lifecycle touchpoints are defined for 10.1–10.3. All are future behavior;
no sender exists in 10.0.

| Touchpoint | Purpose | Source of truth | Cadence / cap | Primary action |
| --- | --- | --- | --- | --- |
| `weekly_next_move` | One weekly digest per owner, only when there is one actionable Home move. | Existing Home primary next step (`projectPrimaryNextStep`) from allowed Home kinds below. | One per recipient per UTC ISO week. | That one Home action; never a second CTA. |
| `monthly_close` | Prompt the operator about a brand-month close state needing their move. | `monthCloseState` in `lib/brand-month/queue-rules.ts`. | Up to 4 per brand-month, minimum 168 h apart. | Open that brand-month report. |
| `approval_nudge` | Prompt an approver that a submitted work version is waiting for a decision. | Work state `awaiting_review` (latest version, no decision). | Up to 2 per work version, minimum 48 h apart. | Open that Work item review. |
| `delivery_nudge` | Prompt the owner that approved work has not been delivered/attested. | Work state `approved` (approved, not delivered). | Up to 2 per work version, minimum 48 h apart. | Open that Work item delivery. |

These are the only four touchpoints in the 10.0 contract. Other ideas raised
during direction setting are explicitly deferred: an in-app weekly digest,
separate month-open and month-close messages, review-ready and post-review
follow-up notices, verification nudges, and measured-outcome nudges. None is
authorised or inferable from these mappings; adding one requires its own
10.1–10.3 scope, preference semantics, copy and cadence/cap review.

### 3.2 Due-state mapping (closed)

**Work (`WorkState` → reminder or none)**

| Work state | Touchpoint / reason |
| --- | --- |
| `awaiting_review` | `approval_nudge` / `work_awaiting_review` |
| `approved` | `delivery_nudge` / `work_approved_not_delivered` |
| `suggested`, `drafting`, `changes_requested`, `delivered`, `outcome_recorded`, `dismissed` | none in 10.0 |

**Monthly close (`MonthCloseState` → reminder or none)**

| Month close state | Reminder reason |
| --- | --- |
| `not_started` | `monthly_close_not_started` |
| `draft` | `monthly_close_draft` |
| `changes_requested` | `monthly_close_changes_requested` |
| `approved` | `monthly_close_approved_not_published` |
| `awaiting_review`, `published`, `revoked` | none — waiting on the client or already closed/stopped |

**Home weekly digest allowed action kinds (existing `PrimaryNextStep['kind']`)**

`resume_questions`, `confirm_prompts`, `review_run`, `review_results`,
`review_opportunity`, `review_work`.

`start_run` and `monitoring_status` are excluded while Pulse is paused;
`create_brand` is excluded because it is not a reminder about an existing brand.
The digest copies the existing Home action unchanged and never invents a new
ranking, score or promise.

Existing SoV alert emails and outcome-regression notifications are **not**
lifecycle candidates; their channels stay on their current path to avoid
duplicate mail.

### 3.3 Eligibility and consent (fail closed)

All lifecycle email sending is gated by:

1. `FEATURE_LIFECYCLE_EMAIL === '1'` — master flag, default off. Any other
   value (including unset, `0`, `true`, `1 `) is disabled.
2. An explicit stored lifecycle preference record for the recipient. A missing
   record is disabled (`preference_missing`), never defaulted on.
3. `preferences.emailEnabled === true` and the touchpoint's own boolean true.
4. A supported locale (`en` or `zh-HK`) — unknown/missing locale is disabled.
5. Explicitly not suppressed: the sender must resolve suppression status and
   pass `suppressed: false`. `true`, `null`, missing or unavailable suppression
   fails closed as `suppressed`; unsubscribe/bounce/complaint suppression is
   separate from the preference switch.
6. Inside the lifecycle send window: **08:00 ≤ time < 20:00 Asia/Hong_Kong**
   (fixed UTC+8). At 20:00 and through 07:59:59.999 HKT is quiet hours and
   disabled.

`DEFAULT_LIFECYCLE_PREFERENCES` is all false with no locale; an empty
preference object can never authorize a send. The existing `alert_configs`
toggles are **not** lifecycle consent and must not be read as such.

### 3.4 Cadence and dedupe key

Cadence constants (rule version pinned in code):

| Touchpoint | Period key | Max per period | Minimum interval | Cadence scope key |
| --- | --- | --- | --- | --- |
| `weekly_next_move` | `user_iso_week` | 1 | — | `weekly_next_move:<account>:<recipient>:user_iso_week:<YYYY-Www>` |
| `monthly_close` | `brand_month` | 4 | 168 hours | `monthly_close:<account>:<client>:brand_month:<YYYY-MM>` |
| `approval_nudge` | `work_version` | 2 | 48 hours | `approval_nudge:<account>:<client>:<workId>:work_version:<vN>` |
| `delivery_nudge` | `work_version` | 2 | 48 hours | `delivery_nudge:<account>:<client>:<workId>:work_version:<vN>` |

The **cadence scope key** is the bucket used to count sends and enforce the
minimum interval. Weekly scope is per recipient and deliberately excludes a
brand or resource, so switching brand cannot buy a second weekly message.
Monthly and work-version scopes are shared across recipients for the same
brand-month or work version, so adding another recipient cannot expand the cap.

Each allowed occurrence has a deterministic **dedupe occurrence key**:
`<touchpoint>:<accountId>:<recipientProfileId>:<clientId-or-dash>:<resourceId>:<periodKey>:<occurrence>`.
`occurrence` is an integer from 1 through that touchpoint's `maxPerPeriod`.
Weekly uses `resourceId=home`, `clientId="-"` and occurrence 1; monthly uses
`resourceId=monthly_close`; approval/delivery use `resourceId=<work UUID>`.
UUID fields are validated; period keys are validated UTC ISO weeks
(`YYYY-Www`, including real 52/53-week years), Hong Kong months (`YYYY-MM`) or
`v<N>` for a work version. Future ledgers (added only when 10.1 is approved)
must atomically reserve both the scope count/interval and the next unused
occurrence, then send idempotently on the occurrence key.

### 3.5 Message and copy contract

- One reminder has **exactly one primary action** linking to an internal
  `/{locale}/dashboard/...` or `/{locale}/onboarding` route. Absolute URLs,
  other locales, protocol-relative URLs, external links and signed review
  tokens (`review=`, token/session/secret/magic/key/auth/code/signature query
  keys) are rejected by the contract. Percent-encoded paths or queries, hash
  fragments, control characters, backslashes, duplicate slashes, `.`/`..`
  path segments and sensitive query keys (including encoded or
  separator/camel-case variants) are also rejected.
- Every touchpoint has plain-text copy in both `en` and `zh-HK` with matching
  placeholders; product name is **Fimmick AISO**; no claim of ranking,
  citation or guaranteed improvement.
- Rendered placeholder values are trimmed display labels only: `brandName`
  max 120 characters, `title` max 160, `month` exact `YYYY-MM`. Control
  characters, line breaks, URLs/link schemes, missing values and overlong
  values fail closed. Callers must not pass prompts, answers, report bodies or
  arbitrary user content.
- Future emails must include the recipient's preferences URL
  (`/{locale}/dashboard/settings`) for opt-out/management; 10.0 defines the
  link builder but does not send or render email.
- No lifecycle email may contain raw answers, prompts, report content, tokens,
  session data, provider keys or credentials.

## 4. Existing channel inventory and gaps

The complete machine-checked inventory and findings live in
[the lifecycle inventory](../../ux/phase10-lifecycle-inventory.md) and
`lib/lifecycle/inventory.ts`. Summary:

- Existing channels: managed Neon Auth sign-in mail; member invitation;
  weekly SoV alert email + in-app; outcome-regression in-app; daily trial
  email; enterprise scheduled report email; manually copied monthly review link.
- Only SoV alerts expose per-brand `notify_email`/`notify_inapp` toggles;
  trial email has no opt-out; invitations/auth are transactional; enterprise
  email follows schedule recipients/roles; monthly review link is manual and
  not emailed.
- Dedupe differs by channel (alert ledger, notifications unique index, trial
  bitmask, enterprise delivery ledger/idempotency key); there is no shared
  lifecycle ledger or preference record.
- Locale support is mixed: invitations and enterprise reports are bilingual;
  alerts and trial emails are English-only; in-app alert/outcome content is
  not fully bilingual.
- Monthly report review is currently a signed link copied by the operator, not
  an email; 10.2 is the first planned owner-facing close reminder.
- **No lifecycle sender, schedule or preference table exists.** 10.0 adds none.

## 5. Guardrails

1. **Production lifecycle email stays disabled.** `FEATURE_LIFECYCLE_EMAIL`
   is unset/default in `.env.example` and no code path in `lib/lifecycle` or
   `scripts/lifecycle` imports Resend, fetch or any send function. Existing
   transactional, alert, trial and enterprise paths keep their current
   behavior and are not claimed to be globally disabled.
2. **No silent send in future phases.** Any future sender must call the pure
   gate, require explicit preference + master flag, confirm suppression with
   an explicit `false`, and reserve the cadence scope and occurrence key
   before egress; missing preference, quiet hours, unsupported locale or
   unknown/active suppression fail closed.
3. **No reuse of transactional/alert/trial/enterprise paths** for lifecycle
   mail; inventory shows their contracts differ.
4. **One primary action** per message; no multiple CTAs, no external links, no
   signed review token in lifecycle copy.
5. **No Pulse change.** `PULSE_COLLECTION_PAUSED=1`; the weekly digest excludes
   monitoring start/status actions while paused.
6. **Read-only 10.0.** No DB tables, migrations, preference UI, notification
   writes, external requests or repository writes from the inventory CLI.
7. **No hosted claims.** Direction 1 remains blocked; hosted register stays
   `0/6` and is never edited by lifecycle tooling.

## 6. Phased delivery

| PR | Scope | Depends on | Exit evidence |
| --- | --- | --- | --- |
| **10.0 Contract and inventory** (this) | Spec + plan + inventory doc; pure contract/copy/inventory modules; read-only `lifecycle:inventory` CLI; tests | — | CLI `emailMasterEnabled:false`, `senderImplemented:false`; unit/CLI tests green; no sender/network code; no migration; production receipt VERIFIED; Pulse paused |
| **10.1 Weekly next-move digest** (future) | Preference storage/UI + approval-gated sender + ledger + weekly selection from Home/Work due states; `en`/`zh-HK` | 10.0 + separate migration/email approval | dry-run candidate/action comparisons; sends only to explicitly opted-in test recipient; idempotency and cadence proof; delivery failure handling |
| **10.2 Monthly close loop** (future) | Month-open/close reminders and report-ready-for-review notices from `monthCloseState`; links to existing monthly report; never auto-sends a client report | 10.1 preference/ledger + approval | dated monthly-close reminder tests; no duplicate/closed-state sends |
| **10.3 Approval and delivery nudges** (future) | Capped work approval/delivery reminders with version-scoped keys and suppression | 10.1 + 10.2 | fixture + hosted test identity evidence; cap/quiet-hours/unsubscribe tests |
| **10.4 Measurement and closeout** (future) | Dated lifecycle window from delivery/action/return/opt-out metrics; automatic operator closeout pattern | 10.1–10.3 | operator receipt with `hold|widen|stop`; no auto-expansion |

No migration is added in 10.0. Any future migration needs explicit approval
and is not implied by this spec.

## 7. Measures and acceptance (10.0)

- `npm run lifecycle:inventory -- --json` returns the contract/inventory with
  `emailMasterEnabled: false` under normal environment and
  `senderImplemented: false`; no DB/network contact.
- Every touchpoint has a closed reason mapping, cadence, dedupe-key rule,
  quiet-hours rule and matching `en`/`zh-HK` copy; default preferences are all
  off.
- Tests prove master flag exactness, preference/opt-out/suppression fail-closed
  behavior, quiet-hours boundaries at 08:00 HKT and 20:00 HKT, state mappings,
  cadence-scope isolation and occurrence bounds, encoded/obfuscated
  action-link rejection, bounded copy placeholders, copy parity and inventory
  completeness.
- Full gates pass: typecheck, lint (no new warnings), text audit, full unit
  suite, production-mode fixture build, CI and production release receipt
  (125 migrations, unchanged Worker schedules).
- Committed hosted register remains `0/6`; Pulse remains paused; no production
  lifecycle email or sender exists; existing senders are unchanged.
