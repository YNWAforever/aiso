# Weekly review UAT | 每週檢視用戶驗收

**Scope** — Sprint 35 candidate `S35-RC2.5`, English and Traditional Chinese (Hong Kong). All data is synthetic. Human approval is pending. This exercise cannot approve a deployment or activate a provider.

**範圍** — Sprint 35 候選版本 `S35-RC2.5`，英文及繁體中文（香港）。全部使用模擬資料，尚待真人驗收。本次測試不會批准部署或啟用任何供應商。

See the [RC2.5 handover](creativemax-s35-handover.md) and the [earlier RC2 walkthrough](weekly-review-s30-walkthrough.md). RC2.5 uses a separate port and record. If the saved copy changes or fails validation, export your draft before reloading. Sign-off pauses until the record is reconciled.

請參閱 [RC2.5 交接](creativemax-s35-handover.md)及[上一版 RC2 演練](weekly-review-s30-walkthrough.md)。RC2.5 使用獨立連接埠及瀏覽器記錄。如記錄有變更或未能通過核對，簽核會暫停，請先匯出草稿才重新載入。

## Start | 開始

1. In the prepared Windows checkout, double-click [Start UAT.cmd](../../tests/weekly-review/uat/Start%20UAT.cmd). If the demo is already running, skip this step. Keep the terminal open.
2. Open [English](http://127.0.0.1:41936/#en/01) or [繁體中文](http://127.0.0.1:41936/#zh-HK/01) in Chrome or Edge on the same computer. Use one tab and one tester at a time. Allow about 45–60 minutes per language.
3. Choose a case. The left menu changes the test case. The tabs above the application change screens within that case. The starting role and any previous decisions are simulated. Wait for the local sample to load.
4. **Reset sample** restores the current case. A normal reload retains the selected screen and current sample while the server is running. Changing cases or languages replaces the sample. Recorded findings are independent of the sample and survive a reset.
5. Use **Record result** after each case. Click **Export results** before changing browser, machine or file location. Select **End local demo** to stop the listener, or press Ctrl+C in the launcher terminal. Closing a tab alone leaves the listener running.

1. 在準備好的 Windows 專案內雙擊 [Start UAT.cmd](../../tests/weekly-review/uat/Start%20UAT.cmd)。如示範已經啟動，可略過這一步。請保持終端機開啟。
2. 在同一部電腦用 Chrome 或 Edge 開啟[繁體中文](http://127.0.0.1:41936/#zh-HK/01)或[英文](http://127.0.0.1:41936/#en/01)。每次只用一個分頁，由一名測試員操作。每種語言預留約 45 至 60 分鐘。
3. 由左方選單選擇情境。使用應用程式上方的分頁切換同一情境內的畫面。起始角色及既有審閱決定均為模擬，請等候範例載入。
4. 「重設範例」會還原目前情境。伺服器運行期間，重新載入頁面會保留目前分頁及範例狀態。切換情境或語言會更換範例。已記錄的驗收結果會保留。
5. 每個情境完成後按「記錄結果」。轉換瀏覽器、電腦或檔案位置前請「匯出結果」。選擇「結束本機示範」或在終端機按 Ctrl+C 停止服務。只關閉分頁不會停止服務。

Cases 13–15 cover backup duty, overdue ownership and renewal. The [final UAT guide](creativemax-final-uat.md) describes these fixtures and the separate operations evidence.

情境 13 至 15 涵蓋後備覆核、逾期認領及交接更新。詳見[最終驗收指引](creativemax-final-uat.md)。

## Sample | 範例

Harbour Bags / 海港手袋 uses the previous complete Monday–Sunday in UTC. Trail Essentials / 行山用品 is disconnected. Use HKD only. Leave simulation unchecked. The sample answer excerpts are in English in both languages. The dashboard uses fixture identities for Manager, Reviewer and Alex Chan (editor).

使用上一個完整星期一至星期日（UTC）的範例。只可選用 HKD，請勿勾選離線模擬。兩種語言的示範答案摘錄均為英文。測試身份為管理員、審閱員及編輯 Alex Chan。

~~~text
https://example.com/bags
https://example.com/travel
~~~

| Control / 核對項目 | Expected / 預期結果 |
| --- | --- |
| Search / 搜尋 | 480 clicks / 點擊 · 12,000 impressions / 曝光 |
| Business / 業務 | 1,200 sessions / 工作階段 · 36 conversions / 轉換 |
| Visibility / 能見度 | 18 / 30 = 60% · 12 absent / 未提及 · 2 unknown / 未能判讀 |
| Historical change / 歷史變化 | 15 / 30 → 18 / 30 · +10 percentage points / 百分點 |

## Sign-off | 簽核

Record what happened for every case. A failed or blocked result also needs an issue ID or evidence filename. Use the notes field for severity, owner, action and retest date. Include only disposable data in screenshots. No real customer names, credentials or production exports.

Each locale starts pending. Acceptance requires 15 observed passes, the reviewer, test date, browser/device and five confirmation checks. Select **Place on hold** with reviewer, date and reason for an unresolved issue. Changing a finding, a check or reviewer details reopens that language’s decision. Browser results are local working records, not authenticated signatures. Use the signed workbook for the joint decision.

每個情境均須記錄實際結果。不通過或受阻時，亦要填寫問題編號或佐證檔名，並於備註記下嚴重程度、負責人、處理方法和重測日期。截圖只可包含模擬資料，請勿使用客戶資料、憑證或正式環境匯出檔。

兩種語言均由待簽核開始。每種語言須有 15 項通過及實際觀察、審閱員、日期、瀏覽器及裝置，以及五項確認。如有未解決問題，請填寫審閱員、日期及原因後選擇「暫緩驗收」。更改結果、核對項目或審閱員資料後須重新簽核。瀏覽器記錄只供本機工作使用。聯合決定請使用已簽署的工作簿。

- Export only the assigned language for each reviewer. The toolbar exports both languages. Use **Compare reviewer exports** on the checklist to identify gaps without importing results. For retests, add the earlier export for the same reviewer and verify the observations. Load any prior follow-up plan before editing owner roles and UTC targets. Download the full plan before clearing the comparison. Retested assignments are retained and checked again on load. Filters only change the visible cases. Check signed originals before page 15.
- 每位審閱員只匯出負責的語言。頁首按鈕會匯出兩種語言。請用「核對審閱員匯出記錄」找出缺漏。重測時請加入同一審閱員較早的匯出檔，編輯前請先載入舊跟進計劃，離開前請下載完整計劃。已重測的安排會保留，重新載入時會再核對。核實重測結果及兩份正本後才填寫第 15 頁。
- Product, operations and QA complete page 15 after reviewing both signed records, outstanding issues, the operating thresholds and the [release checklist](weekly-review-release.md). Keep the connected release on hold.
- 產品、營運及品質負責人覆核兩份簽核記錄、未解決問題、營運門檻及 [發佈核對清單](weekly-review-release.md)後，請填寫第 15 頁。實際連線版本維持暫緩。

## Rebuild and verify

Run from the worktree root with Node 24, locked dependencies, `CI=1`, telemetry off and `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` pointing to installed local Chrome. Leave `WEEKLY_UAT_SERVE` unset for verification.

~~~sh
node node_modules/vitest/vitest.mjs run --config tests/weekly-review/uat/config.ts
~~~

The separate test configuration creates the illustrated guide, empty JSON template and workbook in `artifacts/weekly-review-s35/uat/`. For the interactive session set `WEEKLY_UAT_SERVE=1` for this command only. The launcher sets this automatically.

The listener binds to IPv4 loopback only. The test identity and PGlite database are disposable. Interactive requests use a null adapter and only the sample grant is allowed. Cases 13–15 use the in-process test adapter during fixture setup. No provider receives a request. It has no hosted sign-in, deployment, delivery, live sandbox or paid-provider path. The guide works from disk without the listener and contains screenshots, instructions and blank forms. The hands-on screens require the local launcher and the prepared checkout. No production application routes are added.

The harness mounts the review panel directly in case 11 so reviewers can see the refusal for an unapproved report. The ordinary dashboard hides the private panel for such reports. Sample navigation is limited to the four weekly-review surfaces. The role in each scenario is a local fixture, so this exercise does not verify real sign-in.

情境 11 會直接載入檢視區，以便查看未獲批核時的拒絕提示。一般儀表板會隱藏此私人檢視區。示範只開放每週檢視的四個相關畫面。各角色均為本機模擬身份，本次測試未涵蓋實際登入。
