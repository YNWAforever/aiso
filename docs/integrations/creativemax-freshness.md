# CreativeMax handover freshness and exception rechecks

**The connected pilot stays on hold. English and zh-HK sign-off remain pending.**

Sprint 27 checks whether a saved report still describes the current local review. Its examples are simulated. The comparison cannot establish a vendor's identity, verify that a person read a document, or grant approval.

See [reviewer assignments and dashboard reminders](creativemax-reviewer-assignment.md) for the current assignment, deadline and carryover rules.

## Reopen the review in a separate session

1. Complete the [local checks](creativemax-provenance.md) as the author. Load both original evidence files and save the six follow-ups. Keep the matching origin receipt for independent verification.
2. Use a different authorised manager account and a fresh browser session. Select the same brand and validation, repeat the local exercise, and load the same mapping. Use **Refresh review** to see the latest saved version. No evidence file or report is restored from browser storage.
3. Load the original discovery file and capture. With matching evidence, the current saved follow-ups are restored. Check the origin receipt independently. The independent review still requires another active manager.
4. As a negative exercise, use a copy of the capture with one trailing space. The message content still parses, but the exact file comparison fails. Reload the unchanged file and its receipt. For a legitimate replacement use a new revision. Never rewrite evidence to hide a conflict.
5. Download the handover and use **Check saved handover** in the other session. This reads the current permissions, validation, queue and saved review again. The JSON stays local. Checking an old file cannot restore old choices or mark an exception resolved.

| Observation | Reviewer action |
| --- | --- |
| Both files match | Review the six saved actions. Confirm the origin receipt separately. |
| Original files required | Load the exact discovery and capture files from the same validation. |
| Different files | Keep the handover blocked. Identify the correct pair or prepare a newer revision. |
| Entry has no comparison | A pre-migration entry has no binding. Load both files, save a new entry and arrange independent review. |
| Matching saved report | The current redacted snapshot and saved report agree at the observation time. Check whether it is blocked or prepared. |
| Changed report | Compare the new findings, versions and review dates. Download again after addressing changes. |
| Expired, future or unsupported report | Check the deadline and clock. Use a freshly generated v2 report. Earlier formats cannot establish freshness. |

The scope includes the current validation and the two exact UTF-8 files. The browser derives one domain-separated SHA-256 comparison value from the existing opaque evidence binding and the verified discovery and capture hashes. The value differs across validations. The server stores it with the saved entry and compares it during a new read, save or review. It returns a status only. The files, their individual hashes, origin signature and comparison value are excluded from the handover. The comparison is a client declaration, independent of the local signature check. It is not a vendor attestation.

## Recheck every exception

The [independent review workflow](creativemax-independent-review.md) still requires all six findings. Each unresolved finding from the previous review also has a confirmation next to its control. Choose the new finding first, then confirm the recheck. Changing the finding resets that confirmation.

The server verifies the previous reviewed entry and the exact set of previously flagged gates under the existing account lock. Confirmation indices follow the six displayed decisions in order, starting at zero. A missing, duplicated, extra or stale confirmation fails. A corrected issue is shown as resolved only after an active independent review. An issue still open is carried forward into the next review. The application looks up the last reviewed entry for the current grant even after revalidation or more than ten edits. Previous findings carry forward. Assignments and file comparisons require fresh entries.

In the sample, entry 1 reports a sandbox mismatch and an operational escalation. Entry 2 records both rechecks. The two findings stay open while the second check is pending. A prepared snapshot still has six pending decisions and two pending language reviews.

## Timing and rollback

The earliest relevant evidence deadline governs the handover. Review the UTC observation time and deadline on the panel. The end instant is exclusive. Returning to a suspended tab at expiry invalidates the session. A JSON file does not update itself. The offline example viewer can display the recorded deadline, but only the authorised manager panel can compare a saved file with current records.

The v2 report comparison accepts strict JSON up to 64 KiB and compares all fields apart from the two observation timestamps. The timestamps must be consistent and the report must be in date. The comparison cannot authenticate an edited document or approve a real pilot. Keep the handover private and verify the original source separately.

Migration `149_weekly_review_pilot_rechecks.sql` follows 148. It adds nullable `pair_check` and `recheck_of` columns to the existing ledgers. No old file comparisons or confirmations are invented. A recheck points to an earlier review under the same account, client and grant. Keep the feature disabled where migrations through 151 are missing. For rollback, turn off weekly review and retain both ledgers. This sprint exercised only disposable local databases.

## 繁體中文操作指引

**暫緩連線試行，英文及繁體中文均待真人簽核。**

1. 記錄人完成本機演練，載入工具探索檔及通訊記錄原檔，再儲存六項跟進選擇。另一位具有效權限的管理員須在獨立工作階段重新核對同一品牌、驗證及對應。
2. 載入兩份原檔，確認與已儲存記錄吻合，再獨立核對來源證明。即使只在通訊記錄檔末尾加入一個空格，檔案比對亦應失敗。重新載入原檔或採用較新版本，不得覆蓋同一版本。
3. 瀏覽器會傳送本次驗證專用的比對碼。伺服器只回傳配對狀態，不會接收原檔或各檔案的雜湊值。比對碼不能證明供應商身分。舊記錄沒有比對碼，須儲存新記錄及安排獨立覆核。
4. 逐項選擇新結果，再確認每項先前的例外事項。修改結果後須重新確認。即使舊覆核已超出畫面顯示的十筆記錄，尚未處理的問題仍須核對。未解決的問題會保留至下次覆核。
5. 按「核對已儲存的交接報告」，選取不超過 64 KiB 的第二版 JSON。報告只在本機核對，不會更改資料庫。若結果已變、已過期或時間不正確，請重新核對後下載。時間以 UTC 為準。報告吻合只表示當刻資料一致，並不代表已簽核或獲准連線。
