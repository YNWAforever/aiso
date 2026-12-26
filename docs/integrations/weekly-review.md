# Private weekly reviews

Sprint 1 adds a private decision beside an approved executive report. The executive artifact, portal, export, scanner and existing approval flow retain their own data and behaviour. No component in this workflow contacts an external service. The offline simulator is the only adapter wired into the route.

## Access and rollout

The application requires both `FEATURE_ENTERPRISE_OS=1` and `FEATURE_WEEKLY_REVIEW=1`. The latter defaults off. The additive `supabase/migrations/131_weekly_reviews.sql` depends on the existing enterprise schema and should be reviewed before any rollout. This sprint tests it in memory only.

1. An active enterprise manager opens Assistant → Connections for an owned brand. Brands without Assistant use the same control in Executive reports. Enter the canonical page URLs used for daily analytics and a single currency. A permission lasts 30 days. Leaving the checkbox clear keeps the recommendation entirely within the local rules engine.
2. An editor or manager chooses **Use last full week (UTC)** in Executive reports. It fills the existing date fields without submitting. The report still requires approval through the existing workflow. Open its private report link to see the weekly review.
3. A request needs an exact approved artifact ID and stored hash, matching brand domain, the complete previous UTC Monday through Sunday relative to generation, and a snapshot no older than 72 hours. The server verifies the current Search Console binding and compares all seven property totals and all analytics page-days against the approved aggregates. One midnight UTC row per configured page per day is required. A quiet day needs explicit zeros. Missing days, mixed currencies, duplicates and changed totals hold the review.
4. An editor or manager can prepare one recommendation for that release. Active account approvers can accept for review, return or dismiss it. An updated decision appends history and advances the version. No decision publishes, messages, edits content or changes the report. The evidence link leads to the AI visibility section of the same private report.
5. A manager can revoke or replace access. This stops pending jobs and prevents access to older drafts. A new grant cannot submit the same report version again. A stale or otherwise ineligible release no longer exposes its history. Retained records follow the associated report and client lifecycle.

## Private protocol

`/api/dashboard/clients/[clientId]/weekly-review` uses the existing enterprise guard and non-cacheable responses. A GET without query parameters reads the connection. A GET with `artifactId` and `hash` reads the private review. JSON POST operations are `grant`, `revoke`, `request`, `advance` and `decide`. Each mutation requires the current permission revision. A decision also requires the current review version. Account and actor come from the session. The route accepts no arbitrary tools, endpoints, prompts, result references or evidence selectors.

The unique key is the account and brand installation, artifact, approved hash and workflow. The server commits a lease before dispatch. Status advances on authenticated requests from the open review panel and resumes on reload. It is not a scheduled background service. There is a one-second minimum delay, a four-second operation timeout, a 30-second lease and at most six status reads. Uncertain receipts, timeouts, unknown statuses and expired leases stop for reconciliation. Do not resubmit or clear the key. Inspect the original job and its private transition history under authorised access.

The simulation requires a separate opt-in. Its only input fields are `present`, `classified`, `unknown`, `included` and `available`. The host rejects nonzero cost, mismatched capabilities, unapproved fields, foreign references and results that disagree with the deterministic action, owner or evidence. The simulator's opaque receipt format is private to that implementation. A future CreativeMax MCP integration needs a separately reviewed contract, consent model, allowance and reconciliation process. This sprint includes no way to enable a live connection.

## Local checks

Use Node 24.x and the locked dependencies. Set `CI=1` so the unit fetch guard is active. Run the reference demos and tests separately as described in the [handover](../handovers/assistant-integration-v2/README.md).

```sh
node node_modules/vitest/vitest.mjs run __tests__/weekly-review --maxWorkers=2
node node_modules/vitest/vitest.mjs run --config tests/weekly-review/vitest.config.ts
npm run typecheck
npm run lint
npm run audit:text
npm run test:unit -- --maxWorkers=4
```

The browser test requires installed Playwright Chromium or `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` pointing to a local Chromium executable. It bundles the real panels and report body with application CSS, routes browser requests to the actual handlers with a test session, and creates a fresh in-memory PGlite database using the enterprise fixture and application role. Screenshots go to `artifacts/weekly-review/`. Separate rendering tests exercise the Next.js report page. These checks do not cover hosted sign-in, multi-connection PostgreSQL contention or a live provider.

## Rollback

Disable `FEATURE_WEEKLY_REVIEW` to hide both panels and deny review API access, including status advances. There is no independent worker to stop. If access should remain withdrawn when the feature returns, revoke the relevant grants before disabling it. Preserve the grant, job and audit tables. No destructive rollback or report rewrite is required.
