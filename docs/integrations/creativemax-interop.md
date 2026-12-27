# CreativeMax MCP · Contract validation and exchange rehearsal

**Release decision — HOLD.** All evidence here is local. The application has no approved vendor catalogue or connected sandbox transcript. No vendor tool, live transport, production identity, paid allowance or human signature is configured by this sprint.

**發佈決定：暫緩。** 所有依據均來自本機演練，未有核實供應商清單或實際沙盒通訊記錄。本次工作沒有設定供應商工具、實際傳輸、正式帳戶、付費額度或真人簽核。

## What to use

- **Integration owner** — Open `Mapping-worksheet.html` locally. The bilingual worksheet checks proposed labels and a separate sanitised tool catalogue. It needs no server or login and makes no requests. Use only public schema names and supplied examples. Never enter credentials, destinations, raw answers, domains, customer records or operational job references.
- **Manager** — In the private weekly review permissions panel, complete the existing [local diagnostic, validation and conformance flow](creativemax-sandbox.md). The mapping panel appears only for a current manager with passing offline evidence. The existing UAT desks still use a null adapter. The browser test below exercises the management path with fixture identities.
- **Pilot owner** — Read the [version 3 readiness export](creativemax-controlled-pilot.md). Six independent decisions remain outstanding even if the local review is complete. Keep human sign-off pending until the actual reviewers decide.

## Try the standalone worksheet

1. Start with the default 27 labels. Download the expected catalogue and validate the separately authored `independent-catalogue.json` from the kit. The order of tools and required properties differs deliberately. Both input and output schemas must match.
2. Load the negative example `schema-drift.json`. The validator should identify both the changed submit input and the changed read output. No partial match clears this step.
3. Load `example-edited-profile.json`. The original catalogue should now fail the tool-name check. Select `example-edited-catalogue.json` and check again. A new edit clears the previous verdict. Switching languages keeps edits.
4. Compare the proposal with a separately authorised, sanitised contract export when one becomes available. A downloaded example demonstrates the parser only. It cannot verify a vendor, serve as a signed declaration or install a tool.

## 離線工作表

1. 在本機開啟 `Mapping-worksheet.html`，保留 27 個預設別名。下載預期清單，並驗證獨立編寫的 `independent-catalogue.json`。工具和必要欄位的排列次序刻意不同，兩項輸入和兩項輸出結構均須吻合。
2. 載入 `schema-drift.json`，應同時提示提交輸入及讀取輸出不符。局部吻合不能通過。
3. 載入 `example-edited-profile.json`，原有清單應因工具名稱不符而被拒。改用 `example-edited-catalogue.json` 後應通過。修改別名會清除先前結果，切換語言則保留修改。
4. 日後取得獲授權並已移除敏感資料的供應商文件，才可核對真正的合約。只可輸入公開名稱及模擬資料，不得加入憑證、網址、客戶資料或真實收據。工作表不會連線、登記工具或授權發佈。

## Contract boundary

The [catalogue validator](../../lib/integrations/weekly-review/sandbox-catalogue.ts) checks a narrow local JSON projection named `weekly-tool-catalogue.v1`. The fixed protocol is `2025-06-18`, capability `weekly-review-v1`, mode `offline` and allowance `maxUnits=0`. The only other top-level field is `tools`. Each tool contains precisely `name`, `inputSchema` and `outputSchema`. No address, auth settings, descriptions, cursors, extensions or external schema references are interpreted. The 32 KiB limit is in UTF-8 bytes. Duplicate decoded keys are rejected.

| Boundary | Local requirement |
| --- | --- |
| Submit input | A closed object with exactly five required counts. Only present can be null. Included cannot exceed 500. The fixed exercise checks the relationships between counts. |
| Submit output | A closed acknowledgement object with the accepted status and a reference of 1–128 characters. The trace check requires a printable opaque reference. |
| Read input | One required reference under the mapped lookup key. The response reference may have a different field name. |
| Read output | Exactly one of two closed shapes. A non-completion status carries a reference and no proposal. Completion carries the reference, the done status and one proposal. |
| Proposal | One of the four mapped actions with the fixed evidence array and owner. The replay validator recomputes the expected action for the original five counts. |

Tools are matched by name. Object key order, required lists, enumerations and schema alternatives can be reordered. Each expected value consumes exactly one match. Duplicate members cannot replace a missing entry. Other arrays retain their order. This is a comparison of a pinned schema subset and does not claim general JSON Schema semantic equivalence. The existing runtime adapter retains its original allowlist. Accepted imports never alter it.

## Offline interoperability

The [local exchange](../../lib/integrations/weekly-review/sandbox-peer.ts) serialises JSON messages through two successive in-memory MessageChannels. It is confined to two fixed probes and does not expose a listener, command, endpoint, provider or user-selected handler. The local peer has independent expected input and output constants. Only the prechecked mapping labels and built-in sample data participate. Imported trace messages are parsed as data and are never sent to the peer.

| Session | Ordered exchange | Expected observation |
| --- | --- | --- |
| 1 | Initialise, initialized notification, list tools | Protocol, hello and all four schemas match. |
| 1 | Submit A, then B | A has 18 mentions in 30 classified answers. B has no classified answers and null presence. Two distinct references are returned. |
| 1 | Read A, then B | A is running. B returns the controlled interruption. No job is resubmitted. |
| 2 | Close the first ports, reconnect and list tools again | A fresh channel must negotiate the same complete catalogue. |
| 2 | Read B, then A | B requests classification review. A requests review of omissions. Both receipts and results must match independently. |

The timeout is four seconds per complete rehearsal. Both ports close on success, timeout or failure. This fixture exercises recovery in a controlled sequence. A real ambiguous submission still needs reconciliation. The application never infers authority to retry a real job.

The [trace verifier](../../lib/integrations/weekly-review/sandbox-interop.ts) accepts at most 96 KiB of strict JSON in `weekly-sandbox-exchange.v1`. The envelope includes the current evidence binding, protocol, offline mode, zero allowance and two ordered sessions. Each session contains hello, initialized notification, catalogue and calls. Request IDs must be unique safe integers with matching response IDs. Synthetic references may vary consistently across all calls. Wrong references, crossed results, repeated submissions, extra reads, missing interruptions, unrecognised fields, stale versions or refreshed catalogues with changed schemas fail the check. No submitted data is copied into an error message.

## Manager workflow and freshness

1. Complete the [mapped packet](creativemax-sandbox.md) comparison. Check the catalogue separately in step 3. A changed catalogue clears both the local exercise and file replay.
2. In step 4, choose **Run locally and download trace**. Check that the local card records two sessions, two submissions and four reads. A new run clears previously imported evidence.
3. Choose **Check exchange trace**. Use a fresh file from this validation with the same mapping. A copied example is acceptable for local rehearsal. Its origin remains unverified. A file from another grant, run, review, validation or expired window cannot complete this step.
4. In step 5, choose **Test local controls** with an empty queue. Review all eight results and download the report. Every packet, catalogue, exchange, replay, control and readiness request rechecks manager access and matching versions through the existing `preparePilot` operation. Only the operation and five version/time fields reach the route. The raw files stay in browser memory. Changing the profile or repeating the mapping comparison clears downstream results.

**管理員流程** — 完成本機診斷、兩次演練、測試證據確認、驗證及合規檢查，再完成對應套件比對。第三步核對獨立清單，第四步在本機執行及下載通訊記錄。核對兩次連線、兩次提交及四次讀取。載入同次驗證的記錄，確認佇列已清空，然後在第五步測試八項本機控制措施並下載第三版準備報告。更換設定、清單或重新演練會清除相關舊結果。過期、錯配或重複提交均不能通過。檔案只在瀏覽器記憶體處理，來源維持未核實。

## Readiness export

The [readiness assessment](../../lib/integrations/weekly-review/pilot.ts) now emits `weekly-pilot-readiness.v3`. Downstream consumers must check the format version. Earlier reports lack the local playback checks. The separate [intake report and pilot register](creativemax-intake.md) record the two-file comparison and follow-ups.

| localReview | Operator action |
| --- | --- |
| fixMapping | Correct the mapping or mapped packet comparison. |
| checkContract | Validate the two tools and their inputs and outputs. |
| runExchange | Run a successful local two-session exchange. |
| compareTrace | Check a trace tied to this validation. |
| reviewQueue | Resolve outstanding work, interrupted receipts, blocked jobs or unreviewed drafts. |
| runControls | Check the eight local controls with the current files and an empty queue. |
| complete | Local evidence is complete at the observation time. Keep the connected pilot on hold. |

The report includes only fixed statuses, counts and evidence times/versions. It omits names, tool aliases, catalogue contents, raw messages, packet IDs and job references. It always records unverified file origin, blocked live release, zero spend and pending human sign-off. A clean local queue is not permission to start a pilot.

The integration lead must still verify the vendor catalogue, sandbox authority and actual interoperability. Customer data scope, spending limits, operational ownership and bilingual sign-off remain open as listed in the [six-decision register](creativemax-sandbox.md). No production credentials, schema migration, automatic pilot activation or deployment are included.

## Local verification and rollback

Run on Node 24 with the CI network guard, telemetry off and locally installed Chrome. Use the existing locked dependencies.

~~~sh
node node_modules/vitest/vitest.mjs run __tests__/weekly-review/sandbox-interop.test.ts __tests__/weekly-review/pilot.test.ts __tests__/weekly-review/coordination.test.ts --maxWorkers=2
node node_modules/vitest/vitest.mjs run --config tests/weekly-review/vitest.config.ts --testTimeout=600000 --hookTimeout=180000
~~~

The browser harness writes `artifacts/weekly-review-s30/`. Session-bound traces expire and must not be circulated as reusable vendor proof. The standalone catalogue examples do not require a session. On any unexpected data, stop and discard the file. Keep the feature off to hide the surface. Preserve existing reports and ledgers. The [follow-up ledger](creativemax-provenance.md) can remain in place when hiding this feature.
