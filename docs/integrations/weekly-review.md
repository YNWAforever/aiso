# Private weekly reviews

Sprint 2 separates review processing from the dashboard. The application uses either deterministic local rules or an in-process simulator. Neither mode makes a third-party request. Granting permission, preparing a review and recording a decision do not change the executive artifact, publish content or send messages.

## Access and setup

- `FEATURE_ENTERPRISE_OS=1` and `FEATURE_WEEKLY_REVIEW=1` are both required. The weekly flag defaults off. The database dependencies are the existing enterprise schema followed by migrations `131_weekly_reviews.sql` and `132_weekly_review_processing.sql`. These were exercised only in disposable PGlite databases.
- An enterprise manager opens Assistant → Connections for an owned brand. When Assistant is unavailable, Executive reports exposes the same control. The manager specifies canonical daily analytics URLs and a single currency. A grant lasts 30 days. The five-count offline simulation needs a separate opt-in.
- An editor or manager selects **Use last full week (UTC)** to fill the existing date fields. The report must pass its existing approval workflow. The review checks the owned artifact, stored hash, active approval, expected domain, preceding complete Monday–Sunday period at generation time, and 72-hour freshness limit.
- Search Console must still be bound to the brand with seven property days. Analytics must reconcile against all approved business totals with one midnight UTC record per agreed page and day, including explicit zeroes. Missing, duplicated, shifted, changed or mixed-currency evidence holds the release.
- An editor or manager requests one recommendation. Active account approvers may accept for review, return, or dismiss it. A changed decision advances the version and appends history. A manager replacing or revoking access stops pending work and blocks prior drafts. Reconnection cannot resubmit the same approved version.

## Background execution and recovery

The private dashboard endpoint is `/api/dashboard/clients/[clientId]/weekly-review`. GET reads the connection or exact review. POST accepts `grant`, `revoke`, `request`, `decide`, `check` and `close`. The legacy `advance` operation can wake the same worker. The dashboard uses read-only polling. Every write requires the current permission revision. Decisions also require the current version. Managers must supply the observed poll count to reconcile.

Local proposals still complete immediately. For the simulator the server commits a unique queued job and returns HTTP 202. Next.js `after()` runs a bounded worker after the response. This works without an open tab. An interrupted callback can leave work for the recovery endpoint.

| State | Recovery behaviour |
| --- | --- |
| Queued | An atomic claim permits a single submission by the original active editor or manager. |
| Submitting or reading | A worker owns a 30-second lease. Stale completions cannot write. An expired lease goes to reconciliation. |
| Waiting | Only the stored receipt can be read. The next read must wait at least one second. |
| Reconcile | A manager may check the same receipt while reads remain, or close without a draft. No automatic resubmission. |
| Held, failed or budget hold | Stop. No result is released. Closing an unresolved job is final for this report version. |
| Draft | The host verified the action, owner and evidence against the approved local counts. |

There are at most six status reads across automated processing and manual checks combined. Each adapter operation has a four-second timeout. An uncertain submission without a valid receipt cannot be retried. Grant changes and job transitions are recorded in the private event log without prompts, answer text or provider responses.

### Recovery endpoint

`GET /api/cron/weekly-reviews` uses the existing cron bearer secret. It rejects query parameters and takes only account UUIDs from the server-side comma-separated `WEEKLY_REVIEW_RECOVERY_ACCOUNTS` allowlist. An empty list disables the sweep. The endpoint uses the original requesting profile, current grant revision and exact release. It processes at most 20 due jobs with a 45-second budget, and returns only counts. The cron ledger records the outcome. There is no new live schedule, hosted queue or call to the other automation routes. Recovery after a lost callback requires a separately configured invocation of this endpoint.

## Private answer excerpts

`FEATURE_CLOSED_LOOP_VISIBILITY=1` enables sample indexing for new seven-day executive reports when weekly reviews are enabled. Manual and scheduled generation preserve the same ordering of up to 500 accepted canonical or retest observations that produced the totals. The index is committed in the same transaction as the report. It stores only scoped identifiers, ordinal, classification and a fingerprint. No prompt or answer text is copied into the report or index.

A verified private draft and current visibility entitlement are required to read excerpts. The answer panel requests `artifactId`, `hash`, `revision`, `group` and a zero-based `page` through the same GET handler. It shows six answers per page, separating missing mentions, mentions and unknown classifications. It reads the original accepted observation and checks its domain and fingerprint. A changed or unavailable answer stays unavailable. It is never replaced by a newer answer. Old reports without an index retain their aggregate evidence link. Answer excerpts never enter the adapter input, print output, public portal or report export.

## CreativeMax MCP preparation

`lib/integrations/weekly-review/creative-max.ts` models two local fixture operations, with an exact input schema for each. The operation names are illustrative. A submission receives only `present`, `classified`, `unknown`, `included` and `available`. A status read receives only an opaque reference. The host rejects changed schemas, nonzero cost, invalid counts, error envelopes, free-text instructions, mismatched references and proposals that conflict with the local decision rule.

Only the in-process simulator is bound. No external discovery, transport, access token, paid budget or real CreativeMax tool contract has been configured or verified. A future connector will require an approved catalogue, identity mapping, allowance, retention policy and reconciliation contract.

## Local verification

Use Node 24.x and the locked dependencies. Set `CI=1` for the network guard. The [handover reference checks](../handovers/assistant-integration-v2/README.md) are independent of these application tests.

```sh
node node_modules/vitest/vitest.mjs run __tests__/weekly-review --maxWorkers=2
node node_modules/vitest/vitest.mjs run --config tests/weekly-review/vitest.config.ts
npm run typecheck
npm run lint
npm run audit:text
npm run test:unit -- --maxWorkers=4
```

Install Playwright Chromium or set `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` to a local executable. The browser harness bundles the application panels and report body, routes browser requests to the real handlers, and executes captured post-response callbacks with test sessions and in-memory PostgreSQL. It writes screenshots to `artifacts/weekly-review-s2/`. Separate tests cover the server-rendered report, competing workers, lost callbacks, scheduled reports, transaction rollback, receipt limits and changed evidence. The harness does not establish hosted sign-in, multi-connection PostgreSQL contention, a deployed scheduler or live provider compatibility.

## Rollback

Set `FEATURE_WEEKLY_REVIEW=0` to hide the panels and stop new review work. Clear the recovery allowlist and stop any separately configured invocations. Retain migrations and private records. Revoke relevant grants first if old work must stay blocked after re-enabling. Do not roll back to a worker that does not understand queued jobs while the feature is on.
