# Phase 9 operator console and automatic closeout

Spec: [Phase 9 specification](../superpowers/specs/2026-12-23-phase9-operator-tooling-closeout.md)
· Plan: [Phase 9 plan](../superpowers/plans/2026-12-23-phase9-operator-tooling-closeout.md)
· Related: [pilot runbook](pulse-monitoring-pilot.md) ·
[hosted acceptance](hosted-acceptance.md)

## Current production state (23 December 2026)

- **Pulse is paused.** No pilot window is configured, no collection runs, no
  provider spend occurs, and the Worker schedules exclude Pulse.
- **Hosted acceptance remains 0/6 observed.** The five prerequisites are still
  unmet; this phase did not perform the hosted evidence pass or edit the
  register.
- The automatic closeout workflow runs daily and reports **PAUSED**
  (`pilot_not_configured`) because no pilot window repository variables or
  read-only database secret are configured. That is the intended default.

## Operator commands

```powershell
npm run phase9:status -- --json
npm run phase9:closeout -- --json
npm run phase9:closeout -- --out artifacts/phase9/closeout.json
```

Direct invocation (used by CI):

```powershell
node scripts/operator/phase9-operator.ts status [--json] [--hosted <path>]
node scripts/operator/phase9-operator.ts closeout [--json] [--out <path>]
```

The command is **read-only**: it does not write the database, hosted register,
environment, repository or schedules. With no configured evidence window it
does not contact the database at all. It never prints provider keys,
connection strings, prompt text, answers, emails or raw database errors.

Exit codes:

| Code | Meaning |
| --- | --- |
| `0` | Snapshot produced for `paused`, `pending`, `hold` or `widen` (and any `status`). |
| `10` | `closeout` produced `stop` (hard guard or evidence failure; the scheduled workflow fails visibly while still uploading its receipt). |
| `1` | Invalid usage or the command could not run. |

## Evidence window

Window inputs are the non-secret pilot start and brand IDs only; the provider
key is never needed for window derivation or the automatic workflow.

| Input | Meaning |
| --- | --- |
| `PULSE_PILOT_CLIENT_IDS` | Exactly two distinct brand UUIDs. |
| `PULSE_PILOT_START_AT` | UTC `YYYY-MM-DDTHH:MM:SSZ` (optional fractional seconds). |

The fixed window is 28 days from `start`; a 24-hour settlement grace follows.
`closeoutDueAt = start + 28 days + 24 hours`.

| State | Interval | Meaning |
| --- | --- | --- |
| `not_configured` | no valid start + two IDs | No window; pilot stays paused. |
| `scheduled` | `now < start` | Window approved but not open. |
| `open` | `start <= now < start + 28d` | Only interval where the Phase 8 gate could permit pilot collection. |
| `settling` | `end <= now < closeoutDueAt` | Collection blocked; grace for in-flight/committed attempts. |
| `closed` | `now >= closeoutDueAt` | Automatic closeout evaluates evidence. |

## Automatic decision

`outcome` is one closed value, applied in order:

1. `paused` — no valid window; reasons are `pilot_not_configured` or
   `pilot_window_invalid:<config-reason>`.
2. `stop` — configured window has a hard failure:
   `budget_exceeded`, `guard_violation` (non-cohort, non-canonical,
   non-Gemini, post-window-grace attempts, non-canonical run or invalid
   manifest), `hosted_register_invalid` or `hosted_row_failed`.
3. `pending` — window is `scheduled`, `open` or `settling` with no stop.
4. `widen` — window is `closed` and **all ten** requirements pass.
5. `hold` — window is `closed` with missing facts or unmet requirements;
   missing keys are listed. This is the fail-closed closeout result.

Widen requirements:

- `hosted_register_valid`
- `hosted_prerequisites_met`
- `hosted_rows_observed_pass`
- `hosted_coverage_complete` (all six rows × `en`/`zh-HK` × desktop/mobile)
- `pilot_runs_complete` (both brands: at least four completed canonical runs
  created inside the window)
- `pilot_summaries_complete` (both brands: at least four summarized runs, and
  summaries cover every completed canonical run)
- `pilot_attempt_evidence`
- `pilot_cost_evidence` (positive reported collection and classification cost)
- `pilot_no_guard_violations`
- `pilot_within_budget` (committed ≤ $25.00 in micro-USD)

`widen` is a recommendation only. **No process auto-enables the pilot or
changes a schedule.** Acting on it requires separate explicit approval and a
configuration change. `stop` fails the workflow run; `hold` keeps the pilot
paused and lists what is missing.

## Automatic GitHub Actions runner

`.github/workflows/phase9-closeout.yml` runs daily at `03:43 UTC` and on
`workflow_dispatch`. It has `contents: read` permissions and invokes only the
read-only operator closeout command. It writes the receipt and job summary and
uploads `phase9-closeout` artifact (`closeout.json`, `closeout.log`) with
`if: always()`.

Optional configuration for after the pilot is separately approved:

| GitHub configuration | Purpose |
| --- | --- |
| Repository variable `PULSE_PILOT_CLIENT_IDS` | The two non-secret pilot brand UUIDs. |
| Repository variable `PULSE_PILOT_START_AT` | Approved 28-day UTC start. |
| Repository secret `PHASE9_READ_DATABASE_URL` | A **read-only** database connection URL for SELECT-only facts. |

Leave all three unset while the pilot is paused. When unset, the daily run
exits `0` with `outcome: paused`, `pilot_not_configured`, writes the receipt
and never contacts a database. Do not put `OPENROUTER_API_KEY` or any provider
key in GitHub variables or for this workflow.

The read-only facts SQL reads only the existing Phase 8 attempt/run tables,
`pulse_weekly_summary` and `funnel_daily_aggregates`; it selects counts, dates
and micro-USD totals only, account-scoped to the configured brands, and never
selects prompt text, answers, emails or identifiers. The committed register at
`docs/ux/phase6-hosted-acceptance.json` is read with the existing hosted kit
validation/preflight/status functions.

## Operator response

| Outcome | Action |
| --- | --- |
| `paused` | Keep Pulse paused. If the window should start, supply approved IDs/start in the deployment environment (not a new schedule) and configure the optional GitHub variables; never enable collection without the Phase 8 pilot approval. |
| `pending` | Wait for the window; no manual activation or top-up. |
| `hold` | Keep paused. Resolve the listed missing hosted/pilot requirements; restore read-only facts access if `evidence_unavailable`. |
| `stop` | Keep paused; investigate guard/budget/hosted failure before any further use. The workflow run fails with exit 10 so the artifact and summary are available for diagnosis. |
| `widen` | Requires a separate human approval and configuration change; the decision itself changes nothing. |

The hosted evidence pass is still deferred. Do not update
`docs/ux/phase6-hosted-acceptance.json` from this tooling; only dated
`hosted-test` attempts with real prerequisites may change its rows.
