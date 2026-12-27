# Sprint 31 · RC2.1 pilot handover / 試點交接

**S31-RC2.1 · Local examples only. Providers off. Connected pilot and release on hold. English, zh-HK and joint human sign-off pending.**

Use the [local desk](weekly-review-uat.md) on port 41932 and the [15-case checklist](creativemax-final-uat.md). The original RC2 records on 41931 remain separate. Do not transfer a decision across builds. No recorded result in the automated walkthrough counts as a human decision.

## Reproduce the evidence check

1. Extract the offline kit. In `Mapping-worksheet.html`, keep the default profile. Open `discovery-example.json`, `capture-example.json`, then `origin-example.json` without editing or resaving. The only trusted key belongs to this exercise.
2. Expect revision 7, two pages, 22 messages in two sessions, two submissions and four reads. Both example jobs are simulated. The **imported capture** now has its own eight checks. Verify all eight in the download. The separate local rehearsal cannot substitute for a failed or missing capture check.
3. Try `capture-wrong-revision.json` and `capture-crossed-results.json`. The pair must be rejected and playback credit cleared. Reload the original three files. Comparing and adopting revision 8 must clear prior capture, origin and follow-ups. Use the complete revision 8 set to start again.
4. In `Pilot-handover.html`, compare both example entries. Inspect `examples/brief-blocked-en.html` for two unresolved findings. The prepared brief shows both rechecks and six pending decisions. Look for the exact UTC expiry. These are fixed examples and can expire.
5. In a manager rehearsal, **Download printable brief** rechecks the review before rendering a local reading copy. Keep the matching JSON. Only the JSON can be compared in **Check saved handover**. Use the original files and a current validation. Older v2 snapshots without capture checks must be refreshed. Expired evidence, changed reviewers, different files or a renewal require a fresh check. Outstanding findings follow the replacement until explicitly rechecked.

The offline preview stops further discovery after a 1.5 second preflight timeout. A tool call has up to 2.5 seconds. An unknown submission stops the rehearsal. Reconcile with the original receipt where available. Do not resubmit an uncertain job. The eight capture checks exercise AISO's handling of the supplied messages. They cannot establish remote behaviour, vendor identity, sandbox access or production readiness.

## Decisions still needed

| Accountable role | Evidence to obtain before a connected pilot | Decision |
| --- | --- | --- |
| Integration lead | Authorised discovery, schemas, revision, validity, origin trust and sanitised matching exchanges | Pending |
| Sandbox administrator | Written scope, test tenant, allowed operations and stop procedure | Pending |
| Customer and privacy leads | Customer permission, approved fields and retention | Pending |
| Finance lead | Written spend ceiling and stop rules. Local allowance remains zero | Pending |
| Operations lead | Primary and backup coverage, monitoring, reconciliation and rollback rehearsal | Pending |
| English and zh-HK reviewers | Separate observations and decisions for all 15 cases, open issues and joint review | Pending |

Keep a single writer per build. If another tab saves, export the temporary draft before reloading. If storage is damaged, preserve the original, export the visible draft and reconcile each language with the review owner. Signing is paused while storage is unsafe. Keep credentials and customer files out of the kit.

## 繁體中文（香港）

**只限本機範例。供應商已停用。連線試點及發佈暫緩。英文、繁體中文及聯合真人簽核仍待確認。**

1. 在連接埠 41932 使用本機示範。每種語言各測試 15 個情境，獨立記錄結果。請勿沿用 41931 的舊版簽核或將自動測試當作真人驗收。
2. 解壓後開啟 `Mapping-worksheet.html`，依次載入原有的 `discovery-example.json`、`capture-example.json` 和 `origin-example.json`。核對第 7 版、兩頁、兩個工作階段、22 則訊息、兩次提交及四次讀取。只信任本機範例金鑰。
3. 匯入記錄及本機演練須各自通過八項核對。版本錯誤或結果互換時應拒絕配對。採用第 8 版後須重新載入相符記錄及來源證明，再設定跟進事項。逾時或未收到確認時應停止，用原有收據核對，切勿重複提交。
4. 在 `Pilot-handover.html` 比較兩筆記錄。開啟 `examples/brief-blocked-zh-HK.html` 及 `examples/brief-prepared-zh-HK.html`，核對兩項問題及覆核結果。列印摘要只供閱讀。請保留交接 JSON，使用前按原始檔案及最新審閱核對 UTC 期限。到期、檔案或人員有變，須重新核實。未解決的問題會保留至覆核完成。
5. 整合、沙盒、客戶及私隱、財務、營運及兩種語言的驗收負責人均待確認。仍需正式合約及來源、沙盒授權、資料範圍與保留期、開支上限、監察及回復安排，以及雙語真人驗收記錄。現時開支上限為零。
6. 每次只用一個分頁記錄。如遇分頁衝突或儲存記錄損壞，簽核會暫停。請保留原本記錄，先匯出臨時草稿，再與負責人核對。套件內不得加入憑證或客戶檔案。
