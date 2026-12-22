# Hosted acceptance runbook (Phase 6)

The six hosted write-side journeys from Phase 5 must be observed on an
**isolated hosted test workspace** against the deployed build before any of
them is called passed. The dated register is
[`docs/ux/phase6-hosted-acceptance.json`](../ux/phase6-hosted-acceptance.json)
and its readable twin
[`docs/ux/phase6-hosted-acceptance.md`](../ux/phase6-hosted-acceptance.md).

Validate or summarise the register with:

```bash
node scripts/acceptance/hosted-kit.mjs validate
node scripts/acceptance/hosted-kit.mjs status
node scripts/acceptance/hosted-kit.mjs status --json
node scripts/acceptance/hosted-kit.mjs preflight
node scripts/acceptance/hosted-kit.mjs preflight --json
```

The kit is offline: it never signs in, sends email, calls a provider or reads a
mailbox. It refuses a register with a missing row, unknown vocabulary, an
observed row without a dated attempt, an unobserved row without a blocker, or
any secret-looking field. `status` reports observed rows separately from full
locale × viewport coverage per row (four cells; the latest attempt in each cell
decides whether that cell passes), so a single passing attempt is never shown
as complete coverage.

`preflight` is the Phase 7.0 readiness gate. It exits `0` only when all five
prerequisites are `met` (`READY`); exits `2` with `NOT READY` and the named
blockers while any prerequisite is missing/unconfirmed; exits `2` with
`REFUSED` if an observed row exists while prerequisites are unmet; and exits `1`
for an invalid register. It is read-only and never clears a blocker or upgrades
a row.

## 1. Prerequisites (all required before the first attempt)

| Prerequisite | What satisfies it |
| --- | --- |
| `isolated_test_owner` | A dedicated test owner account/session for this exercise only. **Never** the shared production account that holds real customer brands. |
| `distinct_approver` | A second test identity, invited through the supported account-member flow and granted approval access **only** on the test workspace. Evidence of the grant stays private. |
| `designated_mailbox` | Access to the designated test mailbox for sign-in and delivery receipt. Do not read unrelated messages. |
| `stripe_test_mode` | Stripe dashboard/keys confirmed to be **test mode** before any checkout. Use test cards only; no live charge. |
| `controlled_scan_target` | A controlled test domain or approved fixture target — never a real customer property or a hostile target. |

If a prerequisite is missing, the affected rows stay `blocked` with that exact
blocker. Do not substitute a real customer account, another person's mailbox or
a live payment.

Pulse scheduled collection remains **paused** during this exercise. That is an
operating condition, not a failure; do not start a run or change the Worker
schedule.

### 1.1 Provisioning the isolated test workspace (Phase 7.0)

Complete these steps in order before any 7.1 attempt. Keep all evidence in
private storage; the register carries only the `state`, a short `note` without
personal data and later the safe `evidenceRef`.

1. **`isolated_test_owner`** — create or use a dedicated test owner account and
   mailbox for this pass only. Sign in through the supported Google or magic-link
   flow in a fresh browser profile. Never use the shared production account
   that holds real customer brands and never copy a session cookie/token into
   the repository. Private evidence: test-owner label/profile id and confirmed
   fresh session.
2. **`distinct_approver`** — use a second address that has **never signed in to
   AISO** (an existing account cannot accept an invitation). As the test owner,
   invite it from **Settings → Members → Email address → Send invitation**;
   have the approver sign in through the supported flow from the designated
   mailbox. A platform administrator then grants `account_approver` only on the
   isolated test account through
   `POST /api/admin/accounts/{accountId}/approvers` (see
   [add a second account member](add-a-second-account-member.md)). Never grant
   platform administrator as a shortcut and never grant anything on a real
   customer account. Verify **Settings → Members** reads “Can approve work”.
3. **`designated_mailbox`** — reserve one mailbox for the test owner/approver
   sign-in and delivery receipt. Only read messages for this pass; never open
   unrelated mail. Verify the sender and link origin match the released
   origin. Never paste a magic link, token, full address or mailbox content
   into the register, repository, PR or logs.
4. **`stripe_test_mode`** — before any checkout, the operator confirms the
   Stripe dashboard/keys are in **test mode** and records only that private
   confirmation (never a key value). Use test cards and test prices only; no
   live charge. If mode cannot be confirmed, leave the prerequisite
   `unconfirmed` and the payment row `blocked`.
5. **`controlled_scan_target`** — provide an approved controlled test
   domain/fixture target owned for this exercise only. Never scan a real
   customer property or a hostile target. Record only a private target label;
   no URL belongs in the register.

When a prerequisite is genuinely satisfied, edit **only** that prerequisite's
`state` to `met` and its `note` in
`docs/ux/phase6-hosted-acceptance.json` (and the readable twin
`docs/ux/phase6-hosted-acceptance.md`), then run:

```bash
node scripts/acceptance/hosted-kit.mjs preflight
```

Rows stay `blocked`/`unobserved` until a dated `hosted-test` attempt is
recorded. Do not mark a prerequisite `met` from a fixture pass or an assumption;
if `preflight` is not `READY`, stop before 7.1 and name the remaining blocker.

## 2. Preflight

0. Run `node scripts/acceptance/hosted-kit.mjs preflight`; it must report
   `READY` before any attempt. `NOT READY` means a prerequisite is still
   missing; `REFUSED` means the register contains an observed claim that
   contradicts unmet prerequisites — reconcile the register before proceeding.
1. Confirm which commit production serves using the read-only release receipt
   (never trust a mutable alias alone):

   ```bash
   npm run release:receipt -- --app-sha <merge-sha> --pr <number> --scope ynwaforevers-projects
   ```

   Record the receipt's `app commit` (40-character SHA) for the attempts.
2. Confirm the fresh isolated test-owner session and the approver session are
   separate browsers/profiles (or two people), in the intended locale (`en` or
   `zh-HK`) and viewport (`desktop` at 1440 px or `mobile` at 390 px).
3. Run `node scripts/acceptance/hosted-kit.mjs status` and confirm which rows are
   still blocked.

## 3. The six rows

Run each row in `en` and `zh-HK`, desktop and mobile, unless an attempt fails
and is being recorded as `observed-fail`. Record the UTC time and the deployed
build SHA for every attempt; keep screenshots/logs in private storage and put
only a safe relative `evidenceRef` (letters, digits, `. _ / -`, no `..`) in the
register.

| Row | Steps | Pass condition |
| --- | --- | --- |
| `scan_creation` | Signed in as the isolated test owner, run a scan on the controlled test target. | An owned scan result exists for the test workspace; the scan ID is captured privately and retained. |
| `onboarding_to_home` | From the scan result, claim/sign in via the designated mailbox if needed, complete onboarding and land on the owned brand Home. | Home opens on the intended brand with the selected scan context preserved and one concrete next move; the paused-collection notice reads truthfully when `PULSE_COLLECTION_PAUSED=1` is configured. |
| `independent_approval` | Owner saves a draft and submits it. Approver opens the approved-for-review version (may first request changes and the owner revises). | The submitter never sees an approval control for their own version; the approver records a decision; a requested-change reason survives refresh and a stale/conflict response. |
| `delivery_and_outcome` | On the approved version record manual delivery (and live verification if offered), then open the stored outcome windows. | Delivery provenance is honest (self-reported vs verified live); withdrawal is available; outcome windows distinguish not due, awaiting evidence, missing and observed without claiming improvement. |
| `email_delivery` | Trigger the intended flow email to the **designated** mailbox only (for example a sign-in link, or a report/alert email if that flow is in scope). | The message arrives at the designated mailbox; sender and link origin match the released origin; do not paste links/tokens into the repository or logs. |
| `payment_test_mode` | With Stripe confirmed **test mode**, run a test-card checkout and verify the entitlement change / webhook outcome. | Entitlement matches the chosen plan with no live charge. A simulation is labelled simulated, never a completed production billing result. |

## 4. Recording an attempt

Edit `docs/ux/phase6-hosted-acceptance.json`:

1. Add an object to the row's `attempts`:

   ```json
   {
     "row": "scan_creation",
     "utc": "2026-12-23T02:15:00.000Z",
     "buildSha": "<40-character lowercase hex app commit>",
     "locale": "en",
     "viewport": "desktop",
     "actor": "owner",
     "result": "pass",
     "evidenceRef": "private-evidence/2026-12-23/scan-creation-en-desktop"
   }
   ```

2. Set the row `status` to `observed-pass` or `observed-fail` and `blocker` to
   `null`. The status must match the latest attempt's `result`; an
   `observed-fail` becomes `observed-pass` only by appending a later passing
   attempt.
3. Update the corresponding table and attempt log in
   `docs/ux/phase6-hosted-acceptance.md`, keeping history append-only.
4. Run `node scripts/acceptance/hosted-kit.mjs validate` and
   `node scripts/acceptance/hosted-kit.mjs status`; commit only the redacted
   register.

Never record session cookies,, magic links, passwords, full email addresses, mailbox
content, Stripe secrets or customer data. Evidence lives privately; the
register carries only the safe pointer and the closed vocabularies.

## 5. When a row fails

Record `observed-fail` with the latest attempt and open a finding with the
observed evidence, route/state, severity, smallest proposed fix and verification
method. Do not edit an old attempt; a fix is verified by a new dated attempt.

## 6. What this runbook does not change

- No new event vocabulary, destination, module, presentation flag or migration.
- No live charge, no real-customer write, no unrelated mailbox access.
- Pulse scheduled collection stays paused unless separately authorised; the
  Worker configuration and schedules are untouched.
