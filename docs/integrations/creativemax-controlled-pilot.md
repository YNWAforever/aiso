# CreativeMax MCP controlled rehearsal

**Pilot on hold · Providers off · Human sign-off pending**

Sprint 23 exercises a fixed, synthetic exchange on this machine. There is no approved CreativeMax catalogue or vendor session in the repository. A match establishes compatibility with the local proposal only. Neither report is an authorisation. No addresses, credentials, real job references, customer records or raw answers belong in any input.

For Sprint 24, use the [contract and evidence intake guide](creativemax-intake.md) to check a separate pair of files and prepare the follow-up register. These steps leave all six decisions pending.

## Verify the contract

1. Open the bilingual `Mapping-worksheet.html` from the local kit. Keep the original profile and compare `independent-catalogue.json`. Review the four rows for submit input, submit output, read input and read output. All four must match the [pinned schema subset](creativemax-interop.md).
2. Select `schema-drift.json`. The submit input permits extra fields and the completed proposal omits an action. The other two rows should still match. **Download contract findings** creates `weekly-contract-verification.v1`. Expect `submitInput / root / closed` and `readOutput / complete.result.action / values`. The file uses fixed field paths and rules. An invalid envelope leaves the rows unchecked. Never interpret missing findings on an unchecked file as success.
3. Correct the input, then verify it again. Editing any alias invalidates the old result. Record the source version and reviewer separately when an authorised specification is available. The two example tools and 27 proposed names remain unconfirmed.

## Rehearse as a manager

Use a disposable local fixture only. Follow [mapping and acceptance](creativemax-sandbox.md) and [the two-session exercise](creativemax-interop.md) with a current grant, diagnostic, two successful runs, local fixture decision, validation and conformance checks. The fixture decision has no bearing on either human UAT decision.

1. Compare the mapped packet. In step 3, verify a separate catalogue for the same profile. Inspect all four rows. Repeat the comparison after any change.
2. In step 4, run the local exchange and check its trace against the same validation. Expect two submissions and four reads over two sessions. The second session finishes the interrupted job first. Earlier examples expire and are for inspection only. A changed file, profile or run invalidates later results.
3. Check the queue. Review pending work, reconciliation, blocked items and drafts through the existing workflow. Never dismiss a draft to clear a gate. Once the queue is empty, choose **Test local controls** in step 5. Access, versions and queue activity are checked through the existing manager operation. Only metadata goes to the route.
4. Export `weekly-pilot-readiness.v3`. Require a current observation, `localReview=complete`, `queueClear=true`, all eight control names in `passed` and an empty `missing` list. If the report says `reviewQueue` or `runControls`, address that step and rerun. A stale or revoked session needs fresh evidence. `controlledTest.permitted` applies only to the local exercise. File origin stays unverified, spend stays zero, live release stays blocked and the pilot stays on hold.

### Expected controls

Each isolated playback allows one synthetic job, one submission, at most two reads and zero spend. These limits belong to the exercise. They do not change the regular worker policy. The manager panel never enqueues a job.

| Control | Expected observation | 預期結果 |
| --- | --- | --- |
| projection | Reject a sixth input field before submission. | 提交前拒絕第六個欄位。 |
| singleSubmit | Accept exactly one of two simultaneous attempts. | 同時提交兩次，只接受一次。 |
| completion | Match the running state and the locally derived recommendation. | 處理狀態及最終建議均須吻合。 |
| readLimit | Refuse the third read. | 拒絕第三次讀取。 |
| reconciliation | Pause after interruption. Resume once with the original receipt, without submitting again. | 中斷後暫停，只可憑原收據恢復一次，不得重新提交。 |
| isolation | Stop before reading another job’s result. | 收據錯配時立即停止，不能讀取其他工作結果。 |
| stop | Block further submissions, reads and resumes after a stop. | 停止後禁止提交、讀取及恢復。 |
| expiry | Stop at the exact evidence deadline. | 依據一到期即停止。 |

### Stop and recovery

- The integration owner stops the rehearsal on schema drift, ambiguous ownership or unexpected fields. Discard the affected input and obtain a corrected, sanitised example. Start again with a fresh binding when the grant, run, decision or validation changes.
- Operations investigates interruptions with the manager. A confirmed receipt may be checked through the existing reconciliation flow. If a second job claims the same receipt under the same account and client, including an earlier grant, the first job retains it. The later job records `duplicate_receipt` and enters reconciliation without a receipt, lease or scheduled read. Only closure is available. Never resubmit on that basis.
- QA checks that no delivery, automatic approval or provider call occurred. The [worker integration tests](../../__tests__/weekly-review/sandbox-worker.test.ts) inject playback into the real job processor with disposable records. The runtime provider registry is unchanged. Follow the [rollback guide](weekly-review-release.md) to hide the feature while retaining the ledger. The [manager history](creativemax-provenance.md) and [independent review](creativemax-independent-review.md) use migrations 147 through 152. Retain that ledger during feature rollback.

### Decision record

All six entries stay pending. Capture evidence IDs, owners and dates separately. The integration lead needs a versioned vendor contract. The sandbox administrator needs written permission and independent interoperability evidence. The customer and privacy owners must review data scope and retention. Finance must confirm billing and stop limits. Operations must own monitoring, reconciliation and rollback. English and zh-HK reviewers must each decide before joint sign-off. A future connected exercise needs separate authorisation.

## 繁體中文操作指引

**暫緩試行，供應商連線維持停用，等待真人簽核。** 只可使用模擬資料。請勿輸入網址、憑證、真實收據、客戶資料或原始答案。

1. 在本機開啟工作表，以預設對應核對 `independent-catalogue.json`。四項輸入及輸出均應吻合。再載入 `schema-drift.json`，確認提交要求容許額外欄位及完成建議的允許值有變。下載合約核對結果。未檢查的項目不能視為通過。
2. 管理員在獨立測試環境完成診斷、兩次演練、測試依據確認、驗證及合規檢查。比對對應套件後，在第三步核對清單。第四步產生及核對同一次驗證的通訊記錄，應有兩次連線、兩次提交及四次讀取。
3. 先處理待辦、需核對、受阻的工作及待批草稿。佇列清空後，在第五步測試本機控制措施。每次重播限一項模擬工作、一次提交、最多兩次讀取，開支為零。依據過期、權限改變或收據錯配時立即停止。重複收據由原有工作保留，後來的工作只可結案，不得重試。
4. 匯出第三版報告，核對八項結果及期限。即使全部通過，檔案來源仍未核實，亦未獲准連線。供應商合約、沙盒授權、資料範圍、開支額度、營運安排及真人簽核六項均待確認。英文及繁體中文驗收須分別由真人審閱。

## Local regression checks

Use Node 24, the repository CI network guard, disabled telemetry and locally installed Chrome. Run from the worktree with the existing dependencies.

~~~sh
node node_modules/vitest/vitest.mjs run __tests__/weekly-review/pilot-controls.test.ts __tests__/weekly-review/sandbox-worker.test.ts __tests__/weekly-review/sandbox-interop.test.ts --maxWorkers=2
node node_modules/vitest/vitest.mjs run --config tests/weekly-review/vitest.config.ts --testTimeout=600000 --hookTimeout=180000
~~~

Review `artifacts/weekly-review-s30/` for the English and zh-HK reports. Keep bound examples local and separate from reusable, sanitised schema fixtures.
