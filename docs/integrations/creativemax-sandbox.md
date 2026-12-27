# CreativeMax MCP · Offline mapping and pilot review

**Pilot decision — HOLD.** This sprint tests a local contract. No approved CreativeMax catalogue, sandbox session or vendor conformance result is available in this repository. The sample names are invented test labels. Both human UAT decisions remain pending. Nothing here grants consent, allocates spend or enables a transport.

**試行決定：暫緩。** 本次只測試本機合約。專案內沒有已核實的 CreativeMax 工具清單、沙盒連線或供應商驗證結果。所有別名均為測試範例，兩種語言仍待真人簽核。本次工作不會授權傳送資料、開支或實際連線。

After [catalogue validation and two-session interoperability](creativemax-interop.md), follow the [controlled rehearsal and v3 report guide](creativemax-controlled-pilot.md). The mapping and acceptance prerequisites below remain in effect.

## Prepare the mapping

1. Open `Mapping-worksheet.html` from the local evidence folder in a browser. It runs from disk, makes no requests and saves no session. The language switch preserves edits.
2. Compare each fixed name with an authorised, sanitised schema when one is available. Record only public labels in the worksheet. Keep unresolved fields in the issue register. A sample label is never evidence of vendor agreement.
3. Download a profile. Reopen it to verify the names. A profile is editable input for offline comparison only. It does not install tool names in the adapter. Never enter an endpoint, account identifier, secret, customer record, raw answer, URL or operational job reference.
4. The Windows UAT desk on ports 41920 and 41921 deliberately has no adapter. Use the separate private **Weekly review permissions** panel in an isolated fixture session to rehearse the mapped packet. The automated local command below exercises that flow.

## 本機操作

1. 在瀏覽器開啟證據資料夾內的 `Mapping-worksheet.html`。工作表在本機執行，不會連接網絡或保留工作階段。切換語言會保留已編輯的內容。
2. 只可根據已獲授權及移除敏感資料的結構文件核對公開名稱。尚未核實的欄位須保留為待確認。不要輸入網址、帳戶識別碼、憑證、客戶資料、原始答案或實際工作編號。
3. 下載對應檔並重新開啟核對。別名只用於離線比對，不會安裝至實際轉接器。
4. 用戶驗收示範頁沒有啟用轉接器。請在獨立的測試環境中使用「每週檢視權限」的「離線檢查及 CreativeMax MCP」。以下本機自動化測試會走完整個流程。

## Mapping contract

The [profile definition](../../lib/integrations/weekly-review/sandbox-mapping.ts) pins `weekly-mapping-profile.v1`, mode `offline`, local protocol `2025-06-18`, capability `weekly-review-v1` and `maxUnits=0`. These are local requirements. The immutable reference remains [contract.ts](../../lib/integrations/weekly-review/contract.ts). The [existing adapter](../../lib/integrations/weekly-review/creative-max.ts) continues to accept only its built-in mapping.

| Group | Fixed names | Constraint |
| --- | --- | --- |
| tools | submit, read | Exactly one submission and reads of its original receipt. No new operation, output schema or paging. |
| counts | present, classified, unknown, included, available | Only these five fields. All counts are nonnegative integers except nullable present. Included is classified plus unknown, no greater than available or 500. Present is null exactly when classified is zero and otherwise at most classified. |
| lookup | reference | Only the existing receipt. Do not assume the lookup name matches the response name. |
| reply | reference, status, result | Match the receipt and the JSON-RPC ID. No descriptive text is treated as a result. |
| proposal | action, evidence, owner | The action must follow the original local rules. Evidence remains the array containing visibility. The owner remains search_editor. |
| states | accepted, running, done, failed, unknown, budget-exceeded, account-paused, window-full, limit-reached | Wait on pending states for at most six reads. Validate completion. Stop on failure or any allowance hold. An uncertain response goes to reconciliation. |
| actions | CHECK_CLASSIFICATION, CHECK_SAMPLE, REVIEW_UNMENTIONED_ANSWERS, REVIEW_CITATION_EVIDENCE | The controlled cases keep the prescribed counts and expected recommendation. |

Names use 1–48 ASCII letters, digits, hyphens or underscores and begin with a letter. Within each group names must be unique ignoring case. Separate groups may deliberately share a name. The JSON profile is bounded at 16 KiB. Extra fields, missing values, reserved names, ambiguous aliases, duplicate JSON keys, different protocols or nonzero allowances fail validation. Renaming is the only transformation. Unsupported nesting, changed meaning, type conversion, altered limits or extra required arguments require a separate design review.

## Sandbox preparation

Use only the local fixture and disposable identifiers. A manager opens **Offline checks and CreativeMax MCP**, completes the diagnostic, reviews the offline release, runs two successful rehearsals, and accepts that local evidence. The current server validation must pass. Download and check the compatibility example. A successful local conformance result reveals the mapping panel. A fixture decision on a rehearsal is distinct from the human UAT sign-off. Do not sign or record approval for another person.

1. **Review** — Load the edited profile, expand the seven groups and check the 27 names. A rejected profile removes the previous result and disables packet creation. Reset restores the example.
2. **Rehearse** — Download a mapped JSON packet. The application creates fresh copies of the synthetic examples, including the pinned catalogue at each negotiation. Compare the packet in the same browser under the selected profile. The parser reverses only the declared aliases and reuses the compatibility, action, session, recovery and conformance validators. Receipt identities may vary consistently but cannot be reused across cases. The packet is limited to 512 KiB.
3. **Check failure handling** — In a disposable copy, add a pagination cursor to the second session catalogue. Expect a reconnect failure and an export marked `fixMapping`. Restore the unchanged example. Expect four actions, three connections, eight recovery cases, eight controlled rejection checks and three additional allowance holds. Two tool names must never collide.
4. **Review** — Download the redacted readiness report. A matched packet now leads to a separate [catalogue and exchange check](creativemax-interop.md). Only a matched mapping, contract, local exchange, trace and empty queue yield `localReview=complete`. An operational backlog yields `reviewQueue`. Neither state clears the pilot hold. A later grant, decision, run or validation, a failed check or an expired evidence window requires fresh evidence. A saved report is a point-in-time observation.

**重播及匯出** — 管理員須先完成本機診斷、兩次成功演練、本機證據確認及驗證，再比對兼容性範例。通過合規檢查後，載入對應檔並檢查七組共 27 個名稱。下載已對應套件後進行本機比對。修改重新連線的工具清單應導致驗證失敗。修正後可下載已移除識別資料的準備報告。本機通過並不等於供應商核實或真人簽核，試行仍然暫緩。

The manager-only `preparePilot` operation on the existing weekly-review route accepts only the operation, grant revision, diagnostic time, run version, decision version and validation version. The same evidence is checked at packet generation, comparison and export. The browser never uploads profiles, sample files, aliases or claimed check results. The packet contains a local evidence binding. Do not forward it outside the authorised environment. The readiness export excludes packet identifiers, raw aliases, tool names, job references, identities, URLs and report contents.

Queue counts cover all jobs on the current account, client and grant, including jobs whose source report has aged out. Pending means queued, submitting, waiting or reading. Blocked means held, failed or budget limited. Unreviewed drafts and reconciliation cases are counted separately. Export refreshes these counts. No row is written, no worker is scheduled and no database migration is required.

## Open decisions and owners

| Owner | Evidence required before any connected pilot | Current state |
| --- | --- | --- |
| Integration lead and CreativeMax | Authorised schema version, approved operation names, catalogue, structured response and error semantics, receipt lifetime, duplicate protection and reconnect limits | Unverified |
| Sandbox administrator | Explicit testing authority, isolated test identity, permitted environment, access scope and safe revocation procedure | Pending |
| Customer owner and privacy reviewer | Consent for the exact projected fields, purpose, retention, deletion and residency. Local simulation permission alone is insufficient. | Pending |
| Finance and service owner | Approved allowance, per-call limits, timeout billing rules, reconciliation process and emergency stop | Zero spend only |
| Operations and QA | Named on-call owner, stop conditions, monitored dry run and rollback rehearsal | Pending |
| Product lead and bilingual reviewers | Independent English and zh-HK decisions plus joint approval of thresholds and unresolved issues | Both pending |

## Proposed first pilot, subject to separate permission

Limit any later approved sandbox exercise to one isolated tenant and one synthetic release at a time. Observe submit count, receipt correlation, read count, elapsed time, duplicate suppression, unexpected tool changes, budget holds, queue age and unresolved cases. Compare against the local decision for all four actions before expanding scope.

Stop on mapping drift, an extra data field, uncorrelated receipt, unexpected spend, loss of approval or duplicate dispatch. Preserve the private record and reconcile the original receipt. Do not resubmit an uncertain job. Roll back by leaving the provider off, stopping separate worker invocations and setting `FEATURE_WEEKLY_REVIEW=0`. Retain the existing evidence and check that dashboard operations return 404 with no-store and the worker skips. No operation in this sprint activates a vendor.

## Reproduce offline

Use Node 24, the locked dependencies, `CI=1`, `NEXT_TELEMETRY_DISABLED=1` and a locally installed Chrome via `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH`. No service URL, database URL, model key or vendor secret is needed. The first command can regenerate just the local worksheet and templates.

~~~sh
node node_modules/vitest/vitest.mjs run --config tests/weekly-review/vitest.config.ts -t "offline mapping worksheet" --testTimeout=600000 --hookTimeout=180000
node node_modules/vitest/vitest.mjs run __tests__/weekly-review --maxWorkers=2
node node_modules/vitest/vitest.mjs run --config tests/weekly-review/vitest.config.ts --testTimeout=600000 --hookTimeout=180000
~~~

The local output directory is `artifacts/weekly-review-s26/`. Profiles are reusable. Mapped examples and approvals in the tests belong to expiring, disposable sessions. A new validation needs a new packet. See also [human acceptance](weekly-review-uat-walkthrough.md) and [feature rollback](weekly-review-release.md).
