# Sprint 30 UAT walkthrough · 每週檢視驗收演練

**S30-RC2 · Local QA only · Human sign-off pending in both languages.**

The baseline is Sprint 30 at `a259a2c3`. All 15 scripted scenarios completed in English and Traditional Chinese (Hong Kong). Extending the walkthrough to same-tab navigation, role wording and keyboard transitions revealed four defects. Each reproduced in both languages. They are covered by seven additional assertions per language.

## Findings and fixes

| ID | Case | Baseline observation | RC2 behaviour |
| --- | --- | --- | --- |
| U30-01 | 13 | A backup saw “Review the latest follow-ups” together with “No review authority”. | The reminder describes standby duty and shows coverage separately. Only the primary reviewer can submit findings. |
| U30-02 | 13 → 14 | Following a different case link in the same tab changed the address to case 14 in the other language. The heading, role and sample still belonged to case 13. | The desk handles a fragment change, validates the destination and loads the selected case and language. Invalid destinations retain the previous address. |
| U30-03 | 14 | After either claim or release, focus moved to the page body when the action button disappeared. | Focus moves to the reciprocal control on the same entry after the refresh. If the row leaves the list, the refresh control is the fallback. A user who has already moved focus keeps it. |
| U30-04 | 15 | Opening renewal lost focus, Escape did not dismiss the confirmation, and submission lost focus again. | The confirmation opens on Cancel. Escape or Cancel returns to Start renewal without writing. Confirmation moves focus to Open connections. Reload preserves the pending renewal. |

The case 14 guide now uses the same measure as the dashboard. After release, the single overdue item is unowned. The original deadline stays unchanged. The reminder fixes apply to the application and the local desk. The link fix applies to the UAT desk. No database migration, role grant or provider change is part of the patch.

## Scenario results

| ID | English and zh-HK | Observed in both locales |
| --- | --- | --- |
| 01 | Enable local review · 啟用平台內檢視 | The two sample URLs, HKD and the local-only setting survived reload. |
| 02 | Editor permissions · 編輯權限 | The settings were read-only. Replace and revoke were absent. The approved report reopened on reload. |
| 03 | Weekly totals · 每週數字 | 480 clicks, 12,000 impressions, 1,200 sessions and 36 conversions. Presence was 18/30, with 12 omissions and two unknowns. One draft persisted. |
| 04 | Evidence and print · 依據及列印 | The two omission pages each showed six answers. Two unknowns stayed separate. The print view contained the executive report and excluded private controls and excerpts. |
| 05 | Decision history · 審閱記錄 | Return, dismiss and accept persisted in newest-first order. The current decision was disabled. No work was auto-created. |
| 06 | Create work · 建立工作 | One pending item survived reload. Its link moved focus to the correct card. |
| 07 | Assignment · 工作指派 | The owner changed to Alex Chan. The deadline stayed the same and one transfer appeared. |
| 08 | Completion · 完成工作 | Completion survived reload with zero measurements and no invented later week. |
| 09 | Outcome · 成效 | One comparison survived the second attempt. Mentions moved from 15/30 to 18/30. The earlier totals were 420 clicks and 1,100 sessions. |
| 10 | Recovery · 改善 | The unchanged check added no event. Two snapshot attempts saved one record. After acknowledgement, escalations went from one to zero and the other brand stayed disconnected. |
| 11 | Unapproved report · 未獲批核報告 | The approval warning survived reload. No draft, answers or work controls were offered. |
| 12 | Revocation · 撤銷 | Escape returned focus without revoking. Confirming removed private history and answers. The approved report stayed readable. |
| 13 | Backup coverage · 後備安排 | My reminders showed one covered entry. The aggregate report excluded names and left both decisions pending. |
| 14 | Overdue ownership · 逾期認領 | One claim and one release persisted. The overdue item kept its deadline and returned to the unowned count. |
| 15 | Renewal · 更新交接 | Cancel did not start renewal. Confirming recorded one pending renewal with two findings. The old deadline remained expired. |

## Human review

Open the [UAT guide](weekly-review-uat.md) and [candidate checklist](creativemax-final-uat.md). RC2 uses a separate browser record and loopback port 41931. The previous RC1 desk and records are preserved. Use one operator at a time and only sample data. Export the language-specific observations before switching computers. A fresh record has 15 untested cases per language, five unchecked confirmations per language and no signatures. Leave the joint decision open until independent human reviews finish.

The desktop and mobile screenshots, print previews, QA logs and blank candidate files are under `artifacts/weekly-review-s30-uat/`. The first run and the fixed run use separate `baseline/` and `retest/` directories. The automated acceptance checks use disposable browser contexts and local sample roles. No real sign-in, vendor connectivity or human decision was verified.

## 繁體中文重測摘要

**只供本機品質檢查。英文、繁體中文及聯合真人簽核均待確認。**

兩種語言各完成 15 個標準情境。額外測試在兩種語言均重現以下四項問題。每種語言新增七項檢查，分別核對後備提示、分頁連結、認領及解除認領後的焦點，以及更新交接時的鍵盤操作。

- **U30-01**　後備人選曾同時看到要求覆核和沒有覆核權限的提示。現在只會顯示後備任務及覆核安排。
- **U30-02**　在同一分頁開啟另一語言的情境連結時，網址已切換，但標題及範例仍停留在舊情境。現在會重新載入指定語言、角色和情境。
- **U30-03**　認領或解除認領後，鍵盤焦點曾跳回頁面。現在焦點會移至同一記錄的相應按鈕。若記錄已離開清單，則返回重新載入提醒按鈕。
- **U30-04**　更新確認畫面曾失去焦點，Escape 亦未能取消。現在焦點先移至「取消」，按 Escape 或取消可返回「開始更新」，不會寫入更新記錄。確認後焦點移至「開啟連接設定」。

請在連接埠 41931 使用 RC2。情境 14 解除認領後，應仍有一項逾期且未認領的記錄。測試結果和真人記錄分開保存。驗收表格維持空白，未有啟用供應商或批准部署。
