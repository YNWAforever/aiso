# Google AI Overviews in place of Perplexity Pro

Date: 2026-11-19. Owner decision: Pro and Enterprise plans will check **Google AI
Overviews** instead of **Perplexity Pro** in the weekly AI visibility checks. The
active-question cap stays at 10. Question suggestions now cover brand, market and
competitor angles (`feat(pulse): suggest brand, market and competitor questions`).

## Why this is not a label change

- No OpenRouter model serves Google AI Overviews (`lib/pulse/platforms.ts`,
  `google_aio`). The only collector available to this repo is DataForSEO's Live
  Google Organic SERP Advanced endpoint with `load_async_ai_overview: true`.
  The existing SERP client turns that flag off deliberately.
- Each check is **one billed DataForSEO task per question per week**. A brand with
  10 active questions costs 10 tasks a week, on top of the existing model calls.
- Google shows an AI Overview for only some queries, and coverage varies by
  market and language. For any question where Hong Kong / zh-TW search shows no
  overview, the platform records "absent" every week. If that is most questions,
  the swap would make visibility **less** accurate, the opposite of the goal.

## Step 1: measure (done on this branch)

- `lib/integrations/dataforseo/ai-overview.ts` fetches and parses the AI Overview
  for one question. It reports `present` (text plus sources), `absent` (Google
  showed none) or `failed`, and never treats an unexpected response as an answer.
  Covered by `__tests__/integrations/dataforseo-ai-overview.test.ts`.
- `npm run aio:probe -- --client <brand id>` lists the brand's active questions and
  spends nothing. With `--yes`, it runs one task per question and prints:
  - how often an AI Overview was shown
  - how often it named the brand (or one of its other names)
  - how often it named a recorded competitor

  It reads only, writes nothing, and never prints a credential.

**Run this on two or three real brands before Step 2.** If the AI Overview rate is
low, keep Perplexity Pro or add AI Overviews alongside it instead.

### Measured 2026-11-26 (Hong Kong / zh-TW, 3 brands, 27 billed tasks)

| Brand | AI Overview shown | Brand named | Competitor named |
|---|---|---|---|
| Fimmick (agency, B2B) | 10/10 | 2/10 | 0/10 |
| FOTOMAX (retail) | 10/10 | 7/10 | 5/10 |
| Hopewell Hotel | 6/7 | 3/6 | 0/6 |
| **Total** | **26/27 (96%)** | **12/26 (46%)** | **5/26 (19%)** |

The concern this step existed to test — that Hong Kong queries rarely show an
overview, so the platform would record "absent" every week — is refuted: 96%
coverage. The metric also discriminates: an agency brand is named in 20% of
overviews, a retail brand with a named competitor in 70%. Cost measured at about
$0.004 per task, ≈ $0.17/brand/month at 10 active questions.

Three Hopewell tasks returned task-level `40101` (not a balance failure); treat
that row as provisional until a rerun.

## Step 2: the swap (built 2026-11-26)

1. **Vocabulary.** Add entitlement key `google-aio` → runtime key `google-aio` →
   citation key `google_aio` (already allowed by `ai_citation_log`'s CHECK). Update
   `lib/pulse/platforms.ts` and its boundary tests together.
2. **Plans.** In `lib/plans/catalog.ts`, replace `perplexity-p` with `google-aio`
   for Pro and Enterprise. Update the pricing page and feature lists, plus the
   labels in `brand-month/labels.ts`, `monitor-signals.ts`, `PlatformBar` and
   `CombinedReport`.
3. **Producers.** `callMultiPlatform` (OpenRouter) stays chat-only. Both Pulse
   producers (`app/api/pulse/run` and the `lib/pulse/runs` queue) dispatch
   `google-aio` to the DataForSEO collector. An `absent` overview is saved as a
   real "no AI Overview" observation, not a failure, and is not retried.
4. **Studio.** AI Overviews answer search queries, not chat turns, so the LIVE
   model picker excludes `google-aio`.
5. **History.** Earlier `perplexity-sonar-pro` rows stay as they are. Weekly
   comparisons treat the platform change as a coverage change, not a score change.

Each part ships with its tests, and the plan change merges only after Step 1's
numbers are reviewed.

## What was built

1. **Vocabulary.** `google-aio` entitlement → `google-aio` runtime → `google_aio`
   citation. `modelVariantsFor(['google-aio'])` stays empty: it is not a model.
2. **Plans.** Pro, Enterprise and Partner grant `google-aio` in place of
   `perplexity-p`, and `PULSE_PLATFORM_BUDGET` swaps the same key, so the weekly
   set is still five platforms.
3. **Collector.** `lib/pulse/aio.ts` returns `present` (evidence with text and
   sources), `absent`, or `unavailable`. A shown overview is written like any other
   answer and its sources are logged under `google_aio`; an absence writes nothing,
   so share of voice is not diluted and the question is asked again next week; a
   refusal is a failure. Missing credentials are a failure, never an absence.
4. **Ledger.** Migration `110` adds a terminal `absent` item status for the
   ledger-backed producer, which counts toward completion but not coverage.
5. **Labels.** "Google AI Overviews" / "Google AI 摘要" on every platform list, kept
   distinct from the Gemini row.
6. **Studio** is unchanged by construction: the LIVE picker resolves OpenRouter
   models, and this platform has none.

Still to do before deploy: apply migration `110`. The public copy already reads
"ChatGPT, Google AI, Perplexity, Claude and Gemini", which stays accurate — "Google
AI" is this platform and Perplexity remains, so no pricing rewrite is needed.

Two defects this swap exposed, both fixed: Improve's measured-progress denominator
resolved platforms through `modelVariantsFor` and so dropped the one platform that
is not a model, and the Pulse manifest pulled `server-only` into the scan route's
import graph by naming the collector instead of the pure key constants
(`lib/pulse/aio-keys.ts`).

# Phase 3 — coverage honesty (built 2026-11-26)

> **Supersedes the sentinel-answer version merged as PR #311.** That build recorded
> a declined overview by writing `No Google AI Overview was shown for this search.`
> into `raw_answer`, gated behind `PULSE_GOOGLE_AIO`, and collected the lookup inside
> `callMultiPlatform`. A non-blank answer is a *sentence* to every reader in the
> pipeline: `observed_queries` counts it, the classifier grades it, `total_queries`
> includes it, and the weekly rollup reports an answer that does not exist. It also
> entered the model fan-out, so the one platform with no model became a special case
> inside the loop that fans models out. This phase replaces it with a declined
> observation row and keeps the lookup outside the fan-out.

The swap turned a scored platform into one that frequently answers nothing, and the
product counted "answered nothing" as "not yet collected". A brand with 10 questions
and 6 overviews read `partial` every week, the weekly producer re-billed declines on
the next chunk, and a SOV comparison across the change would have paged customers
with a drop that was the swap.

- **Migration `111`** adds `pulse_metrics.collection_outcome` (`answered` default,
  `declined`) with a partial unique index, so a retried chunk cannot duplicate an
  observation. Both producers write exactly one declined row per question, platform
  and week; the legacy route treats it as already observed and does not re-spend.
- **Declined is observed, never answered.** `declined_queries` joins the observation
  queries, `projectObservedSummary` completes a week on `answered + declined` and
  keeps every rate over answered only, and `computeWeeklySummary` filters declined
  rows out so share of voice, mention rate and competitor tallies cannot move.
- **The change is labelled.** `lib/pulse/cutover.ts` derives each brand's boundary
  from its own rows. Series points carry `cutover`, the report prints the
  platform-change note in both locales, and `runAlertEvaluation` skips the
  comparison across the boundary, logs it and counts it as `platformChanged`.
- **The grid stops lying.** A week a platform answered nothing is `declined`, not
  "Not checked", and the coverage block says how many questions got no answer.

Verified: 9,790 tests, `tsc`, lint and `git diff --check` clean, with migrations
`110`/`111` executed verbatim against local PostgreSQL in tests. Still unapplied on
the hosted branch: `110` then `111` must be recorded before this code deploys.
