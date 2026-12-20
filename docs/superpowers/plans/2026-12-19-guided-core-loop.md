# Guided Operating Loop — core loop implementation plan

**Goal:** ship Phase 2 behind `FEATURE_GUIDED_OPERATING_LOOP`: one Home next move, a
canonical Monitor, one Actions queue and one Work record with a shared timeline, with
every legacy brand alias redirecting to the canonical URL.

**Spec:** [Guided Operating Loop redesign](../specs/2026-12-19-guided-operating-loop-ux-redesign.md)
sections 3.3, 4.3, 5.1–5.4, 6.4–6.6 and Phase 2.

## Constraints

- All new behaviour is gated by `isFeatureEnabled('guided_operating_loop')`. The legacy
  SME flag and every flag-off page keep their current markup, URLs and tests.
- No database migration. No change to authorization, review separation of duties,
  delivery attestations, outcome semantics, entitlements or provider calls.
- Evidence shows only what stored reads support: `measured`, `partial`,
  `not_measured`, `unavailable`. Never infer a delivered, verified or measured state
  from an absent record.
- One primary action per view; 44 px touch targets; no horizontal overflow at 320 px;
  English and Traditional Chinese at parity.

## Tasks

- [x] **Contracts and pure adapters.** Extend `lib/operating-loop/contracts.ts` with the
  loop, work, timeline and evidence contracts. Add `lib/operating-loop/links.ts`
  (canonical href builders and legacy-href canonicalisation),
  `lib/operating-loop/redirects.ts` (allow-listed legacy to canonical redirects) and
  `lib/operating-loop/work.ts` (pure `TaskRow`/`Suggestion` to `WorkSummary`, loop
  summary and recent-change projections). Unit-test each mapping.
- [x] **Shared components.** Add `components/operating/`: `LoopSummary`, `WorkStatusPill`,
  `ActionCard`, `ActionQueue`, `MetricStrip`, `EvidenceDrawer` (Radix sheet),
  `WorkTimeline` and `ReviewDecisionPanel` (wraps the existing authority-checked
  `DecisionForm`). Extend `EvidenceBadge` with an optional detail trigger and
  `MetricStrip` never renders `null` as zero.
- [x] **Canonical navigation.** Point `buildOperatingNav`, `locateOperatingRoute`,
  `operatingBrandHref` and `safeReturnTo` at `/monitor`, `/monitor/{answers,
  competitors,questions,citations}`, `/actions`, `/actions/scan`,
  `/actions/scans/{scanId}` and `/actions/{workId}?view=`. Preserve scan and account
  context and keep brand switching free of foreign record IDs.
- [x] **Brand Home and Account Home.** Render the guided brand Home from the existing
  `WorkspaceHome`/`TodayView` projection: loop strip, one next-move `ActionCard`,
  recent changes from real task activity, at most three metrics, ROI/setup behind one
  disclosure and no Ask composer. One-brand `/dashboard` resolves to the canonical
  brand URL; multi-brand keeps the Phase 1 portfolio; zero brands keeps first-run
  setup. `?view=roi` renders the existing ROI section.
- [x] **Monitor.** Add canonical `monitor` routes reusing the existing authorized
  loaders/components (`Observations`, `Competitors`, question bank, citations) and a
  guided overview with evidence badge/as-of, visible platform-week matrix, competitor
  benchmark and alerts, raw detail behind one disclosure, and canonical links.
- [x] **Actions and Work.** Add `actions` queue (tasks + unsaved suggestions deduped,
  URL-backed state filter, recent scans) with save-suggestion → Work navigation,
  `actions/scan`, `actions/scans/[scanId]`, results layers for visibility/outcomes
  under their existing flags/entitlements, and `actions/[workItemId]` with one header
  and the six-view switcher around the existing `VersionWorkspace` state machine
  (hidden panels retain dirty state), timeline and review panel.
- [x] **Legacy redirects.** Convert `?step=` aliases and old brand pages (`observations`,
  `competitors`, `prompts`, `citations`, `opportunities`, `tasks`, `work-items`,
  `result`, `visibility`, `outcomes`, `pulse`) to guided redirect wrappers preserving
  allow-listed query context. Non-guided paths remain byte-identical.
- [x] **Bilingual copy and fixtures.** Add the `operatingLoop` message namespace to both
  catalogues. Extend the journey fixture with real guided Home, Monitor, Actions and
  Work components; add Vitest unit/render coverage and browser specs for both locales,
  desktop/mobile, dark/light, a11y and 320 px overflow.
- [x] **Release.** Run targeted tests, full unit suite, lint, typecheck, flagged build,
  component fixtures, browser journey specs and the text audit. Commit, open the draft
  PR, merge only with all checks green, then verify the Vercel production deployment and
  release receipt. Keep the production flag off and the Pulse schedule paused.

## Verification

- Unit suite: 12,223 passed, 19 skipped after updating the namespace parity
  guard (`__tests__/lib/message-catalogue-parity.test.ts`).
- New pure adapter and redirect coverage (`__tests__/lib/operating-loop.test.ts`) and
  bilingual render coverage (`__tests__/components/guided-core-loop.test.tsx`, 14 tests).
- `npm run typecheck`, `npm run lint` (0 errors), `npm run audit:text` clean.
- Flagged production build (`FEATURE_GUIDED_OPERATING_LOOP=1`) compiled and generated all
  canonical Monitor, Actions, scan and Work routes.
- Component fixtures: 31 files / 424 tests. Browser journeys: guided core loop 16/16
  across Chromium and mobile, English and Traditional Chinese, 320/390/1440 px, light/dark,
  axe-clean, no overflow; existing shell journey 30/30; app-shell and competitor-trust
  48/48; evidence drawer focus restoration and canonical save-suggestion → Work flow covered.
