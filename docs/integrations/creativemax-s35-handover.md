# Sprint 35 · Follow-up outcomes and evidence checks / 跟進結果及佐證核對

**S35-RC2.5 · Local samples only. All providers are off. The connected pilot is on hold. English, zh-HK and joint human sign-off are pending.**

## Facilitate a review

Use the [interactive desk](weekly-review-uat.md) on port 41936 or open the extracted guide for file comparison. The earlier candidate on 41935 has separate storage. The portable guide contains illustrated instructions. Hands-on testing uses the local desk. Allow 45–60 minutes for each language and assign separate reviewers.

1. Run the [15 cases](creativemax-final-uat.md) in each language. Record what happened, including an issue reference for every failure or block. Keep the original record before retesting. Export only the assigned language when sharing a reviewer file.
2. On the checklist, open **Compare reviewer exports** and select the current English and zh-HK records. Load the corresponding earlier records where available. Verify the build, language, reviewer and observation times. A matching name cannot prove identity.
3. If continuing existing work, **load the saved plan before editing**. Filter open cases by overdue, missing role or date, or retest required. The filter changes what is visible. A download always includes the entire plan. Target dates use UTC. No notification is sent.
4. Assign a role and target date. The first edit or download opens follow-up. Retesting requires a pass recorded strictly after both the earlier export and the follow-up opening. An old pass, a reset or a later export of an unchanged observation cannot clear the case.
5. Save the updated plan and anonymised checklist before leaving. The plan retains the original role, target date and opening time for retested cases. It can be saved even when no cases remain open. The checklist lists open, retested, overdue and unscheduled case IDs without reviewer details. It cannot restore assignments.
6. On reopening the plan, the coordinator recomputes every result from the reviewer records. Removing earlier evidence reopens a carried case with its original assignment. If a reviewer changes, reconcile the original records manually. Only authorised humans can decide on page 15 of the workbook.

The follow-up plan is limited to 16 KiB. Version 2 separates open assignments in `items` from retained schedules in `rechecks`. Neither array is proof of a result. Both are re-evaluated on load. Version 1 plans remain readable for the same build. Cross-build imports remain blocked. No plan contains reviewer names, observations or issue text.

### Practise with the extracted examples

| Action | Expected result |
| --- | --- |
| Load both `practice-current` files, both `practice-earlier` files, then `practice-plan-en.json` from `examples` | English 01 and 03 and zh-HK 04 are open. English 02 already passed on retest. Example dates can become overdue. |
| Replace only the current English record with `practice-retested-en.json` | Two open cases remain. English 01 appears under **Passed since follow-up began**. |
| Clear the comparison. Load the retested English file and current zh-HK file, both earlier files and `practice-updated-plan-en.json` | English 01 retains Engineering and its target. English 03 is assigned to Operations. |
| Remove the earlier English export | English 01 reopens. The two other assignments remain. |
| Clear all practice data, then compare `blank-en.json` and `blank-zh-HK.json` | All 30 observations remain untested. Both languages and the joint decision remain pending. |

Keep practice material separate from human evidence. The role selections and follow-up plans stay local. Keep private originals only in the approved review location.

## Recheck CreativeMax evidence

No authorised vendor contract, trusted vendor origin or sandbox response was supplied. Use sanitised projections only. Keep credentials, endpoints, real receipts, raw answers and customer records out of the kit. See the [intake specification](creativemax-intake.md) and [origin rules](creativemax-provenance.md).

| Select together in the mapping worksheet | Limit | Scope |
| --- | --- | --- |
| `discovery-example.json` | 32 KiB | Required. Current version, two tools, protocol, pages and zero allowance |
| `capture-example.json` | 96 KiB | Required. Exact discovery, two sessions, 22 messages and eight playback checks |
| `independent-catalogue.json` | 32 KiB | Optional. Four request and response schemas under the same mapping |
| `origin-example.json` | 4 KiB | Optional. Local issuer for discovery and capture only |

1. Keep the default profile and check the four originals together. Then select `worksheet-comparison.json` separately using **Check comparison file**. Expect an exact match. Only the bundled example issuer is trusted.
2. Clear and reload without the catalogue. Checking the same comparison should identify the missing catalogue. A newly added file or a byte change in an otherwise valid file has its own label. An invalid selection must pass intake again before comparison is available.
3. Use **Save comparison file** to prepare a fresh comparison. Version 2 uses a new random value for each export and separate checks scoped to each role. It contains no raw evidence, filenames or reusable file fingerprints. Version 1 supports a whole-set match only. No comparison file authenticates an author or establishes vendor identity.
4. The comparison limit is 4 KiB. An expired or future observation, malformed file, pending revision or changed input cannot count as a match. Recheck at the evidence deadline.

## Pilot checklist

The manager panel rechecks access, local evidence, review history and the current selection. The kit includes sample output from the isolated application tests. The sample JSON cannot establish live sandbox access or stand in for a current review.

- Resolve exceptions and complete an independent review before checking a saved pilot checklist. Load the original files and verify the comparison in the current session.
- Download the checklist. A version 2 checklist can be confirmed as current only when the offline review is prepared and the file comparison matches. A blocked export is a working copy. Version 1 reports are reading copies.
- Use **Check saved pilot checklist** to compare the entire file with a fresh observation. The check covers the scoped validation, receipt, assignment, history, actions, exceptions and deadline. An edit, change of review, file replacement or renewal requires a fresh check. The size limit is 16 KiB. Files and the comparison value stay on the device.
- A current result keeps all six decisions pending. Confirm the dated handover and original evidence before involving the decision owners. Never use the checklist as a signed authorisation.

| Owner | Evidence still required | Decision |
| --- | --- | --- |
| Integration lead | Authorised contract, version history and independently verified provenance | Pending |
| Sandbox administrator | Written scope, approved tenant and controlled interoperability evidence | Pending |
| Customer and privacy leads | Consent, field scope, retention and deletion | Pending |
| Finance | Written spend ceiling and stop rules. Local spend stays zero | Pending |
| Operations | Primary and backup, monitoring, reconciliation, expiry and rollback | Pending |
| Review leads | Signed originals, retest outcomes and joint decision | Pending |

## 繁體中文（香港）

**只供本機演練，供應商已停用，開支上限為零。連線試點暫緩。英文、繁體中文及聯合決定均待真人簽核。**

1. 在連接埠 41936 操作示範。每種語言由不同審閱員測試 15 個情境，預留 45 至 60 分鐘。重測前請先保留原有匯出記錄。不通過或受阻時須記下本機問題編號。
2. 在簽核清單開啟「核對審閱員匯出記錄」。先載入兩種語言的目前及較早記錄，再載入跟進計劃。編輯前請先讀取舊計劃。可按逾期、欠角色或日期、須重測篩選個案。下載時仍包括整份計劃。目標日期以 UTC 計算，系統不會發出通知。
3. 重測通過的觀察時間必須晚於較早匯出及開始跟進的時間。第二版計劃保留已重測個案的角色、日期和跟進開始時間。再次載入時須按原始記錄重新核對，移除較早佐證後個案會重新開啟。即使沒有待處理個案，亦可下載保留安排的計劃。
4. 練習時在 `examples` 選取兩份 `practice-current`、兩份 `practice-earlier` 和 `practice-plan-zh-HK.json`。把目前英文記錄換成 `practice-retested-en.json`，應見兩項待處理及英文 01 重測通過。清除後重新選取重測記錄及其他正本，再載入 `practice-updated-plan-zh-HK.json`。移除較早英文記錄後，英文 01 應按原有角色及日期重新開啟，英文 03 由營運負責。完成練習後請清除資料。
5. 在離線工作表以預設對應載入探索、擷取、獨立目錄及來源證明四份範例，再核對 `worksheet-comparison.json`。少選目錄時應顯示欠缺目錄。第二版可指出缺少、新增或內容不同的檔案。第一版只能核對整組。比對相符不代表已核實供應商身分。
6. 管理員須先完成獨立審閱及原檔比對，再按「核對已儲存的試點清單」。第二版會核對最新審閱、佐證、跟進決定及期限。第一版只供閱讀。已到期、有變動或尚未完成的記錄不能視為相符。
7. 六項決定及雙語真人簽核仍待確認。請另行核實身分、兩份簽核正本和重測結果，再由獲授權人員處理工作簿第 15 頁。請勿提供憑證、客戶資料、原始答案或正式收據。
