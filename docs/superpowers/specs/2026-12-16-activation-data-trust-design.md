# AISO Phase 2 — Activation and data trust

**Design for review · 16 December 2026**

[Implementation plan](../plans/2026-12-16-activation-data-trust.md) · [Product audit](../../audits/2026-12-16-product-ux-audit.md)

## Product decision

Help a small business owner go from a free scan to **one saved AI answer they can inspect for their own brand**. On the way, keep the scan they chose, ask only for missing information and explain the next action. Once answers arrive, a customer must be able to explain why a competitor appears in a report and how many answers support the number.

The selected direction is activation plus data trust. The proposed definition of activation, seven-day guidance window, counting rules and release sequence are design decisions for review. The audit saw split bilingual competitor names and many brands with little recorded coverage. It did not establish a conversion rate or prove the cause of incomplete runs.

### Approaches

| Approach | Benefit | Cost or limitation |
| --- | --- | --- |
| Shorten registration and onboarding only | Addresses the earliest interruption quickly | Owners can still arrive at a blank workspace or a misleading comparison. |
| **Connect setup, recovery and evidence** | Each step ends at a saved fact, a clear action or an honest explanation. The same facts support internal triage. | Requires coordinated changes across sign-in, monitoring and reporting. Ship in three increments. |
| Rebuild the monitoring pipeline and instrument every click | Could answer more operational and behavioral questions | Larger privacy and migration burden. The existing ledger, saved observations and redacted diagnostics cover the first decisions. |

### Boundaries

- Keep the existing navigation, brand assistant, manual setup, Today hero, guided run confirmation, saved work and question bank. Keep the existing first-run checklist independent of activation.
- Exclude provider replacement, scheduler redesign, automatic collection or repair, new billing rules, a new funnel event store and inferred competitor translations. No promise of improved rankings, citations or sales.
- A scan score, account registration, generated questions, scheduled job, empty provider response or unreviewed classification cannot count as a useful answer. A completed run can have no usable answers. A partial run can already have one.
- Preserve raw observations, accepted attempts, declared deliveries and published report versions. No historical rewrite, silent reclassification or bulk summary refresh.

## What changes for the owner

| Moment | Current risk on the reviewed base | Intended experience |
| --- | --- | --- |
| Free result → sign-in | Preparing a scan claim can disable both sign-in methods. | Google and email remain available. The result explains when saving needs a second action. |
| Sign-in → saved result | Returning without the signed cookie can strand the claim. The generic dashboard link can lose the selected scan. | Return to the same result, save once, then open its existing brand or set up a brand with that scan. |
| Setup → Today | The scan supplies a domain but no verified brand name. A skip condition requires both. Completion may still require a cookie consumed by the result page. | Show the site, confirm the name, retain edits, resume after interruption and land on the exact brand. |
| Today → What AI says | A generic site fix or question editor can hide an existing run, a service problem or saved evidence. | One primary action leads to setup, confirmation, progress, recovery or the answer. Previous evidence stays accessible. |
| What AI says → report | Two spellings can become two competitors or two mentions in one answer. | Compare distinct answers using reviewed names. Show the sample and time window beside the share. |

Example of the same Today action area in three states. Only one appears at a time.

```text
Questions ready                   2 of 5 answers saved              5 of 5 checks finished
[Review and start monitoring]     [View progress]                   [Open saved answer]
                                  Saved answers (2)                 4 answers · 1 no overview
```

The first action opens the existing confirmation surface. The second keeps the two answers available during collection. The third opens an exact saved answer with the question, platform, week and verdict. A customer who sees “Brand not mentioned” can check the original answer immediately.

### Key interface copy

| Situation | English | 繁體中文（香港） |
| --- | --- | --- |
| Signed in, scan still public | Save this scan | 儲存這次掃描 |
| Changed website | Continue without scan | 不附加掃描結果，繼續設定 |
| Deferred setup | Finish questions | 完成問題設定 |
| Eligible to collect | Review and start monitoring | 確認設定並開始監測 |
| Collection in progress | View progress | 查看進度 |
| Some checks failed | Review incomplete checks | 查看未完成的檢查 |
| Usable evidence | Open saved answer | 查看已儲存的回答 |
| Conflicting alias | Review competitor aliases | 核對競爭對手別名 |

Use the existing translated terms where these actions already exist. Put the recovery explanation beside the affected action. Keep successful actions free of extra helper copy.

## 1. Keep the scan through sign-in and setup

### Sign-in and claim are separate decisions

Use the existing `safeReturnTo`, auth callback builders, claim endpoints and server ownership checks. The public return URL is `/{lang}/result/{scanId}`. Append `?claim=1` only after preparing a valid intent. Capture the destination at click time for both providers, including the embedded Google popup. Ignore late preparation results for that navigation. The server renders just the viewer state needed for recovery. Full results remain owner-only.

| Condition | Visible action and effect |
| --- | --- |
| Signed out, intent ready | Sign in and attempt a single claim on return. No second preparation from a concurrently mounted unlock card. |
| Preparation pending, failed, timed out or rate-limited | Sign in immediately to the plain result. On an authenticated, unowned result offer **Save this scan**. One click requests a fresh rate-limited intent, then claims once. Honor `Retry-After`. |
| Preparation reports already owned, or a response was lost | Reload the plain result once. Let the server decide access. Show the owner continuation only on verified ownership. |
| Claim returns 401 | Offer sign-in with the plain result as the safe destination. No automatic loop. |
| Claim returns 403, including expired, spent or wrong-tab cookie | Stay signed in if the session is valid. Offer explicit fresh preparation for this unowned scan. Never replay the spent token or infer ownership from the URL. |
| Missing, conflicting or inaccessible scan | Show the permitted public summary or the existing missing state. Offer the dashboard or another scan. No claim retry for confirmed foreign ownership. |
| Claim or ownership read unavailable | Keep the public result when available. Say saving could not be confirmed. Offer a read-only reload before a fresh explicit save. Never show “Saved” on this path. |
| Saved, already owned, or owner revisits | Strip the claim parameter. For a verified association open `/{lang}/dashboard/{clientId}?step=overview&scanId={scanId}`. For an owned, unassigned scan open `/{lang}/onboarding?scan={scanId}`. |

On an initial result lookup, distinguish a database failure from an absent row. Show a retryable unavailable state on failure and keep genuine missing or malformed results at 404. Keep failed and indeterminate scans on their existing rescan paths. A missing profile due to an auth outage cannot authorize a save.

Both claim paths still require a current session and a valid scan-bound, single-use, 15-minute signed intent **before changing an unowned scan's account**. Consume before the effect. Keep the claim route's replay denial. A successful claim clears the cookie. Onboarding may continue without another intent only on the existing matching progress path or a positive `ownedOnboardingScan` read for the session account. Recheck client and scan association inside `initializeOnboarding` under the existing account lock. Never move an assigned scan, create a second brand on retry or treat ownership of a scan as proof of control of a domain.

### Setup rules

1. Accept one valid UUID. Load prefill only from a session-owned scan or an unowned scan with the matching signed intent. Route an already linked, verified scan to its brand. No values from another account. A missing or unavailable prefill must leave ordinary setup usable, with a clear option to continue without attaching the scan.
2. Reuse a validated draft scoped to account and scan before defaults. Keep the assistant and manual paths. Show the confirmed domain on the name step with **Edit website**. A domain alone never supplies a brand, language or market. After the owner supplies the name, skip the separate site step only when the shown site is valid and unchanged. Back, edit and keyboard submission follow the same rule. Preserve industry and region when valid. Keep explicit review of assistant suggestions.
3. If the site changes or is removed, explain that the original scan covers another site. Require the owner to restore the original normalized host or choose **Continue without scan**. Do not silently attach mismatched evidence. A server-side mismatch fails before trial, brand or prompt effects. Preserve the saved scan on the account if it was already claimed.
4. Preserve intent keys, request hashes, aliases, seed leases and browser recovery. Replay an ambiguous save with its original payload before changing it. A known pre-write refusal allows correction. Partial prompt generation offers retry for the same brand or **Open workspace**. A deferred start must keep the included starter questions available even on plans without general prompt editing. For an old partial draft, resolve the saved association from matching server progress before redirecting. A browser-supplied ID cannot establish a link.
5. On success use the returned `clientId` and confirmed `progress.scanId` only. Navigate to the explicit overview with `scanId` when associated, otherwise omit it. Preserve this safe path across reauthentication. Opening the workspace never starts collection.

## 2. Define the evidence and the next action

### A useful answer

The unit is one brand within one account. Use `clients.created_at` as the start. **First useful answer** means the earliest currently qualifying saved observation ordered by `pulse_metrics.created_at, id`. This records when evidence was saved. It cannot establish when a person read it, or when a later repair made it usable. A confirmed mention and a confirmed non-mention both qualify.

An observation must satisfy all of these conditions.

- The brand belongs to the session account. A run-linked row belongs to that same account and brand, has a canonical run, a succeeded item and a matching accepted attempt with nonblank evidence. Legacy observations without a run item remain eligible using their saved answer. Retest and outreach runs never enter the regular benchmark or milestone.
- `collection_outcome = 'answered'`, a nonblank `raw_answer`, `classification_status = 'classified'`, a definite `brand_mentioned` and no unresolved `pulse_mention_conflicts.matched_name`. The detail page must be able to open the same evidence. A missing or conflicting accepted attempt makes that answer ineligible.
- Use the default Observations v2 selection rule for overlapping history. Within account, brand, week, platform and prompt identity (`prompt_snapshot_id`, else `prompt_id`, else exact question), prefer the run-backed row, then newest creation time and ID. Rank before filtering for usability so a newer unresolved result cannot silently fall back to an obsolete result. Explicit run detail and its manifest retain their own item counts.

Return only the first and most recent eligible references and the most recent reference for the current monitoring scope. Each contains `observationId`, `week`, nullable `runId` and `recordedAt`. For the current week, restrict that third reference to the current canonical run when one exists. Otherwise use eligible legacy answers for the week. A successful read with no evidence returns null references. A failed read returns `unavailable` and offers refresh. Do not repurpose `readActivation().firstResults.resultAt`, which is an older, broader account-level recorded-result measure. Preserve all six existing milestone names and their order.

### Action priority

Use the existing Today and guided monitoring components. Derive a single recommendation from owned setup, `readUserPulseOptions`, canonical maintenance coverage and the evidence references. Match the current week and `currentCanonicalId` explicitly. The most recent run can be a retest. An explicitly opened older run stays pinned. `coverageFromCounts` remains the authority for run completion. Do not derive availability from a chart.

For a brand with onboarding progress in its first seven elapsed days, prioritize the following table over generic setup links and website suggestions. A pending source review, scoped draft or unfinished saved task keeps its existing explicit continuation unless a current run needs progress or repair. In that case keep a secondary link to resume the work. After seven days retain the existing Today priority order for established work and use this table for a monitoring recommendation. What AI says always describes the selected run. Never replace a scoped link or a reason-bearing blocker with a generic fix. Keep other work and the checklist secondary.

Read the rows in order. When several reasons exist, show the first applicable action and put other confirmed reasons in the existing disclosure.

| Evidence or blocker | Primary action | Destination and guard |
| --- | --- | --- |
| Failed required read, invalid counts or contradictory ownership, week or run ID | Check monitoring status | Read-only refresh. No start button, fabricated zero or guessed upgrade. A known saved answer remains available. |
| Current run has pending items, including mixed pending and failed | View progress | `monitoringHref` with that run. Show saved, expected and pending counts. Re-evaluate after settlement. |
| Failed or blocked items after settlement | Review incomplete checks | `monitoringRunLinks().statusHref` for the exact run and failed filter. Expose repair only if the server permits it. |
| Saved answers await classification | Review saved answers | Same run with `runStatus=unclassified`. Offer saved-answer repair only for authorized IDs. Do not recollect to repair classification. |
| All settled, all absent | Review checks | Show “No AI overview was returned” and the run status. Coverage can be complete while mention share is unavailable. |
| Completed with usable current evidence | Open saved answer | `observationsHref` with `week`, `observation` and `run` when present. Pick the latest eligible answer from that run. Show the actual first answer separately only when useful. |
| Completed with answers but no usable verdict | Review evidence | Open the scoped run. Explain what needs review. No 0% claim. |
| Legacy review, legacy dispatch pending or a known existing run still loading | Review existing evidence or check progress | Use the recorded week or exact run. Expose the legacy saved answer when eligible. Never start a duplicate run. |
| No current run, `paused`, `no_models` or `quota_exceeded` | Check monitoring status | State the actual reason. Do not offer question editing as a remedy. Show a plan link only on confirmed entitlement denial. |
| Zero active questions with unfinished onboarding | Finish questions | `gettingStartedHref(base, 'questions')` including the starter-question exception. |
| `no_prompts` or `context_missing` | Set up questions | Open Prompts or the existing plan explanation when editing is known to be locked. |
| Ready, `canStart` true, no current run | Review and start monitoring | Open `#first-monitoring`. Show questions, platforms and remaining allowance. Require explicit confirmation. |

Keep current and historical evidence visually distinct. A prior week's answer may be opened under its date while this week is waiting. A real zero requires a positive classified denominator. “No overview”, “No answers yet”, “Still reviewing” and “Couldn’t load” have distinct copy. Refreshing, opening a link, loading a page or changing locale spends no allowance. Revalidate scope, options and confirmation signature before any start, repair or retest.

### One competitor identity per answer

Use account and brand scoped, active `competitors` rows, followed by legacy `clients.competitors` names under the existing `mergeCompetitorRefs` ordering and limits. An archived row contributes no aliases. Exclude the owned brand name, `client_entities.display_name` and its explicit aliases. No fuzzy matching, machine translation, domain matching or cross-brand dictionary.

1. Compare labels after Unicode NFKC normalization, trimming and lowercasing. Discard blank values. Keep the configured display spelling. Resolve in order of owned brand, exact active competitor name, active aliases, then legacy-only name. An alias shared by multiple active competitors remains unattributed unless an earlier rule resolves it. Suppress ambiguous keys from competitor rows, keep the answer in the denominator and show the identity-review hint when an answer contains one. A legacy spelling already resolved by an earlier rule gets no separate row.
2. Preserve unconfigured names as separate “other” identities by normalized key. Use a deterministic observed spelling for display. A competitor name repeated alongside two aliases contributes **one** mention to that answer. Two different competitors can each count once, so their shares need not sum to 100%.
3. Share is distinct eligible answers naming the subject divided by all eligible answers in the same scope. Round once to one decimal for display. For a missing denominator return no percentage. Keep the existing top-five and platform limits. Aggregate numerators and denominators before dividing.
4. The Monitor comparison covers its last four weeks with eligible evidence. The benchmark and CSV keep their eight-week window and weekly cells. Combined reports use the latest eligible benchmark week. Show dates and the denominator. Compare counts for identical windows only. Keep spreadsheet escaping and export access controls.
5. Use the same identities for new weekly `top_competitors` rollups, preserving the one-statement per-platform and aggregate upsert. Limit the change to competitor tallies. Preserve existing query totals, sentiment and brand score formulas. Monthly movement reads `sov_score` and `total_queries` and makes no competitor claim. Protect it with regression tests. Do not add competitor commentary to monthly narratives.
6. Live comparisons use current reviewed aliases. A corrected alias can regroup earlier saved labels on the next read. Saved summaries reflect the grouping at generation time until their normal recomputation. Published snapshots stay frozen. Existing classifier output that discarded an original spelling cannot be reconstructed. These rules apply to the labels actually saved.

**Acceptance example.** One eligible answer contains `Morgan Stanley`, `摩根士丹利` and `MORGAN STANLEY`. A second names only `摩根士丹利`. A third names neither. With the alias configured, every surface scoped to those answers shows two mentions from three answers, **66.7%**. Without the alias, the two distinct names have one and two mentions respectively. Adding a declined check, an unresolved conflict and a retest leaves the denominator at three.

## 3. Make stalled brands visible

Extend the existing admin directory with **Activation** inside a selected account. This first release is read-only. It lists active brands in that account, including healthy ones for comparison. Show brand, state or blocker, active monitoring questions, current expected, saved and classified counts, unresolved classifications, first and last usable answer times, and the current week. Use an em dash for missing facts and an explicit unavailable state for failed reads. Provide a scoped link to the existing Runs view. No raw answers, questions, emails, scan URLs, tokens, provider messages, billing identifiers, manual dispatch or impersonation.

Use the existing 25-row page size, literal brand search, stable brand creation time descending then ID descending and one extra row for pagination. Resolve the page of brands first, then batch facts for that page and compute commercial and operational availability with the existing rules. No per-brand network loop. Keep `requireAdmin` and `requireApiAdmin` before any read. A selected account narrows an authorized platform admin read. Reject missing, duplicate or malformed scope for this view. Preserve 401/403 for session or role denial, 400 for invalid queries, 404 for unavailable feature or unknown account, 503 for failed data reads and `no-store` responses.

### How to measure the release

| Signal | Definition | Decision |
| --- | --- | --- |
| First useful answer within seven days | By client creation week, count brands with `created_at ≤ firstUsefulAt < created_at + 168 hours` divided by all created brands with a full 168 hours of follow-up. Include deferred and blocked setups. | Compare with an equally mature pre-release cohort using the same evidence rules. Also show numerator, denominator and median time among successes. |
| Monitoring completion | Among first canonical runs with nonempty manifests and seven days of follow-up since creation, count those currently `completed` using validated item counts. Show all-absent runs separately. | Track missing starts separately so skipping collection cannot improve the headline. Break down failed, partial, blocked and still-pending runs. |
| Seven-day return | In an opt-in usability follow-up, count participants who independently reopen saved evidence on days 2–7 out of participants who reached an answer and completed follow-up. Record nonresponse separately. | Report as a small observed sample only. Product-wide return stays unmeasured until there is reliable return evidence. |
| Data trust | Compare the bilingual fixture at identical scopes across Monitor, benchmark, CSV, weekly summary and combined report. | Any unexplained count difference, foreign evidence, double claim or unconfirmed run blocks release. |

Put the last eight fully mature Monday UTC creation weeks in a disclosure on the first unfiltered account view. Use a scoped read-only calculation separate from directory pagination. Include all retained brands in each cohort, even if currently inactive. Record the observation date, account scope and counts for unavailable data. Exclude incomplete follow-up and mixed rollout weeks from comparisons. Never turn missing reads into failures or successes. Attempt beacons remain diagnostic only. Do not label a claim API response as independent proof of successful registration. Keep new diagnostic payloads free of identifying information and free text. No estimated uplift or measured conversion is asserted here.

## Engineering and release

### Global constraints

- Use Node 24.x, Next.js 16 App Router and `proxy.ts`. Read `CLAUDE.md` and the relevant local Next guides before coding. Add no runtime dependencies.
- Use Neon `db()` tagged templates. Bind `account_id` and `client_id` on tenant joins and effects. Use `resolveCommercialEntitlement` for gates. Never trust a browser-supplied account.
- Keep `en` and `zh-HK` in `messages/en.json` and `messages/zh-HK.json`. Use one primary action, 44 px targets, visible focus and announced status changes.
- Keep unknown, unavailable, locked, absent and measured zero distinct. Never start, repair, retest or purchase on navigation.
- Read flags on the server. Only the exact value `1` enables a flag. Never send raw answers, prompts, brand data, emails, tokens or URLs to funnel diagnostics.

### Proposed implementation

Target the `origin/main` snapshot `f708675a`. Read the existing saved-work contract with `git show f708675a:docs/ux/sme-activation-workflow.md`. The audit branch at `39c84151` lacks 270 upstream commits. Reconcile overlapping changes from draft PR #353 against the implementation base, especially Today, What AI says and onboarding. Do not copy the old branch over current behavior.

- **Continuity** uses `FEATURE_ACTIVATION_CONTINUITY`. The result and onboarding pages pass server decisions to their existing components. Maintain the completed-claim ownership readback independently of any presentation rollback so signed-in owners can finish a started setup.
- **Evidence** uses one additive Neon migration for read-only, security-invoker projections shared by owner, admin and summary queries. `pulse_usable_answers` selects eligible references. `pulse_competitor_forms` resolves configured keys. `pulse_answer_competitors` returns distinct answer and competitor pairs. Limit reads to the authorized brands and requested weeks. Grant only the required reads. No new data store.
- **Monitoring and operations** use `FEATURE_PULSE_DATA_TRUST`. Gate all new evidence readers, competitor rollups and admin access together. Today guidance additionally respects `FEATURE_SME_COPILOT_UI`. Preserve worker, pricing and Studio flags. Roll out on a controlled preview before enabling in production.

### Acceptance and rollback

1. **Scan continuity.** Both auth methods reach the correct result after a failed preparation. Expiry, second tabs and lost responses never bypass claim authorization. A same-account owner finishes with one brand and the correct scan. A different account receives no private data.
2. **Trust and recovery.** One case for every row of the monitoring table, including a partial run with usable evidence, an all-absent completion, a newer retest and a mismatched manifest. Exact links survive authentication. The competitor fixture passes with and without aliases, with an ambiguous alias and under a second account.
3. **Operations and usability.** Verify scoped admin access and cohort arithmetic on disposable data. Exercise both locales and themes at 320, 390, 768 and 1440 px with keyboard, reflow and axe checks. Observe five first-time owners if recruited. The proposed pilot criterion is four of five reaching and explaining a saved verdict unaided, with provider waiting time recorded separately. Fixtures cannot establish that result.
4. **Rollback.** Disable the affected server flag and verify the previous flow for fresh and in-flight sessions. Keep ownership, progress, evidence and additive views. A flag reversal does not undo already generated summaries. If a tally is wrong, identify affected account, brand and weeks, check a scoped recomputation on disposable data and review any repair separately. Preserve published versions and avoid blind retries.

The builder can choose component extraction, local fixture construction and query optimization within these contracts. Changes to ownership, evidence eligibility, billing or metric definitions require a design revision.
