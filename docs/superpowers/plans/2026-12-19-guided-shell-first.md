# Guided Operating Loop shell-first implementation plan

**Goal:** introduce the approved five-destination workspace behind an opt-in server flag, with Account and Brand profile as the initial proof surfaces.

**Architecture:** reuse the existing dashboard layout, chrome, navigation controls, and authorized pages. A pure operating navigation model supplies the successor links, location, and secondary navigation. Existing compact page variants provide compatible content during the transition.

**Spec:** [Guided Operating Loop redesign](../specs/2026-12-19-guided-operating-loop-ux-redesign.md), merged in PR #364, followed by the approved shell-first scope.

## Constraints

- `FEATURE_GUIDED_OPERATING_LOOP=0` by default. The successor takes precedence when both UI flags are enabled.
- Home, Monitor, Actions, Reports and Account are the five primary destinations in both languages. Assistant is a contextual entry to the existing conversation pages.
- Existing page paths and query contracts remain usable. The first slice uses these paths as compatibility destinations. Canonical URL migration is a subsequent slice.
- Preserve authorization, entitlements, trial states, billing, review controls, persisted records and the restricted platform staff view.
- One customer header, a single secondary navigation layer, keyboard-accessible mobile navigation, 44 px controls, and no horizontal page overflow.

## Tasks

- [x] Define the operating navigation and route location in `lib/operating-nav.ts`, and add translated labels to both message catalogs. Test all current dashboard paths, five primary destinations, selected scan context, and safe brand switching.
- [x] Add the successor flag to `lib/flags.ts` and `.env.example`. Select the successor chrome in the dashboard layout and share presentation mode with the existing embedded Studio and compact page variants.
- [x] Adapt `DashboardSidebar`, `TopBar`, `DashboardChrome` and the section navigation. Render account and brand settings as a coherent destination with links to the existing identity, facts, pages, and billing surfaces. Account Overview, Team and Integrations use the existing settings URL with an allow-listed `view` parameter. Preserve the Assistant links and grant-scoped staff presentation.
- [x] Define the four evidence states and a shared `EvidenceBadge`. Display the states in the internal component gallery before adopting them in the redesigned core loop.
- [x] Keep the intended Monitor, Actions or Reports destination through brand selection on multi-brand accounts. Test destination allow-listing, re-login and the rendered portfolio links.
- [x] Validate flag-off, legacy-only, successor-only and both-flags-on behavior. Exercise desktop and mobile, English and Traditional Chinese, with the existing shell fixture and browser harness. Run targeted navigation, shell and flag tests plus lint and typecheck.

## Verification

The local unit regression run passed 12,174 tests with 19 environment-gated skips. The targeted Account, navigation and shell suites passed after the final Account-view changes, and 127 tests passed for the follow-up brand-picker handoff. The full journey fixture passed 26 cases across Chromium and mobile, including the successor and legacy shells; the subsequent guided-only replay passed all 12 cases including the new picker checks. The flagged Next.js build compiled and generated its static pages, and the bilingual text audit was clean. Hosted preview validation requires an isolated authorized account before the successor is enabled for real users.
