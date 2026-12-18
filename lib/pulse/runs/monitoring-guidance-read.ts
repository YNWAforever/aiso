import 'server-only'
import { db } from '@/lib/db'
import { resolveCommercialEntitlement, type CommercialAccount } from '@/lib/tier'
import { isPromptLanguage, isPromptMarket } from '@/lib/prompts/context'
import { readAnswerEvidence } from '@/lib/pulse/answer-evidence'
import { readUserPulseRun, type readUserPulseOptions, type UserPulseRun } from './user-dispatch'
import type { PulseScope } from './schema'
import type { MonitoringFacts, MonitoringGuidanceRead, MonitoringSetup } from '@/lib/view-models/monitoring-guidance'

export type { MonitoringGuidanceRead } from '@/lib/view-models/monitoring-guidance'

const WEEK_MS = 7 * 24 * 60 * 60 * 1000

export function isFirstWeekWindow(brandCreatedAt: string, now = new Date()): boolean {
  const created = Date.parse(brandCreatedAt)
  if (!Number.isFinite(created) || !Number.isFinite(now.getTime())) return false
  const elapsed = now.getTime() - created
  return elapsed >= 0 && elapsed < WEEK_MS
}

function timestamp(value: unknown): string {
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.toISOString() : ''
  if (typeof value === 'string') {
    const date = new Date(value)
    return Number.isFinite(date.getTime()) ? date.toISOString() : ''
  }
  return ''
}

type MonitoringContext = {
  setup: MonitoringSetup
  brandCreatedAt: string
  hasOnboardingProgress: boolean
}

export function monitoringSetupFromRows(
  rows: Array<{ id?: unknown; language?: unknown; market?: unknown; prompt_status?: unknown }>,
  canEditPrompts: boolean,
): Pick<MonitoringContext, 'setup' | 'hasOnboardingProgress'> {
  const active = rows.filter(row => row.id != null)
  const status = rows[0]?.prompt_status
  return {
    hasOnboardingProgress: status != null,
    setup: {
      active: active.length,
      contextConfirmed: active.length > 0 && active.every(row => isPromptLanguage(row.language) && isPromptMarket(row.market)),
      canEditPrompts,
      unfinishedOnboarding: ['pending', 'failed', 'running'].includes(String(status ?? '')),
    },
  }
}

export async function readMonitoringSetupContext(scope: PulseScope): Promise<MonitoringContext> {
  const sql = db()
  const [clientRows, promptRows] = await Promise.all([
    sql`select c.created_at, a.plan, a.status, a.stripe_subscription_id, a.trial_started_at,
      a.trial_ends_at, a.override_plan, a.override_expires_at
      from clients c join accounts a on a.id = c.account_id
      where c.id = ${scope.clientId}::uuid and c.account_id = ${scope.accountId} and c.status = 'active'
      limit 1`,
    sql`select p.id, p.language, p.market, op.prompt_status
      from clients c
      left join prompt_bank p on p.client_id = c.id and p.is_active and p.purpose = 'monitor'
      left join onboarding_progress op on op.client_id = c.id and op.account_id = c.account_id
      where c.id = ${scope.clientId}::uuid and c.account_id = ${scope.accountId}`,
  ])
  const client = clientRows[0] as Record<string, unknown> | undefined
  if (!client) throw new Error('PULSE_RUN_NOT_FOUND')
  const entitlement = resolveCommercialEntitlement(client as CommercialAccount)
  return {
    brandCreatedAt: timestamp(client.created_at),
    ...monitoringSetupFromRows(promptRows, entitlement.features.edit_prompts),
  }
}

export async function readMonitoringGuidanceFor(
  scope: PulseScope,
  options: Awaited<ReturnType<typeof readUserPulseOptions>>,
  context: MonitoringContext,
  now = new Date(),
): Promise<MonitoringGuidanceRead> {
  const firstWeek = context.hasOnboardingProgress && isFirstWeekWindow(context.brandCreatedAt, now)
  try {
    let run: UserPulseRun | null = null
    const currentId = options.currentCanonicalId ?? null
    if (currentId) {
      run = options.latest?.id === currentId ? options.latest : await readUserPulseRun(scope, currentId)
      if (run && (run.id !== currentId || run.purpose !== 'canonical' || run.week !== options.week)) run = null
    }
    const evidence = await readAnswerEvidence(scope, options.week)
    if (!evidence) return { status: 'unavailable', firstWeek }
    const facts: MonitoringFacts = {
      week: options.week,
      setup: context.setup,
      availability: options.availability,
      currentCanonicalId: currentId,
      run,
      evidence,
    }
    return { status: 'ready', facts, firstWeek }
  } catch {
    return { status: 'unavailable', firstWeek }
  }
}
