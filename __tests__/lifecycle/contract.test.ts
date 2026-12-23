import { describe, expect, it } from 'vitest'
import {
  DEFAULT_LIFECYCLE_PREFERENCES,
  LIFECYCLE_CADENCE,
  LIFECYCLE_LOCALES,
  LIFECYCLE_RULE_VERSION,
  LIFECYCLE_TOUCHPOINTS,
  LIFECYCLE_WEEKLY_DIGEST_ACTIONS,
  MONTH_CLOSE_REMINDER_BY_STATE,
  WORK_REMINDER_BY_STATE,
  isAllowedLifecycleHref,
  isLifecycleEmailMasterEnabled,
  isLifecycleSendWindow,
  isWeeklyDigestActionKind,
  lifecycleCadenceScopeKey,
  lifecycleDedupeKey,
  lifecycleEmailDecision,
  lifecyclePreferencesHref,
  monthCloseReminderReason,
  workReminderFor,
  touchpointPreferenceEnabled,
  type LifecycleLocale,
  type LifecyclePreferences,
  type LifecycleTouchpoint,
} from '@/lib/lifecycle/contract'
import {
  LIFECYCLE_COPY,
  LIFECYCLE_COPY_PLACEHOLDERS,
  LIFECYCLE_COPY_VALUE_LIMITS,
  renderLifecycleCopy,
} from '@/lib/lifecycle/copy'

const HKT_0800 = Date.parse('2026-12-23T00:00:00.000Z')
const HKT_0800_MINUS_1MS = HKT_0800 - 1
const HKT_2000_MINUS_1MS = Date.parse('2026-12-23T11:59:59.999Z')
const HKT_2000 = Date.parse('2026-12-23T12:00:00.000Z')

const allEnabled = (overrides: Partial<LifecyclePreferences> = {}): LifecyclePreferences => ({
  emailEnabled: true,
  weeklyNextMove: true,
  monthlyClose: true,
  approvalNudge: true,
  deliveryNudge: true,
  locale: 'en',
  ...overrides,
})

describe('lifecycle master flag and send window', () => {
  it('is disabled unless the master flag is exactly 1', () => {
    expect(isLifecycleEmailMasterEnabled({})).toBe(false)
    for (const value of ['', '0', 'true', '1 ', '1\n', 'TRUE']) {
      expect(isLifecycleEmailMasterEnabled({ FEATURE_LIFECYCLE_EMAIL: value })).toBe(false)
    }
    expect(isLifecycleEmailMasterEnabled({ FEATURE_LIFECYCLE_EMAIL: '1' })).toBe(true)
  })

  it('opens only between 08:00 HKT inclusive and 20:00 HKT exclusive', () => {
    expect(isLifecycleSendWindow(HKT_0800_MINUS_1MS)).toBe(false)
    expect(isLifecycleSendWindow(HKT_0800)).toBe(true)
    expect(isLifecycleSendWindow(HKT_0800 + 1)).toBe(true)
    expect(isLifecycleSendWindow(HKT_2000_MINUS_1MS)).toBe(true)
    expect(isLifecycleSendWindow(HKT_2000)).toBe(false)
    expect(isLifecycleSendWindow(Date.parse('2026-12-22T16:00:00.000Z'))).toBe(false)
    expect(isLifecycleSendWindow(Number.NaN)).toBe(false)
  })
})

describe('lifecycle preference and consent gate', () => {
  it('has a fail-closed default preference object', () => {
    expect(DEFAULT_LIFECYCLE_PREFERENCES).toEqual({
      emailEnabled: false, weeklyNextMove: false, monthlyClose: false, approvalNudge: false, deliveryNudge: false, locale: null,
    })
    expect(lifecycleEmailDecision({ touchpoint: 'weekly_next_move', preferences: DEFAULT_LIFECYCLE_PREFERENCES, env: { FEATURE_LIFECYCLE_EMAIL: '1' }, now: HKT_0800, suppressed: false }))
      .toEqual({ allowed: false, reason: 'email_disabled' })
  })

  it('refuses when master flag, preferences, email or touchpoint is missing/disabled', () => {
    const prefs = allEnabled()
    expect(lifecycleEmailDecision({ touchpoint: 'weekly_next_move', preferences: prefs, env: {}, now: HKT_0800, suppressed: false }))
      .toEqual({ allowed: false, reason: 'master_disabled' })
    expect(lifecycleEmailDecision({ touchpoint: 'weekly_next_move', preferences: null, env: { FEATURE_LIFECYCLE_EMAIL: '1' }, now: HKT_0800, suppressed: false }))
      .toEqual({ allowed: false, reason: 'preference_missing' })
    expect(lifecycleEmailDecision({ touchpoint: 'weekly_next_move', preferences: allEnabled({ emailEnabled: false }), env: { FEATURE_LIFECYCLE_EMAIL: '1' }, now: HKT_0800, suppressed: false }))
      .toEqual({ allowed: false, reason: 'email_disabled' })
    for (const [touchpoint, key] of [
      ['weekly_next_move', 'weeklyNextMove'],
      ['monthly_close', 'monthlyClose'],
      ['approval_nudge', 'approvalNudge'],
      ['delivery_nudge', 'deliveryNudge'],
    ] as const) {
      const disabled = allEnabled({ [key]: false })
      expect(touchpointPreferenceEnabled(disabled, touchpoint)).toBe(false)
      expect(lifecycleEmailDecision({ touchpoint, preferences: disabled, env: { FEATURE_LIFECYCLE_EMAIL: '1' }, now: HKT_0800, suppressed: false }))
        .toEqual({ allowed: false, reason: 'touchpoint_disabled' })
    }
  })

  it('rejects unsupported locale, suppression and quiet hours', () => {
    const env = { FEATURE_LIFECYCLE_EMAIL: '1' }
    expect(lifecycleEmailDecision({ touchpoint: 'monthly_close', preferences: allEnabled({ locale: null }), env, now: HKT_0800, suppressed: false }))
      .toEqual({ allowed: false, reason: 'locale_unsupported' })
    for (const suppressed of [true, null, undefined]) {
      expect(lifecycleEmailDecision({ touchpoint: 'monthly_close', preferences: allEnabled(), env, now: HKT_0800, suppressed }))
        .toEqual({ allowed: false, reason: 'suppressed' })
    }
    expect(lifecycleEmailDecision({
      touchpoint: 'monthly_close', preferences: allEnabled(), env, now: HKT_0800,
    } as never)).toEqual({ allowed: false, reason: 'suppressed' })
    expect(lifecycleEmailDecision({ touchpoint: 'monthly_close', preferences: allEnabled(), env, now: HKT_2000, suppressed: false }))
      .toEqual({ allowed: false, reason: 'quiet_hours' })
    expect(lifecycleEmailDecision({ touchpoint: 'monthly_close', preferences: allEnabled(), env, now: HKT_0800_MINUS_1MS, suppressed: false }))
      .toEqual({ allowed: false, reason: 'quiet_hours' })
  })

  it('allows only when every condition passes', () => {
    const env = { FEATURE_LIFECYCLE_EMAIL: '1' }
    for (const touchpoint of LIFECYCLE_TOUCHPOINTS) {
      for (const locale of LIFECYCLE_LOCALES) {
        expect(lifecycleEmailDecision({ touchpoint, preferences: allEnabled({ locale }), env, now: HKT_0800, suppressed: false }))
          .toEqual({ allowed: true, reason: 'allowed' })
        expect(lifecycleEmailDecision({ touchpoint, preferences: allEnabled({ locale }), env, now: HKT_2000_MINUS_1MS, suppressed: false }))
          .toEqual({ allowed: true, reason: 'allowed' })
      }
    }
  })
})

describe('closed due-state mappings', () => {
  it('maps every Monthly Close state and suppresses client-waiting/closed states', () => {
    expect(Object.keys(MONTH_CLOSE_REMINDER_BY_STATE).sort()).toEqual(
      ['approved', 'awaiting_review', 'changes_requested', 'draft', 'not_started', 'published', 'revoked'],
    )
    expect(MONTH_CLOSE_REMINDER_BY_STATE).toEqual({
      not_started: 'monthly_close_not_started',
      draft: 'monthly_close_draft',
      changes_requested: 'monthly_close_changes_requested',
      awaiting_review: null,
      approved: 'monthly_close_approved_not_published',
      published: null,
      revoked: null,
    })
    expect(monthCloseReminderReason('draft')).toBe('monthly_close_draft')
    expect(monthCloseReminderReason('unknown' as never)).toBeNull()
  })

  it('maps only Work awaiting_review and approved to nudges', () => {
    expect(Object.keys(WORK_REMINDER_BY_STATE).sort()).toEqual(
      ['approved', 'awaiting_review', 'changes_requested', 'delivered', 'dismissed', 'drafting', 'outcome_recorded', 'suggested'],
    )
    expect(workReminderFor('awaiting_review')).toEqual({ touchpoint: 'approval_nudge', reason: 'work_awaiting_review' })
    expect(workReminderFor('approved')).toEqual({ touchpoint: 'delivery_nudge', reason: 'work_approved_not_delivered' })
    for (const state of ['suggested', 'drafting', 'changes_requested', 'delivered', 'outcome_recorded', 'dismissed'] as const) {
      expect(workReminderFor(state)).toBeNull()
    }
    expect(workReminderFor('unknown' as never)).toBeNull()
  })

  it('allows only the six non-monitoring Home action kinds for the weekly digest', () => {
    expect(LIFECYCLE_WEEKLY_DIGEST_ACTIONS).toEqual([
      'resume_questions', 'confirm_prompts', 'review_run', 'review_results', 'review_opportunity', 'review_work',
    ])
    for (const kind of LIFECYCLE_WEEKLY_DIGEST_ACTIONS) expect(isWeeklyDigestActionKind(kind)).toBe(true)
    for (const kind of ['start_run', 'monitoring_status', 'create_brand', 'other', '', null]) {
      expect(isWeeklyDigestActionKind(kind)).toBe(false)
    }
  })
})

describe('cadence and dedupe keys', () => {
  it('pins the cadence caps and minimum intervals', () => {
    expect(LIFECYCLE_RULE_VERSION).toBe('2026-12-23.v1')
    expect(LIFECYCLE_CADENCE).toEqual({
      weekly_next_move: { period: 'user_iso_week', maxPerPeriod: 1, minIntervalHours: null },
      monthly_close: { period: 'brand_month', maxPerPeriod: 4, minIntervalHours: 168 },
      approval_nudge: { period: 'work_version', maxPerPeriod: 2, minIntervalHours: 48 },
      delivery_nudge: { period: 'work_version', maxPerPeriod: 2, minIntervalHours: 48 },
    })
    expect(LIFECYCLE_TOUCHPOINTS).toEqual(['weekly_next_move', 'monthly_close', 'approval_nudge', 'delivery_nudge'])
    expect(LIFECYCLE_LOCALES).toEqual(['en', 'zh-HK'])
  })

  it('separates cadence buckets from occurrence-scoped dedupe keys', () => {
    const accountId = '10000000-0000-4000-8000-000000000001'
    const recipientProfileId = '30000000-0000-4000-8000-000000000001'
    const clientId = '20000000-0000-4000-8000-000000000001'
    const workId = '40000000-0000-4000-8000-000000000001'
    const weekly = { touchpoint: 'weekly_next_move' as const, accountId, recipientProfileId, periodKey: '2026-W52' }
    expect(lifecycleCadenceScopeKey(weekly))
      .toBe(`weekly_next_move:${accountId}:${recipientProfileId}:user_iso_week:2026-W52`)
    expect(lifecycleDedupeKey(weekly, 1))
      .toBe(`weekly_next_move:${accountId}:${recipientProfileId}:-:home:2026-W52:1`)
    expect(() => lifecycleDedupeKey(weekly, 2)).toThrow('INVALID_LIFECYCLE_KEY')

    const monthly = { touchpoint: 'monthly_close' as const, accountId: accountId.toUpperCase(), recipientProfileId, clientId, periodKey: '2026-12' }
    expect(lifecycleCadenceScopeKey(monthly))
      .toBe(`monthly_close:${accountId}:${clientId}:brand_month:2026-12`)
    expect(lifecycleCadenceScopeKey({ ...monthly, recipientProfileId: workId }))
      .toBe(lifecycleCadenceScopeKey(monthly))
    expect(lifecycleDedupeKey(monthly, 4))
      .toBe(`monthly_close:${accountId}:${recipientProfileId}:${clientId}:monthly_close:2026-12:4`)
    expect(() => lifecycleDedupeKey(monthly, 5)).toThrow('INVALID_LIFECYCLE_KEY')

    const approval = { touchpoint: 'approval_nudge' as const, accountId, recipientProfileId, clientId, workId, periodKey: 'v12' }
    const delivery = { ...approval, touchpoint: 'delivery_nudge' as const }
    expect(lifecycleCadenceScopeKey(approval))
      .toBe(`approval_nudge:${accountId}:${clientId}:${workId}:work_version:v12`)
    expect(lifecycleCadenceScopeKey({ ...approval, recipientProfileId: workId }))
      .toBe(lifecycleCadenceScopeKey(approval))
    expect(lifecycleDedupeKey(approval, 2))
      .toBe(`approval_nudge:${accountId}:${recipientProfileId}:${clientId}:${workId}:v12:2`)
    expect(lifecycleCadenceScopeKey(delivery)).toContain('delivery_nudge')
    expect(lifecycleDedupeKey(delivery, 1)).toContain('delivery_nudge')
    expect(lifecycleCadenceScopeKey({ ...weekly, clientId } as never)).toBe(lifecycleCadenceScopeKey(weekly))

    const invalidInputs = [
      { ...weekly, accountId: 'not-a-uuid' },
      { ...weekly, recipientProfileId: 'nope' },
      { ...weekly, periodKey: '2026-12' },
      { ...weekly, periodKey: '2025-W53' },
      { ...monthly, clientId: 'nope' },
      { ...monthly, periodKey: '2026-13' },
      { ...monthly, periodKey: '2026-W52' },
      { ...approval, workId: 'nope' },
      { ...approval, periodKey: '2026-12' },
      { ...approval, touchpoint: 'bad' },
    ]
    for (const invalid of invalidInputs) {
      expect(() => lifecycleCadenceScopeKey(invalid as never), JSON.stringify(invalid)).toThrow('INVALID_LIFECYCLE_KEY')
    }
    for (const occurrence of [0, -1, 1.5, Number.NaN, 3]) {
      expect(() => lifecycleDedupeKey(approval, occurrence), String(occurrence)).toThrow('INVALID_LIFECYCLE_KEY')
    }
    expect(lifecycleCadenceScopeKey({ ...weekly, periodKey: '2026-W53' }))
      .toContain('2026-W53')
  })
})

describe('one internal primary action and bilingual copy', () => {
  it('allows only internal dashboard/onboarding routes in the message locale', () => {
    expect(isAllowedLifecycleHref('/en/dashboard', 'en')).toBe(true)
    expect(isAllowedLifecycleHref('/en/dashboard/acme/actions/123?view=review', 'en')).toBe(true)
    expect(isAllowedLifecycleHref('/zh-HK/dashboard/reports/monthly/abc?m=2026-12', 'zh-HK')).toBe(true)
    expect(isAllowedLifecycleHref('/en/onboarding', 'en')).toBe(true)
    expect(isAllowedLifecycleHref('/zh-HK/onboarding', 'en')).toBe(false)
    for (const bad of [
      'https://evil.example/en/dashboard', '//evil.example/en/dashboard', '/en/auth/login', '/en/dashboard/../secret',
      '/en/dashboard/work?review=token', '/en/dashboard/work?token=x', '/en/dashboard/work?session=x',
      '/en/dashboard/work?access_token=x', '/en/dashboard/work?reviewToken=x', '/en/dashboard/work?api_key=x',
      '/en/dashboard/work?signature=x', '/en/dashboard/work?auth=x', '/en/dashboard/work?x=1&review=token',
      '/en/dashboard/%2e%2e/secret', '/en/dashboard/%252e%252e/secret', '/en/dashboard/work?re%76iew=token',
      '/en/dashboard/work?q=hello%20world', '/en/dashboard//evil', '/en/dashboard/./work', '/en/dashboard/#x',
      '/en/dashboard/work?next=https://evil.example', '/en/dashboard/work?next=//evil.example',
      '/en/dashboard/work?next=javascript:alert(1)',
      '/en/dashboard\\evil', '/en/dashboard/work?x=1 2', '/en/dashboard/work\n', 'javascript:alert(1)', '',
      '/en/dashboardX', '/en/onboarding/extra',
    ]) {
      expect(isAllowedLifecycleHref(bad, 'en'), bad).toBe(false)
    }
    expect(lifecyclePreferencesHref('en')).toBe('/en/dashboard/settings')
    expect(lifecyclePreferencesHref('zh-HK')).toBe('/zh-HK/dashboard/settings')
  })

  it('has matching placeholders and bilingual templates for every touchpoint', () => {
    for (const touchpoint of LIFECYCLE_TOUCHPOINTS) {
      const required = LIFECYCLE_COPY_PLACEHOLDERS[touchpoint]
      const placeholders = (text: string) => [...text.matchAll(/\{([A-Za-z]\w*)\}/g)].map(match => match[1]).sort()
      for (const locale of LIFECYCLE_LOCALES) {
        const template = LIFECYCLE_COPY[touchpoint][locale]
        expect(template.subject.trim().length).toBeGreaterThan(0)
        expect(template.body.trim().length).toBeGreaterThan(0)
        expect(template.actionLabel.trim().length).toBeGreaterThan(0)
        expect([...new Set(placeholders(`${template.subject} ${template.body}`))]).toEqual(required)
      }
      expect(placeholders(LIFECYCLE_COPY[touchpoint].en.body)).toEqual(placeholders(LIFECYCLE_COPY[touchpoint]['zh-HK'].body))
      expect(LIFECYCLE_COPY[touchpoint].en.subject).not.toBe(LIFECYCLE_COPY[touchpoint]['zh-HK'].subject)
    }
    expect(JSON.stringify(LIFECYCLE_COPY)).not.toMatch(/(?<!Fimmick\s)\bAISO\b/)
  })

  it('renders plain-text copy with required values and fails closed on missing values', () => {
    expect(renderLifecycleCopy('weekly_next_move', 'en', { brandName: 'Acme' })).toEqual({
      subject: 'Your next move in Fimmick AISO',
      body: 'One next move is ready for Acme.',
      actionLabel: 'Open next move',
    })
    expect(renderLifecycleCopy('monthly_close', 'zh-HK', { brandName: 'Acme', month: '2026-12' }).body)
      .toContain('Acme · 2026-12')
    expect(renderLifecycleCopy('approval_nudge', 'en', { title: 'Change 1' }).body).toContain('Change 1')
    expect(renderLifecycleCopy('approval_nudge', 'en', { title: 'Metadata: update' }).body).toContain('Metadata: update')
    expect(renderLifecycleCopy('weekly_next_move', 'en', { brandName: '  Acme  ' }).body)
      .toContain('Acme')
    expect(renderLifecycleCopy('delivery_nudge', 'zh-HK', { title: 'Change 1' })).toEqual({
      subject: '已批准的變更等待交付',
      body: '「Change 1」已獲批准，等待交付。',
      actionLabel: '開啟交付',
    })
    expect(() => renderLifecycleCopy('weekly_next_move', 'en', {})).toThrow('MISSING_LIFECYCLE_COPY_VALUE')
    expect(() => renderLifecycleCopy('weekly_next_move', 'fr' as LifecycleLocale, { brandName: 'Acme' })).toThrow('INVALID_LIFECYCLE_LOCALE')
    expect(() => renderLifecycleCopy('unknown' as LifecycleTouchpoint, 'en', {})).toThrow('INVALID_LIFECYCLE_TOUCHPOINT')
    for (const values of [
      { brandName: '   ' },
      { brandName: 'Acme\nBcc: victim@example.com' },
      { brandName: 'https://evil.example' },
      { brandName: 'www.evil.example' },
      { brandName: 'x'.repeat(LIFECYCLE_COPY_VALUE_LIMITS.brandName + 1) },
    ]) {
      expect(() => renderLifecycleCopy('weekly_next_move', 'en', values), JSON.stringify(values)).toThrow(/MISSING|INVALID_LIFECYCLE_COPY_VALUE/)
    }
    expect(() => renderLifecycleCopy('monthly_close', 'en', { brandName: 'Acme', month: '2026-13' }))
      .toThrow('INVALID_LIFECYCLE_COPY_VALUE')
    expect(() => renderLifecycleCopy('approval_nudge', 'en', { title: 'x'.repeat(LIFECYCLE_COPY_VALUE_LIMITS.title + 1) }))
      .toThrow('INVALID_LIFECYCLE_COPY_VALUE')
    expect(() => renderLifecycleCopy('approval_nudge', 'en', { title: 'mailto:victim@example.com' }))
      .toThrow('INVALID_LIFECYCLE_COPY_VALUE')
  })
})
