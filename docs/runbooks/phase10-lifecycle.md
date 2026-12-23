# Phase 10 lifecycle runbook

**10.0 contract and inventory · 23 December 2026**

Spec: [Phase 10 specification](../superpowers/specs/2026-12-23-phase10-habit-lifecycle.md)
· Plan: [Phase 10 plan](../superpowers/plans/2026-12-23-phase10-habit-lifecycle.md)
· Inventory: [lifecycle inventory](../ux/phase10-lifecycle-inventory.md)

## Current state

- **Production email is disabled for lifecycle.** `FEATURE_LIFECYCLE_EMAIL`
  defaults off in `.env.example` and no sender reads it in 10.0. Existing
  transactional, alert, trial and enterprise emails are unchanged.
- **Pulse remains paused.** No lifecycle candidate can nudge a monitoring run;
  `start_run` and `monitoring_status` are excluded from the weekly digest.
- **Direction 1 remains blocked.** Hosted acceptance is 0/6 with five unmet
  prerequisites and no pilot window; Phase 10.0 does not change either.
- **10.1–10.4 are not implemented.** No digest, monthly-close email, approval
  nudge, delivery nudge, preference table or lifecycle schedule exists.

## Inventory command

```powershell
npm run lifecycle:inventory
npm run lifecycle:inventory -- --json
```

The command is read-only and plain Node with no DB or network calls. It prints
the contract snapshot (`emailMasterEnabled`, `senderImplemented: false`,
touchpoints, cadence, due-state mappings, preferences, copy locales) and the
existing channel inventory/findings. It never sends email, writes a
notification, touches Pulse or edits the hosted register.

## Contract essentials for future phases

- Master gate: `FEATURE_LIFECYCLE_EMAIL === '1'` only; default off.
- Preferences: explicit per-recipient record; missing record, `emailEnabled:
  false`, disabled touchpoint, unsupported locale or suppression all fail
  closed. Suppression must be explicitly confirmed with `suppressed: false`;
  `true`, `null`, missing or unavailable status fails closed. Default
  preference object is all false with `locale: null`.
- Send window: 08:00 ≤ Asia/Hong_Kong time < 20:00 (HKT is fixed UTC+8).
- Touchpoints: `weekly_next_move`, `monthly_close`, `approval_nudge`,
  `delivery_nudge`; one primary internal action per message; no external links
  or signed review tokens. Action hrefs reject percent encoding, hashes,
  traversal, control/whitespace characters and sensitive query keys.
- Cadence: weekly digest max 1 per recipient per UTC ISO week; monthly close
  max 4 per brand-month and ≥168 h apart; approval/delivery max 2 per work
  version and ≥48 h apart. A cadence scope key counts sends and enforces the
  interval; weekly scope has no brand, while monthly and work-version scopes
  are shared across recipients. Each allowed occurrence has a deterministic
  dedupe key bounded by the cap; future ledgers must reserve scope and
  occurrence atomically before egress.
- Copy: required `en` and `zh-HK` plain-text templates with matching
  placeholders and product name **Fimmick AISO**. Display values are trimmed,
  bounded (`brandName` 120, `title` 160, month `YYYY-MM`), and reject control
  characters or URLs.

## What must happen before 10.1

1. Obtain explicit approval for a lifecycle migration (preference record and
   delivery ledger) and for enabling `FEATURE_LIFECYCLE_EMAIL`.
2. Add per-recipient preferences/opt-out UI and suppress bounces/complaints;
   never reuse `alert_configs` as lifecycle consent.
3. Build selection from existing projections only (Home primary next step,
   Work `awaiting_review`/`approved`, `monthCloseState`), atomically reserve
   cadence scope plus the next occurrence key before send, and verify
   idempotency/cadence with tests.
4. Start with dry-run and an explicitly opted-in test recipient; do not send to
   customers until hosted evidence/monitoring and lifecycle approvals exist.

Do not enable the flag, schedule a lifecycle email, edit the hosted register or
resume Pulse from this runbook.
