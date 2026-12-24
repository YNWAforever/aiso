# Phase 11 in-app habit loop runbook

**11.0 selection and dry run · 23 December 2026**

Spec: [Phase 11 specification](../superpowers/specs/2026-12-23-phase11-in-app-habit-loop.md)
· Plan: [Phase 11 plan](../superpowers/plans/2026-12-23-phase11-in-app-habit-loop.md)
· [Phase 10 lifecycle runbook](phase10-lifecycle.md)

## Current state

- **11.0** provides the pure selector and read-only dry run.
- **11.1** adds migration 128, explicit profile preferences, the reminder
  ledger, atomic reservation/state transitions and a master-flag-gated
  Settings preference panel.
- **11.2** adds the weekly Home focus and personal history. See the
  [Phase 11.2 runbook](phase11.2-weekly-focus.md). The master flag stays off
  in production. No scheduler or email path is added.
- **Pulse remains paused.** `start_run`, `monitoring_status` and
  `create_brand` are never selected.
- **Production lifecycle email remains disabled.** The separate
  `FEATURE_LIFECYCLE_INAPP` flag defaults off and gates only the 11.1
  preference/state service. Existing email programs are unchanged.
- **Hosted acceptance remains `0/6`.** This tool never changes the register.

## Dry-run command

```powershell
npm run lifecycle:weekly-dry-run -- --input tests/fixtures/phase11-weekly-dry-run.json
npm run lifecycle:weekly-dry-run -- --input tests/fixtures/phase11-weekly-dry-run.json --json
npm run lifecycle:weekly-dry-run -- --input tests/fixtures/phase11-weekly-dry-run.json --json --now 2026-12-28T00:00:00Z
```

The input must be an explicit local JSON snapshot. It is read once; nothing is
written and no database or network is contacted. Use only the synthetic fixture
or deliberately prepared test data. Do not copy customer answers, prompts,
emails, report contents or secrets into snapshots.

Input shape:

```json
{
  "now": "2026-12-23T09:00:00.000Z",
  "recipients": [{
    "accountId": "<uuid>",
    "recipientProfileId": "<uuid>",
    "active": true,
    "suppressed": false,
    "preferences": {
      "inAppEnabled": true,
      "weeklyNextMove": true,
      "monthlyClose": false,
      "approvalNudge": false,
      "deliveryNudge": false,
      "locale": "en"
    },
    "reservedScopeKeys": [],
    "brands": [{
      "brandId": "<uuid>",
      "brandName": "Example Brand",
      "portfolioOrder": 0,
      "nextStep": { "kind": "review_work", "href": "/en/dashboard/<uuid>/opportunities?draft=<uuid>" }
    }]
  }]
}
```

## Interpretation

- Eligibility requires active recipient, explicit in-app preference, enabled
  weekly touchpoint, supported locale and explicit `suppressed: false`.
- The selected action is an unchanged existing Home `PrimaryNextStep`. Allowed
  kinds are `resume_questions`, `confirm_prompts`, `review_run`,
  `review_results`, `review_opportunity` and `review_work`.
- Across brands, eligible entries follow `portfolioOrder`, then lower brand
  UUID. Within a brand, Home already chose the action; the dry run never
  re-scores.
- Weekly cadence is per account + recipient + UTC ISO week. The Phase 10 scope
  key excludes brand. If that scope appears in `reservedScopeKeys`, output is
  `already_reserved`, even if another brand is eligible.
- Brand assessments expose why an entry was excluded: `no_next_step`,
  `action_not_eligible`, `invalid_action_href` or `invalid_brand_name`.
- In-app hrefs allow the Phase 10 internal route plus one simple anchor such as
  `#run-status`. External links, percent encoding, traversal and sensitive
  query keys remain rejected.
- `--now` overrides input `now` for deterministic week-boundary tests.

Exit `0` means a report was produced (skipped recipients are normal). Exit `1`
means invalid arguments, unreadable/malformed JSON or invalid selection input.

## What 11.0 cannot do

- It cannot create or persist preferences or reservations.
- It cannot render or write a notification, schedule a run or send email.
- It cannot query production accounts or brands. A future 11.1 loader must
  construct snapshots with strict account ownership and use the existing
  portfolio order (`created_at, id`).

11.1 adds the approved preference/ledger migration and flag-gated Settings
preferences only; see [the Phase 11.1 runbook](phase11.1-habit-state.md). The
master flag stays off. Before 11.2 writes, reserve the scope/occurrence
atomically in the ledger and verify in fixtures before any hosted test.
