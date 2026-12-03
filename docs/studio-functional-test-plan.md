# Studio functional test plan and execution record

**4 December 2026.** The initial Studio matrix passed 1,196 checks. Release testing found a lost sign-in destination, changes to published offer terms that could pass approval, and a duplicate paragraph in the CMS handoff. The [pre-production checks](#pre-production-checks) cover the fixes. Signed-in hosted acceptance requires an owner session.

The plan covers all eight pages under `/{lang}/dashboard/{clientId}/studio`. It follows a buyer question through drafting, CMS verification and results review, and exercises the chat, evidence, document, connection and reporting functions that support that work.

## Acceptance cases

| ID | Function | Exercise | Pass condition | Primary executable evidence |
| --- | --- | --- | --- | --- |
| S01 | Home and access | Open Studio for an active owned brand, change brand, follow a task link, and exercise the disabled rollout, missing brand, failed read, and staff-grant cases. | The correct brand and task appear. A task link prefills the composer. Ineligible access stops before evidence reads, and a read failure shows a retry. | [Home route tests](../__tests__/conversation-studio-page.test.tsx), [secondary pages](../__tests__/conversation-studio/secondary.test.tsx), [staff grants](../__tests__/conversation-studio/staff-gate.test.ts) |
| S02 | Saved chat and sources | Ask a saved-evidence question, open citations and the inspector, attach an approved source, create a separate brief, and repeat with missing evidence. | A reply identifies the records used. The brief and attachment belong to the selected turn. Missing evidence stays explicit. | [Chat browser cases](../tests/e2e/conversation-studio.spec.ts), [attachments](../__tests__/conversation-studio/attach.test.ts) |
| S03 | Live answers | Submit a turn, stream an answer, interrupt it, simulate one provider failing, and exhaust the allowance. | Live output is distinguishable from saved evidence. Readback recovers a committed turn. A partial answer is labelled and an exhausted allowance still permits saved chat. | [Live route](../__tests__/conversation-studio/live.test.ts), [continuous chat](../tests/e2e/studio-continuous-chat.spec.ts) |
| S04 | Threads | Create a discussion, send a follow-up, reload, search, branch, pin, share, archive, undo, and restore. Open from a second viewer and change brand. | History survives reload, branch provenance points to the selected turn, shared readers cannot edit, and private history remains scoped. | [Thread routes and SQL](../__tests__/conversation-studio/threads-sql.test.ts), [shell browser cases](../tests/e2e/studio-shell.spec.ts) |
| S05 | Actions and work items | Confirm a scan, generate suggestions for a selected scan, prepare a monthly report, and save a suggestion as a draft. Simulate refusal, pending work, and a lost acknowledgement. | A confirmed action uses its selected brand, scan or month. The UI distinguishes pending, failed and unknown outcomes. Retrying a failed conversation save does not repeat the paid action. | [Action browser cases](../tests/e2e/studio-action-outcomes.spec.ts), [work-item drafts](../__tests__/conversation-studio/work-item-draft.test.ts) |
| S06 | Documents and export | Read approved documents and output versions. Export a saved turn with a connected, disconnected and revoked Google Drive fixture, then exercise a repeated export. | The correct version and work item open. An acknowledged export yields a Google Doc link. A lost response remains unknown without creating another Doc. | [Documents page](../__tests__/conversation-studio/secondary.test.tsx), [export service](../__tests__/conversation-studio/drive-export.test.ts), [export API](../__tests__/api/google-drive-export-route.test.ts) |
| S07 | Connections and research tools | Open connection status, request Search Console data, research a keyword, and inspect a page using provider fixtures. Exercise disabled settings, bad inputs, quota and provider errors. | Reads show the saved connection status. Explicit requests use the owned brand and selected settings. Unavailable results and quotas have distinct outcomes. | [Search Console](../__tests__/conversation-studio/gsc-route.test.ts), [keyword research](../__tests__/conversation-studio/dfs-route.test.ts), [page research](../__tests__/conversation-studio/firecrawl-route.test.ts) |
| S08 | Overview, Weekly and Tools | Open saved overview cards and weekly results, compare two weeks, try one or zero weeks, and follow allowed tool links. | Values and dates come from saved data. Insufficient coverage leaves the change unknown. Links follow the brand and available features. | [Overview SQL](../__tests__/conversation-studio/overview-sql.test.ts), [weekly comparisons](../__tests__/conversation-studio/weekly-view.test.ts), [shell navigation](../tests/e2e/studio-shell.spec.ts) |
| S09 | Improvement selection and drafting | Start from a Search Console query, a Pulse miss, or a manual question. Select the page and offer, edit, save, and reload. Try a resolved miss, an ambiguous offer, a changed source and an explicit paid rewrite with a mock provider. | The original demand receipt survives. A comparable newer mention retires a miss. Ambiguous evidence requires a choice. A repeated rewrite request spends at most once, and the approved offer terms survive editing. | [Demand selection](../__tests__/conversation-studio/improvement-starts.test.ts), [real Studio actions](../__tests__/conversation-studio/page-improvements.test.tsx) |
| S10 | CMS handoff and verification | Approve and copy the edit, publish only part of it in fixture HTML, then publish the full edit. Regroup paragraphs, use an inline link, change a fee, and correct the old answer. | Full verification requires the approved wording and destination at the intended placement. The old answer blocks a correction. Rechecking preserves the first verified date and links the replacement to the original. | [HTML verification](../__tests__/conversation-studio/buyer-section.test.ts), [four browser journeys](../__tests__/conversation-studio/buyer-section-browser.test.tsx) |
| S11 | Results and history | Compare periods around verification, change the binding, omit a goal, report a measured zero, vary AI collection conditions, and open a history list of exactly 20 items. | The original query and page totals stay separate. Unknown and zero remain distinct. Only comparable AI observations pair. Goal review respects the window and the history link requires another item. | [Results and history](../__tests__/conversation-studio/page-improvements.test.tsx), [goal counts](../__tests__/conversation-studio/goal-results.test.ts) |
| S12 | Bilingual interaction and accessibility | Use English and zh-HK with keyboard and Chinese input composition. Open and dismiss dialogs, follow a long reply on mobile, and exercise light and dark layouts. | Composition does not submit prematurely. Focus returns to the invoking control, the composer leaves the last reply visible, and checked views meet their axe, target-size and reflow assertions. | [Shell accessibility](../tests/e2e/studio-shell.spec.ts), [reply scrolling](../tests/e2e/studio-reply-scroll.spec.ts) |
| S13 | Internal assistant connection | Exercise the gated Studio MCP token and tool routes with a fixture member. Request an allowed tool and a disallowed operation. | The token is scoped to the member and brand. Allowed reads return bounded data and rejected operations follow the recorded denial path. | [Token endpoint](../__tests__/api/mcp-token-route.test.ts), [transport](../__tests__/api/mcp-transport.test.ts), [tool execution](../__tests__/conversation-studio/mcp-execute.test.ts) |

## Run locally

Use Node 24, the repository lockfile dependencies, an installed Playwright Chromium browser, and a production build of the candidate. From a fresh checkout run `npm ci`, `npx playwright install chromium`, and `npm run build`. The commands below run from the repository root in PowerShell. Each test run should finish successfully before the next step.

```powershell
$env:TZ = 'UTC'
$env:STUDIO_HTML_DIR = '.next/studio-functional-test'
$env:STUDIO_BROWSER_CHECK = '1'
$env:E2E_FIXTURE_MODE = '1'
Remove-Item Env:CI, Env:START_DEV_SERVER -ErrorAction SilentlyContinue
node -e "const fs=require('node:fs'),p=require('node:path'),d=process.env.STUDIO_HTML_DIR,c='.next/static/chunks',files=fs.readdirSync(c).filter(f=>f.endsWith('.css')).sort(); if(!files.length) throw Error('Build CSS missing'); fs.mkdirSync(d,{recursive:true}); fs.writeFileSync(p.join(d,'build.css'),files.map(f=>fs.readFileSync(p.join(c,f),'utf8')).join('\n'))"

$cases = @('studio','__tests__/api/google-drive-export-route.test.ts','__tests__/api/mcp-token-route.test.ts','__tests__/api/mcp-transport.test.ts','__tests__/api/outcomes.test.ts','__tests__/integrations/outcome-input.test.ts','__tests__/integrations/outcome-store.test.ts')
node node_modules/vitest/vitest.mjs run @cases --exclude '__tests__/integration/**' --maxWorkers=3 --reporter=json --outputFile=.next/studio-functional-test/vitest.json

$specs = @('tests/e2e/conversation-studio.spec.ts','tests/e2e/studio-continuous-chat.spec.ts','tests/e2e/studio-action-outcomes.spec.ts','tests/e2e/studio-shell.spec.ts','tests/e2e/studio-reply-scroll.spec.ts')
$env:PLAYWRIGHT_JSON_OUTPUT_NAME = '.next/studio-functional-test/playwright.json'
node node_modules/@playwright/test/cli.js test @specs --project=chromium --project=mobile --workers=3 --reporter=json --output=.next/studio-functional-test/browser-output
```

Vitest runs production route and action code with synthetic identities. Persistence tests execute SQL in PGlite. Its buyer-page suite drives the actual editor in Chromium in both languages at both device sizes. The five Playwright specs exercise production React components with local navigation, persistence or HTTP fixtures and compiled application CSS. The `mobile` project emulates a Pixel 5 in Chromium.

To run the complete local unit suite including the four browser journeys, keep `STUDIO_BROWSER_CHECK=1` and use `npm run test:unit`. On Windows, the 15 POSIX deployment-script tests run in the Linux PR gate. The sign-in regression also runs against a started production build in the PR browser job.

## Hosted acceptance

Use a designated test brand and disposable page for these checks. Record the environment, locale, timestamp and redacted evidence reference for each. Avoid storing session cookies or tokens in the report.

| Check | Procedure | Evidence required to pass |
| --- | --- | --- |
| Signed-out Studio link | Open the brand’s Studio URL in a fresh browser session. Inspect the first redirect and its decoded `next` value. Repeat in en and zh-HK. | The login page uses the requested language and `next` preserves the brand’s Studio path. |
| Owner sign-in and database | Sign in through the deployed entry point, open the owned brand in zh-HK, save a discussion, and reopen it in a fresh session. | The same saved turn opens for that owner. The hosted schema verification records migrations 115–118. |
| External connections | On a configured test brand, obtain approval for live calls, submit one model or research request per configured provider, and export a saved turn to a disposable Google Doc. | The receipt matches the provider request and the test member can open the returned document. |
| CMS publication and business outcomes | Publish the approved edit to a controlled CMS page, verify the public URL, then review an elapsed measurement window with known data. | The checked HTML contains the approved wording and destination. Search and goal counts reconcile to the source for the same page and dates. |

## Execution record

Tested on 4 December 2026 (Hong Kong time) in the `feat/studio-outcomes` working tree based on `9d637a6e8770`, including its local Studio changes. The run used Node 24.22.3, Vitest 4.1.11 and Playwright 1.60.0. The hosted check used the deployed Vercel site. Its deployed revision was unverified.

| Test layer | Observed result |
| --- | --- |
| Studio and supporting Vitest suites | 864 passed in 81 files with zero skips and failures. Of these, 628 covered Studio modules and routes, 98 covered components and the home page, 94 covered supporting APIs and integrations, 40 covered other Studio regressions, and 4 drove the buyer-page workflow in Chromium. |
| Four buyer-page journeys included above | In each language and device combination, a wrong offer link blocked verification. Corrected HTML passed. After fixture time advanced, the original query showed 0 clicks before and 3 after, and the selected goal showed 4 additional trials. Changing the offer fee from HK$40 to HK$60 triggered a correction. All figures are seeded test data. |
| Playwright browser matrix | 332 passed on the first attempt, with 166 in desktop Chromium and 166 in Pixel 5 emulation. Both locales ran in each project. Counts by spec were 112 for conversation features, 60 for action outcomes, 48 for continuous chat, 4 for reply visibility and 108 for the shell. Zero skipped, failed or flaky. |
| Accessibility and reflow included above | The shell recorded 144 view measurements across Home, Discussion, Threads, Documents, Connections and Tools. Both languages and themes ran at 390, 900 and 1440 pixels on both projects. Every measurement had zero axe violations and zero horizontal overflow. Overview and Weekly also passed their dedicated axe and reflow assertions. |
| Hosted signed-out Studio entry | Both locales returned HTTP 307 to the correct localized login page. The zh-HK login page returned HTTP 200. Both redirects discarded the brand’s Studio path. |
| Hosted signed-in functions | Unverified. The workspace had no captured owner session. The local tests used simulated provider responses, Google Doc receipts, CMS HTML and measurement data. Live provider credentials, hosted Neon migrations 115–118 and the signed-in CMS-to-results journey remain open. |
| Static validation | Project typecheck and ESLint on the two modified test files passed. |

### Pre-production checks

| Check | Evidence |
| --- | --- |
| Local regression runs | The repository-wide Windows unit run passed 10,145 cases. Its 15 skips were confined to the POSIX deployment-script suite. After the approval fixes, the Studio and supporting suites passed 882 cases in 83 files with zero skips, including all four Chromium buyer journeys. |
| Sign-in returns | Eight browser tests passed in desktop Chromium and Pixel 5 emulation. The built app preserved the brand and requested view in both locales for each of the eight pages. The Google and magic-link callback fixtures also returned to Improvements. |
| PostgreSQL migration rehearsal | A fresh, isolated PostgreSQL 17.11 instance recorded all 116 migration files through 118. The local upgrade seeded a changed offer before applying 118 and verified the UTC backfill, preserved verification timestamp, tenant foreign key, role grants, goal-count constraints and day-15 review boundary. A second run found nothing pending. |
| Offer approval and CMS copy | Regression cases cover reversed membership requirements, swapped quantities or charges, and changed eligibility terms in English and zh-HK. A source with restrictions that cannot be attributed to the selected offer requires a fresh review. A published answer that needs a link produces a link-only handoff. [Wording tests](../__tests__/conversation-studio/buyer-section.test.ts) · [Eligibility tests](../__tests__/conversation-studio/offer-eligibility.test.ts) · [Published answer tests](../__tests__/conversation-studio/published-answer.test.ts) |
| Test fixture dates | A Hong Kong run after local midnight exposed a seed using the database session’s date for a UTC business day. The corrected fixture derives its start and results dates from the same timestamps as the application. All four Chromium journeys passed under both `Asia/Hong_Kong` and `UTC`. |
| Hosted preview access | The candidate preview built on Vercel. An unauthenticated request in each language reached Vercel team SSO before the application. The built-app results above exercise the application redirect. |
| Live checks before production | Verify migrations 115–118 in the production target ledger before merging. Use an owner test session and configured test accounts for the hosted provider, export and CMS checks above. |

### Sign-in return defect and candidate fix

A signed-out user opening a brand’s Studio link receives a login URL whose return destination is the general dashboard. In both en and zh-HK, the deployed response returned `next=/{lang}/dashboard`. The expected value is `/{lang}/dashboard/{clientId}/studio`. Before the fix, the return-destination filter also dropped all seven Studio subpage paths in both languages. The post-login landing itself still requires a real owner session. [Return-destination filter](../lib/auth-return-to.ts)

To reproduce on the deployed version, open `/{lang}/dashboard/{owned-brand-id}/studio` in a signed-out session, inspect the first HTTP 307 in the network panel and decode the `next` parameter. The candidate now allows all eight Studio paths and validates query parameters per view. The regression covers the proxy and dashboard layout, both sign-in callback contracts, and retention of thread and improvement identifiers. [Return-path tests](../__tests__/lib/auth-return-to.test.ts) · [Browser regression](../tests/e2e/auth-return-to.spec.ts)

### Corrected test defect — keyword research

The standalone chat fixture called an undefined response helper for keyword lookups. The original tests could pass while the UI showed an unavailable result. A new browser case failed on that fixture. The corrected HTTP fixture records the submitted question and returns a ranked source. The regression checks zero requests before Send, one request with the edited question after Send, and the exact source link. It passed in en and zh-HK on desktop and mobile. [Keyword research browser test](../tests/e2e/conversation-studio.spec.ts)
