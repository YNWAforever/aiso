# CreativeMax pilot operations

**The connected pilot remains on hold. Live providers are off. English and zh-HK sign-off are pending.**

Sprint 29 adds workload suggestions, an overdue queue and a renewal workflow to the [reviewer controls](creativemax-reviewer-assignment.md). A dashboard action can change responsibility or start a new evidence cycle. It cannot grant access, extend a deadline, contact a reviewer or approve a release.

See [final UAT and reviewer coverage](creativemax-final-uat.md) for the backup role, the current owner rule and the release candidate checklist.

## Choose a reviewer

1. Save the register and load matching evidence in the author's connection settings. The workload list includes other active managers of that account.
2. Compare active pilot assignments, reviews expiring within four hours and open weekly work items. The suggested manager has the fewest combined assignments and open work items. Ties use fewer urgent reviews, fewer assigned reviews, display name and stable profile order.
3. The suggestion excludes the current reviewer and anyone at or above their configured capacity. An unset limit does not imply zero capacity. Current, released, invalidated, reviewed, expired and superseded records are distinguished using the same queue as the reminders. Only current pending assignments and rechecks count toward review load.
4. **Select** fills the dropdown. Confirm **Assign reviewer** or **Change reviewer** separately. The suggestion is advisory. The author retains manual selection and may release an assignment. Refresh to see recent load changes. The server validates permissions and the selected assignment version again at save time.

The counts are workload indicators. They do not reserve capacity, estimate effort or automatically move existing work. A name displayed to the author is omitted from downloaded reports.

## Own an overdue escalation

The four-hour warning and UTC expiry boundary are unchanged. At expiry the account dashboard shows the item as overdue. This read is derived from the current deadline and creates no database event. Revoked grants, expired grants and inaccessible brands are excluded.

| Observation | Action | Expected result |
| --- | --- | --- |
| Overdue without an owner | An eligible manager chooses **Take ownership** | The row moves into that manager's reminders. Another simultaneous claim is rejected. |
| Overdue with an owner | The owner chooses **Release ownership** | The item can be claimed again. No reminder is sent externally. |
| Owner loses the manager role | Refresh the list | The previous role revision loses authority. An overdue item can be reclaimed. A renewal already in progress can be taken over. |
| Evidence expires during review | Reopen the manager workflow | The old deadline remains binding. Further review requires fresh evidence. |

The dashboard refreshes when visible, on focus, at deadline transitions and on manual refresh. An operation includes the grant, entry and operation versions. A conflict refreshes the list without retrying the write.

## Renew a handover

1. For an approaching deadline or stale evidence, the author can start renewal. For overdue evidence, first take ownership. If an owner becomes unavailable during renewal, another eligible manager can take over.
2. Read the confirmation. **Cancel** leaves the entry unchanged. **Confirm renewal** closes the current record to further assignment and review. The previous deadline and recorded decisions remain unchanged. This is a local operation only.
3. Open connections and refresh the review. Repeat the local diagnostic and rehearsals when that evidence has expired. Obtain a new validation and compare the original discovery and capture files again under the new validation. Check the origin receipt separately. The prior validation or prior comparison value cannot be reused to complete this renewal.
4. As the current renewal owner, save the replacement. It must still be in date and must be linked to the previous entry in the same grant. The new deadline is bounded by the new evidence and the active grant. A new deadline is never granted by the renewal button.
5. Assign an eligible reviewer or leave the entry available to an independent manager. No old assignment or independent check transfers. Previously unresolved findings stay open until [explicitly rechecked](creativemax-freshness.md). A new grant starts a separate history.
6. Download the handover after checking the current state. The redacted v2 report records whether a renewal is pending and the preceding version of a replacement. The operational owner is omitted. A completed rehearsal remains on hold for real decisions.

## Read the operations report

**Download operations report** performs a fresh, manager-authorised read of the selected view. Turn off **My reminders** for the account-wide view. Totals include all matching pages. The JSON file uses `weekly-pilot-operations.v1` and contains the observation time, filter scope, priority and counts only, with fixed pilot and approval states. It excludes row data, names, identifiers, files, signatures and comparison codes. The observations can overlap. For example, an expired item being renewed counts in both categories.

| Metric | Interpretation |
| --- | --- |
| Total | Active brands with a saved entry in the selected view |
| Independently checked | Current checked entries under deadline watch |
| Overdue | Entries at or beyond their effective deadline |
| Overdue without an owner | Overdue entries with no currently authorised operational owner |
| Due within four hours | Current deadlines inside the four-hour warning window |
| Renewing | Current entries with a recorded renewal awaiting a replacement |
| Open findings | Outstanding independent findings, including carried issues |

Priorities are ordered by unowned overdue work, renewal, other overdue work, open findings, approaching deadlines, remaining reviews and monitoring. An empty queue has its own status. A clean queue is not evidence of vendor readiness. Review the [six decisions](creativemax-intake.md) and obtain human bilingual sign-off separately.

## Storage, local checks and rollback

Migration `151_weekly_review_pilot_operations.sql` follows 150. It supplies a shared manager-only queue function, the append-only operations ledger and a nullable renewal parent on the existing history. The application role can select and insert events. The existing client endpoint accepts `managePilot` with `take`, `release` or `renew` and exact version metadata. No free text, destination, actor override or approval is accepted. The account lock and fresh queue check serialise competing actions.

Use Node 24, disabled telemetry, the CI network guard, local Chrome and disposable databases. The PostgreSQL harness requires a locally cached image and uses loopback only. Keep the feature disabled where migration 151 or 152 is missing. Hide the feature to roll back and retain the audit history. No hosted migration was performed.

~~~sh
node node_modules/vitest/vitest.mjs run __tests__/weekly-review/pilot-assignment.test.ts __tests__/weekly-review/pilot-handover.test.ts --maxWorkers=2
node node_modules/vitest/vitest.mjs run --config tests/weekly-review/vitest.config.ts --testTimeout=600000 --hookTimeout=180000
~~~

## 繁體中文營運指引

**暫緩連線試行。供應商連線已停用，英文及繁體中文均待真人簽核。**

1. **分配工作** — 記錄人可查看其他合資格管理員的待覆核數量、四小時內到期的覆核及未完成工作。系統按總工作量排序，建議未達上限且並非現任覆核人的管理員。選擇後仍須確認指派，不會自動轉派。
2. **認領逾期事項** — 到期後，管理員可認領逾期工作。「我的提醒」會顯示已認領的項目。只有負責人可解除認領。若管理員權限失效，其他合資格管理員可重新認領或接手更新。所有提醒只在儀表板顯示。
3. **更新交接** — 即將到期時，記錄人可開始更新。已逾期的項目須先認領。取消確認不會寫入記錄。確認後原有期限維持不變，舊記錄停止接受指派及覆核。
4. **重新驗證** — 回到連接設定，按需要重做診斷和演練，取得新驗證並重新比對兩份原檔。舊的驗證及比對碼不可重用。儲存新記錄後再安排獨立覆核。原有指派不會轉移，未解決的問題必須逐項重新核對。
5. **營運報告** — 下載時會重新讀取目前檢視的全部分頁。關閉「我的提醒」可查看全帳戶統計。報告不含客戶名稱、覆核人資料或原檔。更新中及逾期數字可能重疊，請勿直接相加。即使所有演練均已完成，仍須等待真人驗收及供應商授權。
