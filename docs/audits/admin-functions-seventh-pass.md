# Seventh functional audit of billing, approvers, trial emails, Studio and Monitor

10 December 2026 · `feat/sme-guided-review` at `305a2337`, including the six earlier rounds of local repairs.

The audit reproduced six medium-priority findings and two lower-priority findings. The repairs were first verified on that local checkout. This record also covers the port to `main` at `03a9ac8c`. The numbered sections preserve the original reproductions and acceptance checks. The repair record below links each change to its regression coverage.

## 1. Medium · A delayed Studio history read hides a newly saved reply

Open a discussion with one saved turn and delay the response containing its history. While it loads, submit a follow-up. The fixture acknowledged the append with HTTP 201 and Studio showed the saved turn’s Google Docs action. Releasing the older response removed the follow-up from the conversation. Reopening the discussion in the same session still showed only the first turn because Studio considered the history loaded. Reloading the page showed both turns. This reproduced in English and Traditional Chinese. [Follow-up submission](<../../components/dashboard/ConversationStudio.tsx>) · [History replacement and cache](<../../components/dashboard/StudioSession.tsx>) · [Append acknowledgement](<../../components/dashboard/StudioSession.tsx>)

**Acceptance check.** Deliver the history read before and after the append acknowledgement. In both orders, the original turn and the acknowledged follow-up should remain visible exactly once, in saved order, including after navigating away and back.

## 2. Medium · A retried grant makes a revoked approver look active

Administrator A granted a member access at revision 1. Administrator B revoked it at revision 2. When A retried the same request after losing the first response, the actual store correctly returned A’s original grant event and retained the revocation as current. The browser treated the replay as current state. It showed “Access change recorded.” alongside revision 1 and offered **Revoke**. Reload showed revision 2 and offered **Grant**. An operator checking review coverage sees an active approver until the roster is refreshed. [Event replay](<../../lib/approvals/access-store.ts>) · [Roster query](<../../lib/approvals/access-store.ts>) · [Browser update](<../../components/approvals/ApproverAccessWorkspace.tsx>)

**Acceptance check.** Repeat the two-admin sequence. A’s retry should acknowledge the original action while the roster shows the member inactive at revision 2 and lists the revocation first. The audit history should still contain exactly two decisions.

## 3. Medium · Manually repairing an invoice leaves its original request stuck in reconciliation

The Stripe double accepted a HK$50 invoice send but lost the reply. After aging the request to 25 hours, an operator repaired it by the known Stripe invoice ID. The repair returned HTTP 200 and the account invoice list contained the correct HK$50 invoice. Its original request still had an empty `sent_invoice_id`, so retrying that request returned HTTP 409 `INVOICE_RECONCILIATION_REQUIRED`. Chromium confirmed that the form showed repair success, reused the original request ID and then asked the operator to check Stripe again. The provider double recorded one invoice for the original request. [23-hour cutoff](<../../lib/billing/invoices.ts>) · [Request ID on the Stripe invoice](<../../lib/billing/invoices.ts>) · [Repair write](<../../lib/billing/invoices.ts>) · [Form repair handling](<../../components/admin/PerFixBillingPanel.tsx>)

**Acceptance check.** Lose the send acknowledgement, age the request beyond the retry window, then repair by invoice ID. When the provider metadata and invoice details match the original request, a replay should return the confirmed invoice without another provider send. An explicitly new invoice with identical details should get a fresh request ID. The earlier repair covered a response that supplied the invoice ID immediately. [Earlier browser control](<../../tests/e2e/admin-billing-forms.spec.ts>)

## 4. Medium · Monitor splits one competitor into two 50% rows

Two distinct Gemini prompts each produced a classified answer naming the same unconfigured competitor. One used `Northstar` and the other used `NORTHSTAR`. The classifier accepted both spellings as written. The Monitor comparison rendered each spelling at **50% of answers**, taking two of the five competitor slots. The share-of-voice benchmark calculation over those same rows returned one competitor at **100%** (2 of 2 answers). [Classifier naming](<../../lib/pulse/analysis-fallback.ts>) · [Monitor grouping](<../../lib/workspace/load-owned-pulse.ts>) · [Five-row ranking](<../../lib/view-models/monitor-signals.ts>) · [Benchmark naming](<../../lib/pulse/share-of-voice.ts>)

**Acceptance check.** Feed both spellings through the two views. Each should show one competitor with two mentions in two answers. Preserve separate rows for genuinely different competitors and count each competitor at most once per answer.

## 5. Medium · Saving a new Studio discussion makes an incomplete search look conclusive

Start with one existing discussion and make the first list request return HTTP 503. Studio correctly says saved records are unavailable. Create a new discussion and save its first turn, then search for the exact title of the pre-existing discussion. Studio now says no discussion matches, although it has made only the single failed list request. Reloading makes the original title searchable. This reproduced in both languages with just two discussions, within the first page. A successful write clears the flag that represents a failed list read. [Initial read](<../../components/dashboard/StudioSession.tsx>) · [Successful thread save](<../../components/dashboard/StudioSession.tsx>) · [Successful turn save](<../../components/dashboard/StudioSession.tsx>) · [Search result conditions](<../../components/dashboard/StudioSecondaryViews.tsx>)

**Acceptance check.** Keep the new discussion available after the write. Until the list has been fetched successfully, show that the search is incomplete. After recovery, both discussions should be findable and a genuine nonmatch should show the usual empty result.

## 6. Medium · A customer who converts during the trial-email run still gets the last-day reminder

Two Basic trials had 21 hours remaining when the cron selected recipients. While the mail double handled the first recipient, the fixture committed the second account’s active Pro subscription. The entitlement resolver reported `paid` before the second send. The cron still sent “Last day of your Fimmick AISO trial” to that account and recorded the reminder as sent. A third account already paid at selection received no email. A fresh run also excluded the converted account when its sent flag was reset. The recipient query runs once for the entire batch. [Recipient selection](<../../app/api/cron/trial-emails/route.ts>) · [Sequential delivery](<../../app/api/cron/trial-emails/route.ts>) · [Paid entitlement](<../../lib/tier.ts>) · [Last-day message](<../../lib/trial-emails.ts>)

**Acceptance check.** Commit a paid conversion while the first recipient’s send is in progress. Before dispatching the next reminder, check that recipient’s current eligibility. The converted account should receive no trial reminder or sent flag, and the eligible account should receive one.

## 7. Lower · Monitor labels a collected answer “Not checked” when classification fails

For the same week, the fixture stored a nonblank Gemini answer with failed classification and a classified ChatGPT answer with no brand mention. The observation loader counted **two collected, one classified**. The rendered platform grid labeled Gemini “Not checked” and correctly showed the classified absence for ChatGPT. The grid maps every missing mention rate to the same state, so an operator cannot distinguish a collection gap from an answer awaiting a usable classification. [Grid state](<../../lib/view-models/monitor-signals.ts>) · [Grid rendering](<../../components/visuals/PlatformDots.tsx>) · [Legend text](<../../messages/en.json>)

**Acceptance check.** Compare three platform-weeks with a classified absence, a saved answer whose classification failed, and no collection. The table’s accessible labels and visible legend should distinguish all three. The failed classification should contribute no mention rate.

## 8. Lower · A rejected invoice description prompts the operator to retry identical details

Submit a $25 invoice with the description `IT`. The API returned HTTP 400 explaining the three-character minimum before any provider operation. The browser hid the field error and instructed the operator to retry with the same details. Following that instruction submitted the same request and produced the same message. Changing the description to `IT support` succeeded in the browser fixture. [Description validation](<../../app/api/admin/billing/invoices/route.ts>) · [Error selection](<../../components/admin/PerFixBillingPanel.tsx>) · [Description field](<../../components/admin/PerFixBillingPanel.tsx>) · [Retry copy](<../../messages/en.json>)

**Acceptance check.** Submit `IT` and identify the description and its minimum length in the form. A corrected value should proceed. Preserve same-request retry guidance for a lost response where the invoice outcome is genuinely uncertain.

## Repair record

| Finding | Repaired behavior | Regression coverage |
| --- | --- | --- |
| 1. Delayed Studio history | Studio matches history to local turns by persisted turn ID or append request ID, preserves the client identity, and displays saved positions in order. | [Chromium coverage for delayed reads and acknowledgements](../../tests/e2e/studio-continuous-chat.spec.ts) · [Request ID returned from PostgreSQL](../../__tests__/conversation-studio/threads-sql.test.ts) |
| 2. Replayed approver grant | The admin receives acknowledgement of the original change. The form reloads current access and audit history before enabling another change. | [Replayed grant after revocation](../../tests/e2e/admin-billing-forms.spec.ts) |
| 3. Invoice reconciliation | Repair links the provider invoice to the original request after matching its source, request ID, account, administrator, description, issued total and currency. A paid invoice can be reconciled immediately. For an open invoice with an unknown send result, the operator confirms delivery in Stripe. Replaying the linked request returns its invoice. The form releases only the matching pending request so the next intentional submission gets a fresh ID. | [Expired request and amount mismatch under the application database role](../../__tests__/lib/billing/invoice-replay.test.ts) · [Manual repair and subsequent submission](../../tests/e2e/admin-billing-forms.spec.ts) |
| 4. Competitor shares | Monitor normalizes names and counts each competitor once per classified answer. Two answers mentioning Northstar in different cases yield one row at 100%. A different competitor in one of the answers retains its own row at 50%. | [Comparison using stored answers](../../__tests__/lib/pulse-evidence-boundaries.test.ts) |
| 5. Incomplete Studio search | Saving a discussion keeps the first-page read error visible. The user can search known discussions and retry the missing history. A successful read restores complete search results. | [Search and recovery in both languages](../../tests/e2e/studio-shell.spec.ts) |
| 6. Trial reminder after conversion | Immediately before dispatch, the cron reads the account’s current eligibility, active recipient, trial dates and sent flags. An account that converts while an earlier email is being handled receives no reminder or sent flag. | [Conversion committed during an earlier send](../../__tests__/api/cron/trial-emails.test.ts) |
| 7. Collected answer without a usable rate | The platform grid uses collection coverage to distinguish a missing measurement, a collected answer with no usable rate, and a classified absence. Each has its own cell label and legend entry in both languages. | [Database-to-grid regression](../../__tests__/lib/pulse-evidence-boundaries.test.ts) · [Bilingual accessible table and legend](../../__tests__/components/monitor-signals.test.tsx) |
| 8. Invalid invoice description | The form validates the trimmed description before issuing a request and explains the 3–500 character requirement. API validation errors tell the operator to review the input. An ambiguous submission retains the original request ID for retry. | [Short description, correction and lost response](../../tests/e2e/admin-billing-forms.spec.ts) |

## Port to main

The base for this pull request already preserves acknowledged Studio turns across delayed detail reads, searches paginated history on the server, and labels collected but unclassified answers in both languages. The [Studio browser tests](../../tests/e2e/studio-continuous-chat.spec.ts) also cover the recent list losing its initial read, retaining its error through a successful save, and recovering on retry. The [Monitor regression](../../__tests__/lib/pulse-evidence-boundaries.test.ts) compares competitor counts with the benchmark against the same stored answers.

Invoice recovery requires [migration 120](../../supabase/migrations/120_admin_invoice_requests.sql). Apply it and verify its ledger entry in the target database before merging. The [local database regression](../../__tests__/lib/billing/invoice-replay.test.ts) exercises issuance and repair as the application role with a Stripe double.

## Original checkout verification

During discovery, seven offline Chromium scenarios exercised the actual Studio and admin components with controlled API responses. Five focused Vitest scenarios exercised the invoice route, approver store, trial-email route, and Monitor calculations using PGlite and provider doubles. All 12 reproduced their stated conditions. The discovery run also passed 39 existing tests across four related suites.

After the repairs, the offline Vitest suite passed 8,888 tests and skipped 15. All 61 Chromium cases in the Studio shell and admin billing form suites passed. The Monitor and benchmark comparison used the same PostgreSQL fixture, and both showed two Northstar mentions in two answers. The bilingual table and legend checks also passed.

TypeScript passed. ESLint reported zero warnings or errors with pre-existing `.tmp*` scratch outputs excluded. The default Next.js production build completed in an isolated copy using a cached Inter font and generated all 21 static pages. Verification used local PostgreSQL and provider doubles. Deployment and live-provider verification remain outside this repair record.
