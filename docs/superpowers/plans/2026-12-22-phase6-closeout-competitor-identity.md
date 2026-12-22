# Phase 6.3/6.4 implementation plan — reviewed competitor identity and closeout

Spec: [Phase 6.3/6.4 specification](../specs/2026-12-22-phase6-closeout-competitor-identity.md)
· Baseline: `main` at `28c663b8` (PR #385, first friction read)

> **Execution status (22 December 2026).** The user approved Direction 1 and
> instructed: write the 6.3/6.4 spec and phased plan, then proceed with **6.3**
> and **6.4**, keeping **Pulse paused**. **6.2 monitoring restart is NOT
> authorised.** 6.3 merged in PR #386 at `020ee709` with a VERIFIED production
> receipt; 6.4 closeout is recorded in `docs/ux/phase6-closeout.md`.

## Constraints (apply to every PR)

- No new destination, module, presentation flag, analytics vendor or event
  vocabulary. No new migration in 6.3 or 6.4; keep the 125 shipped migrations
  recorded.
- Pulse scheduled collection stays paused: no Worker schedule/deploy change,
  no provider spend, no collection started.
- Never fuzzy-match or transliterate competitor aliases; merges require an
  explicit reviewed alias action at competitor-data level.
- Every statement carries `account_id` and `client_id`; keep caps and archived
  history; never rewrite raw answer arrays or report snapshots.
- Every PR: draft, all required checks green, release receipt verified after
  merge. Fixture or read-only evidence never upgrades a hosted row.

## Sequence

| Step | Scope | Depends on | Exit evidence |
| --- | --- | --- | --- |
| 6.3 | This spec + plan; reviewed merge store/API/client/editor; tests; bilingual copy | — | split→merge PGlite regression green; API/UI tests green; affected browser checks; no migration |
| 6.4 | Dated production aggregate read, hosted register status, dead-end rerun, closeout doc, plan checkboxes | 6.3 merged and production receipt verified | closeout doc merged; receipt VERIFIED; 0 unexplained fixture dead ends; 6.2 still not authorised |

## 6.3 — Reviewed competitor identity

**Files:**
- Modify: `lib/competitors/schema.ts` (merge input validation and caps)
- Add: `lib/competitors/merge.ts` (client-safe reviewed-merge preview)
- Modify: `lib/competitors/store.ts` (`mergeCompetitor` atomic transaction)
- Modify: `lib/competitors/client.ts` (`mergeCompetitor` browser call and error key)
- Add: `app/api/dashboard/clients/[clientId]/competitors/[competitorId]/merge/route.ts`
- Modify: `components/dashboard/CompetitorsEditor.tsx` (Merge into + review/confirm)
- Modify: `messages/en.json`, `messages/zh-HK.json`
- Modify: `__tests__/lib/competitor-evidence-sql.test.ts` (split → merge → count once, caps, tenancy, raw arrays)
- Add: `__tests__/lib/competitors-merge.test.ts` (preview union and caps)
- Modify: `__tests__/api/competitors.test.ts` (merge route gate/validation/status/error tests)
- Modify: `__tests__/components/competitors-editor.test.tsx` (review/confirm UI both locales)
- Modify: `__tests__/lib/competitors-client.test.ts` (merge call and error mapping)
- Add: `__tests__/components/competitor-merge-fixture.test.tsx` (real editor browser fixture)
- Add: `tests/e2e/competitor-merge.spec.ts` (Chromium + mobile, both locales)
- Modify: `scripts/ci/prepare-component-fixtures.mjs` and `__tests__/ci/component-fixtures.test.ts` (fixture registration)
- Add: `__tests__/integration/competitors.test.ts` merge cases against real Postgres

**Interfaces:**
- `parseCompetitorMerge(body, sourceId)` → `{ ok: true, value: { into } }` or
  `{ ok: false, error: 'invalid_merge' }` for bad shape, non-UUID or self.
- `mergeCompetitor(sql, accountId, clientId, sourceId, intoId)` →
  `{ status: 'merged'; competitor; archivedId }` |
  `{ status: 'not_found' }` |
  `{ status: 'limit'; field: 'aliases' | 'domains' }` |
  `{ status: 'invalid' }`.
- `POST /api/dashboard/clients/[clientId]/competitors/[competitorId]/merge`
  body `{ into }` → 200/400/401/404/409/500 as in §4.1.
- `mergeCompetitor(fetcher, clientId, sourceId, intoId)` in the browser client
  returns `{ ok: true, competitor }` or `{ ok: false, error }`.
- `CompetitorsEditor`: saved rows offer `Merge into`, `Review merge`,
  preview line, `Confirm merge` and `Cancel`; both catalogues have every key.

**Merge SQL contract:** in one statement after the client lock and array sync,
read target/source live rows scoped by account/client; compute NFKC/case-fold
deduped aliases (target aliases, then source name, source aliases; drop target
name/blank) and deduped domains; reject if union exceeds `MAX_ALIASES` or
`MAX_DOMAINS`; otherwise update target `aliases/domains/updated_at` and archive
source `archived_at/updated_at`; mirror `clients.competitors`. No delete.

- [x] **Step 1: Add regression tests.** PGlite seeds two
  live competitors (`Morgan Stanley`, `摩根士丹利`) and eligible answers naming
  both; assert the split before merge; call `mergeCompetitor`; assert one live
  configured target (id/name kept, source archived, reviewed aliases/domains),
  one mention per answer across evidence and recomputed weekly rollup, raw
  `competitors_mentioned` unchanged, foreign tenant unchanged, cap overflow
  rejected with no writes. API route tests cover 401/400/404/409/500 and
  statement scoping. Editor tests cover review/confirm/cancel in `en`/`zh-HK`.
- [x] **Step 2: Implement validation and store merge.** Keep every statement
  scoped; preserve the client lock/sync/mirror transaction pattern; no
  mutation on limit or not-found.
- [x] **Step 3: Add the merge route and browser client call.** Constant error
  strings; map `too_many_aliases`/`too_many_domains`/`invalid_merge` to
  localized keys.
- [x] **Step 4: Add the editor review UI and bilingual copy.** Review before
  confirm; legacy rows saved first; accessible labels and 44 px targets; no
  layout prose.
- [x] **Step 5: Verify.** Focused unit/PGlite/component/API tests, typecheck,
  lint, text audit, build, affected Playwright Chromium/mobile suites, CI.

## 6.4 — Close Phase 6

**Files:**
- Add: `docs/ux/phase6-closeout.md`
- Modify: `docs/superpowers/plans/2026-12-22-phase6-closeout-competitor-identity.md`
  checkboxes and status
- Modify: `docs/runbooks/guided-operating-loop-rollout.md` Phase 6 section

**Interfaces / inputs:**
- Dated production read-only aggregate snapshot after the 6.3 release receipt:
  cutoff, build SHA, counts using the Phase 5 post-change definitions still
  applicable, and `funnel_daily_aggregates` reads for all days since
  2026-12-22 (currently zero rows at the recorded first read).
- Hosted register status from `node scripts/acceptance/hosted-kit.mjs status`
  (expected 0/6 observed, all blocked with named prerequisites).
- Dead-end audit rerun: `npx vitest run __tests__/lib/phase5-dead-end-audit.test.tsx`
  and affected browser suites; fixture class only.
- Competitor regression evidence from 6.3 (fixture class).

- [x] **Step 1: After 6.3 merge and production receipt, take the dated
  read-only production snapshot.** Record only aggregate values, cutoff and
  SHA; label incomparable windows clearly.
- [x] **Step 2: Re-run hosted status and dead-end audit.** Keep 0/6 hosted
  blocked; no fixture row upgrades hosted evidence.
- [x] **Step 3: Write `docs/ux/phase6-closeout.md`.** Dated comparison table,
  prioritized findings (competitor identity resolved in fixture/regression,
  hosted gap remains, friction window still immature), decisions (Pulse
  paused, 6.2 not authorised), next-scope recommendation.
- [x] **Step 4: Update plan/runbook and verify docs links, text audit, CI,
  merge and production receipt.**

## Verification commands

```bash
npm run typecheck
npm run lint
npm run audit:text
npm run test:unit -- --maxWorkers=3
npm run build
npx vitest run __tests__/lib/competitor-evidence-sql.test.ts __tests__/api/competitors.test.ts __tests__/components/competitors-editor.test.tsx __tests__/lib/competitors-schema.test.ts
node scripts/acceptance/hosted-kit.mjs status
node scripts/release/receipt.mjs --app-sha <merge-sha> --pr <number> --scope ynwaforevers-projects
```
