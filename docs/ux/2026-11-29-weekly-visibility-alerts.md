# Weekly visibility and alerts from canonical monitoring runs

**Proposed next development slice · 29 November 2026**

An owner can open a weekly record, see which questions and platforms support it, and reconcile its figures with the monitoring screen, an alert and the next monthly report. Status: implemented locally on `fix/aio-run-evidence`, uncommitted and not deployed; no migration is required.

## The defect this slice fixed

The alert store used to require every expected item to have a saved answer. A week with 15 checks, 12 classified answers and three confirmed Google searches without an overview was reported complete by monitoring and suppressed by alerts: a local PostgreSQL replay with a 50% score and a 60% threshold returned `incomplete: 1`, `evaluated: 0` and `fired: 0`, and the route answered 502 for any such week. [Replay](../../artifacts/aio-verification/alert-eligibility-replay.mjs)

The same read let a later or earlier retest supply the completeness decision for a canonical score, derived the first Google week from any metric row, and treated the week after the platform change as incomparable. All three are fixed by the record and the shared decision below. [Weekly record](../../lib/pulse/weekly-visibility.ts) · [Evidence reader](../../lib/pulse/evidence-store.ts) · [Cutover comparison](../../lib/pulse/cutover.ts#L35)

## Delivered scope

| Milestone | Implementation | Evidence required to finish |
| --- | --- | --- |
| 1. Derive one weekly record per brand | Read the owned canonical manifest, its item outcomes and accepted classifications together. Expose expected, settled, answered, confirmed no-overview, classified and mentioned counts. Prefer canonical evidence over duplicate legacy rows. Preserve legacy display when canonical proof is unavailable. Limit the alert query to the weeks it actually evaluates. | On disposable PostgreSQL, 15 checks, 12 answers, three no-overviews and six mentions yield 15 settled, 80% answer coverage and 50% brand mentions. A retest in either insertion order leaves those figures and the first canonical Google week unchanged. |
| 2. Decide whether two weeks support an alert | Compare the two canonical samples using stored question identity, platform/model and collection market/language. Explain a missing baseline, a changed sample, incomplete classification and zero classified answers. Apply the existing threshold, drop and recovery rules and delivery ledger only when the evidence supports that alert type. | With configured thresholds, an eligible change produces the expected notification in a simulated delivery and a replay produces no second email. All-no-overview, partial, retest-only, foreign-brand and platform-cutover fixtures produce zero sends. Cover a skipped week, changed prompts and a change in market. |
| 3. Reconcile the owner and client views | Link the alert to the owned week and filtered observations. Show question counts alongside the rate and explain suppressed comparisons in English and Hong Kong Chinese. Use the same counts in monthly draft generation. Keep the monthly movement rule, its minimum sample and each published version explicit. | A desktop and mobile journey starts at an alert and reproduces its numerator and denominator in the evidence list. A draft reconciles across the same weeks, and an existing published link still renders the original figures after a retest. |

## Verified locally

- Typecheck (`tsc --noEmit`), `npm run lint` (0 errors, 0 warnings), `node scripts/text-audit.mjs` (clean) and `npm run build` (exit 0) pass.
- Unit and contract suite: 720 files passed and 1 skipped; 9,903 tests passed and 15 skipped.
- Weekly record against real PostgreSQL (PGlite, production SQL): 37 cases, including the 15/12/3/6 week (15 settled, 80% answer coverage, 50% mentions), a legacy-only week, a retest, partial, all-no-overview, mixed provenance, ledger damage, a changed question set, a changed collection market and the platform boundary, foreign scope and the monthly reconciliation (`sov 50`, `answers 12`). [Tests](../../__tests__/lib/pulse-evidence-boundaries.test.ts)
- The evidence list an alert links to reproduces its numerator and denominator from the same rows: in the 15-check case it reports 15 recorded, 3 no-overviews and 12 classified answers, with six mentioning the brand. A failed weekly read omits the panel entirely rather than telling an owner there is no record.
- Focused alert path: 69 cases. Owner views: 72 component cases in English and Hong Kong Chinese. The email adapter and the cutover helper are covered alongside.
- Disposable Neon: the whole integration project ran on one branch — 28 files, 231 passed, 22 skipped, the only failure being the authorization-gated role suite — including the new `weekly-alert-delivery` case (both seeded weeks complete, two previews writing nothing, two alerts delivered once, no second email on replay). The branch was deleted afterwards. That run also surfaced and fixed a latent fixture collision: `client-reports` reused other suites' account ids, so rows left behind made its `delete from clients` violate a foreign key.
- Browser acceptance on the production build: the app-shell spec passed 16/16 — the real monitor state with the new panel, English and Hong Kong Chinese at 375 and 1440 px, light and dark, with its axe and horizontal-overflow checks — and the Google AI Overview and monitoring journeys (guided monitoring, first pulse, observations) passed 160/160 in the chromium and mobile projects. The repository-wide journey matrix and Lighthouse were not re-run: the changed surfaces are covered by these and the component suite, and the public Lighthouse page set is unchanged.
- Not run for this slice: the least-privilege role suite (needs explicit authorization to set a disposable role password) and a hosted preview (needs a deployed build and `CRON_SECRET`).

## Rollout when the target is available

1. No migration is required; the record is derived from existing tables.
2. Deploy, then `POST /api/cron/evaluate-alerts?preview=1` with `x-cron-secret`. It returns each configured brand's week, verdict and fired rule types without writing a notification, claiming email or writing the cron run ledger. Review the newly eligible brands — weeks that a confirmed no-overview used to suppress — before the scheduled run.
3. The Monday schedule then delivers as before. Deduplication per client, type and week is unchanged, so a brand already emailed this week stays suppressed.
4. Rollback is the previous deployment; notification and email ledger rows already written remain valid. [Evaluation and delivery](../../lib/alerts/evaluate.ts) · [Monthly movement rule](../../lib/monthly-report/movement.ts) · [Alert release procedure](../alert-evaluation-release.md)

## Prerequisite for rolling out the collection changes

1. Verify the target database's migration ledger, apply its outstanding migrations in order and confirm the entries for 110 through 113. Check the unique indexes for legacy declines and run-item observations, along with the compatibility dispatch table grants. Retain migration 112's backfill evidence and receipt timestamps for comparison.
2. Pause collection during the producer cutover and let in-flight calls finish. Deploy the producer and readers with the same schema, then verify one owned weekly slot from monitoring through a report draft. An unresolved dispatch receipt remains reserved during rollback. Keep the receipts and pause collection until the compatible producer is restored.
3. Use a named, spend-approved brand and question for any live provider verification. Record the effective market and language, provider receipt, amount charged when available and the matching observation. Local provider fixtures and disposable database checks establish the software behavior. Live availability and billing require that separate observation.
