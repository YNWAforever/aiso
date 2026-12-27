# Independent review and pilot handover

**The connected pilot is on hold. Human sign-off is pending in English and zh-HK.**

A second manager checks the six saved follow-ups on the latest entry. A completed check does not approve the underlying evidence, exercise any vendor authority or enable a connection. The signed examples belong to the local rehearsal. No CreativeMax key or connected sandbox evidence has been supplied.

The author can now [assign a reviewer and monitor the handover](creativemax-reviewer-assignment.md). When assigned, only the selected active manager may record findings.

## Rehearse with two managers

Use separate authorised manager accounts for the same brand. Do not share logins. The automated browser exercise uses two distinct profiles in a disposable local account. It sends no invitations or notifications.

1. **Author** — Follow the [signed example and local control steps](creativemax-provenance.md). In the pilot register, request a correction for sandbox interoperability and escalate operational readiness. Keep the other four evidence requests pending. Choose **Save pending follow-ups**. Check that the history lists entry 1 and the author sees no review form.
2. **Independent reviewer** — Complete the local checks, select the same mapping, contract revision and declared source, and choose **Refresh review**. Compare the saved actions with the evidence available for review. Select one finding per row. No finding is preselected. For this example use **Evidence differs** on sandbox, **Escalation needed** on operations and **No issue found** on the other four follow-up instructions. Record the review.
3. **Review the exceptions** — Download the handover. Expect a blocked result with two exceptions and their responsible roles. The reviewer cannot mark a saved correction or escalation clear. A finding cannot be overwritten or waived.
4. **Author** — Refresh, address the findings and save another entry. The fixture simulates the follow-up by changing both actions back to evidence requests. In a real review, keep unresolved actions open. If the issue was addressed without changing the action labels, **Save a new entry for review** permits a fresh check after a returned or invalidated review. No previous row is edited.
5. **Independent reviewer** — Refresh and check entry 2. The prior findings remain visible while the new version waits. If the six follow-up instructions have no outstanding issues, record the six corresponding findings. Explicitly confirm each earlier exception after selecting its new finding. Open the history to see the original exceptions on entry 1.
6. **Handover owner** — Refresh and download the handover. A prepared example has the six offline checks complete, no open exceptions and a current independent review. Both language decisions and all six operational decisions remain pending. Verify the observation time and review deadline before relying on a snapshot.

## How to interpret a handover

The [freshness check](creativemax-freshness.md) uses `weekly-pilot-handover.v2`. It contains the active entry version, up to ten recent entries from this grant, saved actions and findings, local checks, open issues, next action, evidence expiry, owner roles and pending decisions. It omits account and profile identifiers, reviewer names, aliases, receipt identifiers, signed file contents, fingerprints and raw answers. It is an observation and cannot be reimported as approval. Refresh the live local view after any change.

| Next action | Meaning |
| --- | --- |
| revision | Check the contract, expiry and any unresolved revision comparison. |
| match | Restore the exact discovery and capture files used for this validation. |
| reassign | The selected manager no longer holds the original role. Change or release the assignment. |
| renew | The saved deadline has passed. Refresh evidence before reviewing. |
| replace | An author or reviewer is no longer eligible. Save a new entry and arrange a fresh independent check. |
| save | No current record matches the selected version, source and actions. |
| correct | The independent review has exceptions. Address each issue with the named role. |
| independent | The latest entry still needs a different active manager. |
| evidence | Follow-ups have been checked, but local evidence or the example signature is missing or stale. |
| handover | The offline exercise can be passed to human reviewers. Activation remains blocked. |

The review covers the saved follow-up instructions and their version. Each browser sends a validation-specific comparison code. The original files stay on the reviewer's machine. The server cannot attest that two reviewers inspected identical file bytes. Check file provenance and versions independently. The [intake rules](creativemax-intake.md) and [separate UAT decisions](weekly-review-uat-walkthrough.md) still apply.

## Access, storage and recovery

- The server resolves both identities from the authenticated manager and the stored author. Only the exact latest entry in the active account, brand, grant, diagnostic, local decision and validation can be checked. The database account lock serialises writes. Concurrent or out-of-date writes return a conflict and the UI refreshes once without repeating a write.
- The existing manager endpoint accepts `recordPilotReview` with six controlled findings in register order. They are `clear`, `missing`, `mismatch`, `expired` and `escalate`. Earlier exceptions require the prior entry version and the exact ordered list of rechecked gates. There are no free-text, identity, waiver or approval fields. A correction or escalation requires a non-clear finding. Missing access, superseded evidence, a busy queue and expired evidence block writes.
- Migration `148_weekly_review_pilot_reviews.sql` follows 147. One review is linked to the exact stored author and history version. The database rejects self-review. Both manager role revisions are recorded. Access changes invalidate earlier checks even after the role is restored. The application role can select and insert only. Prior entries remain historical when a new validation replaces the old one.
- Migration 149 adds a comparison code and the parent review version. Keep the feature off in environments missing migrations 147 through 150. To roll back, disable the weekly review feature and keep the ledgers. Only disposable databases were used here. No production migration, vendor call, delivery or human decision is part of this rehearsal.

## 繁體中文交接指引

**暫緩連線試行。英文和繁體中文均待真人簽核。**

1. **記錄人** — 完成本機測試，在「沙盒授權及互通」要求修正，並將營運事項上報，其餘四項維持索取依據。儲存待跟進事項後，記錄人不能覆核自己的記錄。
2. **獨立覆核人** — 另一位具有效權限的管理員使用自己的帳戶，選取同一品牌、申報來源和合約版本，重新載入覆核記錄。六個選項均須逐一填寫。範例中沙盒選「依據不符」，營運選「須上報跟進」，其餘跟進指示選「未發現問題」。待修正或上報事項不得標示為沒有問題。
3. **處理例外** — 下載交接報告，應看見兩項例外、負責角色及暫緩狀態。覆核結果不可改寫。處理問題後儲存新記錄。即使選項相同，退回或失效的記錄也可重新提交。新記錄仍須由另一位管理員覆核。
4. **重新覆核** — 覆核人重新載入最新記錄，逐項確認已重新核對先前的例外事項。新覆核完成前仍可看見先前的問題。確認六項跟進指示均無問題後記錄結果。交接報告應顯示最新覆核及過往的例外記錄。變更管理員權限會令舊覆核失效，即使恢復權限也須重新覆核。
5. **交接** — 交接資料備妥只代表離線演練完成。請核對報告時間及有效期，再交由真人審閱。供應商合約、沙盒授權、客戶資料範圍、開支、營運安排及真人簽核六項仍待確認。檔案留在本機，系統不會向外發送訊息，也不會啟用供應商。

## Local checks

Use Node 24, the CI network guard, disabled telemetry and local Chrome. Run from the isolated worktree. The browser evidence is under `artifacts/weekly-review-s28/`.

~~~sh
node node_modules/vitest/vitest.mjs run __tests__/weekly-review/pilot-review.test.ts __tests__/weekly-review/pilot-handover.test.ts __tests__/weekly-review/pilot-history.test.ts --maxWorkers=2
node node_modules/vitest/vitest.mjs run --config tests/weekly-review/vitest.config.ts --testTimeout=600000 --hookTimeout=180000
~~~
