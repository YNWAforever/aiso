import { describe, expect, it } from 'vitest'
import {
  isLifecycleInAppActionKind, isLifecycleNudgeActionKind, isWeeklyDigestActionKind,
} from '@/lib/lifecycle/contract'
import { parseLifecyclePreferenceUpdate } from '@/lib/lifecycle/habit-state'
import {
  isAllowedNudgeSettlementHref, isMonthlyCloseNudgeHref, isWorkNudgeHref, monthlyCloseNudgeHref,
  nudgeActionKindFor, parseNudgeHistory, parseNudgeSettlement, parseNudgeVisit, workNudgeHref,
} from '@/lib/lifecycle/nudges'

const client = '11111111-1111-4111-8111-111111111111'
const otherClient = '22222222-2222-4222-8222-222222222222'
const work = '33333333-3333-4333-8333-333333333333'
const id = '44444444-4444-4444-8444-444444444444'
const month = '2026-12'

describe('nudge action and destination contract', () => {
  it('accepts the exact four-toggle preference body and the legacy weekly-only shape', () => {
    const all = {
      weeklyNextMove: false, monthlyClose: true, approvalNudge: true, deliveryNudge: false, locale: 'zh-HK',
    }
    expect(parseLifecyclePreferenceUpdate(all)).toEqual(all)
    expect(parseLifecyclePreferenceUpdate({ weeklyNextMove: true, locale: 'en' }))
      .toEqual({ weeklyNextMove: true, locale: 'en' })
    for (const invalid of [
      { ...all, extra: true },
      { weeklyNextMove: false, monthlyClose: true, approvalNudge: true, locale: 'en' },
      { ...all, monthlyClose: 'yes' },
      { ...all, locale: 'fr' },
      { ...all, weeklyNextMove: 1 },
      {},
    ]) expect(parseLifecyclePreferenceUpdate(invalid)).toBeNull()
  })

  it('recognizes the closed nudge and weekly action vocabularies', () => {
    expect(isLifecycleNudgeActionKind('open_monthly_close')).toBe(true)
    expect(isLifecycleNudgeActionKind('review_submitted_work')).toBe(true)
    expect(isLifecycleNudgeActionKind('open_work_delivery')).toBe(true)
    expect(isLifecycleNudgeActionKind('review_work')).toBe(false)
    expect(isWeeklyDigestActionKind('review_work')).toBe(true)
    expect(isWeeklyDigestActionKind('open_monthly_close')).toBe(false)
    expect(isLifecycleInAppActionKind('start_run')).toBe(false)
    expect(nudgeActionKindFor('monthly_close')).toBe('open_monthly_close')
    expect(nudgeActionKindFor('approval_nudge')).toBe('review_submitted_work')
    expect(nudgeActionKindFor('delivery_nudge')).toBe('open_work_delivery')
  })

  it('builds and validates only canonical scoped monthly-close destinations', () => {
    const href = monthlyCloseNudgeHref('zh-HK', client, month)
    expect(href).toBe(`/zh-HK/dashboard/reports/monthly/${client}?m=2026-12&view=report`)
    expect(isMonthlyCloseNudgeHref(href, 'zh-HK', client, month)).toBe(true)
    expect(isMonthlyCloseNudgeHref(href, 'en', client, month)).toBe(false)
    expect(isMonthlyCloseNudgeHref(href, 'zh-HK', otherClient, month)).toBe(false)
    expect(isMonthlyCloseNudgeHref(href, 'zh-HK', client, '2026-11')).toBe(false)
    for (const invalid of [
      `https://evil.test/zh-HK/dashboard/reports/monthly/${client}?m=${month}&view=report`,
      `//evil.test/zh-HK/dashboard/reports/monthly/${client}?m=${month}&view=report`,
      `${href}#monthly-close`,
      `${href}&review=token`,
      `/zh-HK/dashboard/reports/monthly/${client}?m=${month}`,
      `/zh-HK/dashboard/reports/monthly/${client}/../settings?m=${month}&view=report`,
      `/zh-HK/dashboard/reports/monthly/${client}?m=${month}&view=settings`,
    ]) expect(isMonthlyCloseNudgeHref(invalid, 'zh-HK', client, month), invalid).toBe(false)
  })

  it('builds and validates only canonical scoped Work destinations', () => {
    const review = workNudgeHref('en', client, work, 'approval_nudge')
    const delivery = workNudgeHref('en', client, work, 'delivery_nudge')
    expect(review).toBe(`/en/dashboard/${client}/actions/${work}?view=review`)
    expect(delivery).toBe(`/en/dashboard/${client}/actions/${work}?view=delivery`)
    expect(isWorkNudgeHref(review, 'en', client, work, 'approval_nudge')).toBe(true)
    expect(isWorkNudgeHref(delivery, 'en', client, work, 'delivery_nudge')).toBe(true)
    expect(isWorkNudgeHref(review, 'en', client, work, 'delivery_nudge')).toBe(false)
    expect(isWorkNudgeHref(review, 'zh-HK', client, work, 'approval_nudge')).toBe(false)
    expect(isWorkNudgeHref(review, 'en', client, otherClient, 'approval_nudge')).toBe(false)
    for (const invalid of [
      `https://evil.test${review}`,
      `${review}&token=x`,
      `${review}#review`,
      `/en/dashboard/${client}/actions/${work}?view=overview`,
      `/en/dashboard/${client}/settings?view=review`,
    ]) expect(isWorkNudgeHref(invalid, 'en', client, work, 'approval_nudge'), invalid).toBe(false)
  })

  it('accepts only scoped internal settlement destinations', () => {
    expect(isAllowedNudgeSettlementHref(monthlyCloseNudgeHref('en', client, month), 'en')).toBe(true)
    expect(isAllowedNudgeSettlementHref(workNudgeHref('en', client, work, 'approval_nudge'), 'en')).toBe(true)
    for (const invalid of [
      'https://evil.test/en/dashboard',
      '/en/dashboard/settings',
      `/en/dashboard/reports/monthly/${client}?m=2026-13&view=report`,
      `/en/dashboard/reports/monthly/${client}?m=${month}&view=other`,
      `/en/dashboard/${client}/actions/${work}?view=draft`,
      `/en/dashboard/${client}/actions/${work}?view=review#x`,
      `//evil.test/en/dashboard/${client}/actions/${work}?view=review`,
    ]) expect(isAllowedNudgeSettlementHref(invalid, 'en'), invalid).toBe(false)
  })
})

describe('nudge response parsers', () => {
  const monthly = {
    id, touchpoint: 'monthly_close' as const, reason: 'monthly_close_draft' as const,
    clientId: client, brandName: 'Harbour Books', title: null,
    periodKey: month, actionKind: 'open_monthly_close' as const,
    href: monthlyCloseNudgeHref('en', client, month),
  }
  const approval = {
    id, touchpoint: 'approval_nudge' as const, reason: 'work_awaiting_review' as const,
    clientId: client, brandName: 'Harbour Books', title: 'Answer the top buyer question',
    periodKey: 'v2', actionKind: 'review_submitted_work' as const,
    href: workNudgeHref('en', client, work, 'approval_nudge'),
  }

  it('parses scoped visit responses and confirmed absence', () => {
    expect(parseNudgeVisit({ nudge: monthly }, 'en', { touchpoint: 'monthly_close', clientId: client }))
      .toEqual({ nudge: monthly })
    expect(parseNudgeVisit({ nudge: approval }, 'en', { touchpoint: 'approval_nudge', clientId: client, workId: work }))
      .toEqual({ nudge: approval })
    expect(parseNudgeVisit({ nudge: null }, 'en', { touchpoint: 'monthly_close', clientId: client }))
      .toEqual({ nudge: null })
    for (const invalid of [
      { nudge: { ...monthly, title: 'unexpected' } },
      { nudge: { ...monthly, extra: true } },
      { nudge: { ...monthly, clientId: otherClient } },
      { nudge: { ...monthly, href: monthly.href.replace('view=report', 'view=other') } },
      { nudge: { ...monthly, brandName: 'https://evil.test' } },
      { nudge: { ...monthly, actionKind: 'review_work' } },
      { nudge: approval, extra: null },
    ]) expect(parseNudgeVisit(invalid, 'en', { touchpoint: 'monthly_close', clientId: client })).toBeNull()
    expect(parseNudgeVisit({ nudge: { ...approval, workId: otherClient } }, 'en',
      { touchpoint: 'approval_nudge', clientId: client, workId: work })).toBeNull()
    expect(parseNudgeVisit({ nudge: { ...approval, href: workNudgeHref('en', client, otherClient, 'approval_nudge') } }, 'en',
      { touchpoint: 'approval_nudge', clientId: client, workId: work })).toBeNull()
    expect(parseNudgeVisit({ nudge: { ...approval, title: null } }, 'en',
      { touchpoint: 'approval_nudge', clientId: client, workId: work })).toBeNull()
  })

  it('validates unified history items and settled shape rules', () => {
    const weekly = {
      id, touchpoint: 'weekly_next_move', state: 'delivered', brandName: 'Harbour Books', title: null,
      periodKey: '2026-W52', actionKind: 'review_work', deliveredAt: '2026-12-21T09:00:00.000Z', actionable: true,
    }
    const work = {
      id, touchpoint: 'delivery_nudge', state: 'dismissed', brandName: 'Harbour Books',
      title: 'Answer the top buyer question', periodKey: 'v2', actionKind: 'open_work_delivery',
      deliveredAt: '2026-12-22T09:00:00.000Z', actionable: false,
    }
    expect(parseNudgeHistory({ history: [weekly, work] })).toEqual({ history: [weekly, work] })
    for (const invalid of [
      { ...weekly, state: 'reserved' },
      { ...weekly, actionable: true, state: 'dismissed' },
      { ...weekly, title: 'Unexpected' },
      { ...weekly, actionKind: 'open_monthly_close' },
      { ...weekly, periodKey: '2026-12' },
      { ...weekly, touchpoint: 'monthly_close' },
      { ...work, periodKey: 'v0' },
      { ...work, title: null, actionable: true },
      { ...work, title: 'javascript:alert(1)' },
      { ...work, extra: 1 },
    ]) expect(parseNudgeHistory({ history: [invalid] }), JSON.stringify(invalid)).toBeNull()
    expect(parseNudgeHistory({ history: Array(11).fill(weekly) })).toBeNull()
    expect(parseNudgeHistory({ history: 'x' })).toBeNull()
    expect(parseNudgeSettlement({ href: monthly.href }, 'en', 'open')).toEqual({ href: monthly.href })
    expect(parseNudgeSettlement({ href: null }, 'en', 'dismiss')).toEqual({ href: null })
    expect(parseNudgeSettlement({ href: null }, 'en', 'open')).toBeNull()
    expect(parseNudgeSettlement({ href: monthly.href }, 'en', 'dismiss')).toBeNull()
    expect(parseNudgeSettlement({ href: 'https://evil.test' }, 'en', 'open')).toBeNull()
    expect(parseNudgeSettlement({ href: monthly.href, extra: 1 }, 'en', 'open')).toBeNull()
  })
})
