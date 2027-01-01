# Sprint 32 · RC2.2 pilot handover / 試點交接

**S32-RC2.2 · Local examples only. Providers off. No paid allowance. Human decisions for English, zh-HK and the joint review are pending. The connected pilot is on hold.**

## Facilitator run sheet

1. Reserve 45–60 minutes per language and separate reviewers. Choose a coordinator. Use the [demo instructions](weekly-review-uat.md) on port 41933 for hands-on work. The portable guide shows example screens. RC2.1 on 41932 uses a different record. Never transfer approvals between builds.
2. Give each reviewer [the 15 cases](creativemax-final-uat.md) and a separate copy of the form. Record observations and a local issue ID for each failure or block. Keep screenshots free of customer data. A reset restores the sample and preserves the findings. After retesting, record the new observation. Changes reopen that language's decision.
3. On the sign-off checklist, use **Export English only** or **只匯出繁體中文記錄** for the assigned language. The top toolbar still exports both records and can include another reviewer's information. Treat the originals as private. Keep them in the approved review location. No email or upload is required by this tool.
4. Open **Compare reviewer exports** near the top of the checklist. Select one current JSON per language. File names do not determine language. The guide and the running demo both support the comparison. Records remain untouched. A replacement clears the old result immediately. To discard the comparison, select **Clear comparison**.
5. Check the reported decisions, reviewer details, all 15 observations and five confirmations per language. Investigate matching reviewer names, untested cases, failures, blocks and holds. The anonymised checklist contains case IDs, counts and declared status. It excludes reviewer names, devices, dates, observations, issue text and filenames. It cannot be imported as an original. Verify identities and signed originals separately. Product, QA and operations own page 15 of the workbook.

**Recovery.** A different build, altered instructions or order, duplicate keys, illogical timestamps, a non-local scope or a file over 512 KiB requires a fresh export. Do not edit JSON to force a match. If another tab writes or storage is damaged, export the temporary draft and reconcile it before proceeding. A consistent file cannot prove who signed it.

## CreativeMax intake rehearsal

No authorised vendor catalogue, vendor trust key or sandbox access is supplied. Keep authoritative originals and chain of custody outside the kit. Use only approved, sanitised offline projections. Exclude credentials, endpoints, customer fields, raw answers and production receipts. The [intake format](creativemax-intake.md) and [origin requirements](creativemax-provenance.md) apply.

In the mapping worksheet or manager intake panel, choose **Check delivery files together** with no files already loaded. The manager panel requires the existing local checks. Select discovery and capture in either order. Include a receipt only if it belongs to the same pair. Each file must contain strict UTF-8 JSON without a BOM or duplicate fields. File names have no effect.

| File | Limit | Required checks |
| --- | --- | --- |
| Discovery | 32 KiB | Protocol, two tool schemas, page order, source, revision, current window and zero units |
| Capture | 96 KiB | Exact discovery bytes, matching revision and source, 22 ordered messages in two sessions and eight playback checks |
| Optional origin receipt | 4 KiB | Exact pair and validity window. Only the bundled example issuer is trusted |

| Local exercise | Expected outcome |
| --- | --- |
| Select the revision 7 discovery, capture and origin examples | Eight checks pass. A signed example still needs authorised vendor evidence. |
| Omit the receipt | A matched example pair needs the example receipt. A sanitised pair needs separate vendor verification. |
| Select two discoveries, a revision 8 receipt with the revision 7 pair, or a crossed capture | The complete selection is rejected. Nothing is applied. Load individual files to diagnose specific schema or message failures. |
| Compare a newer revision | Resolve the comparison explicitly. Adopting a revision clears capture, receipt and follow-ups. A batch cannot silently replace a loaded baseline. |
| Export intake findings or the follow-up register | Check the next action, responsible role and UTC deadline. Names, individual hashes, signatures and raw messages stay out of the report. |

## Before any connected pilot

| Owner | Required evidence | Decision |
| --- | --- | --- |
| Integration | Authorised contract, revision history, provenance and identity verification | Pending |
| Sandbox administrator | Written access scope, test tenant, allowed tools and independent sandbox results | Pending |
| Customer and privacy | Permission, fields, retention and deletion policy | Pending |
| Finance | Explicit ceiling and stop conditions. Local spend remains zero | Pending |
| Operations | Primary and backup, expiry renewal, monitoring, reconciliation and rollback | Pending |
| Review leads | Both signed originals, retests and joint decision | Pending |

The printable brief is dated. Compare the handover JSON with the current evidence and saved review before use. Expired or changed evidence requires another independent review. Preserve unresolved exceptions through renewal.

## 繁體中文（香港）

**只供本機演練。供應商已停用，開支上限為零。英文、繁體中文及聯合決定仍待真人簽核。連線試點暫緩。**

1. 每種語言安排一位獨立審閱員，預留 45 至 60 分鐘。在連接埠 41933 操作示範。每種語言各測試 15 個情境並記錄結果。不通過或受阻時須填寫問題編號，修正後重測。切勿沿用 41932 的舊版決定。
2. 在驗收清單按「只匯出繁體中文記錄」或「Export English only」。頁首按鈕會匯出兩種語言，可能包含另一位審閱員的資料。請妥善保管原始檔案。
3. 協調員在「核對審閱員匯出記錄」分別選取兩種語言的本版本 JSON。核對每種語言的 15 個情境、五項確認、審閱員資料及決定。如姓名相同，請另行確認獨立身分。匿名清單只供跟進，不會覆寫記錄或簽核。請核實兩份簽核正本，再由產品、品質及營運負責人處理工作簿第 15 頁。
4. 每份匯出檔上限 512 KiB。版本、語言、題目、時間或欄位不符時請重新匯出。請勿修改檔案以通過核對。分頁衝突或儲存損壞時請先保留臨時草稿。
5. 在離線工作表或管理員畫面按「一併核對交付檔案」。一併選取探索檔案（32 KiB）及擷取檔案（96 KiB），可加上相符的來源證明（4 KiB）。次序不限。重複類別、錯配版本、無效證明或到期時不會套用整組資料。請逐份載入以找出問題。
6. 只信任本機範例來源。核對兩個工作階段、22 則訊息及八項檢查。通過範例仍須索取獲授權的合約、供應商身分及沙盒佐證。請勿加入憑證、客戶資料或實際收據。交接前須核對 UTC 期限、負責人及待決事項，更新時保留未解決問題。
