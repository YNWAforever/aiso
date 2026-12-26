# Weekly review · Sprint 1 implementation plan

## Product outcome

A brand owner opens a private executive report, sees how many observed AI answers mentioned the brand, knows which answers to inspect next and can record a decision. A return visit preserves the decision. A public report reader cannot see the recommendation or the private decision.

The example week has 480 property clicks, 1,200 sessions, 36 conversions and 32 AI observations. Of 30 classified answers, 18 mention the brand. Recommend reviewing the other 12. Keep two unknowns separate. The business totals do not identify a converting page or establish which channel caused a conversion.

**English** — “18 of 30 classified answers mentioned your brand. Review the other 12. Two answers could not be classified.”

**繁體中文（香港）** — 「30 個可判讀的答案中，有 18 個提及你的品牌。建議先查看其餘 12 個答案。另有 2 個答案未能判讀。」

## Build sequence

| Slice | Inspect first | Change and acceptance |
|---|---|---|
| 1 · Access and release | `lib/enterprise/service.ts`, `lib/enterprise/store.ts`, `lib/enterprise/reports.ts` | Reuse the authenticated exact report read. Require active membership, owned client, enabled plan, approved executive report, matching stored hash, expected domain and period. The feature defaults off. |
| 2 · Local evidence | `lib/outcome-integrations/input.ts`, `lib/visibility/metrics.ts`, `docs/integrations/outcomes.md` | Reconcile controls for an agreed period. Preserve nulls and currency boundaries. Compute a single review action and keep the data local. |
| 3 · Adapter | Existing server-only integration modules and workers | Define a typed server port and inject a fixture implementation. Check approved fields and identity at each boundary. Persist the claim before simulated dispatch. An unknown submission outcome stops retries. |
| 4 · Private UI | `app/[lang]/dashboard/[clientId]/assistant/connections/page.tsx` and `app/[lang]/dashboard/reports/executive/[clientId]/page.tsx` | Add the disclosure preview, a local-only state, visible coverage, a private draft and versioned decisions in English and zh-HK. No public export. |
| 5 · Verification | Current repository test patterns and `CHECKLIST.md` | Two brands, concurrency, reconnect, unknowns, failure states, no side effects, reload and rollback. |

Suggested new files, only if the current tree needs them, are `lib/integrations/weekly-review/{policy,project,adapter,worker,store}.ts` and a co-located review panel. Keep mocks in test support. No runtime dependency on the handover. Do not rework existing site-edit, scanning or Studio MCP workflows.

## Persistence and boundaries

Reuse existing records wherever possible. Use the Neon tagged-template database helper. Scope every query by account and client. Do not introduce a new database client.

| Logical record | Minimum information |
|---|---|
| Installation and grant | Account, client, permitted capability, allowed fields, version, expiry, owner and disabled or active state. The fixture does not grant real access. |
| Job | Installation, artifact ID, approved hash, workflow family, grant revision, state, opaque reference, attempt, lease and timestamps. Claim atomically using a unique key on installation, artifact, hash and workflow family. |
| Private review | Job, action, owner, evidence pointer, version, disposition, reviewer and time. One current proposal. Compare the expected version before writing. |
| Audit | Actor, account, client, job, transition, reason and time. No raw input, upstream response or secrets. |

Use the application's existing authenticated service or route conventions for three operations. Read the private review, request the review for an approved version, and record a reviewer decision. Never take a tenant, arbitrary tool, remote target or unauthorised evidence reference from model output. Resolve the installation through authenticated context. A notification is a hint to re-read authoritative state. It never grants access by itself.

## Review arithmetic and safeguards

- Check the exact report decision and stored hash. Hold an unapproved, stale, changed or foreign artifact. Never recalculate its hash from a re-serialised object.
- Use the local [weekly procedure](skills/weekly-search-review/SKILL.md). One action is selected deterministically. No model is needed for arithmetic.
- Keep the source aggregates in AISO. A separate permission is required to share the five counts with a future external provider. In this sprint the only adapter is the included local simulation.
- A new grant cannot inherit an old pending release. Revocation prevents new simulated dispatch and blocks stale drafts. Distinguish unavailable provider, invalid approval and incomplete evidence.
- Keep immutable reports, their public representations and their print output unchanged. An accepted recommendation does not start a content change.
- Roll back by disabling the feature and stopping pending work. Keep review evidence private under the existing record lifecycle. No destructive database rollback.

## Out of scope

Real provider wiring, customer credential setup, live models, organisation billing, third-party publishing and product claim correction are later decisions. The included product-check procedure illustrates future evidence requirements only.
