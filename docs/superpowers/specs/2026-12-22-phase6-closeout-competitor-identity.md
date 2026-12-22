# AISO Phase 6.3/6.4 — Reviewed competitor identity and Phase 6 closeout

**Design for implementation · 22 December 2026**

Related: [Phase 6 specification](2026-12-22-phase6-prove-and-operate-the-loop.md) ·
[Phase 6 plan](../plans/2026-12-22-phase6-prove-and-operate-the-loop.md) ·
[Phase 5 baseline](../../ux/phase5-baseline.md) ·
[Phase 6 step-friction baseline](../../ux/phase6-friction-baseline.md) ·
[competitor trust acceptance](../../ux/competitor-trust-acceptance.md) ·
[hosted acceptance register](../../ux/phase6-hosted-acceptance.md) ·
[guided operating loop rollout runbook](../../runbooks/guided-operating-loop-rollout.md)

Baseline: `main` at `28c663b8` (PR #385, first dated friction read).
Production runs `28c663b8` on `aiso-kappa.vercel.app`, with all 125 shipped
migrations recorded (migration 127 applied), Worker schedules `0 9 * * *`,
`17 16 * * *` and `47 7 * * 1` unchanged, and **Pulse scheduled collection
paused**.

## 1. Why this phase exists

Phase 6.0 and 6.1 shipped the hosted acceptance kit and durable sealed funnel
aggregates. The remaining Phase 6 work is narrow:

1. **One data-trust defect is already evidenced.** The 16 December 2026 audit
   found that the live Traditional Chinese visibility screen listed
   `Morgan Stanley` and `摩根士丹利` as separate competitors with separate
   shares. Case-folding fixed the earlier `Northstar` / `NORTHSTAR` split, but
   English and Chinese spellings of one competitor need an explicit reviewed
   identity at competitor-data level. No fuzzy transliteration belongs in the
   presentation layer.
2. **The existing alias model stops short of that case.** `competitors.aliases`
   resolves spellings already attached to one row, and migration 124
   (`pulse_competitor_forms` / `pulse_answer_competitors`) collapses aliases
   and counts at most once per eligible answer. However, when a brand has two
   live competitor rows for the two scripts, both stay active and each takes
   its own share. Editing aliases alone cannot merge them while the duplicate
   name is still an active competitor.
3. **Phase 6 closeout still needs its dated evidence.** The first friction read
   at `2026-12-22T12:33:10.472Z` returned 0 rows (an empty newly-created
   aggregate); a later 6.4 read records whatever has arrived by its cutoff.
   Hosted acceptance remains 0 of 6 observed with named prerequisites, and no
   evidence supports restarting Pulse or adding another surface.

## 2. Goals and non-goals

**Goals**

- Add a reviewed alias merge at competitor-data level: one canonical target
  keeps its id and name, absorbs the source name and spellings as reviewed
  aliases, and archives the source rather than deleting history.
- Prove a bilingual duplicate, once merged, counts once per eligible answer
  across the canonical competitor reads and weekly rollup, while raw answer
  arrays and report snapshots stay untouched.
- Preserve tenancy, the 10-competitor cap, existing alias/shared/self
  precedence, and the exact alias/domain caps.
- Close Phase 6 (6.4) with a dated comparison against Phase 5 targets, the
  hosted register left honest, a dead-end audit rerun and a written
  recommendation.

**Non-goals**

- **Monitoring pilot (6.2) stays not authorised.** Pulse scheduled collection
  remains paused; no Worker schedule or configuration change, no provider
  spend and no collection started.
- No new destination, module, presentation flag, analytics vendor or event
  vocabulary.
- No automatic or fuzzy merge, no transliteration inference, no silent alias
  drop, and no merge without an explicit review step.
- No rewrite of raw `pulse_metrics.competitors_mentioned`, eligible-answer
  rows, published report snapshots or saved `pulse_weekly_summary` maps.
- No new migration: the merge uses the existing `competitors` table, its
  constraints and the existing canonical views.

## 3. Journeys and done states

| Journey | Path | Done when |
| --- | --- | --- |
| Reviewed merge | Competitors editor → choose `Merge into` → review the aliases and removal → confirm | Target keeps its id and name; source is archived; target aliases/domains include the reviewed source values within caps; list shows one competitor; `clients.competitors` mirrors the live target name. |
| Canonical counting | Eligible answer names both spellings → Monitor / benchmark / CSV / combined report / recomputed weekly rollup | One configured competitor with the target label; the answer contributes one mention, not two; raw arrays unchanged. |
| Phase 6 closeout | Dated aggregate read + dead-end audit + hosted register + release receipts | Written closeout with comparable facts only, zero unexplained fixture dead ends, hosted status unchanged 0/6 blocked unless real `hosted-test` evidence exists, and a next recommendation. |

## 4. Shared contracts

### 4.1 Reviewed competitor merge (data and API)

- **Server operation:** `mergeCompetitor(sql, accountId, clientId, sourceId, intoId)`
  in `lib/competitors/store.ts`.
- **API:** `POST /api/dashboard/clients/[clientId]/competitors/[competitorId]/merge`
  with body `{ "into": "<target competitor uuid>" }`, where the path id is the
  source being merged away and `into` is the canonical target.
  - `200 { competitor, archivedId }` on success.
  - `400 { error: "invalid_merge" }` for bad JSON, unexpected/missing keys,
    non-UUID ids or a self-merge.
  - `401` signed out; `404` missing, archived or foreign client/competitor;
    `409 { error: "too_many_aliases" | "too_many_domains" }` if the reviewed
    union exceeds the existing caps; `500 { error: "Competitor merge failed" }`
    on a write failure with no internal detail echoed.
- **Transaction:** lock the owned client (`for no key update`) → materialise
  legacy array-only names → one merge statement that reads both live rows,
  computes the merged alias/domain lists, enforces the caps and only when
  admitted updates the target and archives the source → mirror live names to
  `clients.competitors`. Every statement carries `account_id` and `client_id`.
  The client lock serialises concurrent edits and archival.
- **Alias rule:** target name is unchanged. Merged aliases are the target's
  existing aliases, then the source's name, then the source's aliases; each
  candidate is trimmed and de-duplicated by NFKC + case-folded form, blank
  entries are dropped and the target name itself is never repeated. Existing
  order and spelling win. No fuzzy or phonetic match is performed.
- **Domain rule:** union target domains then source domains, de-duplicated by
  normalised form; no domain is dropped silently.
- **Caps:** the existing `MAX_ALIASES` (5) and `MAX_DOMAINS` (5) apply to the
  merged target. A merge that would exceed either cap is rejected atomically
  with the offending field and writes nothing.
- **History:** the source row is archived (`archived_at = now()`), never
  deleted; its id remains for history. The 10-competitor live cap is unchanged
  and the merge frees the source's live slot.

### 4.2 Resolution and display

- The existing `pulse_competitor_forms` and `pulse_answer_competitors` views
  and `readCompetitorEvidence` continue to do the resolution. After a merge,
  the archived source is no longer active configuration, while its name and
  aliases are claimed by the target's subject key.
- An eligible answer naming both spellings (or two forms of either) counts
  once for the canonical target across Monitor comparison, share-of-voice
  benchmark, JSON/CSV, combined report and a fresh weekly rollup with
  `FEATURE_PULSE_COMPETITOR_TRUST=1`. A shared alias still resolves as
  ambiguous, self/brand precedence is unchanged, and unlisted names remain
  `other`.
- With the feature flag off, the legacy raw path is unchanged. Saved weekly
  summaries are not rewritten by the merge; the next scoped weekly
  computation uses the merged configuration.
- No transliteration or fuzzy matching is added anywhere in presentation or
  writes. The displayed label is the target's chosen name.

### 4.3 Competitors editor review UI

- On the existing competitors editor (`lib/competitors/client.ts`,
  `components/dashboard/CompetitorsEditor.tsx`), each saved row with another
  saved row available exposes a labelled `Merge into` choice.
- Choosing a target and reviewing shows the exact spellings that will be
  added to the target and that the source will be removed as a separate
  competitor; only `Confirm merge` performs the request, and `Cancel` clears
  the review. Onboarding-only rows without an id must be saved before they
  can participate.
- Success removes the source card and updates the target's alias/domain
  values from the server response. Errors use localised keys for invalid
  merge and the existing alias/domain caps.
- Both `en` and `zh-HK` catalogues carry the new copy; controls keep 44 px
  targets, labelled inputs/selects and visible focus; no layout prose is
  added.

### 4.4 Phase 6 closeout (6.4)

- **Dated production read:** after the 6.3 release receipt is verified, run
  read-only aggregate queries on production using the same definitions as the
  Phase 5 post-change window where still applicable, plus the friction
  aggregates for all UTC days since migration 127. Record the cutoff, build
  SHA and explicit incomparability/limits; never present a short window as a
  treatment effect.
- **Hosted register:** read `node scripts/acceptance/hosted-kit.mjs status`
  and keep rows blocked/unobserved with their named prerequisites. No
  fixture pass upgrades a hosted row.
- **Competitor identity evidence:** the bilingual split → reviewed merge →
  count-once regression is `fixture` evidence (PGlite + component/API tests).
  No customer competitor rows are rewritten in production by this phase.
- **Dead-end audit:** rerun the deterministic 32-state fixture audit and the
  affected browser suites; record zero unexplained fixture dead ends and keep
  the hosted walk `unobserved`.
- **Closeout document:** `docs/ux/phase6-closeout.md` records the dated
  comparison, prioritized findings, decisions (including 6.2 still not
  authorised, Pulse paused) and the next-scope recommendation. Update the
  Phase 6 plan checkboxes.

## 5. Phased delivery

| PR | Scope | Exit evidence | Rollback |
| --- | --- | --- | --- |
| **6.3 Reviewed competitor identity** | This spec and plan; merge store/API/client/editor; bilingual copy; PGlite split-to-merge regression; API and component tests; affected browser checks | all required checks green; split rows merge atomically under review; one mention per answer; caps, tenancy and raw arrays preserved; no migration, flag, Worker or Pulse change | revert the merge route/action; existing alias rows remain editable and archived source rows remain stored; no raw evidence rewritten |
| **6.4 Phase 6 closeout** | Dated production aggregate read, hosted register status, dead-end rerun, closeout document and plan checkboxes | closeout merged with all required checks green and release receipt VERIFIED; zero unexplained fixture dead ends; hosted status honest; Pulse paused | docs only |

No new migration is proposed in 6.3 or 6.4: migration 127 remains the latest
applied migration (all 125 shipped migrations recorded). Each PR goes through a
draft PR, all required checks green, merge, a verified production release
receipt (tested merge tree, 13 checks, READY canonical alias, recorded
migrations, unchanged Worker schedules).

## 6. Acceptance and exit criteria

- `npm run typecheck`, `npm run lint` (no new warnings), `npm run audit:text`,
  full unit suite, production-mode `npm run build` and affected Playwright
  Chromium/mobile suites pass in `en` and `zh-HK`.
- A PGlite regression starts from two live rows (`Morgan Stanley` and
  `摩根士丹利`) with valid eligible answers, proves the split before merging,
  then proves: target id/name stay stable, source is archived, merged aliases
  and domains follow the review, both spellings count once per answer, weekly
  rollup uses one canonical key, raw `competitors_mentioned` arrays are
  unchanged, another tenant is untouched, and cap overflow writes nothing.
- The editor requires an explicit reviewed confirmation, supports both locales,
  preserves accessibility and does not expose raw server errors.
- No new destination, module, presentation flag, event name, migration,
  Worker schedule or Pulse collection. Hosted acceptance remains honest at
  0/6 blocked, and 6.4 ends with a dated comparison, dead-end rerun and written
  recommendation.
