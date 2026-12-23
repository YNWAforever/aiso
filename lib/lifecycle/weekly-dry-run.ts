import type { PrimaryNextStep } from '@/lib/view-models/primary-next-step'
import {
  LIFECYCLE_SENDER_IMPLEMENTED,
  lifecycleUtcWeekKey,
  type LifecycleLocale,
// @ts-expect-error -- plain-node consumers import this module directly
} from './contract.ts'
import {
  LIFECYCLE_IN_APP_DELIVERY_IMPLEMENTED,
  LIFECYCLE_IN_APP_RULE_VERSION,
  type LifecycleInAppPreferences,
  type LifecycleInAppRecipient,
// @ts-expect-error -- plain-node consumers import this module directly
} from './in-app.ts'
import {
  selectWeeklyNextMove,
  type WeeklyNextMoveBrandSnapshot,
  type WeeklyNextMoveSelection,
// @ts-expect-error -- plain-node consumers import this module directly
} from './weekly-selection.ts'

export const WEEKLY_DRY_RUN_SCHEMA_VERSION = 1

export type WeeklyDryRunSnapshot = {
  schemaVersion: 1
  phase: 11
  stage: '11.0'
  ruleVersion: string
  readOnly: true
  now: string
  periodKey: string
  writesEnabled: false
  inAppDeliveryImplemented: false
  emailSenderImplemented: false
  summary: { recipients: number; selected: number; skipped: number }
  results: WeeklyNextMoveSelection[]
}

type PreparedRecipient = {
  accountId: string
  recipientProfileId: string
  recipient: LifecycleInAppRecipient
  reservedScopeKeys: string[]
  brands: WeeklyNextMoveBrandSnapshot[]
}

function invalid(): never {
  throw new Error('INVALID_WEEKLY_DRY_RUN')
}

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid()
  return value as Record<string, unknown>
}

function string(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) invalid()
  return value
}

function booleanOrNull(value: unknown): boolean | null {
  return typeof value === 'boolean' ? value : null
}

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0
}

function parsePreferences(value: unknown): LifecycleInAppPreferences | null {
  if (value === null || value === undefined) return null
  const raw = object(value)
  return {
    inAppEnabled: raw.inAppEnabled === true,
    weeklyNextMove: raw.weeklyNextMove === true,
    monthlyClose: raw.monthlyClose === true,
    approvalNudge: raw.approvalNudge === true,
    deliveryNudge: raw.deliveryNudge === true,
    locale: typeof raw.locale === 'string' ? raw.locale as LifecycleLocale : null,
  }
}

function parseBrand(value: unknown): WeeklyNextMoveBrandSnapshot {
  const raw = object(value)
  const nextStep = raw.nextStep === null || raw.nextStep === undefined
    ? null
    : (() => {
      const step = object(raw.nextStep)
      return {
        kind: (typeof step.kind === 'string' ? step.kind : '') as PrimaryNextStep['kind'],
        href: typeof step.href === 'string' ? step.href : '',
      }
    })()
  return {
    brandId: string(raw.brandId),
    brandName: typeof raw.brandName === 'string' ? raw.brandName : '',
    portfolioOrder: typeof raw.portfolioOrder === 'number' ? raw.portfolioOrder : Number.NaN,
    nextStep,
  }
}

function parseRecipient(value: unknown): PreparedRecipient {
  const raw = object(value)
  const accountId = string(raw.accountId)
  const recipientProfileId = string(raw.recipientProfileId)
  const reserved = raw.reservedScopeKeys === undefined ? [] : raw.reservedScopeKeys
  if (!Array.isArray(reserved) || reserved.some(item => typeof item !== 'string')) invalid()
  if (!Array.isArray(raw.brands)) invalid()
  return {
    accountId,
    recipientProfileId,
    recipient: {
      accountId,
      recipientProfileId,
      active: booleanOrNull(raw.active),
      suppressed: booleanOrNull(raw.suppressed),
      preferences: parsePreferences(raw.preferences),
    },
    reservedScopeKeys: reserved,
    brands: raw.brands.map(parseBrand),
  }
}

export function runWeeklyDryRun(input: unknown, options: { now?: string } = {}): WeeklyDryRunSnapshot {
  const raw = object(input)
  const nowValue = options.now ?? raw.now
  if (typeof nowValue !== 'string') throw new Error('INVALID_LIFECYCLE_PERIOD')
  const nowMs = Date.parse(nowValue)
  if (!Number.isFinite(nowMs)) throw new Error('INVALID_LIFECYCLE_PERIOD')
  if (!Array.isArray(raw.recipients)) invalid()

  const recipients = raw.recipients.map(parseRecipient)
  const seen = new Set<string>()
  for (const item of recipients) {
    const identity = `${item.accountId.toLowerCase()}:${item.recipientProfileId.toLowerCase()}`
    if (seen.has(identity)) invalid()
    seen.add(identity)
  }
  recipients.sort((left, right) => (
    compareText(left.accountId.toLowerCase(), right.accountId.toLowerCase())
    || compareText(left.recipientProfileId.toLowerCase(), right.recipientProfileId.toLowerCase())
  ))
  const results = recipients.map(item => selectWeeklyNextMove({
    recipient: item.recipient,
    brands: item.brands,
    nowMs,
    alreadyReservedScopeKeys: item.reservedScopeKeys,
  }))
  const selected = results.filter(result => result.status === 'selected').length
  return {
    schemaVersion: WEEKLY_DRY_RUN_SCHEMA_VERSION,
    phase: 11,
    stage: '11.0',
    ruleVersion: LIFECYCLE_IN_APP_RULE_VERSION,
    readOnly: true,
    now: new Date(nowMs).toISOString(),
    periodKey: lifecycleUtcWeekKey(nowMs),
    writesEnabled: false,
    inAppDeliveryImplemented: LIFECYCLE_IN_APP_DELIVERY_IMPLEMENTED,
    emailSenderImplemented: LIFECYCLE_SENDER_IMPLEMENTED,
    summary: { recipients: results.length, selected, skipped: results.length - selected },
    results,
  }
}

export function formatWeeklyDryRun(snapshot: WeeklyDryRunSnapshot): string {
  const lines = [
    `Phase 11.0 weekly in-app dry run · rule ${snapshot.ruleVersion} · read-only`,
    `Window: ${snapshot.now} · period ${snapshot.periodKey}`,
    `Writes enabled: ${snapshot.writesEnabled ? 'yes' : 'no'} · in-app delivery implemented: ${snapshot.inAppDeliveryImplemented ? 'yes' : 'no'} · email sender implemented: ${snapshot.emailSenderImplemented ? 'yes' : 'no'}`,
    `Summary: ${snapshot.summary.selected} selected / ${snapshot.summary.recipients} recipients (${snapshot.summary.skipped} skipped)`,
  ]
  for (const result of snapshot.results) {
    if (result.candidate) {
      lines.push(`- ${result.accountId}/${result.recipientProfileId}: selected "${result.candidate.brandName}" ${result.candidate.action.kind} -> ${result.candidate.action.href}`)
    } else {
      lines.push(`- ${result.accountId}/${result.recipientProfileId}: skipped (${result.reason})`)
    }
    for (const brand of result.evaluatedBrands) {
      const name = brand.brandName ?? '<invalid-name>'
      if (brand.action) {
        lines.push(`    brand ${brand.portfolioOrder} ${brand.brandId} "${name}": eligible ${brand.action.kind} -> ${brand.action.href}`)
      } else {
        lines.push(`    brand ${brand.portfolioOrder} ${brand.brandId} "${name}": excluded (${brand.reason})`)
      }
    }
  }
  return lines.join('\n')
}
