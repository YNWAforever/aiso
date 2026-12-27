# CreativeMax evidence origin, revisions and pilot acceptance

**Connected pilot on hold. All six decisions and both human reviews are pending.**

Sprint 25 uses a signed local example to exercise verification. No CreativeMax public key, vendor-issued contract, independently witnessed capture or permission to connect has been supplied. A valid example signature establishes only that the two files belong to the local example set. The application has no way to approve a pilot through this workflow.

## Check the portable kit

Extract the ZIP and open `Mapping-worksheet.html` in a current local browser with Web Crypto support. Keep the default mapping. No login, server or network connection is needed. Use the original bytes of each file, including line endings.

| Step | File or control | Expected observation |
| --- | --- | --- |
| 1 | `discovery-example.json`, then `capture-example.json` | Revision 7, two pages, 22 messages and two sessions. |
| 2 | Check origin receipt with `origin-revision-8.json` | The receipt belongs to another pair. No signature credit. |
| 3 | `origin-example.json` | Signed local example verified. Vendor origin stays unverified. |
| 4 | Compare `discovery-conflict.json` | A repeated revision with different bytes cannot replace the open file. Keep the current revision. |
| 5 | Compare `discovery-revision-8.json` | A compatible successor is available. Inspect it before switching. |
| 6 | Use newer revision | The old capture and signature clear. Reload `capture-revision-8.json` followed by `origin-revision-8.json`. |
| 7 | Compare the revision 7 file | Rollback is refused. Dismiss the comparison to keep revision 8. |
| 8 | Download intake findings | The v2 report contains statuses, dates and safe comparison results. It omits aliases, messages, file fingerprints and signatures. |

The local worksheet is stateless after closing. A comparison concerns the open baseline. The manager's saved history additionally checks for an older declared revision within the current validation and source. Starting a new validation never turns a previous observation into active evidence.

## What the proof covers

The [intake checks](creativemax-intake.md) run first. The optional `weekly-pair-origin.v1` JSON receipt is limited to 4 KiB. It uses an exact field set, duplicate-key rejection, and the same strict UTF-8 rules as the evidence files. The verifier reconstructs the following fields in order as compact JSON for Ed25519 verification.

1. `format`, `issuer` and `source` must identify the AISO offline example and fixture scope.
2. `revision`, `contractSha256` and `captureSha256` bind the declaration to both exact files. The capture must independently pass all message checks.
3. `issuedAt` and `validUntil` are canonical UTC instants. The signature window must start after capture completion or at that instant, and end by contract expiry. The end instant is exclusive.
4. `signature` is supplied separately as 128 lowercase hexadecimal characters. The pinned example public key is in the verifier. The signing key was discarded. No private key is required to run the tests.

The sample interval ends on 1 January 2030 at 00:00 UTC. There is no fallback to an embedded key, no key lookup and no vendor trust path. Unrecognised issuers, sanitised declarations with no trusted vendor key, unsupported browsers and modified signatures remain unverified. The file fingerprint alone cannot establish authorship. Retain any authorised originals and their chain of custody separately. Use only sanitised files in AISO.

## Review a revision

Compare a candidate from the same declared source with the selected mapping. Both files must be in date. Identical bytes are a duplicate. Different bytes at the same revision constitute a conflict. A lower revision, earlier issue time, changed source or schema mismatch blocks adoption. Newer compatible files show the old and new numbers, page count or expiry changes and the candidate deadline. A pending comparison blocks saving and completing the exercise. Dismissing it preserves the current evidence. Adoption drops the preceding capture, origin receipt and unsaved follow-ups. Never edit an invalid file into a passing observation.

## Manager history and acceptance

After saving, follow [independent review and pilot handover](creativemax-independent-review.md). A completed exercise still requires a separate manager to check the latest entry before a handover can be prepared.

Complete the [existing local controls](creativemax-controlled-pilot.md). After loading the example files, review the six next actions. The **Save pending follow-ups** button creates an append-only entry. **Download follow-up register** and **Download acceptance checks** are read-only. Neither selecting an escalation nor saving one sends a message.

The history lists the ten newest entries for the active grant, with each record marked as current or earlier validation. Expand an entry to see its six choices. The record holds a declared source and revision. It is a record of follow-ups, with no claim that the server verified browser files. Only the latest current entry can satisfy the saved-choice check. The server rejects a lower revision in the same validation and source, duplicate observations, out-of-date writes and writes with a nonempty queue. If another manager writes first, review the refreshed history before saving again.

| Exercise check | Required for the local exercise |
| --- | --- |
| Queue and controls | Current evidence, no pending work, all eight local controls passed |
| File pair | Both the discovery and capture checks pass |
| Example signature | The exact pair matches an in-date local example receipt |
| Revision | No unresolved comparison or regression against the current saved source |
| Saved follow-ups | Latest current record matches the selected revision, source and six choices |
| Corrections and escalations | No open correction or escalation. Requests for evidence remain pending. |

The browser test first records a correction and an escalation, verifies an incomplete exercise, then records a second fixture observation with evidence requests. Real review teams should keep unresolved issues open. `weekly-pilot-acceptance.v1` records the exercise separately from the decision. Even a complete rehearsal exports `acceptance=held`, `pilot=hold`, both language decisions pending, zero spend and blocked live release. It includes a redacted history and the current register. Nothing is sent to a reviewer.

### Storage and rollback

Migration `147_weekly_review_pilot_history.sql` follows 146. The application role has SELECT and INSERT only. Each row references the exact validation and account-scoped actor. Migration 149 adds a validation-specific comparison code. No evidence file, individual file digest, signature, free text, authority decision or secret is stored. The existing manager operation reads history. See [pilot operations](creativemax-operations.md) for renewal requirements. The explicit `recordPilotFollowup` operation submits only fixed choices, declared source, contract revision, the comparison code and existing version metadata. The account lock serialises updates and the write checks the latest applicable versions again.

This sprint exercised migrations only in disposable local databases. No hosted migration was applied. Keep the feature disabled in environments missing migrations 147 through 152. For rollback, hide the feature and preserve the append-only history. No schema removal is needed.

### Local tests

Use Node 24, the existing network guard, disabled telemetry and a local Chrome installation. The optional PostgreSQL harness requires the cached image on local Docker Desktop and never pulls a new image.

~~~sh
node node_modules/vitest/vitest.mjs run __tests__/weekly-review/provenance.test.ts __tests__/weekly-review/pilot-history.test.ts __tests__/scripts/migrate-baseline-guard.test.ts --maxWorkers=2
node node_modules/vitest/vitest.mjs run --config tests/weekly-review/vitest.config.ts --testTimeout=600000 --hookTimeout=180000
~~~

## 繁體中文驗收指引

**暫緩連線試行。六項決定及英文、繁體中文兩項真人簽核均待確認。**

1. 解壓縮後在本機開啟工作表，保留預設對應。依次載入 `discovery-example.json` 及 `capture-example.json`。先以 `origin-revision-8.json` 測試錯配，再載入 `origin-example.json`。只可核實本機範例簽署，不能視為供應商身分證明。
2. 比較 `discovery-conflict.json`，同一版本而內容不同時應被拒。保留現有版本後，再比較 `discovery-revision-8.json`。採用較新版本會清除舊通訊記錄、來源證明及未儲存選項。重新載入 `capture-revision-8.json` 及 `origin-revision-8.json`。較舊版本不可覆蓋新版本。
3. 管理員完成八項演練後，可按「儲存待跟進事項」。記錄包括申報來源、合約版本、驗證專用比對碼、六項跟進選擇及伺服器審計資料。檔案、指紋和簽署不會寫入資料庫。最多顯示最近十筆，並區分本次及過往驗證。其他管理員先儲存時，請覆核最新記錄。
4. 匯出驗收核對結果，檢查佇列、檔案配對、本機簽署、版本、已儲存事項及尚待修正或上報的事項。即使六項演練檢查全部通過，仍須暫緩試行，不會發出通知或啟用供應商。供應商合約、沙盒授權、資料範圍、開支、營運及兩種語言的真人審閱仍須獨立確認。
