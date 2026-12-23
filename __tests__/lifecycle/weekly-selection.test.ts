import { describe, expect, it } from 'vitest'
import {
  lifecycleCadenceScopeKey,
  lifecycleDedupeKey,
  lifecycleUtcWeekKey,
} from '@/lib/lifecycle/contract'
import {
  DEFAULT_LIFECYCLE_IN_APP_PREFERENCES,
  isAllowedLifecycleInAppHref,
  isLifecycleInAppMasterEnabled,
  lifecycleInAppDecision,
  type LifecycleInAppPreferences,
  type LifecycleInAppRecipient,
} from '@/lib/lifecycle/in-app'
import {
  selectWeeklyNextMove,
  type WeeklyNextMoveBrandSnapshot,
} from '@/lib/lifecycle/weekly-selection'

const ACCOUNT_ID = '11111111-1111-4111-8111-111111111111'
const RECIPIENT_ID = '22222222-2222-4222-8222-222222222222'
const OTHER_RECIPIENT_ID = '33333333-3333-4333-8333-333333333333'
const BRAND_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const BRAND_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const BRAND_C = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
const NOW_MS = Date.parse('2026-12-23T09:00:00.000Z')

function preferences(overrides: Partial<LifecycleInAppPreferences> = {}): LifecycleInAppPreferences {
  return {
    inAppEnabled: true,
    weeklyNextMove: true,
    monthlyClose: false,
    approvalNudge: false,
    deliveryNudge: false,
    locale: 'en',
    ...overrides,
  }
}

function recipient(overrides: Partial<LifecycleInAppRecipient> = {}): LifecycleInAppRecipient {
  return {
    accountId: ACCOUNT_ID,
    recipientProfileId: RECIPIENT_ID,
    active: true,
    suppressed: false,
    preferences: preferences(),
    ...overrides,
  }
}

function workHref(brandId: string, locale: 'en' | 'zh-HK' = 'en'): string {
  return `/${locale}/dashboard/${brandId}/opportunities?draft=${brandId}`
}

function brand(
  brandId: string,
  brandName: string,
  portfolioOrder: number,
  overrides: Partial<WeeklyNextMoveBrandSnapshot> = {},
): WeeklyNextMoveBrandSnapshot {
  return {
    brandId,
    brandName,
    portfolioOrder,
    nextStep: { kind: 'review_work', href: workHref(brandId) },
    ...overrides,
  }
}

function weeklyScope(periodKey: string, recipientProfileId = RECIPIENT_ID): string {
  return lifecycleCadenceScopeKey({
    touchpoint: 'weekly_next_move',
    accountId: ACCOUNT_ID,
    recipientProfileId,
    periodKey,
  })
}

function weeklyDedupe(periodKey: string, recipientProfileId = RECIPIENT_ID): string {
  return lifecycleDedupeKey({
    touchpoint: 'weekly_next_move',
    accountId: ACCOUNT_ID,
    recipientProfileId,
    periodKey,
  }, 1)
}

describe('Phase 11 in-app contract', () => {
  it('keeps the in-app master flag separate and exact', () => {
    expect(isLifecycleInAppMasterEnabled({})).toBe(false)
    for (const value of ['', '0', 'true', '1 ', 'TRUE']) {
      expect(isLifecycleInAppMasterEnabled({ FEATURE_LIFECYCLE_INAPP: value })).toBe(false)
      expect(isLifecycleInAppMasterEnabled({ FEATURE_LIFECYCLE_EMAIL: value })).toBe(false)
    }
    expect(isLifecycleInAppMasterEnabled({ FEATURE_LIFECYCLE_INAPP: '1' })).toBe(true)
    expect(isLifecycleInAppMasterEnabled({ FEATURE_LIFECYCLE_EMAIL: '1' })).toBe(false)
  })

  it('has fail-closed default preferences', () => {
    expect(DEFAULT_LIFECYCLE_IN_APP_PREFERENCES).toEqual({
      inAppEnabled: false,
      weeklyNextMove: false,
      monthlyClose: false,
      approvalNudge: false,
      deliveryNudge: false,
      locale: null,
    })
  })

  it('fails closed for inactive, missing, disabled, unsupported and suppressed recipients', () => {
    const allowed = lifecycleInAppDecision({ touchpoint: 'weekly_next_move', recipient: recipient() })
    expect(allowed).toEqual({ allowed: true, reason: 'allowed' })

    for (const active of [false, null, undefined]) {
      expect(lifecycleInAppDecision({
        touchpoint: 'weekly_next_move', recipient: recipient({ active }),
      })).toEqual({ allowed: false, reason: 'recipient_inactive' })
    }
    expect(lifecycleInAppDecision({
      touchpoint: 'weekly_next_move', recipient: recipient({ preferences: null }),
    })).toEqual({ allowed: false, reason: 'preference_missing' })
    expect(lifecycleInAppDecision({
      touchpoint: 'weekly_next_move', recipient: recipient({ preferences: preferences({ inAppEnabled: false }) }),
    })).toEqual({ allowed: false, reason: 'inapp_disabled' })
    for (const [touchpoint, key] of [
      ['weekly_next_move', 'weeklyNextMove'],
      ['monthly_close', 'monthlyClose'],
      ['approval_nudge', 'approvalNudge'],
      ['delivery_nudge', 'deliveryNudge'],
    ] as const) {
      expect(lifecycleInAppDecision({
        touchpoint,
        recipient: recipient({ preferences: preferences({ [key]: false }) }),
      })).toEqual({ allowed: false, reason: 'touchpoint_disabled' })
    }
    for (const locale of [null, 'fr' as never]) {
      expect(lifecycleInAppDecision({
        touchpoint: 'weekly_next_move', recipient: recipient({ preferences: preferences({ locale }) }),
      })).toEqual({ allowed: false, reason: 'locale_unsupported' })
    }
    for (const suppressed of [true, null, undefined]) {
      expect(lifecycleInAppDecision({
        touchpoint: 'weekly_next_move', recipient: recipient({ suppressed }),
      })).toEqual({ allowed: false, reason: 'suppressed' })
    }
  })

  it('allows only a simple in-app anchor on top of an allowed internal route', () => {
    const base = `/en/dashboard/${BRAND_A}/observations?run=${BRAND_A}&week=2026-12-21&runStatus=unclassified`
    expect(isAllowedLifecycleInAppHref(base, 'en')).toBe(true)
    expect(isAllowedLifecycleInAppHref(`${base}#run-status`, 'en')).toBe(true)
    expect(isAllowedLifecycleInAppHref(`/en/dashboard/${BRAND_A}?step=monitor#first-monitoring`, 'en')).toBe(true)
    expect(isAllowedLifecycleInAppHref(`/zh-HK/onboarding#a_1`, 'zh-HK')).toBe(true)
    for (const bad of [
      `${base}#`, `${base}#1bad`, `${base}#bad space`, `${base}##run-status`, `${base}#../evil`,
      `${base}#run-status/more`, `${base}#run%2Dstatus`, `${base}#run.status`, `https://evil.example/${BRAND_A}#x`,
      `/en/dashboard/%2e%2e/secret#x`, `/en/dashboard/${BRAND_A}?review=token#x`, `/en/pricing#x`,
      `/zh-HK/dashboard/${BRAND_A}#x`,
    ]) {
      expect(isAllowedLifecycleInAppHref(bad, 'en'), bad).toBe(false)
    }
  })

  it('derives UTC ISO week keys at year and 52/53-week boundaries', () => {
    expect(lifecycleUtcWeekKey(Date.parse('2024-12-29T23:59:59.999Z'))).toBe('2024-W52')
    expect(lifecycleUtcWeekKey(Date.parse('2024-12-30T00:00:00.000Z'))).toBe('2025-W01')
    expect(lifecycleUtcWeekKey(Date.parse('2026-12-27T23:59:59.999Z'))).toBe('2026-W52')
    expect(lifecycleUtcWeekKey(Date.parse('2026-12-28T00:00:00.000Z'))).toBe('2026-W53')
    expect(lifecycleUtcWeekKey(Date.parse('2027-01-03T23:59:59.999Z'))).toBe('2026-W53')
    expect(lifecycleUtcWeekKey(Date.parse('2027-01-04T00:00:00.000Z'))).toBe('2027-W01')
    expect(lifecycleUtcWeekKey(Date.parse('2020-12-31T12:00:00.000Z'))).toBe('2020-W53')
    expect(() => lifecycleUtcWeekKey(Number.NaN)).toThrow('INVALID_LIFECYCLE_PERIOD')
    expect(() => lifecycleUtcWeekKey(Number.POSITIVE_INFINITY)).toThrow('INVALID_LIFECYCLE_PERIOD')
  })
})

describe('Phase 11 weekly next-move selection', () => {
  it('selects one existing Home action using portfolio order regardless of input order', () => {
    const selected = selectWeeklyNextMove({
      recipient: recipient(),
      brands: [
        brand(BRAND_B, 'Harbour Works', 1),
        brand(BRAND_A, 'Northstar Studio', 0),
      ],
      nowMs: NOW_MS,
    })
    expect(selected).toMatchObject({
      status: 'selected',
      reason: 'selected',
      accountId: ACCOUNT_ID,
      recipientProfileId: RECIPIENT_ID,
      periodKey: '2026-W52',
      scopeKey: weeklyScope('2026-W52'),
      dedupeKey: weeklyDedupe('2026-W52'),
      candidate: {
        touchpoint: 'weekly_next_move',
        accountId: ACCOUNT_ID,
        recipientProfileId: RECIPIENT_ID,
        locale: 'en',
        periodKey: '2026-W52',
        scopeKey: weeklyScope('2026-W52'),
        dedupeKey: weeklyDedupe('2026-W52'),
        occurrence: 1,
        reason: 'home_next_move',
        brandId: BRAND_A,
        brandName: 'Northstar Studio',
        portfolioOrder: 0,
        action: { kind: 'review_work', href: workHref(BRAND_A) },
      },
    })
    expect(selected.evaluatedBrands.map(item => item.brandId)).toEqual([BRAND_A, BRAND_B])
    expect(selected.evaluatedBrands.every(item => item.eligible)).toBe(true)
  })

  it('breaks duplicate portfolio order deterministically by lower brand UUID', () => {
    const selected = selectWeeklyNextMove({
      recipient: recipient(),
      brands: [
        brand(BRAND_C, 'Cedar Studio', 4),
        brand(BRAND_A, 'Northstar Studio', 4),
      ],
      nowMs: NOW_MS,
    })
    expect(selected.candidate?.brandId).toBe(BRAND_A)
    expect(selected.evaluatedBrands.map(item => item.brandId)).toEqual([BRAND_A, BRAND_C])
  })

  it('allows each closed weekly action kind and keeps its href unchanged', () => {
    for (const kind of [
      'resume_questions', 'confirm_prompts', 'review_run', 'review_results', 'review_opportunity', 'review_work',
    ] as const) {
      const href = `/en/dashboard/${BRAND_A}/observations?run=${BRAND_A}&week=2026-12-21#run-status`
      const selected = selectWeeklyNextMove({
        recipient: recipient(),
        brands: [brand(BRAND_A, 'Northstar Studio', 0, { nextStep: { kind, href } })],
        nowMs: NOW_MS,
      })
      expect(selected.candidate?.action, kind).toEqual({ kind, href })
    }
  })

  it.each(['start_run', 'monitoring_status', 'create_brand'] as const)(
    'excludes non-digest action kind %s',
    kind => {
      const selected = selectWeeklyNextMove({
        recipient: recipient(),
        brands: [brand(BRAND_A, 'Northstar Studio', 0, {
          nextStep: { kind, href: `/en/dashboard/${BRAND_A}?step=monitor` },
        })],
        nowMs: NOW_MS,
      })
      expect(selected.status).toBe('skipped')
      expect(selected.reason).toBe('no_actionable_brand')
      expect(selected.candidate).toBeNull()
      expect(selected.evaluatedBrands[0]).toMatchObject({
        brandId: BRAND_A, eligible: false, reason: 'action_not_eligible', action: null,
      })
    },
  )

  it('excludes missing steps, unsafe or off-contract links and malformed brand labels', () => {
    const longName = 'X'.repeat(121)
    const selected = selectWeeklyNextMove({
      recipient: recipient(),
      brands: [
        brand(BRAND_A, 'No Step', 0, { nextStep: null }),
        brand(BRAND_B, 'Pricing Handoff', 1, {
          nextStep: { kind: 'confirm_prompts', href: '/en/pricing' },
        }),
        brand(BRAND_C, 'https://evil.example', 2),
        brand('dddddddd-dddd-4ddd-8ddd-dddddddddddd', longName, 3),
      ],
      nowMs: NOW_MS,
    })
    expect(selected.status).toBe('skipped')
    expect(selected.reason).toBe('no_actionable_brand')
    expect(selected.evaluatedBrands).toEqual([
      expect.objectContaining({ brandId: BRAND_A, reason: 'no_next_step', brandName: 'No Step' }),
      expect.objectContaining({ brandId: BRAND_B, reason: 'invalid_action_href', brandName: 'Pricing Handoff' }),
      expect.objectContaining({ brandId: BRAND_C, reason: 'invalid_brand_name', brandName: null }),
      expect.objectContaining({
        brandId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', reason: 'invalid_brand_name', brandName: null,
      }),
    ])
  })

  it.each([
    'https://evil.example/en/dashboard/x',
    '//evil.example/en/dashboard/x',
    '/en/dashboard/%2e%2e/secret',
    '/en/dashboard/x?review=token',
    '/zh-HK/dashboard/x/observations',
    '/en/dashboard/x/observations#bad anchor',
  ])('excludes invalid href %s', href => {
    const selected = selectWeeklyNextMove({
      recipient: recipient(),
      brands: [brand(BRAND_A, 'Northstar Studio', 0, { nextStep: { kind: 'review_run', href } })],
      nowMs: NOW_MS,
    })
    expect(selected.reason).toBe('no_actionable_brand')
    expect(selected.evaluatedBrands[0]?.reason).toBe('invalid_action_href')
  })

  it('cancels a resolved first brand and falls through to the next eligible portfolio entry', () => {
    const resolved = selectWeeklyNextMove({
      recipient: recipient(),
      brands: [
        brand(BRAND_A, 'Northstar Studio', 0, { nextStep: null }),
        brand(BRAND_B, 'Harbour Works', 1),
      ],
      nowMs: NOW_MS,
    })
    expect(resolved.candidate?.brandId).toBe(BRAND_B)
    expect(resolved.evaluatedBrands[0]).toMatchObject({ brandId: BRAND_A, reason: 'no_next_step' })

    const monitoring = selectWeeklyNextMove({
      recipient: recipient(),
      brands: [
        brand(BRAND_A, 'Northstar Studio', 0, {
          nextStep: { kind: 'monitoring_status', href: `/en/dashboard/${BRAND_A}?step=monitor` },
        }),
        brand(BRAND_B, 'Harbour Works', 1),
      ],
      nowMs: NOW_MS,
    })
    expect(monitoring.candidate?.brandId).toBe(BRAND_B)
  })

  it('skips disabled recipients before evaluating brands', () => {
    const cases: Array<[Partial<LifecycleInAppRecipient>, string]> = [
      [{ active: false }, 'recipient_inactive'],
      [{ preferences: null }, 'preference_missing'],
      [{ preferences: preferences({ inAppEnabled: false }) }, 'inapp_disabled'],
      [{ preferences: preferences({ weeklyNextMove: false }) }, 'touchpoint_disabled'],
      [{ preferences: preferences({ locale: null }) }, 'locale_unsupported'],
      [{ suppressed: null }, 'suppressed'],
    ]
    for (const [overrides, reason] of cases) {
      const selected = selectWeeklyNextMove({
        recipient: recipient(overrides),
        brands: [brand(BRAND_A, 'Northstar Studio', 0)],
        nowMs: NOW_MS,
      })
      expect(selected).toMatchObject({ status: 'skipped', reason, candidate: null, evaluatedBrands: [] })
    }
  })

  it('blocks repeat weekly scope across brands and recipients do not share the bucket', () => {
    const reservedKey = weeklyScope('2026-W52')
    const reserved = selectWeeklyNextMove({
      recipient: recipient(),
      brands: [brand(BRAND_A, 'Northstar Studio', 0), brand(BRAND_B, 'Harbour Works', 1)],
      nowMs: NOW_MS,
      alreadyReservedScopeKeys: [reservedKey],
    })
    expect(reserved).toMatchObject({ status: 'skipped', reason: 'already_reserved', candidate: null })
    expect(reserved.evaluatedBrands.filter(item => item.eligible)).toHaveLength(2)

    const nextWeek = selectWeeklyNextMove({
      recipient: recipient(),
      brands: [brand(BRAND_B, 'Harbour Works', 1)],
      nowMs: Date.parse('2026-12-28T00:00:00.000Z'),
      alreadyReservedScopeKeys: [reservedKey],
    })
    expect(nextWeek.status).toBe('selected')

    const otherRecipient = selectWeeklyNextMove({
      recipient: recipient({ recipientProfileId: OTHER_RECIPIENT_ID }),
      brands: [brand(BRAND_A, 'Northstar Studio', 0)],
      nowMs: NOW_MS,
      alreadyReservedScopeKeys: [reservedKey],
    })
    expect(otherRecipient.status).toBe('selected')
  })

  it('keeps cadence keys independent of chosen brand and normalizes UUID casing', () => {
    const first = selectWeeklyNextMove({
      recipient: recipient({ accountId: ACCOUNT_ID.toUpperCase(), recipientProfileId: RECIPIENT_ID.toUpperCase() }),
      brands: [brand(BRAND_A.toUpperCase(), 'Northstar Studio', 0)],
      nowMs: NOW_MS,
    })
    const second = selectWeeklyNextMove({
      recipient: recipient(),
      brands: [brand(BRAND_B, 'Harbour Works', 0)],
      nowMs: NOW_MS,
    })
    expect(first.scopeKey).toBe(second.scopeKey)
    expect(first.dedupeKey).toBe(second.dedupeKey)
    expect(first.candidate).toMatchObject({ accountId: ACCOUNT_ID, recipientProfileId: RECIPIENT_ID, brandId: BRAND_A })
  })

  it('rejects invalid identifiers, duplicate brands and invalid portfolio order', () => {
    const validBrand = brand(BRAND_A, 'Northstar Studio', 0)
    expect(() => selectWeeklyNextMove({
      recipient: recipient({ accountId: 'bad' }), brands: [validBrand], nowMs: NOW_MS,
    })).toThrow('INVALID_LIFECYCLE_KEY')
    expect(() => selectWeeklyNextMove({
      recipient: recipient({ recipientProfileId: 'bad' }), brands: [validBrand], nowMs: NOW_MS,
    })).toThrow('INVALID_LIFECYCLE_KEY')
    expect(() => selectWeeklyNextMove({
      recipient: recipient(), brands: [brand('bad', 'Bad', 0)], nowMs: NOW_MS,
    })).toThrow('INVALID_LIFECYCLE_KEY')
    expect(() => selectWeeklyNextMove({
      recipient: recipient(), brands: [validBrand, validBrand], nowMs: NOW_MS,
    })).toThrow('INVALID_LIFECYCLE_SELECTION')
    for (const order of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => selectWeeklyNextMove({
        recipient: recipient(),
        brands: [brand(BRAND_A, 'Northstar Studio', order)],
        nowMs: NOW_MS,
      })).toThrow('INVALID_LIFECYCLE_SELECTION')
    }
    expect(() => selectWeeklyNextMove({
      recipient: recipient(), brands: [validBrand], nowMs: Number.NaN,
    })).toThrow('INVALID_LIFECYCLE_PERIOD')
    expect(() => selectWeeklyNextMove({
      recipient: recipient(), brands: null as never, nowMs: NOW_MS,
    })).toThrow('INVALID_LIFECYCLE_SELECTION')
  })
})
