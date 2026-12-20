# Guided Operating Loop — Phase 3 implementation plan

**Goal:** complete the total journey behind `FEATURE_GUIDED_OPERATING_LOOP`: acquisition
pages that tell one loop story, one account Reports library + wizard + `ReportDocument`
renderer, and one Assistant entry with a contextual dock and full-screen `/assistant`
view (no parallel Studio shell).

**Spec:** [Guided Operating Loop redesign](../specs/2026-12-19-guided-operating-loop-ux-redesign.md)
sections 3.3, 4.1–4.4, 5.5–5.8, 6.7–6.8 and Phase 3.

## Constraints

- All URL/navigation/acquisition changes are gated by `isFeatureEnabled('guided_operating_loop')`.
  Flag-off legacy pages, loaders and tests stay intact; existing API routes are not renamed.
- No database migration. No change to report approval/publish/share authority, Stripe
  checkout, scan entitlement, onboarding ownership or Assistant capability flags
  (`conversation_studio`, live/MCP/streaming).
- Public/share report modes carry no edit or private controls; prices state `US$` and
  monthly cadence before checkout; unknown usage stays unknown.
- One primary action per view, 44 px touch targets, no horizontal overflow at 320 px,
  English and Traditional Chinese parity.

## Tasks

- [x] **Links and redirects.** Extend `lib/operating-loop/links.ts` and
  `redirects.ts` with canonical Reports routes (`/dashboard/reports`,
  `/dashboard/reports/new`, `/dashboard/reports/[reportId]`,
  `/dashboard/reports/combined/[clientId]`, `/dashboard/reports/monthly/[clientId]`,
  `/dashboard/reports/executive/[clientId]`) and Assistant routes
  (`/dashboard/[clientId]/assistant`, `?panel=history|weekly|documents|tools`,
  `/assistant/connections`). Add a pure Assistant context/panel helper. Update
  `buildOperatingNav`, `locateOperatingRoute`, `operatingBrandHref`, `operatingBrandId`,
  `toGuidedHref`, `safeReturnTo` and unit tests.
- [x] **Report renderer and wizard.** Add `components/reports/ReportDocument.tsx`
  (single print/preview/public/share shell with brand header, period, state, watermarked
  sample mode, safe actions, print support and section fallback) and
  `components/reports/ReportWizard.tsx` (four-step state machine: type → brand/period →
  sections → preview, validation/back/pending, one primary action). Unit/render test both.
- [x] **Account Reports library and canonical pages.** Add `/dashboard/reports` library
  (brand/type/period filters via URL, single `Create report` primary action, scan/monthly
  rows from existing services, `?view=this-month` → existing month queue). Add canonical
  new/edit/combined/monthly/executive pages reusing existing authorised loaders and
  `ReportBuilder`/monthly/enterprise components; wrap document views in `ReportDocument`.
  Convert legacy report routes to guided redirect adapters preserving `scanId`, `m`,
  `report`, `kind` context. Update legacy combined route and `this-month`.
- [x] **Assistant.** Add `AssistantDock` (secondary TopBar trigger with context chip,
  Radix sheet on mobile/anchored panel on desktop, focus restore, explicit link to full
  screen, history and connections). Add `/dashboard/[clientId]/assistant` (+ panels and
  `connections`) reusing the existing `ConversationStudio` loader/state and
  `StudioSecondaryViews` without `StudioShell`. Convert all Studio routes to guided
  redirect adapters. Update TopBar/brand-switcher Assistant links to `/assistant`.
- [x] **Acquisition.** Behind the guided flag: render `/{lang}/sample-report` through
  `ReportDocument` (watermark sample, no edit controls, one scan CTA); add loop-stage
  framing to `/scan`, `/how-it-works` and the landing hero; align result's single
  save/continue path and onboarding's scan-preserving handoff; make pricing's existing
  US$ monthly distinction explicit with one loop-fit statement. Keep flag-off markup
  unchanged.
- [x] **Tests and release.** Bilingual `operatingLoop` copy additions. Extend unit,
  render and browser fixtures for reports library/wizard/document and Assistant dock;
  ensure the full scan → result → claim → onboarding → Brand Home journey still passes.
  Run typecheck, lint, text audit, full unit suite, flagged build, component fixtures,
  browser specs and CI; merge only with every check green, then verify production
  deployment and the release receipt (flag off in production, Worker schedules unchanged).

## Verification

- Full unit suite: 12,251 passed, 19 skipped, zero failures.
- New pure tests for report/assistant links, redirects, context derivation and wizard
  validation, plus bilingual render coverage for `ReportDocument`, `ReportWizard`,
  `AssistantDock`, guided `SampleReport` and `GuidedLoopExplainer`.
- `npm run typecheck`, `npm run lint` (0 errors), `npm run audit:text` clean.
- Flagged production build (`FEATURE_GUIDED_OPERATING_LOOP=1`) compiled every canonical
  Reports, monthly, combined, executive, Assistant and acquisition route.
- Component fixtures: 31 files / 424 tests.
- Phase 3 browser journeys: 16/16 (Chromium + mobile, en/zh-HK, 1440/390 px, dark/light,
  axe-clean, no overflow) covering Reports library, four-step monthly wizard → report
  document, combined document print/return, guided sample report, Assistant dock focus
  restoration → full Assistant panels → connections.
- Phase 1/2 journeys re-verified: 46/46 (`ux-journey` + `guided-core-loop`).
