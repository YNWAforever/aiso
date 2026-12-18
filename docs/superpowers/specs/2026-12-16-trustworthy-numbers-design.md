# Trustworthy Competitor Numbers (Phase 2B-2) Design

**Design for review · 16 December 2026**

[Implementation plan](../plans/2026-12-16-trustworthy-numbers.md) · [Phase 2 design](2026-12-16-activation-data-trust-design.md) · [Phase 2 plan](../plans/2026-12-16-activation-data-trust.md)

**Base:** Phase 2A and Phase 2B-1 (`a4c59f4d`), which replaces the parent plan's earlier Phase 2B sketch with migration 123 already allocated to usable answers and migration 124 reserved here.

## Intent

Phase 2B-1 gave an owner one trustworthy next action and an exact link to a saved answer. The numbers around that answer still use three different interpretations of who a competitor is:

- Monitor's “You vs competitors” panel groups raw names by trimmed Unicode and case, without configured aliases. Two reviewed spellings become two bars.
- Share of voice and the CSV apply an alias map in TypeScript, but read raw classified rows rather than the eligible-answer contract introduced in Phase 2B-1. An unresolved conflict can still enter its denominator.
- Weekly `top_competitors` rollups unnest raw strings. The saved panel and exports therefore contradict the live benchmark and each other.

This phase makes every customer-facing count of competitors use one reviewed identity per eligible saved answer. It keeps the raw answer audit trail intact and does not change brand scores, report snapshots or collection.

## Goals

- One resolved competitor label and denominator across Monitor, share of voice, JSON/CSV export, the combined report and new weekly competitor rollups.
- Configured names and explicit aliases only: active `competitors` rows, then legacy array-only names, within the existing limits.
- Ambiguous aliases are visible and never attributed to either competitor. Unconfigured names remain honest “other” identities, not guessed matches.
- Every owner-facing measure states its eligible-answer denominator and the measured weeks when the surface has room for that context.
- Raw observations, answers, report snapshots and historical evidence remain unchanged. A later alias edit regroups reads; it never edits an answer.
- All customer-visible changes are server-flag gated and reversible without deleting data.

## Non-goals and anti-goals

- No fuzzy matching, transliteration, translation, domain-to-name inference, machine-learned entity resolution or cross-brand dictionary.
- No rewrite of `pulse_metrics.competitors_mentioned`, raw answers, prompts, report version snapshots or published pages.
- No changes to collection, classification, retry, repair or scheduler behaviour. Classification already receives configured forms; this phase resolves saved labels at read time.
- No new brand KPI, score or alert formula. `total_queries`, `brand_mentions`, `sov_score`, `avg_sentiment_score`, scan scores and monthly movement remain as they are. Existing weekly rows are not backfilled.
- No competitor history with a persistent UUID timeline, no admin cohort/queue work, no new funnel events and no claim that a mention caused a citation or business result.
- No promise that two different scopes match. A four-week Monitor comparison and an eight-week benchmark have different windows; each must agree internally and state its scope.

## Approaches considered

| Approach | What changes | Trade-off | Decision |
| --- | --- | --- | --- |
| **A · Shared read-only projections** | Add two scoped views over configuration and `pulse_usable_answers`; all flagged readers and the weekly rollup use them. | One rule and one place to test ambiguity; requires coordinating reader and rollup changes. | **Selected.** |
| B · TypeScript-only resolver per page | Reuse a helper in each loader and keep SQL untouched. | Duplicates rules, leaves the rollup writer inconsistent and makes report/CSV parity an accident of call sites. | Reject. |
| C · Rewrite saved competitor mentions | Normalize the stored arrays in place or regenerate history. | Destroys raw evidence, cannot reflect future alias choices without another rewrite and changes published snapshots. | Reject. |
| D · Separate fixes per screen | Patch Monitor, benchmark and summary independently. | The same answer can still count twice in one view and once in another. | Reject. |

## Customer experience

### Before and after

| Surface | Before | After with `FEATURE_PULSE_COMPETITOR_TRUST=1` |
| --- | --- | --- |
| Monitor · You vs competitors | Raw spellings can split one competitor; four-week window is described but answer count and actual dates are absent. | One bar per resolved identity over the last four eligible weeks. Caption gives the date span and eligible-answer count. Other observed names are marked. An ambiguous alias produces a short note and a review link. |
| Share of voice benchmark | TypeScript alias map over raw classified rows; zero-hit configured names are listed but evidence eligibility can drift from Today/Monitor. | Same resolved identities and eligible answers as Monitor, with its eight-week window. Configured zero-hit competitors show 0%, no answers shows no percentage, and an ambiguous note points to the existing competitor editor. |
| Share-of-voice JSON / CSV | Inherits the old query; two spellings can appear as separate rows. | Same canonical view as the benchmark. CSV columns and escaping stay compatible; one row per resolved identity. |
| Combined report | Inherits share-of-voice. | Same counts for the same eligible week. If an ambiguous alias occurred in that week, the Pulse section shows one short note. |
| Saved weekly competitor panel | `top_competitors` keys come from raw strings. | New/recomputed rollups use canonical labels and distinct-answer counts. Existing rows and snapshots are not rewritten and refresh only on normal recomputation. |
| Raw answer / observation detail | Shows what was saved. | Unchanged. It remains the audit trail behind every resolved count. |

Example after the change:

```text
You vs competitors
Share of 12 eligible answers naming each brand, 2026-09-21 to 2026-10-12
  Example Brand (you)          50.0% of answers
  Morgan Stanley                66.7% of answers
  Other observed rival          8.3% of answers · Not on your list
Some saved mentions use a name shared by more than one competitor.
They are not assigned to either competitor.       Edit competitors →
```

The note appears only when an ambiguous alias was actually encountered in the selected eligible answers. A configured alias that is shared but never seen in those answers does not add noise.

## Evidence and counting contract

`public.pulse_usable_answers` from migration 123 is the sole eligible-answer source for this phase. Do not duplicate its ranking or eligibility rules.

- Only answers present in that view may contribute to a resolved competitor count or denominator. Retests, outreach runs, unresolved conflicts, declined/no-overview results, blank answers and incomplete attempts remain excluded.
- A subject counts at most once per eligible answer. Naming two aliases of Morgan Stanley in one answer is one mention for Morgan Stanley. Two distinct configured competitors can each count once in the same answer, so competitor shares need not sum to 100%.
- The denominator for a cell is every eligible answer in that brand, week and platform scope, including answers with no competitor names and answers containing an ambiguous alias. Platform cells use that platform's eligible answers; the all-platform cell uses all eligible answers in the brand scope.
- A missing denominator yields no percentage. A positive denominator with zero mentions yields a measured `0%`. Round only once for display to one decimal place.
- Monitor carries the last four distinct weeks with eligible answers; share of voice, JSON/CSV and the combined report carry the last eight. A week with no eligible answers is not invented. The existing consecutive-week rule for change calculations is preserved.
- An alias configuration change affects the next read of the same saved answers. It does not mutate answers or rerun classification. A saved weekly rollup reflects the aliases known when it was generated until the normal recomputation path runs.

## Resolved identities

### Normalization

For matching keys only, apply Unicode NFKC, trim leading/trailing whitespace, then lowercase (`lower(btrim(normalize(value, NFKC)))` in PostgreSQL). Discard empty keys. Never use the normalized key as the display label; configured spelling and capitalization are preserved.

The same string may be a form of the owned brand, a configured competitor, an ambiguous form and an observed “other”. Resolve in the priority below. Once a rule claims a form key, later rules do not overwrite it.

### Priority order

1. **Owned brand:** `clients.brand_name`, `client_entities.display_name` when present, and every explicit alias in `client_entities.aliases`. These keys are `self` and never receive competitor credit. Any competitor alias whose key is self is ignored. A competitor row whose primary name is self is ignored completely; its aliases do not create another identity.
2. **Configured competitor names and order:** active `competitors` rows (`archived_at is null`) in `(created_at, id)` order are the first configured identities. For active rows, the table name is the first spelling; its explicit aliases are additional forms. Deduplicate primary names by normalized key, first spelling wins, omit self and reserve at most `MAX_COMPETITORS` (10) combined slots for active and legacy names. Exact names of active table rows claim their keys before any alias rule. A later duplicate active primary name and its aliases are ignored. Legacy-only names take their positions after aliases are resolved in step 4.
3. **Active aliases:** explicit nonblank aliases on active rows, normalized and deduplicated within each competitor. Do not overwrite a self or exact-active-name key. An alias key belonging to exactly one remaining configured competitor resolves to that competitor. An alias key belonging to two or more distinct configured competitors becomes `ambiguous`: it has no subject and gives neither one a mention.
4. **Legacy-only names:** remaining names from `clients.competitors`, in array order, excluding duplicate normalized keys and any key already claimed by steps 1–3. They join the configured list after active rows while the combined count is below 10. A legacy spelling already resolved to an active alias is not a second identity.
5. **Other observed names:** any normalized key from a saved answer that is not claimed above becomes an `other` subject. Distinct normalized keys stay distinct; distinct keys do not merge. Use `other:<normalized-key>` as its subject key. For display, use the smallest trimmed spelling in C collation from the earliest eligible observation that mentions that key for this brand; later spellings do not rename it. Thus four- and eight-week reads show the same label for the same unconfigured key.

Subject keys are internal grouping keys for this read, not new persisted competitor UUIDs. Use `competitor:<normalized-primary-name>` for a configured competitor and `other:<normalized-key>` for an unconfigured identity. Self and ambiguous forms have no subject key. Configured order is one-based in the order built by step 2 and step 4 and is used for stable display order, including competitors with zero mentions.

### Worked acceptance example

One eligible answer names `Morgan Stanley`, `摩根士丹利` and `MORGAN STANLEY`; a second names only `摩根士丹利`; a third names neither.

- With a configured competitor named `Morgan Stanley` and alias `摩根士丹利`, every surface reports Morgan Stanley in **2 of 3 eligible answers (66.7%)**.
- Without the alias, the configured name is one subject (`1 of 3`) and the unconfigured spelling is an `other` subject (`2 of 3`). It is not guessed to be the same company.
- Adding a declined check, an unresolved conflict or a retest does not change the denominator of 3.

## Shared read model

Add `supabase/migrations/124_pulse_competitor_evidence.sql` after confirming 124 is still the next free filename. It adds read-only views only; no tables, backfills, grants on base tables or data rewrites.

### `public.pulse_competitor_forms`

| Column | Type | Meaning |
| --- | --- | --- |
| `account_id` | `uuid not null` | Owning tenant from `clients`. |
| `client_id` | `uuid not null` | Owned brand. |
| `form_key` | `text not null` | Normalized match key. |
| `subject_key` | `text null` | Configured competitor key; null for `self` and `ambiguous`. |
| `label` | `text null` | Owned label for self, configured spelling for name/alias, null for ambiguous. |
| `kind` | `text not null` | `self`, `name`, `alias` or `ambiguous`. |
| `subject_order` | `integer null` | 1–10 for `name`/`alias` rows of a configured competitor; null for self/ambiguous. |

There is at most one row per `(account_id, client_id, form_key)`. `kind = 'name'` rows identify the configured identities, including zero-hit competitors and legacy-only names. Alias rows share the owner's subject key, label and order. An ambiguous key has one row with no subject or label. Self rows have no subject.

### `public.pulse_answer_competitors`

| Column | Type | Meaning |
| --- | --- | --- |
| `account_id` | `uuid not null` | Tenant inherited from the eligible answer. |
| `client_id` | `uuid not null` | Owned brand. |
| `observation_id` | `uuid not null` | `pulse_usable_answers.observation_id`. |
| `scan_week` | `date not null` | ISO week date from the eligible answer. |
| `platform` | `text not null` | Platform from the eligible answer. |
| `subject_key` | `text null` | `competitor:…` or `other:…`; null only for the ambiguity marker. |
| `label` | `text null` | Resolved configured label or stable observed spelling; null only for the marker. |
| `kind` | `text not null` | `competitor`, `other` or `ambiguous`. |

Build this view only from `pulse_usable_answers` joined to its raw `pulse_metrics.competitors_mentioned` array, with tenant/client equality. A raw array is normalized and deduplicated by key before joining to forms. Emit one row for each distinct `(observation_id, subject_key)` and at most one `ambiguous` marker per observation. Self mentions produce no row. Configurations with no hits produce no answer rows. Both views are `security_invoker = true`; revoke all from `PUBLIC`, revoke all from `aeo_app`, then grant `SELECT` only to `aeo_app`. No raw answer, prompt, question, email, URL or token appears in either view.

## Read contracts and surface wiring

### Scoped evidence reader

Create `lib/pulse/competitor-evidence.ts` with:

```ts
type EvidenceWindow = 4 | 8
type CompetitorIdentity = { key: string; label: string }
type CompetitorMention = CompetitorIdentity & { kind: 'competitor' | 'other' }
type CompetitorEvidenceAnswer = {
  observationId: string
  week: string
  platform: string
  promptId: string | null
  question: string | null
  brandMentioned: boolean
  competitors: CompetitorMention[]
  ambiguous: boolean
}
type CompetitorEvidence = {
  brandName: string
  configured: CompetitorIdentity[]
  weeks: string[]
  answers: CompetitorEvidenceAnswer[]
  ambiguous: boolean
}
```

`readCompetitorEvidence(sql, scope: PulseScope, windowWeeks: EvidenceWindow): Promise<CompetitorEvidence | null>` takes the SQL tag from the caller (no hidden global DB client).

- Return `null` only when the brand does not exist in `scope`. Return configured identities even when there are no eligible answers; `answers` is then empty, `weeks` is empty and percentages are withheld.
- Select only the latest `windowWeeks` distinct eligible weeks with answers, in descending week order. Include every eligible answer in those weeks even when it has no competitor mentions. Select question text only for the owner read and only through the same brand/week/observation scope.
- `ambiguous` is true only when an in-scope answer has an `ambiguous` marker. It never removes that answer from the denominator.
- A failed database read throws. Never convert failure to zero answers or to `null` ownership.

In the same module, pure `buildCompetitorComparison(evidence: CompetitorEvidence): PulseCompetitorComparison` produces:

```ts
type PulseCompetitorRow = {
  key: string | null
  name: string | null
  kind: 'brand' | 'competitor' | 'other'
  mentions: number
  answers: number
}
type PulseCompetitorComparison = {
  rows: PulseCompetitorRow[]
  weeks: string[]
  ambiguous: boolean
}
```

The first row is the brand (`key: null`, `name: null`, `kind: 'brand'`), followed by configured competitors in `subject_order` (including zero mentions), then other observed identities ordered by mentions then label. `answers` is the same eligible-answer count on every row. `weeks` is newest first and `ambiguous` is copied from the evidence.

### Share of voice, export and combined report

In `lib/pulse/share-of-voice.ts`:

- Keep the existing raw `buildShareOfVoice` path for flag-off compatibility.
- Add pure `buildCanonicalShareOfVoice(evidence: CompetitorEvidence): ShareOfVoiceView`. It consumes resolved labels from evidence without applying the old alias map again. It keeps the existing week/platform/subject/prompt shape, the top-five `other` cap, consecutive-week change rule and CSV escaping.
- Add optional `ambiguous?: boolean` to `ShareOfVoiceView`; set it from evidence only in the canonical path. Flag-off views omit it.
- `readShareOfVoice(sql, accountId, clientId)` keeps its signature. With the flag on it calls `readCompetitorEvidence(..., 8)` and returns the canonical view (`null` for an unowned/missing brand). With the flag off it executes the existing queries and builder unchanged.
- `shareOfVoiceCsv` writes canonical labels and counts into the current columns and keeps spreadsheet-formula escaping. JSON and CSV have identical counts and denominators for the same request.

`lib/reports/combined-view.ts` continues to build from `readShareOfVoice`. Add `ambiguous?: boolean` to the recorded `CombinedPulse` variant, set only when the canonical view encountered an ambiguous alias. Counts and shares come from the same view; no narrative or top-five rule changes.

### Monitor comparison

- Replace only `loadOwnedPulse`'s `withSignals` competitor read. The rest of Pulse loading stays intact. Flag on: call `readCompetitorEvidence(..., 4)` and expose `OwnedPulse.competitors` as `PulseRead<PulseCompetitorComparison>`. Flag off: keep the old SQL and map its raw rows into the same comparison shape with `weeks: []` and `ambiguous: false`. `withSignals: false` never performs the new read.
- Extend `PulseView.competitors` to `{ state: 'ready' | 'error'; data: PulseCompetitorComparison }` and carry the comparison unchanged through `buildPulseView`. A failed comparison stays an error, not an empty answer set.
- `buildCompetitorBars` consumes the comparison rows and keeps the brand plus at most five non-brand subjects with positive mentions, ordered by mentions then label. A bar carries `kind` and `answers` so the UI can distinguish a configured competitor from an unlisted other and state the denominator.
- With canonical weeks, Monitor shows its measured span and eligible-answer count. With flag-off legacy rows (`weeks: []`), it keeps the existing caption. The existing competitors link/copy remains the route to edit names; an ambiguity note adds the review link only when needed.

### Copy and accessibility

Add or reuse these keys in both `messages/en.json` and `messages/zh-HK.json`:

| Key | English | 繁體中文（香港） |
| --- | --- | --- |
| `shareOfVoice.ambiguous` | `Some saved mentions use a name shared by more than one competitor. They are not assigned to either competitor.` | `部分已儲存的提及使用了多於一名競爭對手的共用名稱，因此未計入任何一方。` |
| `pulseView.signals.competitors.scope` | `Share of {answers} eligible answers naming each brand, {from} to {to}` | `按 {from} 至 {to} 的 {answers} 個合資格回答計算，各品牌被提及的比例` |

Reuse existing `shareOfVoice.other` for the “Not on your list” marker and `shareOfVoice.manage` for “Edit competitors”. Show `shareOfVoice.ambiguous` in Monitor, the benchmark and the combined report when flagged; do not duplicate the sentence across other namespaces. Monitor adds the existing manage label as a 44px link to `/{lang}/dashboard/{clientId}/competitors` when ambiguous. Notes use readable text and are not conveyed by colour alone. Keep semantic headings/tables, visible focus and the existing layout; check English and Traditional Chinese at 320/390/768/1440 px in light and dark.

## Weekly rollups

`lib/pulse/summary.ts` changes only the competitor tallies and account binding.

- Change the input to `PulseScope & { scanWeek: string }`, requiring trusted `accountId` from the caller. Update every production caller and direct test: API pulse run, worker, HTTP runner service, saved-answer repair and identity repair.
- Both flag modes filter the brand rollup and competitor counts by `account_id = scope.accountId` and `clientId`, including the existing legacy competitor query. A wrong-account call writes zero rows and changes nothing.
- Flag on: build `top_competitors` from `pulse_answer_competitors` for the requested week, grouping distinct `observation_id` per subject and platform with the existing platform/aggregate grouping sets. Exclude the ambiguity marker; key by resolved `label`. Keep one tagged statement and the existing `on conflict (client_id, scan_week, platform) do update`.
- Flag off: retain the current raw-array grouping, now account-scoped, so rollback restores previous generation behaviour.
- Do not change the brand CTE fields (`total_queries`, `brand_mentions`, `sov_score`, `avg_sentiment_score`), grouping for those fields, or conflict target. Do not change monthly movement or narrative. Competitor names are not added to the brand denominator.
- Existing rows, report snapshots and published pages are not backfilled. A normal future recomputation writes the canonical name map. The old legacy `CompetitorTab`/chart reads the saved map and is not rebuilt in this phase; its numbers refresh when its week is next recomputed.

## Rollout, rollback and measurement

Add server flag `pulse_competitor_trust` → `FEATURE_PULSE_COMPETITOR_TRUST=1`; default is off. Only the exact literal `1` enables it. This feature is independent of `FEATURE_PULSE_FIRST_ANSWER` and `FEATURE_SME_COPILOT_UI`: the evidence views exist and are read only on the enabled branch of each server entry point. Do not gate on a browser flag.

| Flag | Reads | Weekly summary writer | Old data |
| --- | --- | --- | --- |
| off/unset | Existing raw competitor queries and raw share-of-voice builder; no `pulse_competitor_forms`/`pulse_answer_competitors` query | Existing raw grouping plus new account binding | Unchanged |
| on (`1`) | Scoped views through `readCompetitorEvidence` for Monitor (4 weeks), benchmark/JSON/CSV/combined report (8 weeks) | Canonical `top_competitors` from the view | Raw evidence and snapshots unchanged; new rows canonical |

Apply migration 124 before enabling the flag. Deploy with the flag off and verify the legacy responses and UI. Enable in an approved pilot/preview, exercise the acceptance fixture and the bilingual/accessibility matrix, then enable for customers. Rollback is the flag: live views revert immediately; no raw evidence or snapshot is deleted. Already-recomputed `top_competitors` remain canonical and valid; if a specific week must be regenerated with the old grouping, do it only after review via the existing scoped recomputation path, never as an automatic rollback side effect.

This is a correctness release; do not add funnel events or claim conversion lift. The release gate is parity: the same eligible answers, aliases, window and scope must yield the same counts and shares in Monitor, benchmark, JSON, CSV, combined report and newly recomputed weekly rollups. Later Phase 2C work may count ambiguous configurations as an operational observation, not an activation event.

## Security, tenancy and privacy

- Every read filters by both `account_id` and `client_id`. A scope mismatch returns `null`/404, never another tenant's counts.
- Both views use `security_invoker = true`; `PUBLIC` has no grants and `aeo_app` has `SELECT` only. No write, service-role or seeding grant is added by the migration.
- Views expose normalized identity keys/labels, observation references, week and platform only. Raw answer text, prompts, emails, tokens, URLs and provider payloads do not enter them.
- `computeWeeklySummary` receives `accountId` from trusted server scope; it is not a browser input. Wrong-account calls write nothing. Failed reads propagate as errors to the existing fixed-event logger; logs must not contain brand names, competitor labels or raw answers.
- CSV keeps formula neutralisation and `Cache-Control: no-store`; unknown format and auth/ownership responses keep their existing statuses.

## Acceptance and success signals

1. On the worked three-answer fixture, Monitor's four-week comparison, the eight-week benchmark, JSON, CSV, combined report and a newly computed weekly rollup show `Morgan Stanley` once with 2 mentions, 3 eligible answers and 66.7% (with the alias configured). Removing the alias gives one configured name and a separate `other` spelling with unchanged raw arrays.
2. Each configured zero-hit competitor has a 0% cell when a denominator exists; no eligible answers returns no percentage/empty state. A real zero remains distinct from unavailable.
3. A shared alias produces the ambiguity note in live views, adds no mention to any competitor, keeps the answer in the denominator and never breaks a read. An archived row contributes no alias; legacy names and active names resolve in priority order.
4. Weekly `top_competitors` for a new/computed week agrees with the canonical counts; `total_queries`, `brand_mentions`, `sov_score`, `avg_sentiment_score` and monthly movement are byte-equal between flag states for the same rows. Retest/outreach/conflict/declined rows never enter competitor tallies.
5. A foreign account/client cannot read evidence or refresh a summary. Malformed/foreign references return the existing safe status, failed reads throw or surface unavailable, and no new view/table grants violate the invoker read-only contract.
6. Flag-off responses and legacy actions keep their old shapes (apart from the account filter), do no new view reads, and produce the existing UI. The bilingual browser matrix passes keyboard, focus, 44px targets, reflow, no horizontal overflow and axe with no serious/critical findings.
7. No competitor/report code path rewrites `pulse_metrics`, existing report snapshots or published pages; no collection/provider call is introduced.

## Deferred and open choices

Not in this phase: a stable persisted competitor UUID across renames, competitor citation-domain attribution, admin activation queues, cohort reporting, alias suggestions, alias conflicts resolved by a new UI, and any backfill of old `top_competitors`. Those may follow after this read contract is live.

The implementation may choose SQL CTE layout, helper decomposition inside `competitor-evidence.ts`, and internal view expressions. Changes to identity precedence, eligibility source, view grants, counted surfaces, the flag name or rollback data policy require a design revision.
