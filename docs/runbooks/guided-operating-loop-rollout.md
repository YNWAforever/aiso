# Guided Operating Loop — Phase 4.0 rollout, measurement and rollback runbook

Scope: activation controls (`GUIDED_ROLLOUT_ACCOUNT_IDS` / `GUIDED_ROLLOUT_CLIENT_IDS`),
redacted guided journey telemetry, server-side legacy-redirect counters and the
acceptance/soak/rollback procedure for `FEATURE_GUIDED_OPERATING_LOOP`.

Related: [Phase 4 specification](../superpowers/specs/2026-12-20-guided-convergence-phase4.md) ·
[Phase 4 plan](../superpowers/plans/2026-12-20-guided-convergence-phase4.md) ·
[release receipt](release-receipt.md) ·
[second-account member runbook](add-a-second-account-member.md)

PR 4.0 adds no database migration, no provider call, no billing/entitlement change
and no change to review separation of duties, approvals, delivery attestations,
outcome semantics or report signing. The production flag stays **off** until a
controlled rollout is explicitly authorized and the allow-list below is configured.

## 1. Configuration and resolution rules

Two optional, server-only environment variables narrow the guided pilot:

| Variable | Meaning |
| --- | --- |
| `FEATURE_GUIDED_OPERATING_LOOP` | Global switch. Exactly `1` turns it on. |
| `GUIDED_ROLLOUT_ACCOUNT_IDS` | Comma-separated account UUIDs allowed to see the guided shell. |
| `GUIDED_ROLLOUT_CLIENT_IDS` | Comma-separated brand (`clients.id`) UUIDs allowed to see the guided shell. |

Both allow-lists are trimmed, lowercased, deduplicated, validated as UUIDs and capped
at 100 entries (`lib/guided-rollout.ts`, surfaced through `lib/flags.ts`). Resolution:

- **Flag off** → nobody is guided, whatever the allow-lists say (legacy shell and legacy
  URLs everywhere, identical to the pre-4.0 flag-off output).
- **Flag on, neither allow-list configured (or both blank)** → the flag alone decides,
  exactly as before. Previews, CI fixtures and Stage 0/2 keep working unchanged.
- **Flag on, either allow-list has at least one non-blank entry** → allow-list mode:
  - a **brand scope** (`/dashboard/{clientId}/...`) is guided when the signed-in account
    is listed, or that brand is listed. A listed sibling brand in the same account never
    enables an unlisted brand;
  - an **account-level scope** (`/dashboard`, `/dashboard/reports*`,
    `/dashboard/settings`, `/dashboard/this-month`) is guided when the account is listed
    or at least one owned brand is listed;
  - an **invalid-only** value (for example `not-a-uuid`) is still "configured" and
    therefore **fails closed** — nobody is guided. Mixed valid/invalid entries keep the
    valid ones.
- **Anonymous surfaces** (marketing pages, `/r/{slug}` public shares, sample report,
  public scan page) have no account scope. They use the guided presentation only when the
  flag is on **and** neither allow-list is configured (global-on mode). In allow-list
  mode they keep the legacy presentation.

Scoped behaviour is threaded through the dashboard layout/sidebar/top bar/section tabs
(re-resolved by pathname on soft navigation across mixed-brand accounts), the brand root,
canonical Monitor / Actions / Reports / Assistant pages and every legacy redirect adapter.
An unlisted account visiting a canonical guided URL is redirected to the equivalent legacy
URL; an unlisted brand visiting a legacy URL is never redirected.

### Setting or removing an allow-list

Use the Vercel project environment for Production/Preview as appropriate; never commit
values. Example CLI shape (project scope `ynwaforevers-projects`):

```text
vercel env add GUIDED_ROLLOUT_ACCOUNT_IDS production     # paste comma-separated UUIDs
vercel env add GUIDED_ROLLOUT_CLIENT_IDS production      # optional brand allow-list
# removing an entry: re-add without that UUID, or remove the variable entirely
vercel env rm GUIDED_ROLLOUT_ACCOUNT_IDS production
```

Every change to a server-only flag/allow-list requires a redeploy to take effect.
Keep the allow-list contents in the release evidence (account/brand UUIDs are opaque, but
still record them only in the private rollout log, not in a public issue).

## 2. Activation stages and gates

| Stage | Surface | Entry gate | Exit gate |
| --- | --- | --- | --- |
| 0 Preview | Vercel previews / CI fixtures | flag on, allow-lists empty | CI green, fixture journeys pass |
| 1 Allowlisted production | Named internal/design-partner accounts and brands | rollout allow-list configured; hosted acceptance scheduled | hosted acceptance + soak thresholds met |
| 2 Global on | all accounts | remove both allow-lists **while the flag remains on** | no P1/P2 regressions for one release window |
| 3 Converged | only the guided code path (later PRs) | PR 4.1–4.4 merged | legacy flags/constants deleted; flag removed |

Merging PR 4.0 does **not** require a 14-day soak. The soak is the gate before deletion
work in Phase 4.2–4.4 and before Stage 2 global-on.

## 3. Hosted acceptance checklist (Stage 1)

Run on an allowlisted, isolated **test** account in production (never a real customer's
brands or work items). Use separate owner and approver test identities for the review
steps so separation of duties is exercised for real. Fixture journeys are not a substitute
for this acceptance; record what was actually observed.

| # | Journey | Locale(s) | Viewport(s) | Evidence to capture |
| --- | --- | --- | --- | --- |
| A1 | Public scan → result → claim/sign-up → onboarding → first brand Home | en, zh-HK | desktop + mobile | result score/evidence visible, scan preserved through sign-in, onboarding ends in an action plan |
| A2 | Home next-move → Monitor → Actions queue | en, zh-HK | desktop + mobile | one primary recommendation, evidence badge text (`Measured`/`Partial`/`Not yet measured`/`Couldn’t check`), five destinations only |
| A3 | Actions → work detail overview/evidence/draft → submit version | en, zh-HK | desktop + mobile | shared Work object timeline/state labels, one primary action per view |
| A4 | Independent approver review → record decision (approve and changes-requested path) | en, zh-HK | desktop + mobile | submitter cannot self-approve; decision recorded only after server confirmation |
| A5 | Delivery → measured outcome views | en, zh-HK | desktop + mobile | delivery verification/outcome states honest; no inferred delivered state |
| A6 | Reports library → Create report wizard (each type available to the plan) → document preview/print | en, zh-HK | desktop + mobile + print | one report library, single `ReportDocument` chrome, no nested tabs |
| A7 | Public report share in signed link mode (`/r/{slug}`) | en, zh-HK | desktop + mobile | public read-only (no edit/private actions), signed-link verification intact |
| A8 | Assistant dock (button and `Alt+Shift+A`) → panels: chat, history, weekly, documents, tools, connections | en, zh-HK | desktop + mobile | dock reports current surface; panels reachable and focused correctly |
| A9 | Legacy URL adapters from bookmarks: `?step=monitor`, `?step=results&scanId=…`, `/tasks`, `/observations`, `/prompts`, `/citations`, `/opportunities`, `/reports`, `/reports/new`, `/month`, `/month/report`, `/enterprise`, `/visibility`, `/outcomes`, `/work-items/{id}/versions`, `/result/{scanId}`, `/studio/*`, `/pulse/{clientId}`, `/report/{clientId}/combined`, `/dashboard/this-month` | en, zh-HK | desktop | each allowlisted legacy URL lands on its canonical target with context preserved; one hop only |
| A10 | Unlisted-account guard | en | desktop | a non-allowlisted account keeps the legacy shell, legacy URLs do not redirect, and canonical guided URLs fall back to legacy equivalents |
| A11 | Mixed-brand account (if applicable) | en | desktop | a listed brand is guided while an unlisted sibling stays legacy, including after client-side navigation |
| A12 | Rollback drill (§6) | en | desktop | timed result recorded; legacy surfaces restored without data change |

Accessibility/visual gates complement acceptance: axe zero critical/serious across
widths/locales, keyboard/focus checks, 320 px overflow and 200% text, print layout
snapshots for every report type, Lighthouse at or above baseline.

## 4. Journey telemetry (redacted, allow-listed)

Events reuse the existing funnel beacon (`lib/funnel-client.ts` → `POST /api/funnel-events`
→ `lib/observability/funnel.ts`, logged as `[funnel] {...}`). The sealed schema lives in
`lib/funnel-schema.ts` and is enforced on both the client and the server:
unknown event names, missing required fields, values outside a closed enum, and **any
extra property** are rejected. No prompts, questions, answers, emails, URLs, brand names,
file paths, query strings, free text, secrets, ids or report contents are fields.
`attemptId` is the existing per-tab session UUID (`sessionStorage`), not a user id.

| Event | When | Required enum fields (plus `locale` / `attemptId`) |
| --- | --- | --- |
| `guided_home_viewed` | Guided brand Home rendered (one per mount) | `surface: home` |
| `guided_next_move_opened` | Hero next move or action-queue suggestion used | `actionKind: work｜fix｜next_step｜start_scan｜suggestion`, `evidenceState: measured｜partial｜not_measured｜unavailable` |
| `guided_work_viewed` | Work detail opened or a view switched (one per view per mount) | `view: overview｜evidence｜draft｜review｜delivery｜outcome` |
| `guided_review_started` | Decision form first interacted with | — |
| `guided_decision_recorded` | Server confirmed an approve/changes-requested decision | `decision: approved｜changes_requested` |
| `guided_delivery_viewed` | Delivery view opened | — |
| `guided_outcome_viewed` | Outcome view opened | — |
| `guided_report_library_viewed` | Reports library rendered | `filterType: all｜scan｜monthly｜combined｜executive` |
| `guided_report_wizard_step` | Wizard step shown/advanced | `step: type｜brand｜sections｜preview`, `reportType: scan｜monthly｜combined｜executive` |
| `guided_report_wizard_completed` | Wizard submission accepted | `reportType` (same enum) |
| `guided_report_document_viewed` | `ReportDocument` rendered in a classified report view | `reportType`, `mode: preview｜edit｜public｜print` |
| `guided_assistant_dock_opened` | Assistant dock opened (button or shortcut) | `surface: home｜monitor｜actions｜reports｜work` |
| `guided_assistant_panel_opened` | Assistant panel/connections view opened | `panel: chat｜history｜weekly｜documents｜tools｜connections` |
| `guided_legacy_redirect` | Legacy URL adapter actually redirected (server log only) | `legacyRoute`, `targetRoute` (sealed ids) |

Timing is coarse only: selected events (`guided_next_move_opened`,
`guided_report_wizard_step`, `guided_report_wizard_completed`) may add
`durationBucket: under_10s｜10_60s｜1_5m｜5_30m｜over_30m`, derived on the client.
Raw milliseconds/timestamps are never sent. `guided_legacy_redirect` is emitted by
`lib/operating-loop/server-redirect.ts` (and the step/this-month/pulse/combined direct
adapters) as `[funnel] {"name":"guided_legacy_redirect","locale":…,"legacyRoute":…,"targetRoute":…}`
— route ids and locale only; no paths, ids, query values or referrers.

### Reading the logs and honest limits

- Query the production log stream (Vercel project logs / configured drain) for the
  `[funnel]` prefix and parse the JSON after it. Example filters: `"[funnel]"` and
  `"name":"guided_home_viewed"`; `"name":"guided_legacy_redirect"`.
- This is **light telemetry**: console log lines only, no warehouse aggregation, no
  cross-session identity, no cohort joins beyond what the existing activation/cohort
  tooling already derives from the session attempt id. Log retention and any platform
  sampling limit completeness; treat ratios as directional and never claim causality.
- Client beacons are fire-and-forget and may be dropped (adblock, navigation, rate limit
  — 120 events per 10 minutes per IP). Server redirect lines are written at redirect time.
- Beacons only fire on guided surfaces. Under an allow-list, compare guided vs legacy on
  the same measures where both cohorts exist; do not interpret whole-population totals as
  guided behaviour.
- “Actions” and “Monitor” have no dedicated viewed events in the sealed Phase 4.0 table;
  progression into them is inferred from `guided_next_move_opened` kinds and the
  following `guided_work_viewed` events. Record this proxy explicitly; add an event only
  through a schema/spec change.

## 5. Soak gates before global-on / deletion (proposed thresholds)

Adjust only with recorded approval in this runbook.

1. **Hosted acceptance** (§3) passed on an allowlisted account in both locales, desktop
   and mobile, covering scan → result → claim → onboarding → Home → Monitor → Actions →
   review → delivery → outcome, Reports library/wizard/public share, Assistant
   dock/panels, and legacy adapter checks.
2. **Rollback drill** (§6) completed and timed: flag off restores legacy surfaces; in
   allow-list mode, removing a brand/account returns it to legacy; no data change.
3. **Volume/duration:** allowlisted production soak of at least **14 days** and at least
   **10 active guided accounts**, with no P1/P2 regressions, no approval/separation-of-
   duties incidents and no report-share exposure.
4. **Error rate:** guided error rate no worse than legacy by more than **0.5 percentage
   points** (use the existing error logging alongside these counters).
5. **Legacy redirects:** legacy redirect hits below **1% of dashboard page views for 7
   consecutive days**, and no unknown route ids in redirect logs. Proposed proxy for the
   denominator: `guided_legacy_redirect` lines ÷ (`guided_home_viewed` + `guided_work_viewed`
   + `guided_report_library_viewed` + `guided_assistant_panel_opened` +
   `guided_legacy_redirect` lines) over the same window; because collection is light,
   corroborate with sampled Vercel request logs for `/dashboard` before treating the ratio
   as a gate. Watch the *trend* in legacy-redirect hit rate as well as the absolute ratio
   (a rising rate means users still arrive through legacy URLs).
6. **Accessibility/visual gates** on all guided surfaces (§3).
7. **Telemetry proof:** allow-list/redaction tests green and legacy-hit logging observed
   in production logs (at least one allowlisted legacy URL hit recorded with only sealed
   ids).

### Review loop

Weekly during Stage 1, review:

- **Legacy-redirect hit rate** and top `legacyRoute → targetRoute` pairs; investigate any
  unknown ids (a code bug — ids are sealed) or rising trend.
- **Guided funnel progression:** `guided_home_viewed` → `guided_next_move_opened`
  (`actionKind`) → `guided_work_viewed` → `guided_review_started` →
  `guided_decision_recorded` → `guided_delivery_viewed` → `guided_outcome_viewed`.
  Compare step-to-step conversion between guided and legacy cohorts where available.
- **Reports wizard:** `guided_report_wizard_step` counts by `step` / `reportType` and
  `durationBucket` drop-off, against `guided_report_wizard_completed` and
  `guided_report_document_viewed`.
- **Assistant use:** `guided_assistant_dock_opened` by `surface` and
  `guided_assistant_panel_opened` by `panel`, split chat vs supporting panels.
- **Error/dead-end exits:** look for sessions whose last event is a work or report view
  with no following decision/delivery event, alongside error logs; note that absence of a
  later event is not proof of abandonment.

## 6. Rollback

### Behaviour

- Stages 0–2: turning `FEATURE_GUIDED_OPERATING_LOOP` off restores the legacy shell
  everywhere without touching stored records, approvals, report shares, redirects or
  attribution. Legacy URLs stop redirecting and render their legacy pages again; canonical
  guided URLs for non-guided scopes fall back to their legacy equivalents.
- In allow-list mode you can also roll back a subset by removing that account/brand UUID
  from the allow-list and redeploying. The removed scope immediately gets the legacy shell
  and legacy URLs stop redirecting for it.
- **Caution:** clearing both allow-lists while `FEATURE_GUIDED_OPERATING_LOOP` is still
  `1` is *not* a rollback — it enables the guided experience for **every** account. To
  return to flag-off, set the flag to `0` **first**, then remove the allow-lists.
- Stage 3 (after later deletion PRs): rollback is an instant Vercel deployment rollback to
  the previous build; data and APIs are unchanged and canonical/legacy redirect adapters
  remain in both directions of the rollback window.

### Drill (Stage 1 entry, recorded)

1. With the allow-list configured and an allowlisted test account, open brand Home and
   confirm the guided shell (five destinations, Home decision queue). Record the timestamp
   and screenshot/hash.
2. Turn `FEATURE_GUIDED_OPERATING_LOOP` off (or remove the account/brand from the
   allow-list) and redeploy. Record the deploy-ready timestamp.
3. Reload the same account: confirm the legacy shell and that a legacy URL (for example
   `/dashboard/{clientId}/tasks`) renders its legacy page without redirecting.
4. Confirm no data changed: approvals, report shares and work records read back the same;
   no migration ran.
5. Restore the flag/allow-list, redeploy, and confirm guided surfaces return.
6. Record total time from step 2 to step 3 verification (target: within the deployment
   restore window) and the exact env values before/after.

## 7. Evidence capture

Attach to the Phase 4 rollout log (private) and reference from the release PR/receipt:

- commit SHA + PR number + release receipt (production deployment id, 124 recorded
  migrations, Worker schedules unchanged, CI checks);
- allow-list/flag values before and after (UUIDs recorded privately);
- §3 acceptance table with pass/fail, locales, viewports, account/brand class (allowlisted
  test), and screenshots/notes; explicitly state any step that could not be run live;
- `[funnel]` excerpts proving guided events and at least one redacted
  `guided_legacy_redirect` line (no PII);
- §6 drill timestamps and duration;
- weekly §5 review notes and any approved threshold changes.

Runbook review: recorded in the PR 4.0 description; adjust thresholds only here with a
dated note and approver.
