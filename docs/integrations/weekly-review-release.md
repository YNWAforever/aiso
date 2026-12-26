# Weekly reviews · Sprint 20 offline acceptance

Branch `codex/aiso-aip-sprint-20` starts from `cf6a8fab`. This record covers the local weekly-review integration in English and Traditional Chinese (Hong Kong). Live providers stay off.

**Decision** — Ready for a private, fixture-only walkthrough once the checks below pass on the candidate commit. Hold any connected pilot or deployment. Automated checks do not constitute human approval or vendor certification.

## Findings and fixes

- A calendar day from a PostgreSQL DATE column was converted to local midnight by the driver. For a Hong Kong process, 20 December became 19 December at 16:00 UTC. This held a complete report as missing search evidence. The executive report query now emits the exact ISO calendar day. No stored report, approval, hash or printed representation is rewritten. The strict evidence check remains in force. An older report with a shifted date must be regenerated from the original eligible data and approved again if still needed.
- Revoke could previously submit on the first Enter key. Replacing or revoking an enabled grant now requires a second, explicit confirmation. Cancel is first in the dialog. Escape returns focus to the invoking control. The dialog retains the original revision, so a concurrent change cannot be overwritten.
- Permission settings come first and offline diagnostics are collapsed. The review and work monitor remount on scope changes, discard superseded reads and recheck access on return to the tab. An interrupted answer load has an inline retry without repeating the job request.
- No new migration is needed. The latest dependency remains 146. No ranking, allocation, cost or provider thresholds were changed.

## Acceptance evidence

Use the [original checklist](../handovers/assistant-integration-v2/CHECKLIST.md) as the scope. Unit files below are in [the weekly-review suite](../../__tests__/weekly-review/). The [Chrome harness](../../tests/weekly-review/browser.spec.ts) renders application components and invokes real private routes with local identities. It blocks non-local requests. The [PostgreSQL harness](../../tests/weekly-review/postgres.spec.ts) reuses the fixture prerequisites and real SQL handlers on independent connections.

| Check | Evidence and pass condition |
| --- | --- |
| Default off | `page.test.tsx` compares the enabled and disabled private report. The local built-server smoke check expects 404 with no-store and a skipped authorised worker. No scanner, sharing or publishing entry point was added. |
| Account, brand and member isolation | `access.test.ts`, `evidence.test.ts` and `coordination.test.ts` reject wrong owners, brands and roles. The browser removes controls and answer excerpts when access changes. |
| Report eligibility | `access.test.ts` covers approval, kind, hash, period and domain. The PostgreSQL fixture verifies that the stored search end day matches the weekly period. |
| Data quality | `project.test.ts` and `access.test.ts` distinguish incomplete days, explicit zeroes, currency mismatches, absent classification and limited coverage. |
| Business and visibility evidence | `project.test.ts`, `evidence.test.ts` and the browser separate 18 mentions, 12 absences and two unclassified responses. The figures do not establish attribution. |
| Adapter boundary | `worker.test.ts`, `creative-max.test.ts` and `outcomes.test.ts` restrict input to five counts, validate structured results and check controlled failures without a live transport. |
| Concurrent requests and retries | Six concurrent workers use the same fixture release. The native test requires one persisted draft, one submission, one read, one accepted decision and one work ID. `worker.test.ts` and `recovery.test.ts` cover ambiguous responses and bounded reads. |
| Revocation | `worker.test.ts` covers revocation during a read. Browser approval history disappears after revocation. Stale confirmation returns a conflict without applying the old grant. |
| Private output | `access.test.ts` checks public sharing. `page.test.tsx` and print emulation keep the private panel out of the report. The browser verifies redacted offline downloads. |
| Bilingual review | In each language, inspect evidence, return, dismiss, accept and reload. The harness also exercises work, outcomes, scheduling, monitoring and recovery. |
| Rollback and upgrade | The native harness installs weekly migrations 131–146 on fixture prerequisites and upgrades a populated 133 fixture through 146. It preserves a historical measurement, appends another and verifies feature-off and re-enable behaviour. |

## Human acceptance still required

| Owner | Walkthrough or decision | Exit condition |
| --- | --- | --- |
| Product lead and one reviewer per locale | Use disposable records. Grant access, inspect answers, decide, assign work, measure, then cancel and confirm revocation. Repeat with keyboard and a narrow viewport. | Record reviewer, date, language, build and any blocking issue. Both languages need an explicit decision. |
| Operations lead | Review the trial evidence rule, transfer tie-breaker, one-claim correction, escalation and recovery windows. | Record which rules are acceptable and which require revision. Local sample results cannot establish business impact. |
| Engineering and QA | Run the checks below and review failed, skipped and incomplete items. Rehearse permission loss, stale requests and rollback. | No unresolved blocker in the agreed offline scope. A hosted sign-in and full hosted schema rehearsal remain outside this scope. |
| Integration owner | Obtain an approved vendor contract, sandbox access, data scope, spend controls and separate authority for a connected test. | Hold provider activation until a separately authorised interoperability test and release review. |

Automated axe checks cover visible permission, draft, monitor and customer panels in both languages at 320 CSS pixels. They supplement manual checks for reading order, assistive technology, translation quality and keyboard focus. Record any incomplete rules alongside the automated results.

## Reproduce locally

Use Node 24, locked dependencies, a local Chrome installation and the repository's CI network guard. Keep database URLs, vendor credentials and provider flags out of the environment. Run the [reference checks](../handovers/assistant-integration-v2/README.md) first. Then run these commands from the worktree. Set `CI=1`, `NEXT_TELEMETRY_DISABLED=1` and `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` for the current process.

~~~sh
node node_modules/vitest/vitest.mjs run --config tests/weekly-review/postgres.config.ts
node node_modules/vitest/vitest.mjs run --config tests/weekly-review/vitest.config.ts --testTimeout=600000 --hookTimeout=180000
node node_modules/vitest/vitest.mjs run --exclude '__tests__/integration/**' --maxWorkers=6 --testTimeout=120000 --hookTimeout=120000
npm run typecheck
npm run audit:text
npm run lint
~~~

The opt-in PostgreSQL test is specific to the local Windows Docker Desktop Linux engine. It requires an already cached `postgres:16` image, uses `--pull=never`, ephemeral credentials and an ephemeral loopback port, and keeps database storage in memory. It checks the fresh database name, server version and absence of existing account tables. Cleanup verifies the generated label and stops only the test container. The PostgreSQL test is separate from the ordinary unit and browser commands.

Use the offline font fixture for the local Next.js build. Hosted integration tests, provisioning, delivery, billing, deployment and vendor calls are outside this procedure. The generated verification record, screenshots and redacted evidence live in `artifacts/weekly-review-s20/` and are excluded from Git.

## Rollback

Disable `FEATURE_WEEKLY_REVIEW`, stop separate worker invocations and clear the recovery allowlist. Leave the private ledger and approved reports intact. Check that the private routes return 404 without caching, the authorised worker skips and the report remains readable. Before re-enabling, review active grants and revoke any that should no longer apply. Do not replay uncertain submissions.
