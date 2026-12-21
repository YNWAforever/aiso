# Guided Operating Loop route map

Use `en` or `zh-HK` for `[lang]`. The five destinations are Home, Monitor, Actions,
Reports and Account. Assistant opens in context. The portfolio at `/[lang]/dashboard`
selects a brand. Only change the brand through an owned, validated `clientId`.

## Ownership and access

| Area | Responsible code | Contract |
| --- | --- | --- |
| Acquisition and sign-in | `app/[lang]/(marketing)`, `auth`, `result`, `onboarding` | Preserve the claim and validated return path. Setup still requires identity. `activation_continuity` governs recovery. |
| Home and Account | `components/dashboard/shell`, `app/[lang]/dashboard` | Home uses the brand root. `?view=roi` stays there. Settings handles `?view=team` and `?view=integrations`. Billing uses resolved commercial entitlement. |
| Monitor | `app/[lang]/dashboard/[clientId]/monitor`, `lib/pulse` | The answers, competitors, questions and citations views use scoped reads. `pulse_first_answer`, `pulse_competitor_trust` and recheck capabilities control evidence features. Collection has its own schedule. |
| Actions | `components/operating`, `components/change-sets`, `components/delivery` | One Work ID carries evidence, versions, review, delivery and outcome. Keep approver separation, scan limits, `delivery_verification` and outcome gates on the server. |
| Reports | `app/[lang]/dashboard/reports`, `components/reports` | Account library with brand-scoped documents. Keep `enterprise_os`, signed shares, review tokens and document access checks. |
| Assistant | `lib/flags.ts`, `app/[lang]/dashboard/[clientId]/assistant` | `conversation_studio` and the independent Studio brand list control availability. Live, streaming and MCP retain separate gates. |
| Operators | `app/admin`, `components/admin`, `components/approvals` | Platform admin checks protect directory, approvers and billing. Pass `?lang=zh-HK` for Chinese. Activation health and cohorts require separate capability checks. Localized Authority is an unavailable page. |
| QA | `app/[lang]/dev` and audit fixture owners | Keep outside customer navigation. Retain the error fixture until equivalent recovery coverage exists. |

## Compatibility

The [manifest](../../lib/operating-loop/route-manifest.ts) owns page classification.
`public` includes acquisition entry points and guarded links. It grants no permission.
`lib/operating-loop/links.ts` builds new URLs. `redirects.ts` and `server-redirect.ts`
in that directory own old bookmarks, including brand `?step=` links. Keep adapters
permanently. Validate query values and resource ownership before preserving context.
The table shows default path targets. A valid period, tab, filter or Assistant panel
may further qualify the destination. Invalid context falls back to a safe parent.

On a route change, update the manifest and this ownership section, run
`node scripts/guided-route-map.mjs`, then run `npx vitest run __tests__/lib/route-inventory.test.ts`.
Everything below the inventory heading is generated. For recovery follow the
[deployment rollback procedure](../runbooks/guided-operating-loop-rollout.md#deployment-rollback).

## Page inventory

| URL pattern | Disposition | Canonical destination |
| --- | --- | --- |
| `/[lang]` | public | — |
| `/[lang]/scan` | public | — |
| `/[lang]/pricing` | public | — |
| `/[lang]/sample-report` | public | — |
| `/[lang]/how-it-works` | public | — |
| `/[lang]/resources` | public | — |
| `/[lang]/contact` | public | — |
| `/[lang]/security` | public | — |
| `/[lang]/trust` | public | — |
| `/[lang]/integrations` | public | — |
| `/[lang]/methodology` | public | — |
| `/[lang]/platform` | public | — |
| `/[lang]/platform/site-health` | public | — |
| `/[lang]/platform/search-intelligence` | public | — |
| `/[lang]/platform/demand-intelligence` | public | — |
| `/[lang]/platform/brand-product-discovery` | public | — |
| `/[lang]/platform/ai-visibility` | public | — |
| `/[lang]/platform/action-studio` | public | — |
| `/[lang]/platform/governed-agents` | public | — |
| `/[lang]/platform/proof` | public | — |
| `/[lang]/solutions` | public | — |
| `/[lang]/solutions/sme` | public | — |
| `/[lang]/solutions/agencies` | public | — |
| `/[lang]/solutions/enterprise` | public | — |
| `/[lang]/solutions/regulated-industries` | public | — |
| `/[lang]/guides/outcomes` | public | — |
| `/[lang]/auth/login` | public | — |
| `/[lang]/auth/complete` | public | — |
| `/[lang]/auth/google` | public | — |
| `/[lang]/auth/logout` | public | — |
| `/[lang]/onboarding` | public | — |
| `/[lang]/result/[id]` | public | — |
| `/[lang]/r/[slug]` | public | — |
| `/[lang]/portal/[slug]` | public | — |
| `/[lang]/dashboard` | canonical | — |
| `/[lang]/dashboard/settings` | canonical | — |
| `/[lang]/dashboard/billing` | canonical | — |
| `/[lang]/dashboard/[clientId]` | canonical | — |
| `/[lang]/dashboard/[clientId]/entities` | canonical | — |
| `/[lang]/dashboard/[clientId]/sources` | canonical | — |
| `/[lang]/dashboard/[clientId]/assets` | canonical | — |
| `/[lang]/dashboard/[clientId]/monitor` | canonical | — |
| `/[lang]/dashboard/[clientId]/monitor/answers` | canonical | — |
| `/[lang]/dashboard/[clientId]/monitor/competitors` | canonical | — |
| `/[lang]/dashboard/[clientId]/monitor/questions` | canonical | — |
| `/[lang]/dashboard/[clientId]/monitor/citations` | canonical | — |
| `/[lang]/dashboard/[clientId]/actions` | canonical | — |
| `/[lang]/dashboard/[clientId]/actions/[workItemId]` | canonical | — |
| `/[lang]/dashboard/[clientId]/actions/scan` | canonical | — |
| `/[lang]/dashboard/[clientId]/actions/scans/[scanId]` | canonical | — |
| `/[lang]/dashboard/[clientId]/assistant` | canonical | — |
| `/[lang]/dashboard/[clientId]/assistant/connections` | canonical | — |
| `/[lang]/dashboard/[clientId]/assistant/improvements` | canonical | — |
| `/[lang]/dashboard/reports` | canonical | — |
| `/[lang]/dashboard/reports/new` | canonical | — |
| `/[lang]/dashboard/reports/[reportId]` | canonical | — |
| `/[lang]/dashboard/reports/combined/[clientId]` | canonical | — |
| `/[lang]/dashboard/reports/executive/[clientId]` | canonical | — |
| `/[lang]/dashboard/reports/monthly/[clientId]` | canonical | — |
| `/[lang]/dashboard/[clientId]/observations` | redirect | `/[lang]/dashboard/[clientId]/monitor/answers` |
| `/[lang]/dashboard/[clientId]/competitors` | redirect | `/[lang]/dashboard/[clientId]/monitor/competitors` |
| `/[lang]/dashboard/[clientId]/prompts` | redirect | `/[lang]/dashboard/[clientId]/monitor/questions` |
| `/[lang]/dashboard/[clientId]/citations` | redirect | `/[lang]/dashboard/[clientId]/monitor/citations` |
| `/[lang]/dashboard/[clientId]/opportunities` | redirect | `/[lang]/dashboard/[clientId]/actions` |
| `/[lang]/dashboard/[clientId]/tasks` | redirect | `/[lang]/dashboard/[clientId]/actions` |
| `/[lang]/dashboard/[clientId]/work-items/[workItemId]/versions` | redirect | `/[lang]/dashboard/[clientId]/actions/[workItemId]` |
| `/[lang]/dashboard/[clientId]/result/[scanId]` | redirect | `/[lang]/dashboard/[clientId]/actions/scans/[scanId]` |
| `/[lang]/dashboard/[clientId]/visibility` | redirect | `/[lang]/dashboard/[clientId]/actions` |
| `/[lang]/dashboard/[clientId]/outcomes` | redirect | `/[lang]/dashboard/[clientId]/actions` |
| `/[lang]/dashboard/[clientId]/reports` | redirect | `/[lang]/dashboard/reports` |
| `/[lang]/dashboard/[clientId]/reports/new` | redirect | `/[lang]/dashboard/reports/new` |
| `/[lang]/dashboard/[clientId]/reports/[reportId]` | redirect | `/[lang]/dashboard/reports/[reportId]` |
| `/[lang]/dashboard/[clientId]/month` | redirect | `/[lang]/dashboard/reports/monthly/[clientId]` |
| `/[lang]/dashboard/[clientId]/month/report` | redirect | `/[lang]/dashboard/reports/monthly/[clientId]` |
| `/[lang]/dashboard/[clientId]/enterprise` | redirect | `/[lang]/dashboard/reports/executive/[clientId]` |
| `/[lang]/dashboard/[clientId]/studio` | redirect | `/[lang]/dashboard/[clientId]/assistant` |
| `/[lang]/dashboard/[clientId]/studio/overview` | redirect | `/[lang]/dashboard/[clientId]/assistant` |
| `/[lang]/dashboard/[clientId]/studio/threads` | redirect | `/[lang]/dashboard/[clientId]/assistant` |
| `/[lang]/dashboard/[clientId]/studio/weekly` | redirect | `/[lang]/dashboard/[clientId]/assistant` |
| `/[lang]/dashboard/[clientId]/studio/documents` | redirect | `/[lang]/dashboard/[clientId]/assistant` |
| `/[lang]/dashboard/[clientId]/studio/tools` | redirect | `/[lang]/dashboard/[clientId]/assistant` |
| `/[lang]/dashboard/[clientId]/studio/connections` | redirect | `/[lang]/dashboard/[clientId]/assistant/connections` |
| `/[lang]/dashboard/[clientId]/studio/improvements` | redirect | `/[lang]/dashboard/[clientId]/assistant/improvements` |
| `/[lang]/dashboard/this-month` | redirect | `/[lang]/dashboard/reports` |
| `/[lang]/pulse/[clientId]` | redirect | `/[lang]/dashboard/[clientId]/monitor` |
| `/[lang]/report/[clientId]/combined` | redirect | `/[lang]/dashboard/reports/combined/[clientId]` |
| `/[lang]/dev/design-system` | internal | — |
| `/[lang]/audit-fixture-error` | internal | — |
| `/[lang]/admin/authority` | operator | — |
| `/admin` | operator | — |
| `/admin/accounts/[accountId]/approvers` | operator | — |
| `/admin/billing` | operator | — |
