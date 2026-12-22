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

**First dated read: pending.** Migration `127_funnel_daily_aggregates.sql` is
additive and requires explicit application approval before it is applied to
production and before the production build depends on it. No aggregate value
is recorded here yet, and none is inferred from runtime-log attempts or
fixtures.

Once migration 127 is recorded and the production deployment is READY, take
the first read and replace the pending line in **First dated read** with the
actual UTC cutoff, build SHA, date range and aggregate-only output.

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

1. Apply migration 127 under the normal migration approval
   (`npm run migrate -- --dry-run`, then `npm run migrate`, then
   `npm run migrate -- --verify`) using the approved target in `.env.local`.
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

**Pending** — migration 127 has not been applied to production and the aggregate
table is not deployed yet. No counts are recorded as of `2026-12-22T10:30:00Z`.

When taken, record:

| Field | Value |
| --- | --- |
| Read at (UTC) | pending |
| Production build SHA | pending |
| Range (`from`..`to`, UTC days) | pending |
| Rows / total accepted beacons | pending |
| Output | pending (aggregate-only; no identifiers exist to print) |

## Next checks

- Take the first read immediately after the 6.1 production deployment and
  record it here; then leave the table in place for a later mature comparison.
- Re-run the read after the hosted acceptance pass (6.0) to compare step
  volume, locale split and duration buckets; keep every conclusion
  directional and tie any 6.3 fix to a named friction or dead end.
- Keep Pulse paused and Worker schedules unchanged; no aggregate, log or
  measurement step starts or changes Pulse collection.
