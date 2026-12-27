# Sprint 31 · Final offline UAT

**Candidate S31-RC2.1. English, zh-HK and joint human decisions are pending. The connected pilot remains on hold.** The exercises use disposable sample accounts and in-process fixtures. They cannot enable a provider, send a notification, or approve a release.

Read the [bilingual walkthrough findings](weekly-review-s30-walkthrough.md) before starting. The automated results are kept separately from the human record.

Read the [RC2.1 pilot handover](creativemax-s31-handover.md) for the current evidence limits, recovery steps and pending decisions.

## Start the review

1. Open the [local test instructions](weekly-review-uat.md). For hands-on testing use the prepared checkout, Node 24 and `tests/weekly-review/uat/Start UAT.cmd`. The listener uses IPv4 loopback at port 41932. Use one tester and one tab at a time. Close the demo using **End local demo** or stop its terminal.
2. For offline reference, extract the kit and open `UAT.html`. It contains both sets of illustrated steps and blank reviewer records. Use `Weekly-review-UAT.pdf` to print the 15-page workbook. Pages 1–7 are English, pages 8–14 are Traditional Chinese and page 15 is the joint decision. The illustrated guide cannot operate the live controls in the sample application.
3. Choose one record location per reviewer. Browser records are local to the origin and candidate. Do not mix the guide, the running test desk and a previous sprint. Export the JSON before changing machines. The two language decisions require separate human reviews. No automated result belongs in a human result field.

If a different tab changes the record, export the temporary draft before reloading. A damaged record also pauses sign-off. Keep the existing copy and reconcile the export with the review owner.

如另一分頁修改記錄，請先匯出臨時草稿才重新載入。已損壞的記錄亦會暫停簽核。請保留原有記錄，並與驗收負責人核對匯出檔案。

## What to verify

| Cases | Focus | Acceptance evidence |
| --- | --- | --- |
| 01–03 | Permissions and totals | Sample grant survives reload. Editor cannot change it. The report shows 18 mentions out of 30 classified answers and two unknowns. |
| 04–06 | Private evidence, decisions and work | Print excludes private review data. History survives reload. Duplicate work is prevented. |
| 07–09 | Assignment, completion and outcomes | Correct role and deadline, safe completion and distinct before and after periods. |
| 10–12 | Recovery and access changes | Health and recovery actions, unapproved report held, cancelled revocation preserves access, confirmed revocation removes it. |
| 13 | Backup coverage | **My reminders** includes a standby duty without primary authority. An aggregate download shows one covered entry and pending decisions. |
| 14 | Overdue ownership | Take, refresh and release. Ownership changes while the original deadline remains expired. |
| 15 | Renewal | Cancel once, then confirm and reload. One renewal and two unresolved findings remain visible. No deadline extension or sign-off occurs. |

Cases 13–15 seed only the in-process fixture. Interactive requests use the null adapter. The local host accepts pilot operations only in cases 14 and 15. The account, role and expiring data reset on case changes. Use the operations walkthrough to see the separate reviewer and replacement scenarios.

## Reviewer coverage

The author can choose one optional backup alongside a primary reviewer. Both must be active managers of the same account and different from each other and the author. A backup can see standby duty in **My reminders** but cannot record a finding. To hand off, the author must explicitly choose another primary and confirm the assignment. Changing either role creates a new assignment version. A stale form cannot override it. Releasing the assignment clears both roles.

Coverage reports count pending entries with two eligible managers as covered. Pending entries with no reviewer, only a primary, or a lost role count as exposed. Reviewed, expired and renewing entries do not contribute to either figure. Covered and exposed are counts of entries, not a count of people. A backup has no reserved capacity and receives no additional permissions. Losing and regaining a role does not revive prior coverage.

## Renewal edge cases

- Only the current owner of a started renewal may save a replacement. A manager whose role changed must use **Take over renewal** before saving again. The most recent ownership event, manager role revision, grant and history version must all match at write time.
- Refresh the validation and compare both files again. The replacement must be in date. The old comparison, stale operation versions and competing duplicate submissions are rejected. The new entry points to its parent and the specific operation that created it. Ownership does not grant permission to review one's own entry.
- No primary assignment, backup or decision transfers to a replacement. Unresolved findings must be addressed in a new independent review. A changed grant starts a separate history.
- The [operations guide](creativemax-operations.md) covers capacity suggestions and the escalation queue. The [freshness guide](creativemax-freshness.md) covers snapshot expiry and file comparison.

## Decision and rollback

Keep acceptance pending until each reviewer has recorded the actual outcome, issue references and retest evidence for all 15 cases. A failed or blocked case needs a named owner and a retest. Review the five language-specific checks before the joint decision. Even a completed offline review cannot authorise a connection, external spend, deployment or use of real customer information.

Migration `152_weekly_review_pilot_coverage.sql` follows 151. It adds nullable backup fields to the assignment ledger and a versioned operation reference to replacement history. Existing records are preserved. It was exercised on disposable local databases only. Keep the weekly feature off where migration 152 is missing. To roll back, hide the feature and retain the audit history.

## 繁體中文驗收指引

**候選版本 S31-RC2.1。英文、繁體中文和聯合決定均待真人簽核。暫緩連線試行。**

1. 在已備妥的專案執行 `Start UAT.cmd`，再開啟本機測試頁。每次只用一個分頁及一名測試員。離線套件內的 `UAT.html` 提供圖解、步驟和空白記錄。列印工作簿的第 1 至 7 頁為英文，第 8 至 14 頁為繁體中文，第 15 頁為聯合決定。
2. 情境 01 至 12 涵蓋權限、報告數字、私人依據、列印、審閱、工作分配、量度、客戶健康及撤銷權限。情境 13 核對後備身份，14 測試逾期認領及解除認領，15 測試取消和確認更新。
3. 記錄人、主要覆核人及後備覆核人必須互不相同。後備人選必須由記錄人明確改派為主要覆核人後才可覆核。權限變更後，不會自動恢復舊安排。覆核報告只顯示安排狀態，不會匯出姓名或識別碼。
4. 只有現任更新負責人可以儲存新記錄。權限失效後須先明確接手，再重新驗證並比對檔案。舊版本、舊比對碼及重複提交均會被拒。新記錄不沿用舊指派或決定，未解決的問題仍須獨立覆核。
5. 每種語言各有 15 項，須由真人分別填寫實際結果和重測依據。失敗或受阻的情境須記錄問題編號、負責人和重測日期。請勿把自動測試結果當作真人驗收。切換裝置前請匯出記錄，兩種語言完成後才進行聯合覆核。
