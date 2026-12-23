# Phase 10 lifecycle inventory

**Observed 23 December 2026 · baseline `b35047b7` (Phase 9.2)**

This is the read-only inventory behind Phase 10.0. It records what already
sends email, writes in-app notifications or exposes a review link, and the gaps
that Phase 10.1–10.3 must close before a lifecycle sender exists. The
machine-checked twin is `lib/lifecycle/inventory.ts`; `npm run lifecycle:inventory`.

No production lifecycle email, notification, schedule, preference record or hosted
register row was changed while taking this inventory. Pulse remains paused and
hosted acceptance remains 0/6.

## Existing outbound channels

| Id | Channel | Source / sender | Trigger and cadence | Preference / consent | Dedupe / idempotency | Locales |
| --- | --- | --- | --- | --- | --- | --- |
| `auth_sign_in` | Managed auth email | Neon Auth (outside repository) | Supported sign-in request; transactional | Provider-managed; no in-app preference | Provider-managed | Product sign-in flow |
| `member_invitation` | Transactional email | `lib/resend.ts::sendInvitationEmail` | `POST /api/account/invitations` via `lib/members/service.ts`; on invitation | Transactional; no opt-out toggle | Invitation row + one-shot send; no email ledger | `en`, `zh-HK` |
| `sov_alert_email` | Alert email | `lib/resend.ts::sendAlertEmail` via `lib/alerts/evaluate.ts` | `/api/cron/evaluate-alerts`; weekly Worker `47 7 * * 1` | Per-brand `alert_configs.notify_email` | `alert_email_deliveries` unique `(client_id,type,scan_week)`; claim released on failure | English only |
| `sov_alert_in_app` | In-app notification | `lib/alerts/neon-store.ts::upsertNotification` | Same weekly alert evaluation | Per-brand `alert_configs.notify_inapp` | `notifications` unique `(client_id,type,scan_week)` | English alert content |
| `outcome_regression_in_app` | In-app notification | `lib/outcome-integrations/evaluate.ts` | `/api/cron/outcomes` automation route (not in current Worker `ROUTES`) | No preference toggle | `notifications_outcome_regression_unique` on `outcome_regression_id` | English + Traditional Chinese text in one message |
| `trial_email` | Trial lifecycle email | `lib/resend.ts::sendTrialEmail` via `/api/cron/trial-emails` | Daily Worker `0 9 * * *`; day 1/5/7/10 milestones | No opt-out or preference | `accounts.trial_emails_sent` bitmask | English only; pricing CTA links `en` |
| `enterprise_report_email` | Scheduled report email | `lib/enterprise/delivery.ts::deliverEnterpriseJob` (Resend HTTP) via `lib/enterprise/cron.ts` | Enterprise schedule discovery + delivery queue through `/api/cron/outcomes` | Schedule `recipientIds`, active manager actor, plan feature `scheduled_reports` | `enterprise_deliveries` ledger + Resend `Idempotency-Key aiso-executive-v1:<jobId>` + 23 h window | `en`, `zh-HK` |
| `monthly_review_link` | Manual signed link | `components/monthly-report/MonthlyReviewStatus.tsx` + `lib/monthly-report/review-token.ts` | Operator copies link from report screen; no email delivery | None; operator action | Signed token bound to report version; expiry bounded | `en`, `zh-HK` route |

## Existing notification surfaces

- The notification bell (`components/dashboard/NotificationBell.tsx`) reads the
  newest 20 rows from `notifications` (`GET /api/notifications`) and marks all
  read through `PUT /api/notifications/read-all`. Only SoV alerts and outcome
  regressions write rows today; there are no Work approval/delivery, Home or
  monthly-close notifications.
- Monthly report review is an advisory signed link copied manually; publishing
  is not gated on a review. There is no email template or sender for it.
- Existing alert emails and outcome-regression notifications are separate from
  lifecycle candidates; lifecycle must not duplicate them.

## Source due states available to lifecycle

| Source | Evidence | States useful to future reminders |
| --- | --- | --- |
| Home primary next step | `lib/view-models/primary-next-step.ts::projectPrimaryNextStep` | Existing action kinds; weekly digest uses only `resume_questions`, `confirm_prompts`, `review_run`, `review_results`, `review_opportunity`, `review_work` in 10.0. `start_run`/`monitoring_status` excluded while Pulse paused; `create_brand` excluded. |
| Work approvals/delivery | `lib/operating-loop/work.ts` (`WorkState`, `WORK_GROUP_STATES`), `lib/tasks/status.ts` | `awaiting_review` → `approval_nudge`; `approved` → `delivery_nudge`; all other states none in 10.0. |
| Monthly close | `lib/brand-month/queue-rules.ts::monthCloseState`, `MONTH_CLOSE_STATES` | `not_started`, `draft`, `changes_requested`, `approved` → monthly-close reminder; `awaiting_review`, `published`, `revoked` → none. |
| Alerts/outcomes | `lib/alerts/evaluate.ts`, `lib/outcome-integrations/evaluate.ts` | Already delivered on their own channels; excluded from lifecycle to prevent duplicates. |

## Gaps and findings for 10.1+

1. **No lifecycle sender or schedule exists.** There is no Resend caller for
   digests/nudges/monthly close and no Worker route for them. 10.0 adds none
   and exposes a default-off master flag only.
2. **No unified lifecycle preference/consent store.** Alert toggles are
   per-brand and not consent for lifecycle mail; trial mail has no opt-out;
   enterprise recipients are schedule-specific; invitations/auth are
   transactional. Future lifecycle email must default off and read an explicit
   per-recipient preference record.
3. **No shared lifecycle ledger or cadence enforcement.** Existing dedupe is
   channel-specific. A new ledger that atomically reserves the contract's
   cadence scope and occurrence key is required before any sender, and it is
   not added in 10.0.
4. **Locale support is mixed.** Alert and trial emails are English-only; alert
   in-app text is English; invitations and enterprise reports are bilingual.
   Lifecycle copy must ship both `en` and `zh-HK` with matching placeholders.
5. **No quiet-hours or suppression policy in existing senders.** The contract
   defines an HKT 08:00–20:00 send window and requires explicit
   `suppressed: false`; true/missing/unavailable suppression fails closed.
   Existing senders are unchanged.
6. **No lifecycle measurement events.** Delivery/action/opt-out measures and a
   dated window belong to 10.4; no new event vocabulary is added in 10.0.
7. **Pulse is paused.** No lifecycle candidate may promise a monitoring run or
   nudge `start_run`/`monitoring_status`; the weekly digest excludes them.
8. **Monthly report review is manual.** There is no owner reminder or
   report-ready email; 10.2 will link to the existing report and never auto-send
   a client-facing report.
