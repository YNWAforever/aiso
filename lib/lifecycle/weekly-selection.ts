import type { PrimaryNextStep } from '@/lib/view-models/primary-next-step'
import {
  isLifecycleLocale,
  isWeeklyDigestActionKind,
  lifecycleCadenceScopeKey,
  lifecycleDedupeKey,
  lifecycleUtcWeekKey,
  type LifecycleLocale,
  type LifecycleWeeklyDigestAction,
// @ts-expect-error -- plain-node consumers import this module directly
} from './contract.ts'
import {
  isAllowedLifecycleInAppHref,
  lifecycleInAppDecision,
  type LifecycleInAppDecisionReason,
  type LifecycleInAppRecipient,
// @ts-expect-error -- plain-node consumers import this module directly
} from './in-app.ts'
import {
  normalizeLifecycleCopyValue,
// @ts-expect-error -- plain-node consumers import this module directly
} from './copy.ts'

export const WEEKLY_BRAND_ASSESSMENT_REASONS = [
  'eligible',
  'no_next_step',
  'action_not_eligible',
  'invalid_action_href',
  'invalid_brand_name',
] as const

export type WeeklyBrandAssessmentReason = (typeof WEEKLY_BRAND_ASSESSMENT_REASONS)[number]

export type WeeklyNextMoveBrandSnapshot = {
  brandId: string
  brandName: string
  portfolioOrder: number
  nextStep: Pick<PrimaryNextStep, 'kind' | 'href'> | null
}

export type WeeklyBrandAction = {
  kind: LifecycleWeeklyDigestAction
  href: string
}

export type WeeklyBrandAssessment = {
  brandId: string
  portfolioOrder: number
  brandName: string | null
  eligible: boolean
  reason: WeeklyBrandAssessmentReason
  action: WeeklyBrandAction | null
}

export type WeeklyNextMoveSelectionReason =
  | 'selected'
  | Exclude<LifecycleInAppDecisionReason, 'allowed'>
  | 'already_reserved'
  | 'no_actionable_brand'

export type WeeklyNextMoveCandidate = {
  touchpoint: 'weekly_next_move'
  accountId: string
  recipientProfileId: string
  locale: LifecycleLocale
  periodKey: string
  scopeKey: string
  dedupeKey: string
  occurrence: 1
  reason: 'home_next_move'
  brandId: string
  brandName: string
  portfolioOrder: number
  action: WeeklyBrandAction
}

export type WeeklyNextMoveSelection = {
  touchpoint: 'weekly_next_move'
  accountId: string
  recipientProfileId: string
  periodKey: string
  scopeKey: string
  dedupeKey: string
  status: 'selected' | 'skipped'
  reason: WeeklyNextMoveSelectionReason
  candidate: WeeklyNextMoveCandidate | null
  evaluatedBrands: WeeklyBrandAssessment[]
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function normalizeUuid(value: unknown): string {
  if (typeof value !== 'string' || !UUID_RE.test(value)) throw new Error('INVALID_LIFECYCLE_KEY')
  return value.toLowerCase()
}

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0
}

function validateBrands(input: readonly WeeklyNextMoveBrandSnapshot[]) {
  if (!Array.isArray(input)) throw new Error('INVALID_LIFECYCLE_SELECTION')
  const seen = new Set<string>()
  return input.map(brand => {
    if (!brand || typeof brand !== 'object') throw new Error('INVALID_LIFECYCLE_SELECTION')
    const brandId = normalizeUuid(brand.brandId)
    if (seen.has(brandId)) throw new Error('INVALID_LIFECYCLE_SELECTION')
    seen.add(brandId)
    if (typeof brand.portfolioOrder !== 'number' || !Number.isSafeInteger(brand.portfolioOrder) || brand.portfolioOrder < 0) {
      throw new Error('INVALID_LIFECYCLE_SELECTION')
    }
    return {
      brandId,
      brandName: brand.brandName,
      portfolioOrder: brand.portfolioOrder,
      nextStep: brand.nextStep,
    }
  }).sort((left, right) => (
    left.portfolioOrder - right.portfolioOrder || compareText(left.brandId, right.brandId)
  ))
}

function assessBrand(
  brand: ReturnType<typeof validateBrands>[number],
  locale: LifecycleLocale,
): WeeklyBrandAssessment {
  let brandName: string
  try {
    brandName = normalizeLifecycleCopyValue('brandName', brand.brandName)
  } catch {
    return {
      brandId: brand.brandId, portfolioOrder: brand.portfolioOrder, brandName: null,
      eligible: false, reason: 'invalid_brand_name', action: null,
    }
  }
  if (!brand.nextStep || typeof brand.nextStep !== 'object') {
    return {
      brandId: brand.brandId, portfolioOrder: brand.portfolioOrder, brandName,
      eligible: false, reason: 'no_next_step', action: null,
    }
  }
  if (!isWeeklyDigestActionKind(brand.nextStep.kind)) {
    return {
      brandId: brand.brandId, portfolioOrder: brand.portfolioOrder, brandName,
      eligible: false, reason: 'action_not_eligible', action: null,
    }
  }
  if (!isAllowedLifecycleInAppHref(brand.nextStep.href, locale)) {
    return {
      brandId: brand.brandId, portfolioOrder: brand.portfolioOrder, brandName,
      eligible: false, reason: 'invalid_action_href', action: null,
    }
  }
  return {
    brandId: brand.brandId, portfolioOrder: brand.portfolioOrder, brandName,
    eligible: true, reason: 'eligible',
    action: { kind: brand.nextStep.kind, href: brand.nextStep.href },
  }
}

/**
 * Pure account-level weekly selector. Callers supply existing Home projections
 * and the current portfolio order; this function reads no storage and writes
 * nothing.
 */
export function selectWeeklyNextMove(input: {
  recipient: LifecycleInAppRecipient
  brands: readonly WeeklyNextMoveBrandSnapshot[]
  nowMs: number
  alreadyReservedScopeKeys?: readonly string[]
}): WeeklyNextMoveSelection {
  const accountId = normalizeUuid(input.recipient.accountId)
  const recipientProfileId = normalizeUuid(input.recipient.recipientProfileId)
  const periodKey = lifecycleUtcWeekKey(input.nowMs)
  const cadenceInput = {
    touchpoint: 'weekly_next_move' as const,
    accountId,
    recipientProfileId,
    periodKey,
  }
  const scopeKey = lifecycleCadenceScopeKey(cadenceInput)
  const dedupeKey = lifecycleDedupeKey(cadenceInput, 1)
  const base = {
    touchpoint: 'weekly_next_move' as const,
    accountId,
    recipientProfileId,
    periodKey,
    scopeKey,
    dedupeKey,
  }
  const decision = lifecycleInAppDecision({ touchpoint: 'weekly_next_move', recipient: input.recipient })
  if (!decision.allowed) {
    return { ...base, status: 'skipped', reason: decision.reason as Exclude<typeof decision.reason, 'allowed'>, candidate: null, evaluatedBrands: [] }
  }
  const locale = input.recipient.preferences?.locale
  if (!isLifecycleLocale(locale)) {
    return { ...base, status: 'skipped', reason: 'locale_unsupported', candidate: null, evaluatedBrands: [] }
  }

  const evaluatedBrands = validateBrands(input.brands).map(brand => assessBrand(brand, locale))
  const reserved = new Set(input.alreadyReservedScopeKeys ?? [])
  if (reserved.has(scopeKey)) {
    return { ...base, status: 'skipped', reason: 'already_reserved', candidate: null, evaluatedBrands }
  }
  const chosen = evaluatedBrands.find(brand => brand.eligible)
  if (!chosen || !chosen.brandName || !chosen.action) {
    return { ...base, status: 'skipped', reason: 'no_actionable_brand', candidate: null, evaluatedBrands }
  }
  return {
    ...base,
    status: 'selected',
    reason: 'selected',
    candidate: {
      ...base,
      accountId,
      recipientProfileId,
      locale,
      occurrence: 1,
      reason: 'home_next_move',
      brandId: chosen.brandId,
      brandName: chosen.brandName,
      portfolioOrder: chosen.portfolioOrder,
      action: chosen.action,
    },
    evaluatedBrands,
  }
}
