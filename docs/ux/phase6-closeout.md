# Phase 6 closeout — prove and operate the loop

**Closeout cutoff · 22 December 2026 · `2026-12-22T15:14:02Z` (UTC)**

Related: [Phase 6 specification](../superpowers/specs/2026-12-22-phase6-prove-and-operate-the-loop.md) ·
[Phase 6 plan](../superpowers/plans/2026-12-22-phase6-prove-and-operate-the-loop.md) ·
[Phase 6.3/6.4 specification](../superpowers/specs/2026-12-22-phase6-closeout-competitor-identity.md) ·
[Phase 6.3/6.4 plan](../superpowers/plans/2026-12-22-phase6-closeout-competitor-identity.md) ·
[Phase 5 baseline and post-change window](phase5-baseline.md) ·
[Phase 6 step-friction baseline](phase6-friction-baseline.md) ·
[Phase 6 hosted acceptance register](phase6-hosted-acceptance.md) ·
[guided operating loop rollout runbook](../runbooks/guided-operating-loop-rollout.md)

Production build observed: `020ee7090d734aefb49fcc7e9eb258f4167acd46` (PR #386, Phase
6.3). Release receipt VERIFIED: 13 CI checks, deployment
`dpl_Egsyoxjg7nnYTERhogDmc3vSJgSx` READY on `aiso-kappa.vercel.app`, schema gate
recording all 125 shipped migrations (migration 127 latest), Worker schedules
`0 9 * * *`, `17 16 * * *`, `47 7 * * 1` unchanged, and **Pulse scheduled
collection paused**.

**Source:** read-only aggregate SQL against the production Neon project at the
cutoff, plus the hosted register status, the friction aggregate read, the
deterministic dead-end audit and the merged regression tests. Counts cover the
whole database (customer and internal/test rows; no customer-only split). No
customer names, emails, URLs, prompts, answers, report contents or keys are
included.

## What shipped in Phase 6

| Step | Release | Result |
| --- | --- | --- |
| 6.0 hosted acceptance kit | PR #383, merge `1fa69d11` | Runbook, validated six-row register (0/6 observed, blockers named), offline kit CLI and coverage reporting. Production receipt VERIFIED; 124 shipped migrations at that time. |
| 6.1 sealed funnel aggregates | PR #384, merge `d4273af7` | Migration 127 applied under explicit approval: tenant-less `funnel_daily_aggregates`, RLS enabled/no policies, `aeo_app` select/insert/update only; closed-vocabulary mapper, atomic upsert, best-effort route write, read-only CLI. Receipt VERIFIED. |
| 6.1 first dated read | PR #385, merge `28c663b8` | Recorded the first friction read at `2026-12-22T12:33:10.472Z`: 0 rows for UTC day `2026-12-22` via the read-only app role. |
| 6.2 monitoring pilot | **Not authorised** | Not started. No Worker schedule/config change and no provider spend; Pulse stays paused. |
| 6.3 reviewed competitor identity | PR #386, merge `020ee709` | Reviewed bilingual competitor merge at data level, atomic alias/domain union within existing caps, source archived, canonical read/rollup regression proved once per answer, bilingual editor review UI and browser matrix. Receipt VERIFIED. |

No new destination, module, presentation flag, analytics vendor or event
vocabulary was added in Phase 6. Migration 127 is the only Phase 6 migration and
remains the latest (125 shipped migrations recorded). Phase 6.3 added no
migration and rewrote no raw answer arrays, report snapshots or saved weekly
summaries.

## Dated comparison against Phase 5

| Measure | Phase 5 post-change (`03:19Z`) | Phase 6 closeout (`15:14Z`) | Evidence | Reading |
| --- | --- | --- | --- | --- |
| Accounts / brands / scans | 15 · 39 · 132 | 15 · 39 · **133** | `production-observation` | One additional scan since the Phase 5 window; no new accounts or brands. Not attributed to any release. |
| Brand creation range | first `2026-09-02T02:12:39Z` · last `2026-12-17T08:22:04Z` | same | `production-observation` | 0 brands created since the hosted register cutoff (`2026-12-22T10:02Z`). |
| First useful answer rate | 25 of 27 · **92.6%** | 25 of 27 · **92.6%** | `production-observation` | Same cohort weeks `2026-11-02`–`2026-12-07`, 25 useful at 2.7 h median. No post-release cohort has matured; do not attribute to the redesign. |
| Median hours to first useful answer | 2.7 h (25 brands) | 2.7 h (25 brands) | `production-observation` | Unchanged cohort; target remains “not above baseline” without a treatment claim. |
| Activation milestone reach | 15 accounts: `first_scan` 13 · `first_workspace` 11 · `first_source` 0 · `first_approved_work` 0 · `first_export` 0 · `first_declared_delivery` 0 | same | `production-observation` | No regression; hosted prerequisites still block the later milestones. Legacy `first_result` 7 · `first_improvement` 2 unchanged. |
| Return activity | 7-day 5/15 · 28-day 6/14 | not re-measured (cohort unchanged: 15 accounts, no new accounts) | `production-observation` / `unobserved` activity | One-day window; remains underpowered and not evaluable as a treatment effect. |
| Work progression | 5 work items · 2 versions · 0 decisions · 0 delivery events · 0 export events | 5 work items · 2 versions (2 submitted) · 0 decisions · 0 attestations · 0 withdrawals · 0 exports | `production-observation` | Unchanged; no approved or delivered work exists yet. |
| Delivery / outcome coverage | 0 delivery anchors; outcomes not evaluable | 0 active attestations; outcomes not evaluable | `production-observation` | Not zero success or zero failure — there is no delivery to measure. |
| Monthly close | 1 monthly report (`2026-11`, draft, 1 version), 0 reviews, 132 brand-month snapshots | same: 1 monthly draft (`2026-11`), 16 draft + 2 published scan reports, 0 reviews, 132 snapshots | `production-observation` | Monthly coverage target remains met only in the sense that every brand derives one state; current `2026-12` has no monthly report (39 `not_started` by the existing queue rule). |
| Step friction | runtime logs `unobserved`; new aggregate table first read 0 rows at `12:33:10Z` | **0 rows** for `2026-12-22` and all days in `funnel_daily_aggregates` at `15:14:02Z` | `production-observation` (aggregate only) | Instrument is live and readable; no accepted beacons recorded yet. Counts are directional and cannot prove absence of journeys. |
| Competitor identity | audit observed EN/ZH split (`Morgan Stanley` / `摩根士丹利`) as separate live rows | Reviewed merge implemented and regression proved (split → merge → count once, caps/tenancy/raw arrays preserved); production competitor rows untouched: 46 total, 1 archived, 2 with aliases, 46 with domains | `fixture` regression; production counts only | Defect fixed in the reviewed data path; no customer competitor rows were rewritten and no hosted merge exercise is claimed. |
| Hosted acceptance | 0 of 6 observed, all blocked | **0 of 6 observed, all blocked** | `unobserved` | Named prerequisites unchanged: isolated test owner, distinct approver, designated mailbox, confirmed Stripe test mode, controlled scan target. |
| Dead-end inventory | 0 unexplained fixture dead ends over 32 state rows | **0 unexplained fixture dead ends**; `phase5-dead-end-audit.test.tsx` 10/10 passed | `fixture` | Hosted state walk still `unobserved`. |
| Usability tasks | fixture walkthroughs complete; hosted `unobserved` | unchanged | `fixture` / `unobserved` | No human timings without isolated test accounts. |

## Prioritized findings

| # | Finding | Evidence | Severity | Action |
| --- | --- | --- | --- | --- |
| 1 | Hosted write-side acceptance remains unobserved: scan creation, onboarding to Home, independent approval, delivery/outcome, email receipt and test-mode payment are 0/6 with named blockers. | Hosted register status at closeout; all five prerequisites still missing/unconfirmed. | High (evidence gap) | Hold product conclusions; hand off the isolated test owner, distinct approver, designated mailbox, confirmed Stripe test mode and controlled scan target. Do not read unrelated mail, use real customer accounts or charge live cards. |
| 2 | Step friction aggregates are readable but empty. | `funnel_daily_aggregates`: 0 rows at `2026-12-22T15:14:02Z`; CLI read with the read-only app role succeeded. | Medium (measurement maturity) | Keep collecting accepted `/api/funnel-events` beacons; re-read after traffic. Do not invent a friction fix from an empty one-day table. |
| 3 | The bilingual competitor split defect is fixed in the reviewed data path but not exercised on a hosted account. | 6.3 PGlite split → merge → count-once regression; Playwright Chromium/mobile en + zh-HK; production counts only (no names). | Medium (resolved in fixture; hosted unobserved) | Keep the reviewed merge; verify on the isolated hosted test workspace when prerequisites exist. No fuzzy/automatic merge. |
| 4 | Outcome coverage is not evaluable because no approved delivery anchor exists. | 0 decisions, 0 attestations, 0 withdrawals; 5 work items remain drafting/awaiting. | Informational | Do not report 0% or 100%; the hosted approval/delivery journey is the prerequisite. |
| 5 | One additional scan appeared while accounts, brands and cohort measures stayed flat. | 133 scans vs 132 at Phase 5; 0 new accounts/brands since register cutoff. | Informational | Record as volume only; do not attribute it to any release or redesign. |

## Decisions

- **Pulse remains paused; 6.2 is not authorised.** No monitoring pilot start,
  Worker schedule/config change or provider spend occurred. A later 6.2 decision
  still requires explicit approval, a budget cap, a bounded cohort, per-run
  coverage/failure counts and a verified stop path.
- **No new surface, feature flag, event name, migration or Worker change was
  added by 6.3/6.4.** Migration 127 stays the latest applied migration; 125
  shipped migrations are recorded.
- **No hosted row was upgraded.** All six rows stay `blocked` with their named
  prerequisites; fixture and read-only evidence never upgrade hosted acceptance.
- **No customer competitor or evidence data was rewritten.** The 6.3 merge is a
  member-reviewed action on saved competitor rows; production counts show the
  table shape only (46 total, 1 archived, 2 with aliases, 46 with domains).
- **No live charge, unrelated mailbox read, copied session token or customer
  account write occurred.**

## Recommendation for the next phase

Finish the **hosted acceptance prerequisite pass before any further product
change**. The UX loop is built and its reviewed competitor-identity defect is
fixed, but the evidence still says the loop is not yet operated by isolated
users: 0/6 hosted rows, no approved/delivered work, no outcome anchor and no
accepted friction beacons yet. Supply the isolated test owner, distinct
approver, designated test mailbox, confirmed Stripe test mode and controlled
scan target; run the six hosted rows in `en`/`zh-HK` at desktop/mobile; re-read
`funnel_daily_aggregates` after real traffic; and take a mature post-release
cohort read. Keep Pulse paused until a separate monitoring-pilot decision with a
budget cap and stop path is explicitly approved.

## Release receipts

| PR | Merge commit | Deployment | Migrations recorded | Worker schedules |
| --- | --- | --- | --- | --- |
| #383 | `1fa69d110e01ede404568579b3e78b5d0b2b0179` | `dpl_2Z3t3hCdc3U1JAwBEowS8YM8JMsH` READY | 124 | `0 9 * * *`, `17 16 * * *`, `47 7 * * 1` |
| #384 | `d4273af7f42391990f1192c63813bd3e65fa4539` | `dpl_CAtHPCi9PGCec89Cw55C7kyTXJPu` READY | 125 | unchanged |
| #385 | `28c663b8e5571c14c5dfafbe73958988e0b34463` | `dpl_EVdHLrNK8fLTYB1ZsW4PQiPoE2Vx` READY | 125 | unchanged |
| #386 | `020ee7090d734aefb49fcc7e9eb258f4167acd46` | `dpl_Egsyoxjg7nnYTERhogDmc3vSJgSx` READY | 125 | unchanged |

All receipts were VERIFIED with tested merge tree, 13 successful CI checks,
READY production alias and the schema gate recorded. This closeout branch is
documentation only and carries no runtime change.
