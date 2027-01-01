import {
  DEFAULT_LIFECYCLE_PREFERENCES,
  LIFECYCLE_CADENCE,
  LIFECYCLE_EMAIL_FLAG,
  LIFECYCLE_LOCALES,
  LIFECYCLE_RULE_VERSION,
  LIFECYCLE_SENDER_IMPLEMENTED,
  LIFECYCLE_TOUCHPOINTS,
  LIFECYCLE_WEEKLY_DIGEST_ACTIONS,
  MONTH_CLOSE_REMINDER_BY_STATE,
  WORK_REMINDER_BY_STATE,
  isLifecycleEmailMasterEnabled,
  lifecyclePreferencesHref,
  type LifecycleEnv,
// @ts-expect-error -- plain-node inventory CLI imports this module directly
} from './contract.ts'

export type LifecycleInventoryChannel =
  | 'managed_auth_email'
  | 'transactional_email'
  | 'alert_email'
  | 'trial_email'
  | 'report_email'
  | 'in_app'
  | 'manual_link'

export type LifecycleInventoryEntry = {
  id: string
  channel: LifecycleInventoryChannel
  label: string
  source: string
  files: readonly string[]
  trigger: string
  cadence: string
  preference: string
  dedupe: string
  localeSupport: 'bilingual' | 'english_only' | 'provider_managed'
  notes: string
}

export const LIFECYCLE_INVENTORY: readonly LifecycleInventoryEntry[] = [
  {
    id: 'auth_sign_in',
    channel: 'managed_auth_email',
    label: 'Neon Auth sign-in email',
    source: 'Neon Auth (managed outside the repository)',
    files: [],
    trigger: 'Supported sign-in request',
    cadence: 'user_action',
    preference: 'provider_managed; no in-app preference',
    dedupe: 'provider_managed',
    localeSupport: 'provider_managed',
    notes: 'Transactional authentication mail; Phase 10 does not modify it.',
  },
  {
    id: 'member_invitation',
    channel: 'transactional_email',
    label: 'Member invitation email',
    source: 'lib/resend.ts::sendInvitationEmail',
    files: ['lib/resend.ts', 'lib/members/service.ts', 'app/api/account/invitations/route.ts'],
    trigger: 'POST /api/account/invitations via lib/members/service.ts',
    cadence: 'on_invitation',
    preference: 'none (transactional)',
    dedupe: 'invitation row; no email delivery ledger',
    localeSupport: 'bilingual',
    notes: 'Locale follows invitation input; send failure leaves the invitation usable.',
  },
  {
    id: 'sov_alert_email',
    channel: 'alert_email',
    label: 'SoV threshold/drop/recovery alert email',
    source: 'lib/resend.ts::sendAlertEmail via lib/alerts/evaluate.ts',
    files: ['lib/resend.ts', 'lib/alerts/evaluate.ts', 'lib/alerts/neon-store.ts', 'app/api/cron/evaluate-alerts/route.ts'],
    trigger: '/api/cron/evaluate-alerts (Worker 47 7 * * 1)',
    cadence: 'weekly_worker',
    preference: 'alert_configs.notify_email per brand',
    dedupe: 'alert_email_deliveries unique (client_id,type,scan_week); sent_at retained; expired unsent lease recoverable within 23 hours',
    localeSupport: 'english_only',
    notes: 'Existing SoV channel; excluded from lifecycle to avoid duplicate mail.',
  },
  {
    id: 'sov_alert_in_app',
    channel: 'in_app',
    label: 'SoV alert in-app notification',
    source: 'lib/alerts/neon-store.ts::upsertNotification',
    files: ['lib/alerts/neon-store.ts', 'components/dashboard/NotificationBell.tsx', 'app/api/notifications/route.ts'],
    trigger: '/api/cron/evaluate-alerts (Worker 47 7 * * 1)',
    cadence: 'weekly_worker',
    preference: 'alert_configs.notify_inapp per brand',
    dedupe: 'notifications unique (client_id,type,scan_week)',
    localeSupport: 'english_only',
    notes: 'Alert content is English; bell chrome is localized separately.',
  },
  {
    id: 'outcome_regression_in_app',
    channel: 'in_app',
    label: 'Outcome regression in-app notification',
    source: 'lib/outcome-integrations/evaluate.ts',
    files: ['lib/outcome-integrations/evaluate.ts', 'components/dashboard/NotificationBell.tsx'],
    trigger: '/api/cron/outcomes automation route (not in current Worker ROUTES)',
    cadence: 'outcome_cron',
    preference: 'none',
    dedupe: 'notifications_outcome_regression_unique on outcome_regression_id',
    localeSupport: 'bilingual',
    notes: 'One message carries English and Traditional Chinese text; excluded from lifecycle.',
  },
  {
    id: 'trial_email',
    channel: 'trial_email',
    label: 'Trial milestone email',
    source: 'lib/resend.ts::sendTrialEmail via app/api/cron/trial-emails/route.ts',
    files: ['lib/resend.ts', 'lib/trial-emails.ts', 'app/api/cron/trial-emails/route.ts'],
    trigger: '/api/cron/trial-emails (Worker 0 9 * * *)',
    cadence: 'daily_worker',
    preference: 'none (no opt-out)',
    dedupe: 'accounts.trial_emails_sent bitmask',
    localeSupport: 'english_only',
    notes: 'Day 1/5/7/10 milestones; pricing link points at en pricing.',
  },
  {
    id: 'enterprise_report_email',
    channel: 'report_email',
    label: 'Enterprise scheduled report email',
    source: 'lib/enterprise/delivery.ts::deliverEnterpriseJob via lib/enterprise/cron.ts',
    files: ['lib/enterprise/delivery.ts', 'lib/enterprise/cron.ts', 'app/api/cron/outcomes/route.ts'],
    trigger: '/api/cron/outcomes enterprise automation (schedule discovery + delivery queue)',
    cadence: 'schedule_driven',
    preference: 'enterprise schedule recipientIds + active manager actor + scheduled_reports feature',
    dedupe: 'enterprise_deliveries + Resend Idempotency-Key aiso-executive-v1:<jobId> + 23h window',
    localeSupport: 'bilingual',
    notes: 'Enterprise artifact delivery; not a lifecycle reminder and not changed in 10.0.',
  },
  {
    id: 'monthly_review_link',
    channel: 'manual_link',
    label: 'Monthly report review link',
    source: 'components/monthly-report/MonthlyReviewStatus.tsx + lib/monthly-report/review-token.ts',
    files: ['components/monthly-report/MonthlyReviewStatus.tsx', 'lib/monthly-report/review-token.ts', 'lib/monthly-report/review.ts'],
    trigger: 'Operator copies link from the monthly report screen',
    cadence: 'manual',
    preference: 'none; operator action',
    dedupe: 'signed token bound to report version with bounded expiry',
    localeSupport: 'bilingual',
    notes: 'No email delivery exists today; 10.2 is the first review reminder phase.',
  },
]

export const LIFECYCLE_GAPS = [
  { id: 'no_lifecycle_sender', summary: 'No lifecycle sender, schedule or Resend caller exists; 10.0 adds none.' },
  { id: 'no_unified_preferences', summary: 'No per-recipient lifecycle preference/consent record; alert toggles are per brand and not lifecycle consent.' },
  { id: 'no_lifecycle_ledger', summary: 'No shared lifecycle dedupe/cadence ledger exists; existing ledgers are channel-specific.' },
  { id: 'mixed_locale_support', summary: 'Alerts and trial emails are English-only; invitations and enterprise reports are bilingual.' },
  { id: 'no_quiet_hours_or_suppression', summary: 'Existing senders have no shared quiet-hours or bounce/complaint suppression policy.' },
  { id: 'no_lifecycle_measurement', summary: 'No lifecycle delivery/action/opt-out measurement vocabulary or window exists.' },
  { id: 'pulse_paused', summary: 'Pulse is paused; lifecycle must exclude monitoring start/status actions.' },
  { id: 'manual_monthly_review', summary: 'Monthly report review is a manually copied signed link, not an email; no auto-send to clients.' },
] as const

export function lifecycleInventorySnapshot(env: LifecycleEnv = process.env) {
  return {
    schemaVersion: 1,
    phase: 10,
    stage: '10.0',
    ruleVersion: LIFECYCLE_RULE_VERSION,
    readOnly: true as const,
    emailFlag: LIFECYCLE_EMAIL_FLAG,
    emailMasterEnabled: isLifecycleEmailMasterEnabled(env),
    senderImplemented: LIFECYCLE_SENDER_IMPLEMENTED,
    touchpoints: LIFECYCLE_TOUCHPOINTS,
    copyLocales: LIFECYCLE_LOCALES,
    defaultPreferences: DEFAULT_LIFECYCLE_PREFERENCES,
    sendWindow: { timeZone: 'Asia/Hong_Kong', start: '08:00', end: '20:00' },
    cadence: LIFECYCLE_CADENCE,
    mappings: {
      work: WORK_REMINDER_BY_STATE,
      monthlyClose: MONTH_CLOSE_REMINDER_BY_STATE,
      weeklyDigestActions: LIFECYCLE_WEEKLY_DIGEST_ACTIONS,
    },
    preferencesHref: {
      en: lifecyclePreferencesHref('en'),
      'zh-HK': lifecyclePreferencesHref('zh-HK'),
    },
    inventory: LIFECYCLE_INVENTORY,
    gaps: LIFECYCLE_GAPS,
  }
}

export function formatLifecycleInventory(snapshot: ReturnType<typeof lifecycleInventorySnapshot>): string {
  const lines = [
    `Phase 10 lifecycle inventory · rule ${snapshot.ruleVersion} · stage ${snapshot.stage} · read-only`,
    `Lifecycle email master flag ${snapshot.emailFlag}: ${snapshot.emailMasterEnabled ? 'enabled' : 'disabled (default)'}`,
    `Lifecycle sender implemented: ${snapshot.senderImplemented ? 'yes' : 'no'}`,
    `Touchpoints: ${snapshot.touchpoints.join(', ')}`,
    `Send window: ${snapshot.sendWindow.start}–${snapshot.sendWindow.end} ${snapshot.sendWindow.timeZone}`,
    `Existing channels (${snapshot.inventory.length}):`,
    ...snapshot.inventory.map(item => `  - ${item.id} [${item.channel}] ${item.localeSupport} · ${item.trigger}`),
    `Gaps (${snapshot.gaps.length}):`,
    ...snapshot.gaps.map(gap => `  - ${gap.id}: ${gap.summary}`),
  ]
  return lines.join('\n')
}
