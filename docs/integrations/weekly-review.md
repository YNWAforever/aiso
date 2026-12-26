# Private weekly reviews

Sprint 4 adds assignment and deadline controls, in-app escalation, multiple weekly outcomes, customer monitoring and a four-case offline MCP workflow check. The application uses deterministic local rules or an in-process simulator. Neither mode makes a third-party request. Granting permission, preparing a review, recording a decision and completing editorial work leave the executive artifact unchanged. They do not publish, send messages or start a paid retest.

## Access and setup

- `FEATURE_ENTERPRISE_OS=1` and `FEATURE_WEEKLY_REVIEW=1` are both required. The weekly flag defaults off. The database dependencies are the existing enterprise, work-item and visibility schemas followed by migrations `131_weekly_reviews.sql`, `132_weekly_review_processing.sql`, `133_weekly_review_work.sql` and `134_weekly_review_coordination.sql`. These were exercised only in disposable PGlite databases.
- An enterprise manager opens Assistant → Connections for an owned brand. When Assistant is unavailable, Executive reports exposes the same control. The manager specifies canonical daily analytics URLs and a single currency. A grant lasts 30 days. The five-count offline simulation needs a separate opt-in.
- An editor or manager selects **Use last full week (UTC)** to fill the existing date fields. The report must pass its existing approval workflow. The review checks the owned artifact, stored hash, active approval, expected domain, preceding complete Monday–Sunday period at generation time, and 72-hour freshness limit.
- Search Console must still be bound to the brand with seven property days. Analytics must reconcile against all approved business totals with one midnight UTC record per agreed page and day, including explicit zeroes. Missing, duplicated, shifted, changed or mixed-currency evidence holds the release.
- An editor or manager requests one recommendation. Active account approvers may accept for review, return, or dismiss it. A changed decision advances the version and appends history. A manager replacing or revoking access stops pending work and blocks prior drafts. Reconnection cannot resubmit the same approved version.

## From acceptance to an outcome

1. An account approver chooses **Accept for review**. Acceptance records a versioned decision and creates no work by itself.
2. An enterprise editor or manager opens the approved report and selects **Create work item**. The server assigns the item to the creator. The initial due date is seven days later or the UTC grant expiry date, whichever comes first. The task, source and private ledger entry commit together under the account lock. A repeat request returns the same item.
3. **Open work item** leads to the brand’s Actions queue. The assigned editor or an enterprise manager can start, complete and measure the review. Each transition requires the current grant revision, acceptance version and item revision. Completion is an editorial milestone. It supplies no deployment attestation.
4. Once a later full week has an approved executive report, select **Check for a later report**. The server looks for the earliest unmeasured eligible week starting after completion, choosing its newest approved artifact. The follow-up must pass the current 72-hour release gate, source controls, domain and Search Console continuity checks. If it is unavailable, the item stays completed. Later report IDs and totals cannot be supplied by a caller.
5. Select **Check for another week** when a subsequent report is available. Each successful measurement freezes the report reference and its local totals. Selecting a week compares that week with the original baseline. The table shows clicks, impressions, sessions, conversions, unknown counts and the change in classified mention rate in percentage points. A limited sample or zero classified answers suppresses the rate comparison. Gaps between measurements are labelled. A missed week never becomes a zero. Changes are descriptive and may reflect differences in samples or other factors.

The 72-hour gate applies to creating new work and choosing a new follow-up. An already accepted item can be tracked after its original report ages out while the same grant, active approver, exact approval, brand and enterprise access remain valid. A replacement grant or decision cannot inherit that item. Changing the decision stops tracking, even if someone accepts the recommendation again. A new report version can start new work.

The private path uses the reserved `agent-recommendation` source and `stored-recommendation.v1` rule on `evidence_work_items` and `work_item_sources`. Generic draft submission still rejects browser-supplied recommendation sources. The weekly queue owns those items separately from the site-edit and change-set flows. Migration 133 adds an append-only event ledger and narrows the existing visibility completion trigger to exclude weekly editorial work. Ordinary work retains its existing trigger behaviour. The private items are excluded from general task links, the platform work directory, and monthly report counts and titles.

## Assignments and escalation

Managers can change the owner and UTC deadline of open work in Actions. The assignee must be an active editor or manager from the same account. The deadline must be a calendar date between today and the original grant expiry date. Expiry still takes effect at its exact timestamp. Each assignment change advances the native item revision and appends the actor, time, previous owner and date, and new owner and date to the private ledger. A stale or unchanged submission returns a conflict.

An assigned editor or manager may request manager review. The queue also flags work automatically on the day after the deadline or when its owner loses the required role. These conditions are evaluated on read and need no scheduler. A manager can acknowledge the current reason. Acknowledgement does not change the deadline or mark work complete. A new assignment resets the escalation. A newly unavailable owner can require attention after a missed deadline was acknowledged. No emails, messages or webhooks are sent.

Migration 134 keeps existing work events, replaces the single-event key with a row identifier, and enforces one creation, start and completion per job and work item. New assignments and escalations are unique by item revision. Measurement uniqueness is per reporting week, including measurements created before the upgrade. No historical source is reconstructed.

## Monitoring

**Actions → Weekly review activity** refreshes on focus, every minute in visible tabs and on demand. It counts processing jobs, delayed jobs, uncertain receipts, stopped jobs and drafts awaiting decisions within the release window. The delayed count is a subset of processing. A lease expiry or a queued or waiting state unchanged for two minutes marks a job delayed. Up to ten recent exceptions link to their original reports. The queue prioritises escalations and open work, then recent changes. **My work** filters the displayed set of up to 50 items.

**All customers** opens the manager-only portfolio. The service reads active client brands in the signed-in account, 50 per page. It shows permission health, open work, overdue items, unacknowledged escalations, job alerts, pending decisions and measured items. Permissions expiring within seven days are flagged. A disconnected, invalid or expired grant exposes no work totals. The endpoint `GET /api/dashboard/weekly-reviews?page=0` accepts a page number only. No caller can select an account or provide a list of client IDs.

The existing dashboard endpoint accepts GET `?monitor=1` and the JSON operations `createWork`, `assignWork`, `escalateWork`, `acknowledgeWork`, `startWork`, `completeWork` and `measureWork`. The session determines account, actor and role. The monitor returns no adapter receipts, prompts, answer text or upstream responses.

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

The connection panel runs an offline check on load and on demand. Before each operation the local JSON-RPC fixture negotiates the repository’s `2025-06-18` protocol, receives the initialized notification and returns its complete, pinned two-tool catalogue. The adapter validates response IDs, capabilities, schemas, allowance and structured results. A partial list, duplicate or changed tool, error response or foreign ID cannot authorize a result. The fixture has no network transport or live fallback.

Managers can also select **Test offline workflow**. The `diagnose` operation takes no custom input. It runs four fixed examples through the in-process fixture and checks acknowledgements, unique references and the expected action for each result. Negotiation times out after 1.5 seconds and the complete diagnostic after four seconds. It creates no review jobs and discloses no receipt or customer facts.

An offline pass establishes compatibility with the fixture only. No external discovery, access token, paid budget or real CreativeMax tool contract has been configured or verified. A future connector will require a reviewed vendor catalogue, explicit identity mapping, allowance, retention policy and reconciliation contract.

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

Install Playwright Chromium or set `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` to a local executable. The browser harness bundles the application panels and report body, routes browser requests to the real handlers, and executes captured post-response callbacks with test sessions and in-memory PostgreSQL. It writes screenshots to `artifacts/weekly-review-s4/`. Each locale exercises assignment, escalation, acknowledgement, customer monitoring and work completion. A separately seeded historical item starts with two measurements and receives a third from an approved report. The harness does not establish hosted sign-in, multi-connection PostgreSQL contention, a deployed scheduler or live provider compatibility.

## Rollback

Set `FEATURE_WEEKLY_REVIEW=0` to hide the panels and stop new review work. Clear the recovery allowlist and stop any separately configured invocations. Retain migrations and private records. Revoke relevant grants first if old work must stay blocked after re-enabling. Leave the feature off for earlier application versions that assume one measurement per item.
