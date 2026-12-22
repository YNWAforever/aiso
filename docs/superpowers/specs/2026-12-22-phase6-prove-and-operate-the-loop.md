# AISO Phase 6 — Prove and operate the loop

**Design for implementation · 22 December 2026**

Related: [Phase 5 spec](2026-12-21-phase5-first-value-to-measured-outcome.md) ·
[Phase 5 baseline and post-change window](../../ux/phase5-baseline.md) ·
[guided operating loop rollout runbook](../../runbooks/guided-operating-loop-rollout.md) ·
[hosted acceptance runbook](../../runbooks/hosted-acceptance.md)

Baseline: `main` at `3244d9ff` (PR #382, Phase 5.4 closeout). Production runs
`3244d9ff` on `aiso-kappa.vercel.app` with 124 recorded migrations, Worker
schedules `0 9 * * *`, `17 16 * * *` and `47 7 * * 1`, and **Pulse scheduled
collection paused**. Phase 5 verified the structural UX in fixtures (0
unexplained dead ends over 32 state rows) and recorded the first post-change
window.

## 1. Why this phase exists

Phase 5 made one coherent product: one shell, five destinations, one Work
record, one timeline, one report renderer and a months close queue. The
evidence at closeout shows the loop is **built but not yet operating**:

1. **No completed loop exists in production records.** 5 work items, 2 versions,
   **0 decisions, 0 deliveries, 0 outcomes** (`drafting` 3, `awaiting_review` 2);
   1 monthly report (`2026-11`) still `draft`, **0 reviews, 0 published**; no
   report started for the current month `2026-12` across 39 brands.
2. **Activation stops at the workspace.** `first_scan` 13/15,
   `first_workspace` 11/15, then `first_source`, `first_approved_work`,
   `first_export` and `first_declared_delivery` are all 0. First useful answer
   is 25/27 (92.6%) at 2.7 h median; return activity 7-day 5/15, 28-day 6/14.
3. **The sensing loop is paused.** The Worker has no Pulse tick, so no new
   AI-visibility observations are collected; outcome coverage is not evaluable
   because there is no delivery anchor.
4. **The proof gap is external.** 0 of 6 hosted write-side journeys are
   observed; step friction is `unobserved` because `[funnel]` events are only
   written to runtime logs the approved read path cannot query.

The Phase 5 closeout therefore recommends a narrow **hosted acceptance and
measurement pass** before any new product surface. This phase is that pass plus
the one already-evidenced data-trust fix (competitor identity across scripts).

## 2. Goals and non-goals

**Goals**

- Make the six hosted write-side journeys executable and recordable as
  `hosted-test` evidence under the Phase 5 §7 isolation conditions, with one
  repeatable kit and a dated register.
- Make step friction measurable from the product's own durable data: the
  existing sealed closed-enum events become daily aggregates by event, locale
  and coarse variant. No identifiers, URLs, answers, prompts or report content.
- Fix the already-observed data-trust defect in competitor identity
  (English/Chinese aliases split into separate competitors) if 6.0/6.1 do not
  change its priority, and otherwise fix only friction or dead ends observed in
  6.0/6.1.
- Close Phase 6 with a dated comparison against the Phase 5 targets and a
  written recommendation.

**Non-goals (authorised scope for 6.0–6.1)**

- **Pulse stays paused.** The monitoring pilot (6.2) is drafted but **not
  authorised**: no Worker schedule change, no provider spend, no collection
  started. It needs a separate explicit decision plus a budget cap.
- No new destination, module, presentation flag, analytics vendor or sixth
  surface.
- No new event names: the existing closed `FUNNEL_EVENTS` / `GUIDED_EVENT_SPECS`
  vocabulary is the contract. No backfill of historical logs.
- No tenant-data rewrite, no customer-account writes, no live charge, no
  unrelated mailbox access, no copied session tokens or magic links.

## 3. Journeys and done states

| Journey | Path | Done when |
| --- | --- | --- |
| Hosted acceptance | isolated test owner + distinct approver + designated mailbox + confirmed Stripe test mode → six rows | each row has dated `hosted-test` evidence, or stays `blocked` with its named prerequisite |
| Step friction measurement | sealed `[funnel]` event → daily aggregate row → read query / CLI | counts by event, locale, UTC day and coarse variant are readable; no identifier is stored; a dated first read exists |
| Data trust | competitor aliases across scripts → one canonical competitor | an answer counts once per canonical competitor; regression test proves the EN/ZH alias split is closed |
| Close | Phase 5 targets vs dated Phase 6 read | comparison dated, dead-end audit rerun, prioritised findings and next recommendation |

## 4. Shared contracts

### 4.1 Hosted acceptance kit and register

- **Evidence class** `hosted-test` only for an exercise on an isolated hosted
  account against the deployed build. A fixture pass or read-only production
  check never upgrades a hosted row.
- **Isolation conditions** are Phase 5 §7 unchanged: dedicated isolated test
  owner (never the shared real-brand account); a second distinct identity
  invited through the supported flow and granted approval access only on the
  test workspace; designated test mailbox only; Stripe confirmed **test mode**
  before checkout with test cards only; a controlled scan target; Pulse paused.
- **Record fields per attempt:** UTC timestamp, deployed build SHA (confirmed by
  the release receipt, never a mutable alias), row id, locale (`en`, `zh-HK`),
  viewport (`desktop`, `mobile`), actor role (`owner`, `approver`, `client`),
  result (`pass` or `fail`) and a private evidence pointer. Never record
  cookies, tokens, magic links, passwords, full email addresses or mailbox
  content in the repository, logs or PR descriptions.
- **Status vocabulary:** `unobserved`, `blocked`, `observed-pass`,
  `observed-fail`. An `unobserved` or `blocked` row carries a named blocker;
  an observed row carries at least one attempt entry; `blocked` is a named
  missing prerequisite, not a failure. A row may be `observed-pass` for one
  locale/viewport and still have open attempts elsewhere; the register records
  attempt coverage per row. Status reports passing locale × viewport cells
  separately from the attempt count, so one passing attempt never reads as
  full coverage.
- **Source of truth** is a machine-readable register
  (`docs/ux/phase6-hosted-acceptance.json`) validated by the kit script, with a
  human-readable counterpart (`docs/ux/phase6-hosted-acceptance.md`). The kit
  refuses malformed entries, unknown row ids or fields, missing attempts on an
  observed row, missing blockers on an unobserved/blocked row and any
  secret-looking field.
- **Rows:** `scan_creation`, `onboarding_to_home`, `independent_approval`,
  `delivery_and_outcome`, `email_delivery`, `payment_test_mode` — the six
  Phase 5 hosted rows, unchanged.

### 4.2 Sealed funnel aggregates

- **Storage:** a new additive table `public.funnel_daily_aggregates` (migration
  `127`) keyed by `(day, name, locale, variant)` with a positive `hits` count.
  - `day` is the UTC calendar date assigned by the server when the event is
    received; never supplied by the client.
  - `name` and `locale` come from the existing closed enums (`FUNNEL_EVENTS`,
    `FUNNEL_LOCALES`).
  - `variant` is a canonical, sorted `key=value&…` string of the event's closed
    fields (`GUIDED_EVENT_SPECS[name]` plus optional `durationBucket`, or
    `provider`/`errorCode` for core funnel events). It length-caps at 240
    characters.
  - **Never stored:** `attemptId`, `scanHash`, URLs, emails, prompts, answers,
    report contents, IPs, cookies or any raw identifier. `scanHash` is excluded
    because it is per-scan and would create per-scan buckets rather than an
    aggregate.
- **Write path:** after the existing body validation and rate limit, the
  `/api/funnel-events` route keeps its log line and upserts one aggregate row.
  - Rejected (400), malformed and rate-limited (429) requests write nothing.
  - If the rate limiter itself cannot decide, the existing fail-open path keeps
    the runtime log line but skips the aggregate write, so a limiter outage
    cannot open an unmetered database write path.
  - The aggregate write is best-effort: a database failure never changes the
    beacon response (still 200 `{ ok: true }`), never logs the payload, and
    only records a safe marker (`[funnel] aggregate-failed`).
  - Increment is an atomic `insert … on conflict do update set hits = hits + 1`.
    No read-modify-write from the app.
  - Aggregate coverage in 6.1 is accepted `/api/funnel-events` beacons (core
    and guided client events). Server-emitted `guided_legacy_redirect` lines
    from `lib/operating-loop/redirect-telemetry.ts` remain runtime-log only
    and are not counted in `funnel_daily_aggregates`.
- **Read path:** a server-only read helper filters by date range and returns
  aggregate rows ordered by day, event, locale, variant; a small operator CLI
  prints the same table (text or JSON). Counts are directional only: beacons
  are sampled/droppable, rate-limited at the existing ceiling, and carry no
  cross-session identity or causality.
- **Privileges and RLS:** RLS enabled with no policies (project convention);
  `public`, `anon`, `authenticated`, `service_role` revoked; `aeo_app` granted
  `select, insert, update` only. The table is deliberately tenant-less (an
  aggregate over anonymous beacons) and is not a tenant table.
- **Retention:** daily aggregates are kept; no destructive cleanup is added
  without a separately agreed retention rule.
- **No new events:** the existing closed event vocabulary is the contract. If
  the aggregate cannot answer a question later, a new enum value is proposed
  with a redaction test and a stated limit — never a free-text field.

### 4.3 Competitor identity across scripts (6.3, only if still evidenced)

- Case-folding and NFKC normalisation already exist (`pulse_competitor_forms`).
  English/Chinese aliases of the same competitor still split into separate
  rows (`Morgan Stanley` / `摩根士丹利`). Resolution belongs at competitor data
  level as a reviewed alias identity: one canonical competitor per identity,
  counted once per answer, no fuzzy transliteration in presentation and no
  merge without reviewed aliases.
- 6.3 starts from a failing regression test; if 6.0/6.1 produce a
  higher-impact friction or dead end, that outranks this fix and the change is
  recorded.

### 4.4 Monitoring pilot (6.2 — drafted, NOT authorised)

Drafted for a later decision only. Re-enabling Pulse needs explicit
authorization plus a provider budget cap, a bounded cohort (test/internal
brands first), per-run coverage and failure counts, and a verified stop path.
Until then the Worker config, schedules and `PULSE_COLLECTION_PAUSED` state
stay exactly as they are.

## 5. Measurement contract

The Phase 5 measures and evidence classes stand. New or extended rows:

| Measure | Source of truth | Definition and limit |
| --- | --- | --- |
| Step friction | `funnel_daily_aggregates` | Counts and duration buckets by event, locale, UTC day and closed variant. Directional only; beacons drop, are rate-limited and carry no attempt identity, so they measure activity volume, not unique users or completion rates. |
| Hosted acceptance | `docs/ux/phase6-hosted-acceptance.json` / `.md` | Six rows × `en`/`zh-HK` × desktop/mobile. Evidence class `hosted-test`; blockers named while prerequisites are missing. |
| Competitor identity | `pulse_competitor_forms` / competitor read | One canonical competitor per reviewed identity; an answer counts once. Checked by regression fixture. |
| Dead-end inventory | deterministic state audit | Same 32-state fixture walk as Phase 5.4, re-run at each release. |

No new event vocabulary is added in 6.0 or 6.1.

## 6. Phased delivery

| PR | Scope | Exit evidence | Rollback |
| --- | --- | --- | --- |
| **6.0 Hosted acceptance kit** | Spec + phased plan; runbook; validated six-row register; kit CLI; prerequisite audit | register validates; CLI status shows 0/6 observed with named blockers; runbook steps; tests for validation; docs-only runtime | Docs and tooling only; no runtime change |
| **6.1 Sealed funnel aggregates** | Migration 127; pure aggregate bucket mapping; server-only upsert + read helper; route best-effort write; operator CLI; tests; dated first friction read | migration recorded and schema gate green; unit/route/redaction/PGlite tests; no identifiers stored; first dated read (counts at table creation, likely 0 until traffic) | Route change revertible to log-only; table additive and invisible if unused |
| **6.2 Monitoring pilot** | **Not authorised** — requires explicit approval and budget cap | — | — |
| **6.3 Evidence-backed fixes** | Competitor identity alias model first; then top friction from 6.0/6.1 | failing test RED→GREEN; before/after measurement | deploy revert |
| **6.4 Close Phase 6** | Dated comparison against Phase 5 targets, hosted register update, dead-end rerun, recommendation | dated baseline/post-change table, zero unexplained dead ends, written next-scope | docs only |

Each code PR ships through a draft PR; all required checks must be green
before merge; the production merge is verified by the release receipt (tested
merge tree, 13 CI checks, READY production alias, recorded migrations, unchanged
Worker schedules). Migration 127 is additive and is applied under the normal
migration approval before the production build depends on it; the schema gate
fails a production build whose shipped migration is not in the ledger.

## 7. Hosted test conditions

Same conditions as Phase 5 §7, unchanged:

- An isolated dedicated test owner account, never the shared production account
  that contains real customer brands. A distinct approver identity is invited
  through the supported flow and granted approval access only for the test
  workspace.
- The designated test mailbox is accessible for sign-in and delivery receipt; no
  unrelated mailbox messages are read and no credentials or session tokens are
  copied into the repository or logs.
- Stripe is confirmed in **test mode** before any checkout; use only test cards
  and test prices with no live charge. Payment simulation or an unverified mode
  is labelled as such, not as completed production billing.
- Scan creation uses a controlled test domain or approved fixture target, not a
  real customer property or a hostile target.
- Pulse collection stays paused unless the user separately authorises a run.

When a condition is missing, the row stays `blocked` or `unobserved` with its
named blocker. A local fixture pass or a read-only production check never
upgrades a hosted write step.

## 8. Acceptance and exit criteria

- `npm run typecheck`, `npm run lint` (no new warnings), `npm run audit:text`,
  full unit suite, production-mode build and regenerated fixture suite pass.
- Affected Playwright suites pass in Chromium and mobile in `en` and `zh-HK`;
  no regression in separation of duties, tenant/brand scoping, signed report
  review/share, delivery withdrawal, outcome admissibility or billing authority.
- Hosted register validates and every row is either `hosted-test` observed or
  explicitly `blocked`/`unobserved` with a named prerequisite.
- `funnel_daily_aggregates` contains no identifier column; migration recorded;
  aggregate write never changes a beacon response; read returns counts and
  coarse duration buckets by event, locale and day; a dated first read exists.
- Phase 6 ends with a dated comparison against the Phase 5 targets and a short
  written recommendation. Pulse scheduled collection remains paused; no new
  destination, module, presentation flag or vendor.
