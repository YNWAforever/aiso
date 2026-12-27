# CreativeMax reviewer assignment and pilot reminders

**Offline exercise only. Providers are disabled. The connected pilot and both human sign-offs are pending.**

See [pilot operations](creativemax-operations.md) for workload suggestions, the overdue queue, renewal and the operational checklist.

## Assign an independent reviewer

1. As an enterprise manager, open the brand's connection settings. Complete the [local exercise](creativemax-provenance.md), load both evidence files and save the six follow-ups. Refresh after another manager changes the record.
2. The author of the latest unreviewed entry can choose another active manager from the same account. Select **Assign reviewer**. Assignment is optional. An open entry can be checked by any eligible independent manager. An assigned entry can be checked only by its current assignee.
3. To change responsibility, select another manager and choose **Change reviewer**. **Release assignment** returns the entry to the independent manager pool. Each change creates a new history event. A competing or stale write fails and the interface reloads current state without repeating it.
4. The reviewer opens **My reminders** in the weekly review dashboard and follows **Open connections**. The reviewer must use their own account and matching files. Complete the [independent check](creativemax-independent-review.md) and explicitly confirm all earlier exceptions. Assignment never grants brand access or approves an action.
5. The author cannot self-assign or review the entry. Removing and restoring an assigned person's role invalidates the assignment. Change or release it before review. An already reviewed entry cannot be reassigned. Save another entry for a new review.

The manager list and assigned name are visible only in the authorised workflow. The handover snapshot contains the assignment version and state. It excludes reviewer names, IDs and personal reminder flags. Assignment and review are distinct operations, with separate checks of the latest entry and assignment version.

## Reminders and deadlines

The dashboard shows one row per active brand with a saved pilot entry. It reads the latest entry independently of the recovery filter. Pages contain up to 20 items, ordered by expiry, responsibility, open findings and deadline. Refresh manually or return to the tab for a new read. While visible, the inbox refreshes each minute and at warning and expiry boundaries. Polling creates no delivery, external message, background task or approval. Explicitly claiming, releasing or renewing an entry records a local event.

| What appears | Who should act |
| --- | --- |
| Choose a reviewer | The author may assign the open entry. Another eligible manager may review it while it remains open. |
| Review or recheck | The assigned manager checks the current entry and any unresolved findings. |
| Replace reviewer | The author must choose an eligible manager or release the stale assignment. |
| Address findings | The author addresses the returned instructions and saves a new entry. |
| Refresh evidence | An expired, superseded, unbound or ineligible entry needs fresh evidence and another review. |
| Monitor deadline | The independent check is recorded. Human acceptance is still outstanding. |

**My reminders** shows actions routed to the signed-in manager. Unassigned reviews remain discoverable in the full list. Revoked or expired grants and inaccessible brands are omitted. A dashboard row is a reminder to reopen the private workflow and recheck its live state. It cannot certify local files or authorise a pilot.

The warning starts four hours before the UTC deadline. The end instant is exclusive. The effective deadline is bounded by the active grant and diagnostic window, normally 24 hours from the diagnostic. Saving also records an earlier local deadline when the evidence expires sooner. A client cannot extend the server limit or a shorter deadline already recorded for the same pair in that validation. An expired entry cannot be assigned, reviewed or exported as prepared. The dashboard can still show the expired evidence while the brand grant remains active. Refresh the evidence and create a fresh validation when needed.

## What carries forward

Within the same account, brand and grant revision, unresolved independent findings remain due when a new validation, diagnostic or follow-up supersedes the previous one. They can be older than the ten entries displayed in the panel. Only the latest reviewed findings are carried. A new review must identify the exact prior entry and all outstanding positions. An issue marked clear by the eligible independent reviewer stops carrying forward. A new or continuing issue remains due.

The new entry starts without an assignment. A renewal also requires a new validation and a new validation-specific comparison. The old file comparison cannot be reused for a new validation. Compare both files again and arrange an independent reviewer. A new grant revision starts a separate history. It does not inherit the prior grant's assignment, findings or evidence.

## Local verification and rollback

Migration `150_weekly_review_pilot_assignments.sql` follows 149. It adds the append-only assignment table, a review deadline on the saved register and an assignment reference on the independent review. The application role has SELECT and INSERT on the assignment table. Existing entries with no stored deadline use the server window. The manager-only dashboard read uses `GET /api/dashboard/weekly-reviews?group=pilot&page=0&mine=1`. The explicit assignment operation uses `assignPilotReviewer` on the existing client route. Assignment, release and review run under the same account lock.

Use Node 24, the CI network guard, local Chrome and the existing offline font fixture. Use only disposable local databases. The PostgreSQL test harness requires a cached PostgreSQL 16 image and never pulls an image.

~~~sh
node node_modules/vitest/vitest.mjs run __tests__/weekly-review/pilot-assignment.test.ts __tests__/weekly-review/pilot-handover.test.ts __tests__/weekly-review/pilot-review.test.ts --maxWorkers=2
node node_modules/vitest/vitest.mjs run --config tests/weekly-review/vitest.config.ts --testTimeout=600000 --hookTimeout=180000
~~~

The browser captures are in `artifacts/weekly-review-s29/`. The deadline test uses a disposable fixture to show a one-hour warning followed by expiry. No hosting, real login, external transport or human approval is part of the test. Leave the weekly feature disabled in environments missing migrations through 151. For rollback, hide the feature and retain the ledgers.

## 繁體中文操作指引

**只供離線演練。供應商連線已停用，英文及繁體中文均待真人簽核。**

1. 記錄人以管理員身分完成本機核對並儲存六項跟進事項。選擇同一帳戶內另一位具有效權限的管理員，再按「指派覆核人」。未指派的記錄可由其他合資格管理員獨立覆核。指派後只有獲指派的人可覆核。
2. 記錄人可更改或解除指派，但不得自行覆核。覆核人權限變更後，即使恢復原有權限，也須重新指派或解除舊指派。已完成覆核的記錄不可改派。
3. 在儀表板查看「試行提醒」，勾選「我的提醒」可查看須由自己跟進的項目。按「開啟連接設定」核對同一品牌的原檔。提醒只顯示在儀表板，不會發送訊息。畫面每分鐘、回到分頁及接近到期時更新。
4. 系統以 UTC 顯示限期，最後四小時會顯示提示。到期一刻即停止指派和覆核。限期不能超過授權、診斷及已儲存依據的有效期。到期後請重新驗證並儲存新記錄。
5. 同一品牌及同一次授權內，尚未解決的問題會延續至新驗證。新記錄須重新比對兩份檔案，另行安排覆核人，並逐項確認之前的問題。已解決事項不再延續。更換授權後不會沿用舊指派、問題或檔案比對。
6. 交接報告只包括指派狀態及版本，不含管理員姓名或識別碼。演練完成後仍須獨立核實供應商資料及完成兩種語言的真人審閱。
