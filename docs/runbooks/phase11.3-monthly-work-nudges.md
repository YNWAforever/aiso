# Phase 11.3 monthly-close and Work nudges runbook

Spec: [Phase 11.3](../superpowers/specs/2026-12-24-phase11.3-monthly-work-nudges.md) ·
Plan: [Phase 11.3 plan](../superpowers/plans/2026-12-24-phase11.3-monthly-work-nudges.md)

## What ships

`FEATURE_LIFECYCLE_INAPP` (default off) now gates four in-app reminder
touchpoints: weekly next move, monthly close, approval waiting and approved
work awaiting delivery. The bell shows unified personal reminder history.
Monthly-close and Work review/delivery screens show a quiet contextual prompt
when enabled. Cadence caps/interval and state cancellation are enforced in the
ledger/service. No email, scheduler or shared notification change ships.

## Migration 130

- Confirm `130_lifecycle_close_work_nudges.sql` is the only pending file.
- Apply with the approved owner connection; verify ledger records it, new
  `lifecycle_reserve_in_app` execute grant exists only for `aeo_app`, existing
  grants remain, and both lifecycle tables remain empty.
- Expected shipped/recorded total: 128 files. Worker schedules stay
  `0 9 * * *`, `17 16 * * *`, `47 7 * * 1`.

## Release verification

- `GET /api/account/nudges`, `GET /api/account/weekly-focus` and
  `GET /api/account/lifecycle-preferences` return 404 in production while
  `FEATURE_LIFECYCLE_INAPP` is off.
- `npm run lifecycle:inventory -- --json` still reports email master disabled
  and no sender implemented; `npm run phase9:status -- --json` remains paused
  and hosted acceptance `0/6`.
- Release receipt VERIFIED at the merged SHA with the schema gate 128 and
  Worker schedules unchanged.

## Rollback

Keep the flag off and redeploy the previous app if needed. Keep migration 130
and reminder history; do not delete rows or edit applied migrations. Hosted
acceptance remains `0/6` until a separate evidence pass.
