# Weekly review UAT walkthrough / 每週檢視驗收實測

**Automated QA only. Human acceptance remains pending in both languages.** Providers remained off. No customer records, human signatures or production services were used.

**只屬自動化測試。英文及繁體中文仍須由真人簽核。** 全程停用供應商，沒有使用客戶資料、真人簽署或正式環境服務。

## Scope and decision / 範圍及決定

We ran all 12 scenarios in English and zh-HK against the UAT desk at `122f4f13`, on top of Sprint 20 application build `39f7d513`. The existing scripted journeys passed. Checking their destinations, reloading the resulting screens and using the mobile menu exposed five UAT desk defects. The fixes are confined to the local harness, tests and instructions. No production code or schema changed.

The original sample server uses port 41920. The [corrected English desk](http://127.0.0.1:41921/#en/01) and [繁體中文驗收頁](http://127.0.0.1:41921/#zh-HK/01) use port 41921 to keep existing records separate. [Start and reset instructions](weekly-review-uat.md). Results saved in another browser profile, port or file are not imported.

兩種語言各測試 12 個情境。原有流程測試通過，額外的連結、重新載入和流動版鍵盤測試找出五項示範頁問題。修正只限本機驗收工具、測試和說明，未有更改正式應用程式或資料庫結構。新版使用獨立連接埠 41921，不會匯入原有的驗收記錄。

## Final results / 最終結果

| Verification / 檢查 | Local result / 本機結果 |
| --- | --- |
| English and zh-HK scenarios / 兩種語言情境 | 12 + 12 passed / 全部通過 |
| Contextual links and reloads / 連結及重新載入 | 10 failures reproduced, all 10 passed after fixes / 重現 10 次失敗，修正後全部通過 |
| Keyboard menu / 選單鍵盤操作 | Both locales passed / 兩種語言均通過 |
| axe at 375 px / 窄屏幕自動檢查 | 24 case views and two open menus, zero violations or incomplete rules / 24 個情境畫面及兩個已開啟的選單，沒有違規或未完成的規則 |
| Print / 列印 | Two reports contained totals and excluded private review text / 兩份報告均有數字，沒有私人檢視內容 |
| Regression / 回歸測試 | 225 weekly-review and catalogue checks passed, separately 67 handover checks passed / 225 項檢視及語言檢查通過，另有 67 項交接測試通過 |
| Provider attempts and deliveries / 供應商呼叫嘗試及發送 | 0 |
| Human acceptance / 真人簽核 | Pending in both languages / 兩種語言均待簽核 |

All eight browser-suite tests passed. Type checking, scoped lint and the text audit passed. The full unrelated repository suite was outside the walkthrough. The recorded QA outcomes are separate from the sign-off form. Open `artifacts/weekly-review-walkthrough/Walkthrough.html` for the bilingual evidence or `retest/UAT.html` in the same folder for the blank guide.

## Defects and retest / 問題及重測

### W01 · Screen lost on reload / 重新載入後分頁被重設

**02, 12** · Reloading the editor’s report or the revoked report returned to Permissions. In case 12 the original check stopped before the requested reload. Remember the permitted screen for the current language and case. After reload the editor sees the approved report. The revoked report retains its warning and hides the draft.

編輯開啟報告或撤銷權限後再載入報告，畫面均跳回權限。原有測試在重新載入前便結束。只保留目前語言和情境可用的分頁。重新載入後，編輯仍可查看已批核報告。已撤銷權限的報告仍顯示提示，並隱藏草稿。

### W02 · Work link missed its target / 工作連結未跳至目標

**06** · The queue opened at the top. The linked card began at 1,277 px in English and 1,299 px in zh-HK, below the 800 px viewport. Preserve the target and wait for the card to render. Both runs put keyboard focus on the correct card in view.

開啟工作清單後，英文版工作卡在第 1,277 像素，中文版在第 1,299 像素，均超出 800 像素高的視窗。保留目標並等候工作卡載入。兩種語言均把鍵盤焦點移至視窗內的指定工作卡。

### W03 · Original report showed the later week / 原有報告誤顯示後續星期

**09** · The desk ignored the requested report ID and showed the latest 18/30 results for both links. Resolve the original ID through the authorised work monitor. The sample has only the original totals, now labelled as such. The source shows 15/30, 420 clicks and 1,100 sessions. The later report shows 60%.

示範頁忽略報告編號，兩個連結均顯示最新的 18/30 結果。透過已授權的工作檢視核對原有報告編號。範例只保留起始數字，畫面已清楚標示。原有數據為 15/30、420 次點擊及 1,100 次工作階段。後續報告顯示 60%。

### W04 · Disconnected customer opened a different brand / 未連接的客戶開啟另一品牌的報告

**10** · The Trail Essentials link opened Harbour Bags because the desk matched only part of the path. Match the exact customer route. The disconnected link keeps the user on Customers and explains the sample limit. The Harbour Bags queue still opens correctly.

示範頁只核對部分路徑，導致「行山用品」的連結開啟「海港手袋」的報告。核對完整客戶路徑。未連接品牌的連結會保留客戶畫面並提示範例限制。海港手袋的工作清單仍能正常開啟。

### W05 · Keyboard focus left the menu / 鍵盤焦點離開選單

**Mobile / 流動版** · At 375 px, Tab reached the language control behind the open menu. Escape left the overlay open. Keep focus inside the menu. Escape dismisses it and returns focus to Menu. Resizing to desktop restores page controls.

在 375 像素寬的畫面，Tab 把焦點移至選單後面的語言按鈕。Escape 無法關閉選單。修正後焦點保留在選單內。Escape 會關閉選單並將焦點移回「選單」。調整至桌面寬度後，頁面控制項亦恢復操作。

In the first retest axe could not resolve the hidden menu reference. Opening the menu also revealed an invalid dialog role on the sidebar. The desk now uses an appropriate dialog container and exposes the controls relationship only while the menu is open. The regression checks cover both states, including incomplete rules.

首次重測時，axe 無法確認隱藏選單的參照。展開選單後亦發現側欄的對話框角色無效。現已改用合適的容器，並只在選單開啟時提供控制項參照。回歸測試涵蓋兩種狀態，亦檢查未完成的規則。

## Observations / 觀察結果

Each row was exercised in both languages in a fresh Chrome context with sample identities and local PGlite data. The cases simulate workflow decisions on fictitious reports. The separate human acceptance record remains blank.

| Case | English | 繁體中文 |
| --- | --- | --- |
| 01 | Both URLs and HKD survived reload. Simulation was rejected, then the local-only grant succeeded with the manager and expiry displayed. | 重新載入後保留兩個網址及 HKD。模擬要求被拒，平台內授權成功，並顯示管理員及到期日。 |
| 02 | Alex could not edit any of the three settings or replace or revoke access. The approved report remained selected on reload. | Alex 無法編輯三項設定、更新或撤銷權限。重新載入後仍在已批核報告分頁。 |
| 03 | 480 clicks, 12,000 impressions, 1,200 sessions and 36 conversions. One local job covered the 12 omissions. The screen kept two unknowns separate from 18/30 mentions. | 480 次點擊、12,000 次曝光、1,200 次工作階段及 36 次轉換。只建立一項本機建議，涉及 12 個未提及品牌的答案。另有 2 個未能判讀，提及率為 18/30。 |
| 04 | Space opened the excerpts. Two pages showed six omissions each. The unknown group had two answers. Evidence showed 60%. Print excluded the private panel and test instructions. | 空白鍵開啟摘錄。兩頁各有 6 個未提及品牌的答案，未能判讀組別有 2 個。依據顯示 60%。列印時不含私人檢視區及測試指示。 |
| 05 | Return, Dismiss and Accept persisted in reverse chronological order. The latest decision was disabled. No work item or delivery was created. | 退回、不採納及接受均按時間由新至舊保存。最新選項已停用，未建立工作或發送記錄。 |
| 06 | One pending work item belonged to Manager with a UTC deadline. Reload showed a link instead of a new creation action. The link focused the card. | 只建立一項由 Manager 負責的待辦工作，並有 UTC 限期。重新載入後只顯示工作連結，開啟時焦點移至工作卡。 |
| 07 | One transfer to Alex Chan persisted in history. The original deadline did not change. | 記錄保留一次改派予 Alex Chan 的操作，限期維持不變。 |
| 08 | Alex completed the review. No eligible follow-up was available. The completed status persisted and there were zero measurement rows. | Alex 完成檢視。系統提示未有合適的後續報告。完成狀態已保存，沒有新增量度記錄。 |
| 09 | 15/30 became 18/30, up 10 percentage points. Clicks rose from 420 to 480 and sessions from 1,100 to 1,200. A repeat check left one measurement. | 提及數由 15/30 增至 18/30，上升 10 個百分點。點擊由 420 增至 480，工作階段由 1,100 增至 1,200。再次檢查後仍只有一項量度。 |
| 10 | The unchanged recheck added no entry. Two saves produced one snapshot. Acknowledgement reduced escalations from one to zero and recovery was confirmed. The disconnected brand stayed separate. | 狀況不變時未新增覆核記錄。兩次儲存只產生一個快照。確認跟進後，待跟進項目由一項減至零，改善獲確認。未連接的品牌維持獨立。 |
| 11 | The approval warning survived reload. No draft, decision buttons, answer excerpts, job or work item appeared. | 重新載入後仍顯示批核提示。沒有草稿、審閱按鈕、答案摘錄、處理任務或工作項目。 |
| 12 | Cancel received focus first. Escape returned focus to Revoke access. Confirmation hid history and answers. The approved report remained visible with the warning after reload. | 焦點先落在「取消」。Escape 將焦點移回「撤銷權限」。確認後隱藏記錄和答案。重新載入後，仍可查閱已批核報告及看到提示。 |

## Verification and limits / 驗證及限制

- The final walkthrough checks the displayed figures, browser reloads, print-only output and stored job, measurement, snapshot and delivery counts. Every case checks for zero provider attempts and deliveries.
- The contextual tests cover cases 02, 06, 09, 10 and 12 in both languages. They also exercise the mobile menu at 375 px. Automated WCAG A/AA checks on the visible case views do not replace manual assistive-technology testing.
- The demo contains a limited historical record for case 09 and deliberately excludes the other brand's report in case 10. Case 11 mounts the private panel directly to exercise its rejection state.
- The UAT harness uses fixture roles. Production sign-in, real customer impact, hosted deployment and CreativeMax interoperability are outside this run. Real reviewers still need to assess the wording, keyboard and mobile experience and sign each locale separately. Operations and QA retain the joint decision.

所有情境均檢查供應商嘗試次數及發送記錄為零。第 09 項只保留起始數字，第 10 項不提供另一個品牌的報告。第 11 項會直接載入私人檢視區測試拒絕狀態。自動化檢查不能取代真人驗收或輔助技術測試，亦未驗證正式登入、實際業務成效或供應商互通性。

## Local reproduction

Use Node 24 and the existing locked dependencies. Set `CI=1` and `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` to the installed local Chrome executable. Unset `WEEKLY_UAT_SERVE`. Set `WEEKLY_UAT_WALKTHROUGH=retest` for the UAT run to keep evidence in `artifacts/weekly-review-walkthrough/retest/` separately from the original desk.

~~~sh
node node_modules/vitest/vitest.mjs run --config tests/weekly-review/uat/config.ts --testTimeout=600000 --hookTimeout=180000
node node_modules/vitest/vitest.mjs run __tests__/weekly-review __tests__/lib/message-catalogue-parity.test.ts --maxWorkers=2 --testTimeout=120000 --hookTimeout=120000 --reporter=default
npm run typecheck
node node_modules/eslint/bin/eslint.js tests/weekly-review/uat --max-warnings=0
npm run audit:text
~~~

Use the [handover reference commands](../handovers/assistant-integration-v2/README.md) for the separate 67 checks. No connection to a live service is required.
