# Sprint 34 · Follow-up and evidence verification / 跟進及佐證核對

**S34-RC2.4 · Local testing only. Providers are off. The connected pilot is on hold. English, zh-HK and joint sign-off remain pending.**

Use the [local desk](weekly-review-uat.md) on port 41935 for hands-on review. RC2.3 on port 41934 keeps its own records. Open the extracted guide on disk to compare exported files without starting the demo. The guide and the interactive desk use separate storage.

## Coordinate human follow-up

1. Assign separate reviewers. Allow 45–60 minutes per language for the [15 cases](creativemax-final-uat.md). Record what happened, including a local issue reference for any failure or block. Preserve the original export before making corrections. Only export the assigned language when sharing a reviewer record.
2. Open **Compare reviewer exports** on the sign-off page. Select both current exports, then each earlier export where available. Comparisons require the same build, language and normalised reviewer name within each pair. Check identities and signed originals separately.
3. To continue an existing plan, load its JSON **before editing**. Open items are grouped by language and case number. A failed or blocked case, a regression, a newly reported issue or an unconfirmed retest needs follow-up. The case summary continues to show untested cases separately. An empty queue cannot establish acceptance.
4. Choose an owner role and a UTC target date. Today remains due until midnight UTC. An earlier date is overdue. Missing roles or dates are counted once per row. These choices never send notifications or assign real customer work.
5. Download the plan before leaving or clearing the comparison. It contains the build, plan times, language, case number, owner role and target date. It contains no observations, names, issue text or approval. Keep private originals in the approved review location. The anonymised comparison and the follow-up plan have distinct formats.
6. For a retest, rerun the case, save the observation, then export the updated record. Load the earlier failed or blocked export and the current export for the same reviewer, plus the saved plan. A carried item leaves the queue only if a pass was observed after both the earlier export and the start of follow-up. A reset, a later export of an old observation or a missing earlier record cannot close it. A change of reviewer requires manual reconciliation of the originals.
7. Download the remaining plan. After all items are resolved, keep the latest comparison and the review history. Only the human leads decide whether to complete workbook page 15. The coordinator never writes into reviewer forms.

**Practice.** In the extracted kit, use the two `examples/practice-current-*.json` files and both `practice-earlier` files. English 02 passed on retest. English 01 remains open, English 03 needs another observation, and zh-HK 04 regressed. Load `examples/practice-plan-en.json` before editing to restore all three roles and dates. These are sample dates and may be overdue. Clear the comparison before using human exports. The blank forms must show all 30 cases untested.

## Recheck the CreativeMax MCP contract

Use only approved, sanitised projections. The [intake specification](creativemax-intake.md) describes the allowed formats. Keep credentials, endpoints, raw answers, real receipts and customer details out of the kit. No authorised vendor catalogue, vendor verification key or connected sandbox result is available here.

| Evidence | Size limit | What the check covers |
| --- | --- | --- |
| Discovery | 32 KiB | Required. Current revision, protocol, zero allowance and the two mapped tools |
| Sandbox capture | 96 KiB | Required. Exact discovery bytes, two sessions, 22 ordered messages and eight playback controls |
| Separate catalogue | 32 KiB | Optional. The four request and response schemas must match the same profile |
| Origin receipt | 4 KiB | Optional. Only the local example issuer is trusted. The receipt applies to discovery and capture only |
| Comparison file | 4 KiB | Load separately after validating the delivery. One comparison value covers the exact selection, including any optional files |

1. In `Mapping-worksheet.html`, retain the default mapping. Select `discovery-example.json`, `capture-example.json`, `independent-catalogue.json` and `origin-example.json` together. Expect revision 7, four matching schemas and eight playback checks. The manager intake panel supports the same check after the existing local exercise.
2. Choose **Save comparison file**. Retain the originals unchanged. Give the second reviewer the comparison through the approved review process. No message is sent by the tool.
3. On a fresh local worksheet, load the same originals. Choose **Check comparison file** and select the first reviewer’s JSON. The kit includes `worksheet-comparison.json` for the four default originals. A match means the selection and exact bytes agree with the comparison. It does not authenticate the author, prove reviewer independence, establish vendor identity or authorise a sandbox.
4. Repeat without the catalogue, or change whitespace in the origin receipt only. Expect a changed selection. A wrong revision, rejected signature or schema change must fail intake. A pending revision comparison suspends file verification. Loading new evidence clears the previous match. A future, malformed or expired comparison never counts as a match.
5. The comparison is local and time-limited. It contains a fresh random value and one combined check, with no file contents, names, individual fingerprints, credentials or customer IDs. Repeated downloads differ by design. An editable comparison from an untrusted source has no authority.

## Decide what still needs attention

Open **Pilot follow-up checklist** in the manager's pilot acceptance panel and download a fresh copy. The export rechecks manager access, queue, evidence deadline and review history. The comparison result itself stays in the browser. The checklist is a dated working copy, separate from the saved handover. Use the original handover JSON to check freshness before acting.

| Next step | Follow-up |
| --- | --- |
| Renew | Refresh expired evidence and arrange another independent review |
| Recheck | Resolve file differences, stale proof or an invalid selection |
| Review | Complete the outstanding local steps and recheck carried exceptions |
| Compare | Verify the originals against the other reviewer's comparison |
| Owners | Review the six outstanding decisions below. All remain pending |

| Owner | Evidence required before any connected pilot | Decision |
| --- | --- | --- |
| Integration lead | Authorised contract, revision history and independently verified vendor provenance | Pending |
| Sandbox administrator | Written tenant and tool scope and controlled interoperability evidence | Pending |
| Customer and privacy leads | Consent, fields, retention and deletion | Pending |
| Finance | Written ceiling and stop rules. Local spend remains zero | Pending |
| Operations | Primary and backup, monitoring, reconciliation, renewal and rollback | Pending |
| Review leads | Both signed originals, follow-ups, retests and joint decision | Pending |

## 繁體中文（香港）

**只供本機演練，供應商已停用，開支上限為零。連線試點暫緩。英文、繁體中文及聯合決定均待真人簽核。**

1. 在連接埠 41935 操作示範。每種語言安排獨立審閱員，預留 45 至 60 分鐘測試 15 個情境。記錄結果和問題編號，修正前先匯出所負責的語言並保存正本。
2. 在簽核清單開啟「核對審閱員匯出記錄」，先載入兩種語言的目前記錄，再加入較早記錄。每對檔案須屬相同版本、語言及審閱員。請另行確認身分。
3. 編輯前可載入舊的「跟進計劃」。按語言及情境分配負責角色及 UTC 目標日期。當天結束後才算逾期。未分配角色或日期的項目只計一次。系統不會發出通知或指派實際工作。
4. 清除資料或離開前請先下載計劃。檔案只含版本、計劃時間、語言、情境編號、負責角色及目標日期，不包含姓名、觀察內容、問題文字或批准。計劃與匿名清單用途不同。
5. 延續的個案須載入同一審閱員較早不通過或受阻的記錄，並在較早匯出及開始跟進後記錄重測通過，才可移出清單。重設、重匯出舊結果或欠缺早前記錄均不能結案。更換審閱員須另行核實。
6. 練習時從 `examples` 載入兩份 `practice-current` 和兩份 `practice-earlier`，再載入 `practice-plan-zh-HK.json`。英文 02 重測通過，01 尚未解決，03 須重測，繁體中文 04 先前通過但現有問題。練習日期可能已逾期。請在正式核對前清除練習資料。
7. 在離線工作表或管理員畫面一併選取探索、擷取、獨立工具目錄和來源證明範例。核對四項結構及八項擷取檢查。按「儲存比對檔」。另一位審閱員須先核對同一組原檔，再按「核對比對檔」載入 `worksheet-comparison.json`。少選目錄或只改動來源證明的空格均應顯示不符。
8. 比對相符只代表所選檔案內容相同。來源證明只涵蓋探索及擷取，不能核實供應商身分。請勿加入真實客戶資料、憑證、端點或實際收據。更改、到期或比對不符時請先重新核對。
9. 管理員可下載「試點跟進清單」。整合、沙盒、客戶及私隱、財務、營運及驗收負責人六項決定仍待確認。請另行核對簽核正本及重測結果，再由真人處理工作簿第 15 頁。
