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
viewport, expected and observed result, and evidence class (fixture, hosted test or
production). Mark unexercised rows **unobserved**. Store evidence privately.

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
