# Trustworthy Competitor Numbers Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make every customer-facing competitor count use one reviewed identity per eligible saved answer across Monitor, share of voice, CSV, the combined report and new weekly rollups.

**Architecture:** Two additive security-invoker Neon views resolve configured competitor forms and eligible answer-to-subject rows from `pulse_usable_answers`. One scoped reader feeds canonical view models. Server-flag-gated readers replace only competitor comparisons and weekly `top_competitors`; raw answers, brand KPIs, report snapshots and collection stay untouched.

**Tech Stack:** Node 24.x, Next.js 16 App Router, React 19, TypeScript, next-intl, Neon Postgres, Vitest, PGlite, Playwright and axe.

**Spec:** [Trustworthy competitor numbers design](../specs/2026-12-16-trustworthy-numbers-design.md). Read it with this plan before execution.

## Global Constraints

- Use Node 24.x, Next.js 16 App Router and existing `proxy.ts`. Add no runtime dependencies. Read `CLAUDE.md` and relevant local Next guides before coding.
- Use Neon `db()` tagged-template SQL. Table reads and writes bind `account_id` and `client_id`; `computeWeeklySummary` receives a server-derived `accountId`, never a browser-supplied one.
- Keep one additive migration, `123_pulse_usable_answers.sql` unchanged and the next migration additive only. The two new views use `security_invoker = true`, revoke `PUBLIC`, revoke `aeo_app`, then grant `SELECT` only to `aeo_app`.
- Preserve raw `pulse_metrics.competitors_mentioned`, raw answers/evidence, existing snapshots and existing brand KPI/sentiment/score formulas. No backfill, no collection/provider/worker retry change and no report snapshot rewrite.
- Add server flag `pulse_competitor_trust` (`FEATURE_PULSE_COMPETITOR_TRUST=1`); default off and only exact `1` enables it. No browser flag reads. Independent of `pulse_first_answer` and `sme_copilot_ui`.
- Keep `en` and `zh-HK` in `messages/en.json` and `messages/zh-HK.json`. Reuse existing labels where specified; any new action/link has a 44px target, visible focus and semantic markup.
- Keep unknown, unavailable, absent and measured zero distinct. A missing denominator never becomes 0%; a failed read never becomes empty evidence.
- Add no funnel events, admin views, persisted competitor IDs, fuzzy matching, cross-brand dictionaries or conversion-lift claims.

## Review Focus

1. **Eligibility before aggregation.** A resolved count is derived only from `pulse_usable_answers`; a newer conflict, retest, outreach run, declined row or incomplete attempt must not reach a competitor tally.
2. **Ambiguity cannot pick a winner.** A spelling shared by two eligible configured competitors gives neither one a mention, sets the ambiguity flag only when actually encountered and keeps the answer in the denominator.
3. **Alias edits regroup reads, not history.** Config edits and archived aliases change only subsequent resolved reads. Stored raw competitor arrays, existing report snapshots and published versions stay byte-identical.
4. **Rollback is a real second path.** Flag-off reads do not query the new views, existing response shapes remain compatible, and both rollup modes reject a wrong account.
5. **Same answer, same multiple surfaces.** Four-week and eight-week windows, zero-hit configured competitors, unlisted others and platform/all-platform denominators must agree wherever the same scope is compared.

---

## Execution base and file map

Start after the Phase 2B-1 branch/stack is reviewed or merged. Verify the base contains migration `123_pulse_usable_answers.sql`, then confirm `124` is still free before creating the migration. Do not reuse or edit 123:

```powershell
git ls-tree -r --name-only HEAD supabase/migrations | Select-Object -Last 4
```

| Area | Files | Responsibility |
| --- | --- | --- |
| Shared projection | `supabase/migrations/124_pulse_competitor_evidence.sql`, `lib/pulse/competitor-evidence.ts`, `lib/flags.ts`, `.env.example` | Resolve forms, answer subjects and scoped evidence reads |
| Share of voice & report | `lib/pulse/share-of-voice.ts`, `lib/reports/combined-view.ts`, `components/reports/CombinedReport.tsx`, both catalogues | Canonical benchmark, CSV and combined report parity |
| Monitor | `lib/workspace/load-owned-pulse.ts`, `lib/view-models/pulse.ts`, `lib/view-models/monitor-signals.ts`, `components/pulse/MonitorSignals.tsx`, `components/pulse/ShareOfVoiceBenchmark.tsx`, fixtures | Comparison rows, scope caption, ambiguity hint and other marker |
| Rollups | `lib/pulse/summary.ts` and its five callers | Account-scoped canonical `top_competitors` without brand-metric changes |
| Proof | `__tests__/components/app-shell-fixture.test.tsx`, `tests/e2e/competitor-trust.spec.ts`, `docs/ux/competitor-trust-acceptance.md` | Bilingual, responsive, accessible and rollback evidence |

Use the repository root in the execution worktree for all commands. The expected RED in each task must be a missing behavior or contract, not a typo or fixture mistake. Commit only the listed paths.

## Task 1 · Establish shared competitor projections and the scoped reader

**Files:**
- Create: `supabase/migrations/124_pulse_competitor_evidence.sql`
- Create: `lib/pulse/competitor-evidence.ts`
- Create: `__tests__/lib/competitor-evidence-sql.test.ts`
- Modify: `lib/flags.ts`, `.env.example`, `__tests__/lib/flags.test.ts`

**Interfaces:**
- Consumes `PulseScope` from `lib/pulse/runs/schema.ts`, the `db` type from `lib/db`, and `pulse_usable_answers` columns from migration 123.
- Produces migration views `public.pulse_competitor_forms(account_id, client_id, form_key, subject_key, label, kind, subject_order)` and `public.pulse_answer_competitors(account_id, client_id, observation_id, scan_week, platform, subject_key, label, kind)` with the exact semantics in the spec.
- Produces in `lib/pulse/competitor-evidence.ts`:

```ts
export type EvidenceWindow = 4 | 8
export type CompetitorIdentity = { key: string; label: string }
export type CompetitorMention = CompetitorIdentity & { kind: 'competitor' | 'other' }
export type CompetitorEvidenceAnswer = {
  observationId: string; week: string; platform: string; promptId: string | null
  question: string | null; brandMentioned: boolean; competitors: CompetitorMention[]; ambiguous: boolean
}
export type CompetitorEvidence = {
  brandName: string; configured: CompetitorIdentity[]; weeks: string[]
  answers: CompetitorEvidenceAnswer[]; ambiguous: boolean
}
export async function readCompetitorEvidence(
  sql: ReturnType<typeof db>, scope: PulseScope, windowWeeks: EvidenceWindow,
): Promise<CompetitorEvidence | null>
```

- Add `pulse_competitor_trust` to `FeatureFlag` and `FEATURE_PULSE_COMPETITOR_TRUST=0` to `.env.example`.
- Keep `competitor-evidence.ts` free of hidden global `db()` calls and runtime `server-only` imports; it accepts the caller's SQL tag and imports only types.

- [ ] **Write the PGlite fixture and first contract tests** in `__tests__/lib/competitor-evidence-sql.test.ts`. Mirror the minimal schema in `answer-evidence-sql.test.ts`, adding `clients.competitors`, `client_entities`, `competitors`, `competitors_mentioned text[]`, and applying migrations 119, 123 and 124. Seed two accounts/brands and helper answers through run-backed items, attempts and legacy rows.

```ts
it('folds a bilingual alias once per answer and leaves raw arrays untouched', async () => {
  const before = await rawMentionArrays()
  const evidence = await readCompetitorEvidence(sql, scope, 4)
  expect(evidence?.configured).toContainEqual({ key: 'competitor:morgan stanley', label: 'Morgan Stanley' })
  expect(evidence?.answers).toHaveLength(3)
  expect(configuredMentionCounts(evidence, 'Morgan Stanley')).toEqual([1, 1, 0])
  await setCompetitorAliases(['摩根士丹利'])
  expect(configuredMentionCounts(await readCompetitorEvidence(sql, scope, 4), 'Morgan Stanley')).toEqual([1, 1, 0])
  await setCompetitorAliases([])
  const split = await readCompetitorEvidence(sql, scope, 4)
  expect(configuredMentionCounts(split, 'Morgan Stanley')).toEqual([1, 0, 0])
  expect(configuredMentionCounts(split, '摩根士丹利')).toEqual([1, 1, 0])
  expect(await rawMentionArrays()).toEqual(before)
})

it('applies self, exact-name, alias, legacy and unconfigured priority', async () => {
  // Active A "Acme Group" aliases ["Acme","Legacy Name","Shared","FB"];
  // active B "Acme" aliases ["Shared"]; self aliases include "FB";
  // legacy array ["Legacy Name","Legacy Only","legacy only"].
  const evidence = await readCompetitorEvidence(sql, scope, 4)
  expect(evidence?.configured.map(c => c.label)).toEqual(['Acme Group', 'Acme', 'Legacy Only'])
  expect(labelledMentions(evidence?.answers[0], 'Acme')).toEqual(['Acme']) // B's exact name wins over A's alias
  expect(labelledMentions(evidence?.answers[0], 'Shared')).toEqual([]) // ambiguous, no winner
  expect(labelledMentions(evidence?.answers[0], 'FB')).toEqual([]) // self alias
  expect(evidence?.ambiguous).toBe(true)
  expect(evidence?.answers).toHaveLength(3) // markers do not remove answers from the denominator
})

it('lists zero-hit configured names and bounds both windows', async () => {
  const four = await readCompetitorEvidence(sql, scope, 4)
  const eight = await readCompetitorEvidence(sql, scope, 8)
  expect(four?.weeks).toHaveLength(4)
  expect(eight?.weeks).toHaveLength(8)
  expect(four?.configured.map(c => c.label)).toContain('Hang Seng Bank')
  expect(four?.weeks[0] > four!.weeks.at(-1)!).toBe(true)
})

it('returns null for a foreign brand and throws on a failed read', async () => {
  expect(await readCompetitorEvidence(sql, { accountId: OTHER, clientId: CLIENT }, 4)).toBeNull()
  await expect(readCompetitorEvidence(failingSql, scope, 4)).rejects.toThrow('database unavailable')
})
```

Also assert: archived aliases do not resolve, another tenant's alias configuration cannot affect the brand, only `pulse_usable_answers` rows count (a newer conflict/retest is absent), unknown keys group as `other` with the earliest-observed C-collation spelling, and both windows return empty answers plus configured names when there are no eligible answers. Query `information_schema.columns` and `table_privileges`: assert the exact view columns, `security_invoker=true`, one `SELECT` grant to `aeo_app` per view, and no `PUBLIC` or write grant.

- [ ] **Add flag tests** in `__tests__/lib/flags.test.ts`:

```ts
describe('pulse_competitor_trust flag', () => {
  afterEach(() => vi.unstubAllEnvs())
  it('defaults off and enables only for exactly "1"', () => {
    expect(isFeatureEnabled('pulse_competitor_trust')).toBe(false)
    for (const value of ['0', 'true', '1 ', '']) {
      vi.stubEnv('FEATURE_PULSE_COMPETITOR_TRUST', value)
      expect(isFeatureEnabled('pulse_competitor_trust')).toBe(false)
    }
    vi.stubEnv('FEATURE_PULSE_COMPETITOR_TRUST', '1')
    expect(isFeatureEnabled('pulse_competitor_trust')).toBe(true)
  })
})
```

- [ ] **Run the RED command:**

```powershell
npm run test:unit -- __tests__/lib/competitor-evidence-sql.test.ts __tests__/lib/flags.test.ts __tests__/lib/answer-evidence-sql.test.ts
```

Expected: missing migration/view, missing `readCompetitorEvidence`, and unknown flag.

- [ ] **Implement migration 124 and the reader.** Build the two views from the spec's priority and eligibility rules. For unknown keys choose the earliest eligible observation's smallest trimmed spelling in `COLLATE "C"`, so labels are stable across windows. The migration has no table writes; its grants follow migration 123's role-safe pattern. Implement `readCompetitorEvidence` with ownership first, at most the scoped view reads for configured names and answers, explicit newest-first weeks, question text joined only after ownership, null only for a missing/foreign brand, and thrown database errors. `question` may be null when a legacy row has no readable question. Never query raw `pulse_metrics` for counts inside this reader.

- [ ] **Run the GREEN command:**

```powershell
npm run test:unit -- __tests__/lib/competitor-evidence-sql.test.ts __tests__/lib/flags.test.ts __tests__/lib/answer-evidence-sql.test.ts __tests__/security/tenancy-inventory.test.ts
```

Expected: PASS, including exact view grants and no raw answer columns.

- [ ] **Commit**

```powershell
git add -- supabase/migrations/124_pulse_competitor_evidence.sql lib/pulse/competitor-evidence.ts lib/flags.ts .env.example __tests__/lib/flags.test.ts __tests__/lib/competitor-evidence-sql.test.ts
git commit -m "feat(pulse): resolve scoped competitor evidence once"
```

## Task 2 · Canonical share of voice, CSV and combined report

**Files:**
- Modify: `lib/pulse/share-of-voice.ts`, `lib/reports/combined-view.ts`, `components/reports/CombinedReport.tsx`, `messages/en.json`, `messages/zh-HK.json`
- Modify tests: `__tests__/lib/share-of-voice.test.ts`, `__tests__/lib/competitor-evidence-sql.test.ts`, `__tests__/api/share-of-voice.test.ts`, `__tests__/reports/combined.test.ts`, `__tests__/components/combined-report.test.tsx`

**Interfaces:**
- Consumes `CompetitorEvidence`, `readCompetitorEvidence` and `isFeatureEnabled('pulse_competitor_trust')`.
- Keeps legacy `SovAnswer`, `buildShareOfVoice`, `shareOfVoiceCsv`, `readShareOfVoice(sql, accountId, clientId)` and existing exports compatible.
- Produces `buildCanonicalShareOfVoice(evidence: CompetitorEvidence): ShareOfVoiceView`; adds optional `ambiguous?: boolean` to `ShareOfVoiceView`; adds optional `ambiguous?: boolean` to the recorded `CombinedPulse` variant.
- Adds `shareOfVoice.ambiguous` to both message catalogues using the exact spec table; no duplicate copy key in another namespace.

- [ ] **Write canonical view tests** in `__tests__/lib/share-of-voice.test.ts`:

```ts
it('counts canonical competitors once per eligible answer and keeps zero denominators distinct', () => {
  const evidence: CompetitorEvidence = {
    brandName: 'Fixture Bank',
    configured: [
      { key: 'competitor:morgan stanley', label: 'Morgan Stanley' },
      { key: 'competitor:hsbc', label: 'HSBC' },
    ],
    weeks: ['2026-10-05'], ambiguous: true,
    answers: [
      { observationId: 'o1', week: '2026-10-05', platform: 'gpt-4o', promptId: 'p1', question: 'Which bank?', brandMentioned: true,
        competitors: [{ key: 'competitor:morgan stanley', label: 'Morgan Stanley', kind: 'competitor' }], ambiguous: false },
      { observationId: 'o2', week: '2026-10-05', platform: 'gpt-4o', promptId: 'p1', question: 'Which bank?', brandMentioned: false,
        competitors: [{ key: 'competitor:morgan stanley', label: 'Morgan Stanley', kind: 'competitor' },
          { key: 'other:citi', label: 'Citi', kind: 'other' }], ambiguous: false },
      { observationId: 'o3', week: '2026-10-05', platform: 'gpt-4o', promptId: 'p1', question: 'Which bank?', brandMentioned: false,
        competitors: [], ambiguous: true },
    ],
  }
  const view = buildCanonicalShareOfVoice(evidence)
  const ms = view.subjects.find(s => s.label === 'Morgan Stanley')!
  const hsbc = view.subjects.find(s => s.label === 'HSBC')!
  expect(ms.cells['2026-10-05'][ALL_PLATFORMS]).toEqual({ mentions: 2, answers: 3, share: 66.7 })
  expect(hsbc.cells['2026-10-05'][ALL_PLATFORMS]).toEqual({ mentions: 0, answers: 3, share: 0 })
  expect(view.subjects.filter(s => s.kind === 'competitor').map(s => s.label)).toEqual(['Morgan Stanley', 'HSBC'])
  expect(view.ambiguous).toBe(true)
})

it('exports the canonical row with the existing CSV columns and formula escaping', () => {
  const csv = shareOfVoiceCsv(buildCanonicalShareOfVoice(evidence))
  expect(csv).toContain('2026-10-05,all,Morgan Stanley,competitor,2,3,66.7')
  expect(csv).toContain("'=HYPERLINK(\"x\")")
})
```

Add assertions for an unknown `other` remaining separate, top-five other cap, configured zero-hit names, a zero-answer evidence producing no subject percentages/CSV data rows, and `ambiguous` being omitted for the legacy builder.

- [ ] **Write reader and consumer parity tests:**
  - In `__tests__/lib/competitor-evidence-sql.test.ts`, call `readShareOfVoice` with the PGlite adapter. With `FEATURE_PULSE_COMPETITOR_TRUST=1`, assert canonical counts/`ambiguous` and that the SQL includes the new views and excludes a conflicting row from the denominator. With the flag `0`, assert the legacy query path and no `pulse_answer_competitors`/`pulse_competitor_forms` query text. Use `vi.stubEnv` and restore after each test.
  - In `__tests__/api/share-of-voice.test.ts`, mock `readCompetitorEvidence` only for a flag-on case and assert JSON includes `view.ambiguous`, CSV includes the canonical row, `Cache-Control: no-store`, and 401/404/503 status contracts remain. Keep existing flag-off tests passing unchanged.
  - In `__tests__/reports/combined.test.ts`, build a `ShareOfVoiceView` with `ambiguous: true`, call `buildCombinedPulseView`, and assert canonical competitor counts/shares and `ambiguous: true` are carried; assert flag-off/legacy views do not gain the property.
  - In `__tests__/components/combined-report.test.tsx`, render `CombinedReport` with `pulse.ambiguous: true` in both locales and assert `shareOfVoice.ambiguous` is visible; assert false/absent renders no note.

- [ ] **Run the RED command:**

```powershell
npm run test:unit -- __tests__/lib/share-of-voice.test.ts __tests__/lib/competitor-evidence-sql.test.ts __tests__/api/share-of-voice.test.ts __tests__/reports/combined.test.ts __tests__/components/combined-report.test.tsx
```

Expected: missing `buildCanonicalShareOfVoice`, missing `ambiguous` field/copy and flag-on path still using raw counts.

- [ ] **Implement the canonical builder and flag branch.** Keep the old alias-map builder for flag-off only. The canonical builder takes resolved `CompetitorMention` labels and configured `CompetitorIdentity` names; it must not re-normalize aliases a second time. Preserve week/platform sorting, denominator math, `share` rounding, consecutive-week change rule, prompt grouping and top-five others. Add `ambiguous` only from canonical evidence. Implement `readShareOfVoice` to branch on the server flag after scope checking: on → evidence 8 weeks; off → existing queries/builder exactly. Carry `ambiguous` into `CombinedPulse` only when true and render the shared copy in `CombinedReport.tsx` (using the existing `shareOfVoice` message namespace, no hardcoded string).

- [ ] **Run the GREEN command plus report/API neighbors:**

```powershell
npm run test:unit -- __tests__/lib/share-of-voice.test.ts __tests__/lib/competitor-evidence-sql.test.ts __tests__/api/share-of-voice.test.ts __tests__/reports/combined.test.ts __tests__/components/combined-report.test.tsx __tests__/combined-report-page.test.tsx __tests__/lib/message-catalogue-parity.test.ts
```

Expected: PASS. Flag-off view has no `ambiguous` key; flag-on view has canonical counts and CSV parity.

- [ ] **Commit**

```powershell
git add -- lib/pulse/share-of-voice.ts lib/reports/combined-view.ts components/reports/CombinedReport.tsx messages/en.json messages/zh-HK.json __tests__/lib/share-of-voice.test.ts __tests__/lib/competitor-evidence-sql.test.ts __tests__/api/share-of-voice.test.ts __tests__/reports/combined.test.ts __tests__/components/combined-report.test.tsx
git commit -m "feat(pulse): use canonical competitors in benchmark, CSV and report"
```

## Task 3 · Canonical Monitor comparison and ambiguity UI

**Files:**
- Modify: `lib/pulse/competitor-evidence.ts`, `lib/workspace/load-owned-pulse.ts`, `lib/view-models/pulse.ts`, `lib/view-models/monitor-signals.ts`, `components/pulse/MonitorSignals.tsx`, `components/pulse/ShareOfVoiceBenchmark.tsx`, `tests/fixtures/monitor.ts`, `messages/en.json`, `messages/zh-HK.json`
- Create: `__tests__/lib/pulse-competitor-comparison.test.ts`
- Modify tests: `__tests__/lib/pulse-view.test.ts`, `__tests__/components/monitor-signals.test.tsx`, `__tests__/components/share-of-voice-benchmark.test.tsx`, `__tests__/lib/pulse-evidence-boundaries.test.ts`

**Interfaces:**
- Consumes `readCompetitorEvidence` and `CompetitorEvidence` from Task 1; flag from Task 1; canonical ambiguity copy from Task 2.
- Produces in `lib/pulse/competitor-evidence.ts`:

```ts
export type PulseCompetitorRow = {
  key: string | null; name: string | null; kind: 'brand' | 'competitor' | 'other'
  mentions: number; answers: number
}
export type PulseCompetitorComparison = {
  rows: PulseCompetitorRow[]; weeks: string[]; ambiguous: boolean
}
export function buildCompetitorComparison(evidence: CompetitorEvidence): PulseCompetitorComparison
```

- Changes `OwnedPulse.competitors?: PulseRead<PulseCompetitorComparison>` and `PulseView.competitors?: { state: 'ready' | 'error'; data: PulseCompetitorComparison }`.
- Changes `buildCompetitorBars(rows: PulseCompetitorRow[] | undefined)` to return `CompetitorBar[] | null` with `CompetitorBar = { key: string | null; name: string | null; kind: 'brand' | 'competitor' | 'other'; mentions: number; answers: number; share: number }`.
- Adds `pulseView.signals.competitors.scope` to both catalogues with the exact spec table; reuses `shareOfVoice.other` and `shareOfVoice.manage` rather than duplicating copy.

- [ ] **Write loader/comparison tests** in `__tests__/lib/pulse-competitor-comparison.test.ts`. Mock `server-only`, `@/lib/db` (return the minimal rows existing `pulse-view.test.ts` uses), and `readCompetitorEvidence` via `importOriginal`. Stub the flag per test and restore env.

```ts
it('uses one four-week evidence read only when enabled', async () => {
  vi.stubEnv('FEATURE_PULSE_COMPETITOR_TRUST', '1')
  const owned = await loadOwnedPulse({ clientId: CLIENT, withSignals: true, profile: { account_id: 'account-a' } })
  expect(readEvidence).toHaveBeenCalledExactlyOnceWith(expect.anything(), { accountId: 'account-a', clientId: CLIENT }, 4)
  expect(owned?.competitors?.data).toEqual({
    rows: [
      { key: null, name: null, kind: 'brand', mentions: 1, answers: 3 },
      { key: 'competitor:morgan stanley', name: 'Morgan Stanley', kind: 'competitor', mentions: 2, answers: 3 },
      { key: 'competitor:hsbc', name: 'HSBC', kind: 'competitor', mentions: 0, answers: 3 },
      { key: 'other:citi', name: 'Citi', kind: 'other', mentions: 1, answers: 3 },
    ],
    weeks: ['2026-10-05'], ambiguous: true,
  })
})

it('skips the evidence read when signals or the flag are off', async () => {
  await loadOwnedPulse({ clientId: CLIENT, profile: { account_id: 'account-a' } })
  expect(readEvidence).not.toHaveBeenCalled()
  vi.stubEnv('FEATURE_PULSE_COMPETITOR_TRUST', '0')
  const legacy = await loadOwnedPulse({ clientId: CLIENT, withSignals: true, profile: { account_id: 'account-a' } })
  expect(legacy?.competitors?.data.weeks).toEqual([])
  expect(legacy?.competitors?.data.ambiguous).toBe(false)
  expect(legacy?.competitors?.data.rows).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'competitor' })]))
})
```

Also assert evidence rejection yields `status: 'error'` (with empty comparison data, not a zero-answer sentence) and `buildCompetitorComparison` orders brand, configured subjects in configured order (including zero hits), then observed others by mentions/label. Update `__tests__/lib/pulse-evidence-boundaries.test.ts` to call `buildCompetitorBars(owned?.competitors?.data.rows)` and keep its raw flag-off expectations; add a flag-on case with the alias fixture if not already covered in Task 1/2.

- [ ] **Write rendered UI tests** in `__tests__/components/monitor-signals.test.tsx` and `share-of-voice-benchmark.test.tsx`.

```ts
const html = renderWithIntl(<MonitorSignals view={canonicalView} lang="en" now={now} />, 'en')
expect(html).toContain('Share of 3 eligible answers naming each brand, 2026-09-21 to 2026-10-12')
expect(html).toContain('Morgan Stanley')
expect(html).toContain('66.7% of answers')
expect(html).toContain(en.shareOfVoice.other)
expect(html).toContain(en.shareOfVoice.ambiguous)
expect(html).toContain('href="/en/dashboard/client-a/competitors"')
const reviewLink = (html.match(/<a [^>]*>/g) ?? []).find(tag => tag.includes('href="/en/dashboard/client-a/competitors"')) ?? ''
expect(reviewLink).toContain('min-h-11')
expect(reviewLink).toContain('focus-visible:')
```

Repeat with `zh-HK` actual messages and placeholders for scope. Assert a legacy comparison (`weeks: []`) still renders the old `caption` and has no ambiguity note/review link. In the benchmark test, assert `view.ambiguous` renders the shared note and existing editor link in both locales, and false/absent renders no note. Update `tests/fixtures/monitor.ts` to the new comparison shape; flag-off fixture should keep `weeks: []`.

- [ ] **Run the RED command:**

```powershell
npm run test:unit -- __tests__/lib/pulse-competitor-comparison.test.ts __tests__/components/monitor-signals.test.tsx __tests__/components/share-of-voice-benchmark.test.tsx
```

Expected: missing `buildCompetitorComparison`, old `competitors` array shape, absent scope copy/ambiguity note/review link.

- [ ] **Implement the comparison mapper, loader branch and UI.** In `loadOwnedPulse`, keep all non-competitor reads unchanged; branch only the `withSignals` competitor read on the flag. For flag-off, wrap the old rows into `{rows, weeks: [], ambiguous: false}` with existing raw behavior. `buildPulseView` carries the structured data. Add the pure mapper and bar conversion, then update `MonitorSignals` to show the canonical span/answer count only when weeks exist, mark `other` bars with existing `shareOfVoice.other`, and show a note + existing manage link for `ambiguous`. Update `ShareOfVoiceBenchmark` note without changing the existing CSV/editor link targets. Add only the two spec copy keys in both catalogues.

- [ ] **Run the GREEN command plus view/fixture neighbors:**

```powershell
npm run test:unit -- __tests__/lib/pulse-competitor-comparison.test.ts __tests__/lib/pulse-view.test.ts __tests__/components/monitor-signals.test.tsx __tests__/components/share-of-voice-benchmark.test.tsx __tests__/lib/pulse-evidence-boundaries.test.ts __tests__/lib/share-of-voice.test.ts __tests__/lib/message-catalogue-parity.test.ts
```

Expected: PASS. Flag-off fixtures remain the same shape after adapter mapping; flag-on shows canonical labels/counts and the note only when ambiguous.

- [ ] **Commit**

```powershell
git add -- lib/pulse/competitor-evidence.ts lib/workspace/load-owned-pulse.ts lib/view-models/pulse.ts lib/view-models/monitor-signals.ts components/pulse/MonitorSignals.tsx components/pulse/ShareOfVoiceBenchmark.tsx tests/fixtures/monitor.ts messages/en.json messages/zh-HK.json __tests__/lib/pulse-competitor-comparison.test.ts __tests__/lib/pulse-view.test.ts __tests__/components/monitor-signals.test.tsx __tests__/components/share-of-voice-benchmark.test.tsx __tests__/lib/pulse-evidence-boundaries.test.ts
git commit -m "feat(monitor): show canonical competitor comparisons with clear scope"
```

## Task 4 · Align weekly rollups and scope every caller

**Files:**
- Modify: `lib/pulse/summary.ts`, `app/api/pulse/run/route.ts`, `lib/pulse/runs/worker.ts`, `lib/pulse/runs/service.ts`, `lib/pulse/runs/saved-repair.ts`, `lib/pulse/runs/identity-repair.ts`
- Modify tests: `__tests__/lib/pulse-summary.test.ts`, `__tests__/lib/competitor-evidence-sql.test.ts`, `__tests__/lib/pulse-evidence-boundaries.test.ts`, `__tests__/lib/outreach/isolation.test.ts`, `__tests__/local-persistence/audit-remediation.test.ts`, `__tests__/integration/pulse-summary.test.ts`, `__tests__/integration/pulse-runs.test.ts`

**Interfaces:**
- Produces `computeWeeklySummary(sql, scope: PulseScope & { scanWeek: string }): Promise<WeeklySummaryResult>`; return shape unchanged.
- Caller bindings: API route uses the client row's `account_id`; worker uses `run.accountId`; service/saved-repair/identity-repair use `scope.accountId`.
- Consumes `pulse_answer_competitors` and `isFeatureEnabled('pulse_competitor_trust')`.

- [ ] **Write rollup contract tests.**
  - In `__tests__/lib/competitor-evidence-sql.test.ts`, seed the canonical three-answer fixture across two platforms, a conflict row, a retest and an ambiguous alias. With flag `1`, run `computeWeeklySummary(sql,{accountId:ACCOUNT,clientId:CLIENT,scanWeek:WEEK})`; assert aggregate `top_competitors` is `{ 'Morgan Stanley': 2 }`, platform tallies match, the ambiguous marker contributes no competitor, and a second call leaves one aggregate row. Compare `total_queries`, `brand_mentions`, `sov_score`, `avg_sentiment_score` after flag-on and flag-off runs: all equal. Assert wrong-account calls write zero rows and leave the real account's row unchanged in both flag modes.
  - In `__tests__/lib/pulse-summary.test.ts`, update `run()` to pass `{ accountId: 'account-1', clientId: 'client-1', scanWeek: '2026-01-07' }`. Add flag-on/off SQL-shape assertions:

```ts
expect(queries).toHaveLength(1) // one tagged statement per rollup in each mode
// flag on:
expect(statement).toMatch(/pulse_answer_competitors/)
expect(statement).not.toMatch(/unnest\s*\(\s*coalesce\s*\(\s*m\.competitors_mentioned/i)
expect(statement).toMatch(/account_id/)
expect(statement).toMatch(/on conflict \(client_id, scan_week, platform\) do update/i)
```

  Update every direct `computeWeeklySummary` test caller in the files list to pass the owning `accountId` (use the fixture's `scope.accountId` or `ACCOUNT` constant; never a new literal for an existing seeded account).

- [ ] **Run the RED command:**

```powershell
npm run test:unit -- __tests__/lib/pulse-summary.test.ts __tests__/lib/competitor-evidence-sql.test.ts __tests__/lib/pulse-evidence-boundaries.test.ts
```

Expected: old signature has no `accountId`; flag-on still groups raw competitor strings; ambiguous/conflict counts disagree; wrong-account protection absent.

- [ ] **Implement the account-scoped rollup and update all callers.** Keep `rolled` (brand totals, mention count, SOV score, sentiment average) unchanged from existing metrics logic; add account binding to the metrics source and competitor source in both modes. Flag on builds `top_competitors` from `pulse_answer_competitors` for the normalized week, excluding ambiguous markers, using distinct observation counts and the existing platform/aggregate grouping sets. Flag off keeps raw-array grouping. Do not use `unnest` in the same aggregate that computes `total_queries`. Update the five production callers to pass trusted account scope. Do not edit monthly movement, report snapshots or historical rows.

- [ ] **Run the GREEN command plus worker/outreach checks:**

```powershell
npm run test:unit -- __tests__/lib/pulse-summary.test.ts __tests__/lib/competitor-evidence-sql.test.ts __tests__/lib/pulse-evidence-boundaries.test.ts __tests__/lib/outreach/isolation.test.ts __tests__/api/pulse-run.test.ts
```

Expected: PASS. Both flag modes write one statement and identical brand KPI columns; canonical mode writes canonical competitor counts; wrong-account calls write nothing.

- [ ] **Commit**

```powershell
git add -- lib/pulse/summary.ts app/api/pulse/run/route.ts lib/pulse/runs/worker.ts lib/pulse/runs/service.ts lib/pulse/runs/saved-repair.ts lib/pulse/runs/identity-repair.ts __tests__/lib/pulse-summary.test.ts __tests__/lib/competitor-evidence-sql.test.ts __tests__/lib/pulse-evidence-boundaries.test.ts __tests__/lib/outreach/isolation.test.ts __tests__/local-persistence/audit-remediation.test.ts __tests__/integration/pulse-summary.test.ts __tests__/integration/pulse-runs.test.ts
git commit -m "fix(pulse): scope weekly competitor rollups to canonical evidence"
```

## Task 5 · Prove bilingual parity, accessibility and rollback

**Files:**
- Modify: `__tests__/components/app-shell-fixture.test.tsx`
- Create: `tests/e2e/competitor-trust.spec.ts`
- Create: `docs/ux/competitor-trust-acceptance.md`

**Interfaces:**
- Reuses the existing `AISO_SHELL_HTML_DIR`, `AISO_SHELL_CSS_PATH` and `scripts/ci/prepare-component-fixtures.mjs` path; no new workflow environment or production route.
- Adds fixture state `competitor-trust` for both languages using actual `MonitorSignals` and `ShareOfVoiceBenchmark` renderers/messages. The fixture shows the acceptance answer set: Morgan Stanley 2 of 3, HSBC configured with 0 of 3, one unlisted `other`, and an ambiguous alias note. The existing `monitor` state remains the flag-off/legacy comparison shape.

- [ ] **Write fixture assertions** in `__tests__/components/app-shell-fixture.test.tsx`:

```ts
it.each(['en', 'zh-HK'])('renders canonical competitor numbers with actual copy in %s', lang => {
  const html = STATES['competitor-trust'](lang)
  const messages = lang === 'en' ? en : zh
  const scope = messages.pulseView.signals.competitors.scope
    .replace('{answers}', '3').replace('{from}', '2026-09-21').replace('{to}', '2026-10-12')
  const mentions = messages.shareOfVoice.mentions_value
    .replace('{mentions}', '2').replace('{answers}', '3')
  expect(html).toContain(messages.shareOfVoice.ambiguous)
  expect(html).toContain(messages.shareOfVoice.other)
  expect(html).toContain('Morgan Stanley')
  expect(html).toContain(scope)
  expect(html).toContain(mentions)
  expect(html).not.toContain('pulseView.signals.competitors.scope')
  expect(html).not.toContain('shareOfVoice.ambiguous')
})
```

The exact copy assertion must use `messages.shareOfVoice.mentions_value` with `{ mentions: 2, answers: 3 }` rather than hardcoding English where the localized string is available. Assert the flag-off `monitor` fixture has `messages.pulseView.signals.competitors.caption`, no `shareOfVoice.ambiguous`, and no `competitor-trust` link.

- [ ] **Write `tests/e2e/competitor-trust.spec.ts`.** Read `${AISO_SHELL_HTML_DIR}/${lang}-competitor-trust.html` and build CSS; block all network. Loop over `en`/`zh-HK`, widths `[320, 390, 768, 1440]`, and `light`/`dark` (use `page.setViewportSize` and `page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })`). For each:
  - assert heading/landmark structure, one merged Morgan Stanley label per comparison, the configured zero-hit HSBC row, the other marker and both scope/ambiguous messages;
  - assert the ambiguity note uses shared `shareOfVoice.ambiguous`, the review link points to `/${lang}/dashboard/client-a/competitors`, and its bounding box is at least 44px high;
  - tab to the review link, assert focus-visible outline is not `none`; assert the benchmark has semantic `<table>`, caption/week and `mentions_value` text;
  - assert `document.documentElement.scrollWidth <= innerWidth`, no page errors and zero serious/critical axe findings;
  - load `${lang}-monitor.html` at the same viewport/theme and assert the legacy caption/absence of ambiguity copy (the visible flag-off rollback state).

- [ ] **Run the RED fixture command:**

```powershell
npm run test:unit -- __tests__/components/app-shell-fixture.test.tsx
```

Expected: missing `competitor-trust` state / undefined fixture. Do not change production code to make this fixture pass; it consumes Task 3 output.

- [ ] **Implement only fixtures and browser assertions**, then run the acceptance commands:

```powershell
$env:PATH=(Split-Path (Get-Command node -All)[1].Path)+';'+$env:PATH
npm run build
node scripts/ci/prepare-component-fixtures.mjs
$env:AISO_SHELL_HTML_DIR = '.next/component-fixtures/AISO_SHELL'
$env:AISO_SHELL_CSS_PATH = '.next/component-fixtures/build.css'
$env:E2E_FIXTURE_MODE = '1'
npm run e2e -- --project=chromium --project=mobile --workers=3 --timeout=90000 tests/e2e/competitor-trust.spec.ts
```

Expected: generated fixtures include `en-competitor-trust.html` and `zh-HK-competitor-trust.html`; every viewport/theme/locale passes axe and target/focus/reflow assertions.

- [ ] **Write `docs/ux/competitor-trust-acceptance.md`** with the candidate revision, applied migration/ledger/grants, exact commands and results, bilingual/width/theme/axe matrix, flag-off rollback exercise, and whether any hosted disposable integration was available. State explicitly that local PGlite/browser fixtures do not establish production adoption, conversion lift or a hosted migration. Include the stop conditions from the spec (any cross-tenant row, ambiguous attribution, changed brand KPI, retest in denominator, write on navigation or rewritten raw evidence).

- [ ] **Run final verification:**

```powershell
npm run typecheck
npm run lint
npm run audit:text
CI=1 npm run test:unit -- --maxWorkers=4
git diff --check
```

Expected: TypeScript, lint, text audit and full unit suite pass; only explicitly documented environment-gated skips. If an approved disposable Neon target is available, run the migration/ledger checks there separately; never point tests at production or a copied customer branch.

- [ ] **Commit**

```powershell
git add -- __tests__/components/app-shell-fixture.test.tsx tests/e2e/competitor-trust.spec.ts docs/ux/competitor-trust-acceptance.md
git commit -m "test(competitors): prove trustworthy numbers across locales and themes"
```

## Release sequence

1. Confirm the branch contains migration 123 and that 124 is still available; apply only `124_pulse_competitor_evidence.sql` on an approved disposable/preview Neon target and verify `security_invoker`, read-only role grants and that no evidence table changed.
2. Deploy with `FEATURE_PULSE_COMPETITOR_TRUST=0`. Exercise Today/Monitor, `/pulse/[clientId]`, share-of-voice JSON/CSV, combined report and a normal weekly rollup. Confirm old competitor output and no new view reads in flag-off logs.
3. Enable the flag on an approved pilot/preview containing the acceptance fixture. Verify the same eligible answer gives the same counts and denominator across all surfaces, zero-hit configured competitors show 0% only with a denominator, ambiguous aliases show the note/link and no attribution, and weekly rollup brand KPIs are unchanged.
4. Roll back by setting `FEATURE_PULSE_COMPETITOR_TRUST=0` and restarting the server. Live comparisons return to the legacy read path immediately. Already-recomputed canonical `top_competitors` remain valid saved rows; do not delete or rewrite them automatically. If a specific saved week needs old grouping, review and regenerate that week through the existing scoped recomputation path rather than a bulk backfill.
