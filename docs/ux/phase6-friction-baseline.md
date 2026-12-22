# Phase 6 step-friction baseline

**Opened · 22 December 2026**

Related: [Phase 6 specification](../superpowers/specs/2026-12-22-phase6-prove-and-operate-the-loop.md) ·
[Phase 6 plan](../superpowers/plans/2026-12-22-phase6-prove-and-operate-the-loop.md) ·
[Phase 5 baseline](phase5-baseline.md) ·
[release and recovery runbook](../runbooks/guided-operating-loop-rollout.md) ·
[hosted acceptance register](phase6-hosted-acceptance.md)

Baseline build: `3244d9ffb3d9feaf4144371291dc9a537248340d` (PR #382, Phase 5.4
closeout; production receipt verified, 124 recorded migrations, Worker schedules
unchanged, Pulse paused).

## Status

**First dated read: observed (zero rows at the deployment cutoff).** On
22 December 2026 the user approved applying additive migration
`127_funnel_daily_aggregates.sql`. It was applied to production and recorded
in `schema_migrations`; read-only checks confirmed the five columns, primary
key and closed checks, RLS enabled with zero policies, and `aeo_app`
select/insert/update only (no delete). All 125 shipped migrations are
recorded.

PR #384 merged at `d4273af7f42391990f1192c63813bd3e65fa4539` and its release
receipt is VERIFIED: deployment `dpl_CAtHPCi9PGCec89Cw55C7kyTXJPu` READY on
`aiso-kappa.vercel.app`, all 13 CI checks successful, schema gate recorded all
125 shipped migrations, and the deployed Worker schedules are unchanged
(Pulse remains paused).

## What the aggregate measures

- **Write path:** an accepted `POST /api/funnel-events` beacon is validated and
  redacted, metered by the existing per-address rate limit, logged as
  `[funnel]`, and then upserted into `public.funnel_daily_aggregates` by UTC
  day, event name, locale and a bounded canonical variant.
- **Rows:** one row per `(day, name, locale, variant)` with a positive `hits`
  count; increments are atomic (`hits = hits + 1`).
- **Variant:** sorted closed enum fields only. Guided events use the required
  fields from `GUIDED_EVENT_SPECS[name]` plus an optional coarse
  `durationBucket` (not on `guided_legacy_redirect`); core events use only
  closed `provider` / `errorCode` values when present. `attemptId` and
  `scanHash` are never included.
- **Coverage:** accepted `/api/funnel-events` client beacons only. Malformed or
  rejected requests (400) and rate-limited requests (429) write nothing. If the
  rate limiter itself errors, the runtime log line still fails open but the
  aggregate write is skipped. Server-emitted `guided_legacy_redirect` lines
  from `lib/operating-loop/redirect-telemetry.ts` remain runtime-log only and
  are **not** counted in `funnel_daily_aggregates` in 6.1.
- **Privacy:** the table stores no `attemptId`, `scanHash`, URL, email, prompt,
  answer, report content, IP, cookie or other identifier. It is deliberately
  tenant-less, has RLS enabled with no policies, and grants only `aeo_app`
  `select, insert, update`.

## What the numbers can and cannot say

Counts are **directional only**:

- Beacons can be blocked, dropped or rate-limited, and the counter tracks
  accepted beacons rather than unique people or attempts.
- There is no cross-session identity, so the table cannot produce activation,
  completion, conversion or retention rates; it shows activity volume and
  coarse duration buckets by event, locale and day.
- A bucket is an observed count for accepted beacons, never proof of causation,
  user intent or a completed journey. Hosted acceptance claims stay in the
  [hosted register](phase6-hosted-acceptance.md) and are never upgraded by an
  aggregate count.
- Empty or zero rows are not evidence of zero user activity: before traffic
  arrives, or when beacons are blocked, the aggregate is simply empty.

## Read procedure (read-only)

1. Confirm migration 127 is recorded (`npm run migrate -- --verify`). It was
   applied on 22 December 2026 under explicit approval.
2. Merge, deploy and verify the release receipt before taking the production
   read. Do not read a preview database as production.
3. Run the aggregate-only operator view with the read-only application
   connection in `DATABASE_URL`:

   ```bash
   node scripts/observability/friction-report.mjs --from 2026-12-22 --to 2026-12-22
   node scripts/observability/friction-report.mjs --from 2026-12-22 --to 2026-12-29 --json
   ```

   Both flags take inclusive UTC calendar days (`YYYY-MM-DD`, `from <= to`);
   invalid or reversed dates exit non-zero without querying. The report prints
   only `day`, `name`, `locale`, `variant` and `hits`.

## First dated read

| Field | Value |
| --- | --- |
| Read at (UTC) | `2026-12-22T12:33:10.472Z` |
| Production build SHA | `d4273af7f42391990f1192c63813bd3e65fa4539` |
| Range (`from`..`to`, UTC days) | `2026-12-22`..`2026-12-22` |
| Rows / total accepted beacons | **0 rows / 0 accepted beacons** |
| Command | `node scripts/observability/friction-report.mjs --from 2026-12-22 --to 2026-12-22 --json` |
| Output | `{ "from": "2026-12-22", "to": "2026-12-22", "rows": [] }` |
| Evidence class | `production-observation` (aggregate-only, read with the read-only app role) |

The zero is an empty newly-created aggregate immediately after the write path
became READY, not evidence that no journey happened. Beacons are
best-effort and the table had only just been deployed; do not backfill from
runtime logs. Take a later window once traffic has arrived and record it
separately.

## Next checks

- Leave the table in place and take a later dated window after traffic has
  arrived; append it as a separate read rather than editing this first read.
- Re-run the read after the hosted acceptance pass (6.0) to compare step
  volume, locale split and duration buckets; keep every conclusion
  directional and tie any 6.3 fix to a named friction or dead end.
- Keep Pulse paused and Worker schedules unchanged; no aggregate, log or
  measurement step starts or changes Pulse collection.
