# Sprint 33 · Reviewer coordination and MCP validation

**S33-RC2.3 · Local exercise only. English, zh-HK and joint decisions remain pending. Providers are off. Connected pilot and release are on hold.**

## Run a review round

Use the [local desk](weekly-review-uat.md) on port 41934 for hands-on testing. The previous desk on 41933 has separate records. The portable guide can compare files while offline. For each language, reserve 45–60 minutes, assign a separate reviewer and agree on a coordinator. One person should write to each record at a time.

1. Run the [15 scenarios](creativemax-final-uat.md). Capture actual observations, including local issue references for failed and blocked cases. Keep customer details and credentials out of the exercise.
2. Export only your assigned language before retesting. Keep the original private. The toolbar still exports both languages together. Record the case, responsible role, local issue reference and target date in the retest register. Leave unused rows blank.
3. After a fix, run the case and save the new observation in the same build. Editing a result reopens that language's decision. Export the updated record. Re-exporting an old observation never establishes that a test ran again.
4. Open **Compare reviewer exports** in the checklist. Load each current record in its own language column. Where earlier evidence exists, select **Earlier export (optional)** in the corresponding column. A valid comparison needs the same language, build and normalised reviewer name and a strictly earlier export. Reviewers can remove an incorrect earlier file without clearing the other column.
5. An outdated, unreadable or mismatched earlier selection pauses the comparison download until corrected or removed. If the reviewer changed, coordinate a new review and reconcile the older issues manually. Matching names and timestamps cannot authenticate a person.
6. Download the anonymised checklist. It includes case IDs and declared outcomes. It excludes names, free text, filenames, issue references and timestamps. The comparison stays in the tab, never imports a decision and cannot alter the team register. Verify both signed originals and outstanding issues before the product, QA and operations leads decide on workbook page 15.

| Earlier observation | Current observation | Coordinator action |
| --- | --- | --- |
| Failed or blocked | Pass saved after the earlier export | Confirm the supporting observation and issue resolution |
| Failed or blocked | Still failed or blocked | Retain the issue and owner |
| Failed or blocked | Untested, reset or pass without a later observation | Reopen for retest |
| Passed | Failed or blocked | Investigate the regression |
| Untested | Failed or blocked | Open a new issue |

**Practice only.** Extract the kit. In `UAT.html`, use `examples/practice-current-en.json` and `examples/practice-current-zh-HK.json` as the current records. Add the two `practice-earlier` files from the same folder. English 02 passed on retest, 01 remains open and 03 needs another observation. The zh-HK review shows 04 as a regression. Clear the comparison afterwards. These examples have no decisions. The two blank templates remain untested.

## Validate the contract offline

The authorised CreativeMax contract, trusted vendor origin and sandbox results are outstanding. Keep authoritative originals in the approved evidence system. Only load sanitised offline projections. The supplied catalogue and signatures are local examples. No vendor calls are made.

In the offline mapping worksheet or manager intake panel, clear any prior selection. Choose **Check delivery files together**. File order and names do not affect classification. The manager panel requires a current local exercise and clear queue. See the [intake specification](creativemax-intake.md) and [provenance rules](creativemax-provenance.md).

| Selection | Limit | Expected validation |
| --- | --- | --- |
| `discovery-example.json` | 32 KiB | Required. Two mapped tools, ordered pages, exact protocol, revision, validity and zero allowance |
| `capture-example.json` | 96 KiB | Required. Exact discovery bytes, two sessions, 22 messages and eight playback checks |
| `origin-example.json` | 4 KiB | Optional. Detached example receipt covers discovery and capture only |
| `independent-catalogue.json` | 32 KiB | Optional. Check submit request, submit receipt, read request and read response against the same mapping |

1. With the default mapping, select all four files. Confirm all four schemas match, all eight checks pass and the next step still requests authorised vendor evidence. A file with a sanitised source cannot establish vendor identity.
2. Clear the set. Substitute `schema-drift.json` for the catalogue. Expect a canonical field or schema warning and no accepted set. Try a duplicate discovery file or the revision 8 receipt with revision 7. The checks must reject the whole selection.
3. When saving follow-ups, retain the exact discovery, capture and any included catalogue for the independent reviewer. Reformatting, changing or omitting that catalogue changes the comparison. The origin receipt is checked separately. If a capture is replaced or a new revision adopted, reload the set to repeat the catalogue check. Previous two-file comparisons remain compatible.
4. Check the redacted findings, UTC deadline and handover against the latest review. An expired or mismatched handover requires a fresh check. A complete example does not authorise a connection.

## Pilot decision register

| Owner | Required evidence | Decision |
| --- | --- | --- |
| Integration lead | Authorised schemas, revision, provenance and vendor trust review | Pending |
| Sandbox administrator | Written tenant and tool scope, controlled interoperability evidence | Pending |
| Customer and privacy leads | Permission, field scope, retention and deletion | Pending |
| Finance | Explicit spend ceiling and stop rules. Local allowance is zero | Pending |
| Operations | Primary and backup, expiry, reconciliation, monitoring and rollback | Pending |
| Review leads | Two signed originals, retest evidence and joint decision | Pending |

## 繁體中文（香港）

**只限本機演練。英文、繁體中文及聯合決定均待真人簽核。供應商已停用，開支上限為零。連線試點及發佈暫緩。**

1. 在連接埠 41934 操作示範。兩種語言由不同審閱員各測試 15 個情境，每種語言預留 45 至 60 分鐘。記錄實際結果及本機問題編號，重測前先匯出負責的語言。頁首按鈕會匯出兩種語言。
2. 修正後請在同一版本重測，儲存新觀察並再次匯出。協調員在驗收清單開啟「核對審閱員匯出記錄」。先按語言載入目前記錄，再選取「較早的匯出檔」。須為相同版本、語言和審閱員，匯出時間必須較早。如更換審閱員，須另行核對舊問題。
3. 較早記錄不通過或受阻時，須在上次匯出後實際記錄通過，才算重測通過。重設、未測試或沿用較早觀察均須再測。先前通過但現時不通過或受阻，須調查原因。請用重測表記下負責人、問題編號及期限。
4. 練習時請在解壓後的 `examples` 資料夾選取兩份 `practice-current`，再加入兩份 `practice-earlier`。英文 02 重測通過、01 尚未解決、03 重測未確認，繁體中文 04 先前通過但現有問題。完成後清除核對資料。練習記錄不含簽核。
5. 匿名清單不會匯入或更改簽核。姓名和時間不能證實身分。請另行核實兩份簽核正本及重測記錄，再由產品、品質及營運負責人處理工作簿第 15 頁。
6. 在工作表或管理員畫面一併載入探索、擷取、來源證明及獨立工具目錄。核對四項結構和八項擷取檢查。改用 `schema-drift.json` 時整組應被拒絕。來源證明只涵蓋探索和擷取。目錄只供核對結構，不能核實供應商。
7. 獨立審閱時請保留原檔，包括當時一併選取的目錄。更改、重新排版或漏選目錄會令比對不符。更換擷取記錄或採用新版本後，請重新載入整組。交接前須核對 UTC 期限及未解決問題。正式合約、供應商身分、沙盒授權、客戶私隱、財務、營運及真人驗收仍待確認。
