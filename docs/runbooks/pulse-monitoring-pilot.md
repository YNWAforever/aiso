# Bounded internal Pulse monitoring pilot — runbook

**Phase 8.0 guard deployed · 23 December 2026**

Spec: [Phase 8 specification](../superpowers/specs/2026-12-23-phase8-monitoring-pilot.md)
· Plan: [phased plan](../superpowers/plans/2026-12-23-phase8-monitoring-pilot.md)
· Phase 9 operator tooling and automatic closeout: [Phase 9 runbook](phase9-operator-closeout.md)

## Approved terms

The product owner approved a single bounded internal pilot:

| Term | Value |
| --- | --- |
| Brands | Exactly two internal test brand `client_id` UUIDs, supplied explicitly. Never real customer brands and never a default-all cohort. |
| Questions | Exactly eight active `monitor` questions per brand at activation (runtime admits 1–8; a ninth question fails closed). |
| Model | Gemini Flash only (`gemini-flash` / `google/gemini-3.8-flash`) for both answer collection and classification. No web-search grounding, no Google AI Overviews/SerpApi, no outreach, recheck or retest runs. |
| Budget | $25.00 total across the window, including collection, classification, retries and unknown-outcome holds. Independent provider-side cap on the dedicated key: $25 or lower. |
| Window | Fixed 28 days starting at `PULSE_PILOT_START_AT`, half-open `[start, start + 28 days)`. |

## 8.0 state (current)

- The guard is deployed/default-off. **Pulse scheduled collection stays paused**:
  no Worker deploy, no cron trigger for `/api/cron/pulse`, no provider request,
  no real brand configured.
- No migration was added. Existing attempt tables
  (`pulse_item_attempts`, `pulse_classification_attempts`) are the durable
  budget ledger.
- With no pilot variables and `PULSE_COLLECTION_PAUSED` unset/`0`, existing
  non-pilot behavior is unchanged. `PULSE_COLLECTION_PAUSED=1` is now a hard
  runtime stop for every Pulse collection/classification entry point and shows
  the existing paused notice.
- Production preflight in 8.0 reports `NOT READY` (`pilot_not_configured`,
  exit 2). **8.1 has not started.**

## Environment contract (set only when 8.1 is authorised)

Never paste key values or connection strings into docs, tickets, logs or
evidence. All terms other than the cohort, start timestamp and dedicated key
are constants in `lib/pulse/pilot/contract.ts`.

| Variable | Required value |
| --- | --- |
| `PULSE_COLLECTION_PAUSED` | `0` or unset while the pilot runs; `1` is the immediate hard stop. |
| `PULSE_PILOT_ENABLED` | Exactly `1`. Any non-empty value other than `1` with pilot variables present fails closed; `0` with no other pilot variables is not configured. |
| `PULSE_PILOT_CLIENT_IDS` | Exactly two distinct UUIDs, comma separated. |
| `PULSE_PILOT_START_AT` | UTC `YYYY-MM-DDTHH:MM:SSZ` (optional fractional seconds). The window ends exactly 28 days later. |
| `PULSE_PILOT_OPENROUTER_API_KEY` | Dedicated non-empty key; must differ from `OPENROUTER_API_KEY`; set a **$25 spend limit on this key in OpenRouter** before activation. |
| `FEATURE_PULSE_ATTEMPTS` | Exactly `1`; the pilot refuses legacy producers without the attempt ledger. |

## Budget mechanics

- Before any provider call, the claim transaction takes the transaction-scoped
  advisory lock `aiso:pulse-pilot-budget`, sums every collection and
  classification attempt for the two brands with `started_at >= startAt`, and
  admits only as many claims as whole call ceilings fit in the remaining $25.
- Per-attempt commitment: `cost_usd` when it is a positive reported number;
  otherwise the **$0.30** collection ceiling. Classification uses
  `usage.costUsd` when it is a positive JSON number; otherwise the **$0.05**
  classification ceiling. Positive reported costs are rounded **up** to whole
  micro-USD; zero, negative, null or missing cost holds the ceiling.
- The attempt row is created by the same transaction before egress, so a crash
  or an unknown outcome leaves the ceiling held. Retries create a new attempt
  and another hold. Collection and classification share the same $25.
- Planned units: `2 brands × 8 questions × 4 weeks = 64` collection plus 64
  classification units. If every cost were unknown:
  `64 × $0.30 + 64 × $0.05 = $22.40`, leaving `$2.60` for unknown-outcome
  retries. When no whole slot remains, claims stop; items stay pending and
  coverage stays partial. Spend can never pass $25 under the recorded rule.
- There is no automatic budget top-up and no override environment variable.

## Activation checklist for 8.1 (not authorised by 8.0)

1. Record the two internal test brand UUIDs and the 28-day UTC start. They must
   be isolated test brands, not real customer workspaces.
2. Confirm each brand has exactly eight active `monitor` questions, each
   non-empty and at most 4,000 characters. Confirm the accounts are active and
   Gemini-entitled. Do not edit customer prompt banks to force this.
3. Create a dedicated OpenRouter API key for the pilot, set its provider-side
   spend limit to **$25 or lower**, and store it only in
   `PULSE_PILOT_OPENROUTER_API_KEY` in the deployment environment. Confirm it
   is not the production key used by Studio or other features.
4. Deploy the pilot environment with the table above; keep the Pulse Worker
   schedule absent during 8.1.
5. Inside the window run:

   ```powershell
   npm run pulse:pilot:preflight -- --json
   ```

   Exit `0` / `"ready": true` is required before the first controlled run.
   `provider_key_distinct` is verified by the script;
   `provider_key_cap_unverified` is an operator attestation — confirm the
   OpenRouter dashboard limit yourself, the script cannot read it.
6. Run one controlled canonical week for the cohort, then inspect read-only:
   run coverage, item/attempt statuses, error codes, actual vs held cost in
   `pulse_item_attempts` + `pulse_classification_attempts`, and the stored
   weekly summary. Record the dated evidence. Do not widen cohort, questions
   or budget mid-pilot.

## Preflight contract

`node --env-file-if-exists=.env.local scripts/pulse/pilot-preflight.ts [--json]`
is **read-only** (SELECT only; never edits env, schedules or data).

| Exit | Meaning |
| --- | --- |
| `0` | `READY`: valid active configuration, inside window, not paused, ledger flag on, dedicated key present/distinct, both configured brands exist, active, Gemini-entitled, exactly 8 valid active monitor questions each, and at least one collection and classification slot remains. |
| `2` | `NOT READY`: closed blocker codes listed in the JSON; includes `pilot_not_configured`, `collection_paused`, `pilot_config_invalid` plus `config:<reason>`, `ledger_flag_off`, `pilot_not_started`, `pilot_ended`, `brand_missing:<uuid>`, `brand_inactive:<uuid>`, `brand_not_gemini:<uuid>`, `brand_question_count:<uuid>:<n>`, `brand_invalid_question:<uuid>`, `cohort_unavailable`, `budget_unavailable`, `no_collection_budget`, `no_classification_budget`. |
| `1` | Invalid usage, missing `DATABASE_URL` when configuration needs verification, or database unavailable. |

Output contains only closed status fields, configured UUIDs and aggregate
budget numbers. It never prints key values, connection strings, prompt text or
customer data.

## Stop path

1. **Immediate hard stop:** set `PULSE_COLLECTION_PAUSED=1` in the deployment
   environment (and redeploy/refresh if the platform requires it). The guard
   blocks `/api/cron/pulse`, `/api/pulse/run`, claims, classification, worker
   continuations, rechecks, classification repairs and outreach page checks
   before any provider `fetch`, and in-flight item checks re-evaluate the gate.
2. **Configuration stop:** change `PULSE_PILOT_ENABLED` to anything other than
   `1` (for example `0`) while any other pilot variable stays non-empty. This
   yields `PULSE_PILOT_CONFIG_INVALID` — the system remains blocked and does
   **not** fall back to all-customer collection. Clearing all pilot variables
   only restores normal behavior when you deliberately also want non-pilot
   operation; keep `PULSE_COLLECTION_PAUSED=1` until that decision.
3. **Automatic:** at `PULSE_PILOT_START_AT + 28 days` the gate returns
   `PULSE_PILOT_ENDED`; when no whole ceiling slot remains claims stop.
4. **Independent provider cap:** the dedicated OpenRouter key's $25 limit is
   the out-of-band stop if the application misbehaves.

After stopping, verify with `npm run pulse:pilot:preflight -- --json` (expect
`collection_paused` or `pilot_config_invalid`/`pilot_ended`), keep Worker
schedules free of the Pulse trigger, and never re-enable general collection
without a separate decision and release.
