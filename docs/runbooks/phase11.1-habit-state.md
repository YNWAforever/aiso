# Phase 11.1 durable habit state runbook

**11.1 preferences, ledger and atomic reservation · 23 December 2026**

Spec: [Phase 11.1 specification](../superpowers/specs/2026-12-23-phase11.1-durable-habit-state.md)
· Plan: [Phase 11.1 plan](../superpowers/plans/2026-12-23-phase11.1-durable-habit-state.md)
· [Phase 11 runbook](phase11-in-app-digest.md)

## State after 11.1

- Migration `128_lifecycle_habit_state.sql` adds `lifecycle_preferences` and
  `lifecycle_reminders`, the atomic weekly reservation function, indexes,
  constraints and least-privilege grants. It creates no rows.
- `FEATURE_LIFECYCLE_INAPP` remains default off. With it off the preference
  route returns 404 and the Settings panel is not rendered.
- When explicitly enabled, the Settings panel can opt the signed-in profile
  into weekly next-move reminders, or turn them off and cancel active weekly
  reservations.
- There is still no digest card, notification write, scheduler, sender or
  email preference. Production lifecycle email remains disabled; existing
  unrelated senders are unchanged.
- Pulse remains paused and hosted acceptance remains `0/6`.

## Migration review and application

Run against the verified owner connection only, with a named approval:

```powershell
npm run migrate -- --verify
npm run migrate -- --dry-run
npm run migrate
npm run migrate -- --verify
```

Expected before apply: `128_lifecycle_habit_state.sql` is the only pending
file. After apply: both tables/functions are present and the ledger records the
file; total shipped/recorded migrations increase from 125 to 126. Do not set
feature flags, send email or alter Worker schedules as part of migration.

## Runtime validation

Read-only checks after deployment:

- `npm run lifecycle:inventory -- --json` still reports
  `emailMasterEnabled:false` and `senderImplemented:false`.
- `npm run phase9:status -- --json` remains `outcome:"paused"`, hosted `0/6`.
- Production alias is READY on the merge SHA with the schema gate reporting all
  migrations recorded and Worker schedules `0 9 * * *`, `17 16 * * *`,
  `47 7 * * 1`.

Do not enable `FEATURE_LIFECYCLE_INAPP` in production as part of 11.1. 11.2
owns the digest/notification delivery path and requires its own approval.
