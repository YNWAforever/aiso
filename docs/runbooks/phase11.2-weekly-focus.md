# Phase 11.2 weekly focus runbook

Spec: [weekly focus](../superpowers/specs/2026-12-24-phase11.2-weekly-focus.md) · [Plan](../superpowers/plans/2026-12-24-phase11.2-weekly-focus.md)

## What ships

An opted-in member can see one weekly Home action, open or dismiss it, and review personal history in the notification bell. Visits happen only after a visible page loads. Prefetch, hidden tabs and history reads do not reserve a week. Opening records that the member opened the action. It does not complete the underlying work.

Migration `129_lifecycle_weekly_focus.sql` corrects Traditional Chinese destinations and binds each reminder to its brand. Leave `128` unchanged.

## Release checks

1. Confirm `129_lifecycle_weekly_focus.sql` is the only pending migration.
2. Apply only with the approved owner connection, then verify the ledger, grants and empty reminder tables.
3. Keep `FEATURE_LIFECYCLE_INAPP` unset or `0` in production. The weekly endpoint must return 404.
4. Keep Pulse paused and production lifecycle email disabled. Worker schedules stay `0 9 * * *`, `17 16 * * *` and `47 7 * * 1`.
5. After merge, require a verified release receipt with all 127 shipped migrations recorded.

## Rollback

Turn the in-app flag off and redeploy the previous app if needed. Keep migration 129 and reminder history. Do not edit applied migrations or delete reminder rows.

Hosted acceptance remains 0/6 until a separate evidence pass. Fixture and disposable Neon results are not hosted acceptance.
