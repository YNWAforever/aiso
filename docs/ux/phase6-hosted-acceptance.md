# Phase 6 hosted acceptance register

**Opened · 22 December 2026 · cutoff `2026-12-22T10:02:00.000Z`**

Machine-readable source of truth:
[`phase6-hosted-acceptance.json`](phase6-hosted-acceptance.json) — validated by
`node scripts/acceptance/hosted-kit.mjs validate` and summarised by
`node scripts/acceptance/hosted-kit.mjs status`.
Procedure: [hosted acceptance runbook](../runbooks/hosted-acceptance.md).

Evidence class for an exercised row is `hosted-test`. A fixture pass or a
read-only production check never upgrades a hosted row. Build observed at
register creation: `3244d9ff` (Phase 5.4 closeout; production receipt verified,
124 migrations, Worker schedules unchanged, Pulse paused).

## Prerequisites at register creation

| Prerequisite | State | Note |
| --- | --- | --- |
| `isolated_test_owner` | `missing` | No dedicated isolated test-owner account or session is connected; the shared real-brand account is never used for writes. |
| `distinct_approver` | `missing` | No second test identity has been invited through the supported flow and granted approver access only on the test workspace. |
| `designated_mailbox` | `missing` | No designated test mailbox is connected for sign-in and delivery receipt. |
| `stripe_test_mode` | `unconfirmed` | Production Stripe key mode is unconfirmed; no test-mode checkout or webhook has been attempted. |
| `controlled_scan_target` | `missing` | No controlled scan domain or approved fixture target has been supplied for hosted scan creation. |

## Rows

| Row | Title | Status | Observed attempts | Blocker |
| --- | --- | --- | --- | --- |
| `scan_creation` | Scan creation | `blocked` | 0 | Isolated test-owner session and controlled scan target not supplied. |
| `onboarding_to_home` | Onboarding to Home | `blocked` | 0 | Fresh isolated test-owner sign-in and designated mailbox access required. |
| `independent_approval` | Independent approval | `blocked` | 0 | Two distinct isolated test identities (owner and approver) required. |
| `delivery_and_outcome` | Delivery and outcome | `blocked` | 0 | Approved test version and isolated owner session required. |
| `email_delivery` | Email delivery | `blocked` | 0 | Designated test mailbox not connected; no unrelated mailbox may be read. |
| `payment_test_mode` | Payment test mode | `blocked` | 0 | Stripe test mode unconfirmed and no isolated test checkout authorized. |

**Observed: 0 of 6 rows.**

`node scripts/acceptance/hosted-kit.mjs status` also reports per-row locale ×
viewport coverage (`en`/`zh-HK` × `desktop`/`mobile` = 4 cells, judged by the
latest attempt in each cell; `fullyCovered` in `--json`). Observed status and
full coverage are distinct: one passing attempt yields `observed-pass` with
`1/4 cells passing`, never full coverage.

## Attempt log

No hosted attempt has been recorded yet. When an attempt is run, append it to
the JSON register under the row's `attempts` with `row`, `utc`, `buildSha`,
`locale`, `viewport`, `actor`, `result` and a private `evidenceRef`, then update
the row `status` and this table, run
`node scripts/acceptance/hosted-kit.mjs validate`, and commit only the redacted
register — never session cookies, magic links, passwords, full email addresses
or mailbox contents.

## Update rule

Append-only history: an observed result is never deleted, and an `observed-fail`
becomes `observed-pass` only by adding a later dated attempt that shows the fix.
Rows stay `blocked` or `unobserved` with their exact blocker until the
prerequisite is supplied. Pulse scheduled collection remains paused and is
recorded as an operating condition, not a failure.
