# CreativeMax MCP contract intake and pilot follow-up

**Hold the pilot. Providers are off. Both human reviews are pending.**

The worksheet and manager panel read a sanitised discovery and capture locally. The complete selection can also include a separate catalogue and an origin receipt. These are AISO projections of the [offline exercise](creativemax-interop.md). No authorised vendor file or connected sandbox result is supplied.

## Start with the review kit

For a complete delivery, follow the [Sprint 35 runbook](creativemax-s35-handover.md). Select two to four files in any order. The optional flat catalogue uses `weekly-tool-catalogue.v1` and has a separate 32 KiB limit. Its two tools and four schemas must match the current mapping, as must the discovery pages and both captured sessions. Any mismatch rejects the selection. A separate catalogue does not extend the scope of an origin receipt. To compare the complete selection, save an offline comparison file and check it against independently reloaded originals. Version 2 checks exact bytes and identifies missing, added or changed files by role. Version 1 supports only the whole-set comparison. It cannot establish vendor identity.

Open `Mapping-worksheet.html` locally and keep the example names. Use the **Review a contract and sandbox capture** panel. The earlier schema panel accepts a different, flat catalogue.

| Select in order | Expected result |
| --- | --- |
| `discovery-example.json` | Revision 7, two pages. The capture input becomes available. |
| `capture-wrong-revision.json` | The header does not bind to the loaded contract. |
| `capture-crossed-results.json` | A result belongs to the other job. Reject it even though the receipt matches. |
| `capture-example.json` | The local example matches. Two sessions, 22 messages, two submissions and four reads. Vendor evidence is still needed. |
| Download intake findings | The summary excludes tool aliases, references, identifiers, digests and raw messages. |
| Edit one alias or load a new mapping | Prior intake and findings clear. Load a pair for the new mapping. |

The example files use the validity period printed in the discovery file. The [origin and revision examples](creativemax-provenance.md) use fixed bytes so that detached signatures remain reproducible. Keep each pair together. To work with a different mapping, use a matching discovery file and corresponding capture. Keep customer records, real receipts, addresses, login details, deployment identifiers and raw answers out of these files.

## Preparing a sanitised pair

The integration owner should retain the authorised original and provenance separately in the appropriate review system. Prepare only the two weekly tools and fixed simulated probes. Strip transport headers, credentials, endpoint details, customer data and unrelated tools before preparing a file. Stop if the original fields, meaning, scope or billing rules cannot be represented faithfully. Never rename an unexpected result to make a comparison pass.

Both files use strict UTF-8 JSON without a BOM, duplicate keys or extra fields. Common fields are `provider="CreativeMax"`, `mode="offline"`, `maxUnits=0`, `protocol="2025-06-18"`, a positive safe integer `revision` and `source` set to `fixture` or `sanitised`. Source is a declaration. A file cannot assert a verified origin or an approval. Use UTC timestamps with milliseconds, for example `2026-12-26T12:00:00.000Z`.

### Discovery file

- Use `format="weekly-contract-intake.v1"`, `issuedAt`, `validUntil` and `pages`. The file must be current. The upper bound is exclusive. Limit the file to 32 KiB.
- Each page contains one JSON-RPC 2.0 `request` and its `response`. Use the method `tools/list`, unique safe integer IDs and matching response IDs. Start with empty parameters. A single page contains both tools in `result.tools`. For two pages, supply one tool per page. Replace the first result's `nextCursor` and the second request's `params.cursor` with `page-2`. Omit the final cursor.
- Both mapped names and all four [schema boundaries](creativemax-controlled-pilot.md) must match. The validator accepts reordered tools, required fields and alternatives. A duplicate, missing or additional tool fails the comparison.

### Sandbox capture

- Use `format="weekly-sandbox-evidence.v1"`, `contractSha256` and `frames`. The fingerprint is the lowercase hexadecimal SHA-256 of the exact discovery file bytes. It identifies the file for pairing only. Reformatting or changing line endings requires a new pairing. Limit the capture to 96 KiB.
- Each frame contains exactly `session`, `at` and `message`. Retain the order of events. Timestamps must be nondecreasing and fall between issue time and the current observation. Use the fixed hello metadata, normalised error and pseudonymous references in the example. The input is a sanitised transcript. Requests cannot execute.
- Session 1 contains 13 messages. Supply the initialisation pair, initialised notification and full tool-list pair, then submit A and B. Replace their references consistently with `capture-1` and `capture-2`. Read A as running. Read B with the fixed interruption. Session 2 contains nine messages. Repeat negotiation and full discovery. Complete B then A by reading their original references. Do not submit again. Each result must match its five counts and locally derived action. Request IDs stay unique across both sessions.
- A local exercise download, a signed-off status, a partial capture or a capture prepared for a different file cannot substitute for the pair. The check can establish structural consistency. It cannot establish that a vendor operated a sandbox.

## Manager register

Complete the [eight controls](creativemax-controlled-pilot.md) with a current grant, passing local evidence and a clear queue. At step 6, use a complete selection for a catalogue comparison or load discovery and capture separately. The standard readiness export remains `weekly-pilot-readiness.v3`. It describes local exercise results only. The intake review and follow-up register show the catalogue status. A handover records the four boundary labels only when a separate catalogue was included and matched.

The manager can record **Request evidence**, **Request correction** or **Escalate** for each of six pending decisions. These are notes for the next reviewer. Nothing is submitted to those people. Replacing a file or repeating the exercise clears unsaved choices. Use **Save pending follow-ups** for the explicit history write or download a local copy. The register rechecks the manager's access, versions, evidence deadline and queue. Outstanding work cancels the export and requires a fresh local check. The earlier of contract and local evidence expiry determines the review deadline.

| Decision | Follow-up owner | Evidence still required |
| --- | --- | --- |
| Vendor contract | Integration lead | Authorised version, source, operation semantics and schema comparison |
| Sandbox | Sandbox administrator | Written authority, independently reviewed capture and outcome |
| Customer scope | Customer and privacy leads | Field permissions, storage, retention and deletion |
| Spend | Finance lead | Charges, stop rules and interruption billing |
| Operations | Operations lead | Monitoring responsibilities, reconciliation and rollback |
| Sign-off | English and zh-HK reviewers | Two human decisions and joint release decision |

`weekly-intake-review.v2` summarises file checks. A matched example is labelled `fixtureOnly`. A matched sanitised declaration is marked `review` and still needs independent review. `weekly-pilot-governance.v1` adds versions, deadlines, limits and six pending follow-ups. A missing, rejected or expired file can be recorded for correction. No combination of inputs permits activation. Checks and downloads send version metadata and a validation-specific comparison code when a pair is available. Saving adds six fixed follow-ups, a declared source, contract revision and bounded evidence deadline. Assignments are separate manager actions. The server records the actor, scope, versions and timestamp. No file content, signature, individual file hash or approval is saved. Migrations 147 through 152 are required for the manager workflow. Keep all live providers off.

## 繁體中文操作指引

**暫緩試行。供應商連線已停用，英文及繁體中文均待真人簽核。**

1. 在本機開啟 `Mapping-worksheet.html`，保留預設對應。在「核對合約及沙盒通訊記錄」載入 `discovery-example.json`，應顯示版本 7 及兩頁清單。
2. 分別載入 `capture-wrong-revision.json` 和 `capture-crossed-results.json`，應拒絕版本錯配及結果錯配。再載入 `capture-example.json`，應顯示兩次連線、22 則訊息、兩次提交及四次讀取。下載核對結果。更改對應後須重新核對。
3. 合約檔上限 32 KiB，記錄上限 96 KiB，只可使用已移除敏感資料的 UTF-8 JSON。不得加入憑證、網址、客戶資料、真實收據或原始答案。檔案指紋只用於配對，不能證明來源。修改空格或換行也會改變指紋。
4. 管理員須先完成八項本機測試並清空佇列，才可在第六步載入同一對檔案。按六項待確認事項選擇「索取依據」、「要求修正」或「上報跟進」。選擇「儲存待跟進事項」才會寫入記錄，不會發出訊息。更換檔案前可下載跟進表。
5. 匯出前會重新核對權限、版本、有效期及佇列。以合約與本機依據較早的到期時間為準。即使檔案吻合，仍須獨立核實供應商合約、沙盒授權、資料範圍、開支及營運安排。所有真人簽核維持待確認。

## Local verification

Use Node 24, the CI network guard, disabled telemetry and locally installed Chrome. The browser harness creates the standalone worksheet and examples under `artifacts/weekly-review-s30/`.

~~~sh
node node_modules/vitest/vitest.mjs run __tests__/weekly-review/intake.test.ts __tests__/weekly-review/pilot-controls.test.ts __tests__/weekly-review/sandbox-interop.test.ts __tests__/weekly-review/sandbox-worker.test.ts --maxWorkers=2
node node_modules/vitest/vitest.mjs run --config tests/weekly-review/vitest.config.ts --testTimeout=600000 --hookTimeout=180000
~~~
