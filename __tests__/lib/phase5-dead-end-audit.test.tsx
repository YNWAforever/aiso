import { describe, expect, it, vi } from 'vitest'
import { renderToString } from 'react-dom/server'
import { NextIntlClientProvider } from 'next-intl'
import type { ComponentPropsWithoutRef, ReactNode } from 'react'

vi.mock('server-only', () => ({}))
vi.mock('next/link', () => ({
  default: ({ href, children, prefetch, ...props }: ComponentPropsWithoutRef<'a'> & { href: string; prefetch?: boolean }) => {
    void prefetch
    return <a href={href} {...props}>{children}</a>
  },
}))

import { GuidedBrandHome } from '@/components/operating/GuidedBrandHome'
import { VisibilityView } from '@/components/pulse/VisibilityView'
import {
  MONTH_CLOSE_STATES, monthCloseState, needsAttention, type MonthCloseSignals, type MonthCloseState, type QueueRow,
} from '@/lib/brand-month/queue-rules'
import { guidedMonthlyReportHref, guidedWorkHref } from '@/lib/operating-loop/links'
import type { WorkState, WorkSummary } from '@/lib/operating-loop/contracts'
import {
  groupWorkSummaries, suggestionWorkSummary, taskWorkSummary, workGroupForState, workStateForTask, workStateFromVersion,
} from '@/lib/operating-loop/work'
import { TASK_STATUSES, type TaskRow, type TaskStatus } from '@/lib/tasks/status'
import type { WorkspaceHome } from '@/lib/view-models/workspace-home'
import { nextStepHomeFixture, workspaceHomeFixture } from '../../tests/fixtures/workspace-home'
import { monitorView } from '../../tests/fixtures/monitor'
import en from '@/messages/en.json'
import zh from '@/messages/zh-HK.json'

type Lang = 'en' | 'zh-HK'
const LOCALES: readonly Lang[] = ['en', 'zh-HK']
const CLIENT = '11111111-1111-4111-8111-111111111111'
const WORK = '22222222-2222-4222-8222-222222222222'
const messages = (lang: Lang) => lang === 'en' ? en : zh
const render = (node: ReactNode, lang: Lang) => renderToString(
  <NextIntlClientProvider locale={lang} messages={messages(lang)} timeZone="UTC">{node}</NextIntlClientProvider>,
)

/** The hero ActionCard renders its primary move as the only anchor containing an arrow icon. */
function heroPrimaryHref(html: string): string | null {
  const start = html.indexOf('data-testid="next-move-card"')
  if (start < 0) return null
  const end = html.indexOf('</article>', start)
  const card = html.slice(start, end)
  return /<a[^>]*href="([^"]+)"[^>]*>[^<]*<svg/.exec(card)?.[1] ?? null
}

const homeStates: { state: string; workspace: (lang: Lang) => WorkspaceHome; paused?: boolean }[] = [
  { state: 'no_scan_yet', workspace: lang => ({ ...workspaceHomeFixture('empty', lang), client: { ...workspaceHomeFixture('empty', lang).client, id: CLIENT } }) },
  { state: 'no_scan_unavailable_read', workspace: lang => ({ ...workspaceHomeFixture('error', lang), client: { ...workspaceHomeFixture('error', lang).client, id: CLIENT } }) },
  { state: 'scan_in_progress', workspace: lang => nextStepHomeFixture('pending', lang, CLIENT) },
  { state: 'partial_evidence', workspace: lang => nextStepHomeFixture('partial', lang, CLIENT) },
  { state: 'monitoring_complete', workspace: lang => nextStepHomeFixture('complete', lang, CLIENT) },
  { state: 'monitoring_paused', workspace: lang => nextStepHomeFixture('paused', lang, CLIENT) },
  { state: 'monitoring_configured_ready', workspace: lang => nextStepHomeFixture('active', lang, CLIENT) },
  { state: 'monitoring_unknown', workspace: lang => nextStepHomeFixture('unknown', lang, CLIENT) },
  { state: 'paused_collection', workspace: lang => nextStepHomeFixture('paused', lang, CLIENT), paused: true },
  { state: 'onboarding_incomplete', workspace: lang => nextStepHomeFixture('missing', lang, CLIENT) },
  { state: 'saved_source_awaiting_review', workspace: lang => nextStepHomeFixture('source', lang, CLIENT) },
  { state: 'saved_draft_ready', workspace: lang => nextStepHomeFixture('draft', lang, CLIENT) },
  {
    state: 'no_work_saved',
    workspace: lang => ({ ...nextStepHomeFixture('complete', lang, CLIENT), savedWork: { status: 'ok' as const, data: [] } }),
  },
  {
    state: 'work_awaiting_review',
    workspace: lang => ({
      ...nextStepHomeFixture('complete', lang, CLIENT),
      savedWork: { status: 'ok' as const, data: [{
        id: WORK, title: 'Review saved change', checkKey: null, status: 'in_review' as const, versionNumber: 1,
        updatedAt: '2026-12-20T00:00:00.000Z',
      }] },
    }),
  },
  {
    state: 'site_fix_priority',
    workspace: lang => {
      const home = nextStepHomeFixture('active', lang, CLIENT)
      return {
        ...home,
        siteHealth: { state: 'ready' as const, observedAt: '2026-12-20T00:00:00.000Z', freshness: 'unknown' as const,
          data: { scanId: 'scan-fixture', domain: 'example.com', score: 62, grade: 'C', pillarScores: null } },
        priorities: { state: 'ready' as const, observedFindings: 1, needsEvidence: [],
          priorities: [{ checkKey: 'c2_llms_txt', bucket: 'core' as const, assessment: 'fail' as const, pointsAtStake: 8 }],
          primaryAction: { checkKey: 'c2_llms_txt', bucket: 'core' as const, assessment: 'fail' as const, pointsAtStake: 8 } },
      }
    },
  },
]

describe('Phase 5 dead-end audit: Home and Monitor', () => {
  it.each(LOCALES)('every Home state renders one usable primary move in %s', lang => {
    for (const item of homeStates) {
      const html = render(<GuidedBrandHome workspace={item.workspace(lang)} lang={lang} clientReportsOnline={false}
        collectionPaused={item.paused} />, lang)
      const href = heroPrimaryHref(html)
      expect(href, item.state).not.toBeNull()
      expect(href!, item.state).not.toBe('#')
      expect(href!, item.state).toMatch(new RegExp(`^/${lang}/dashboard/${CLIENT}/`))
      if (item.paused) {
        expect(html, 'paused notice action').toContain(`href="/${lang}/dashboard/${CLIENT}/actions"`)
      }
    }
  })

  it.each(LOCALES)('Monitor has a primary move for empty and complete views in %s', lang => {
    for (const view of [monitorView(null), monitorView('2026-12-07')]) {
      const html = render(<VisibilityView view={view} lang={lang} now={new Date('2026-12-08T00:00:00Z')} />, lang)
      expect(html).toContain(`/${lang}/dashboard/client-a/monitor/`)
      expect(html).toMatch(/href="\/[A-Za-z-]+\/dashboard\/client-a\/monitor\/(answers|questions)/)
    }
  })
})

describe('Phase 5 dead-end audit: Work states', () => {
  const translate = (key: string) => key
  const ctx = { lang: 'en', clientId: CLIENT, translate }
  const task = (status: TaskStatus): TaskRow => ({
    id: WORK, title: 'Task', checkKey: null, status, versionNumber: 1, updatedAt: '2026-12-20T00:00:00.000Z',
  })
  it('maps every task status to a Work state with a labelled, version-scoped move', () => {
    for (const status of TASK_STATUSES) {
      const item = taskWorkSummary(task(status), ctx)
      expect(item.status).toBe(workStateForTask(status))
      expect(item.primaryAction.label).toBe(`taskAction.${status}`)
      expect(item.primaryAction.href).toMatch(new RegExp(`^/en/dashboard/${CLIENT}/actions/${WORK}`))
    }
  })

  it('gives an unsaved suggestion a save move and a saved suggestion a continue-draft move', () => {
    const base = {
      key: 'scan-check:suggestion', titleKey: 'title', actionKey: 'action', args: {}, ruleVersion: 'v1', fingerprint: 'f',
      saveAvailability: 'available' as const,
      evidence: { kind: 'scan-check' as const, scanId: 'scan', checkKey: 'check', verdict: 'fail' as const, recordedAt: '2026-12-09T00:00:00.000Z' },
      source: { kind: 'scan-check' as const, id: 'scan', checkKey: 'check' },
    }
    const describe = () => ({ title: 'Add missing proof', why: 'Reasons' })
    const unsaved = suggestionWorkSummary(base as never, { ...ctx, describe })
    expect(unsaved.status).toBe('suggested')
    expect(unsaved.primaryAction).toEqual({ label: 'taskAction.saveDraft', href: `#save-${encodeURIComponent(base.key)}` })
    const saved = suggestionWorkSummary({ ...base, savedDraftId: WORK } as never, { ...ctx, describe })
    expect(saved.status).toBe('drafting')
    expect(saved.primaryAction).toEqual({ label: 'taskAction.continueDraft', href: guidedWorkHref('en', CLIENT, WORK, 'draft') })
  })

  it('derives every non-terminal WorkState from real version signals and leaves only dismissed out of the active queue', () => {
    const states: [WorkState, Parameters<typeof workStateFromVersion>[0]][] = [
      ['suggested', { hasDraft: false, latestSubmitted: false }],
      ['drafting', { hasDraft: true, latestSubmitted: false }],
      ['awaiting_review', { hasDraft: true, latestSubmitted: true }],
      ['changes_requested', { hasDraft: true, latestSubmitted: true, latestDecision: 'changes_requested' }],
      ['approved', { hasDraft: true, latestSubmitted: true, latestDecision: 'approved' }],
      ['delivered', { hasDraft: true, latestSubmitted: true, latestDecision: 'approved', delivered: true }],
      ['outcome_recorded', { hasDraft: true, latestSubmitted: true, latestDecision: 'approved', delivered: true, outcomeRecorded: true }],
    ]
    const audited: Record<WorkState, 'move' | 'terminal'> = {
      suggested: 'move', drafting: 'move', awaiting_review: 'move', changes_requested: 'move',
      approved: 'move', delivered: 'move', outcome_recorded: 'move', dismissed: 'terminal',
    }
    for (const [state, input] of states) {
      expect(workStateFromVersion(input)).toBe(state)
      expect(audited[state]).toBe('move')
      expect(workGroupForState(state)).not.toBeNull()
    }
    expect(audited.dismissed).toBe('terminal')
    expect(workGroupForState('dismissed')).toBeNull()
    const dismissed: WorkSummary = { id: WORK, title: 'Dismissed', whyItMatters: 'why', stage: 'decide', status: 'dismissed',
      evidence: { state: 'not_measured' }, primaryAction: { label: 'none', href: '#' }, href: '#', brandId: CLIENT, owner: null }
    expect(groupWorkSummaries([dismissed])).toEqual([])
  })

  it.each(LOCALES)('has localized next-move copy for every version-screen next key in %s', lang => {
    const loop = messages(lang).operatingLoop
    for (const key of ['draft', 'waiting', 'review', 'revise', 'deliver', 'measure'] as const) {
      expect(loop.work.next[key], key).toBeTruthy()
      expect(loop.work.nextWhy[key], key).toBeTruthy()
    }
  })
})

describe('Phase 5 dead-end audit: monthly close', () => {
  const signals: Record<MonthCloseState, MonthCloseSignals> = {
    not_started: { report: null, latestDecision: null, earlierDecision: false },
    draft: { report: { status: 'draft', latestVersionId: 'v1', publishedVersionId: null }, latestDecision: null, earlierDecision: false },
    changes_requested: { report: { status: 'draft', latestVersionId: 'v1', publishedVersionId: null }, latestDecision: 'changes_requested', earlierDecision: false },
    awaiting_review: { report: { status: 'draft', latestVersionId: 'v2', publishedVersionId: null }, latestDecision: null, earlierDecision: true },
    approved: { report: { status: 'draft', latestVersionId: 'v1', publishedVersionId: null }, latestDecision: 'approved', earlierDecision: false },
    published: { report: { status: 'published', latestVersionId: 'v1', publishedVersionId: 'v1' }, latestDecision: null, earlierDecision: false },
    revoked: { report: { status: 'revoked', latestVersionId: 'v1', publishedVersionId: 'v1' }, latestDecision: null, earlierDecision: false },
  }
  const operatorMoves: readonly MonthCloseState[] = ['not_started', 'draft', 'changes_requested', 'approved']
  const base: QueueRow = {
    clientId: CLIENT, brandName: 'Audit Brand', approvalsWaiting: 0, editsUnverified: 0, monthSends: 0, nearCap: false, activeQuestions: 0,
    lastPulseWeek: null, pulseOverdue: false, searchConsole: 'not_connected', lastSync: null, snapshotsPending: false,
    reportMonth: '2026-12', monthlyClose: 'not_started',
  }

  it('derives every MonthCloseState and gives all seven a localized action to the report view', () => {
    expect([...MONTH_CLOSE_STATES].sort()).toEqual(Object.keys(signals).sort())
    for (const state of MONTH_CLOSE_STATES) {
      expect(monthCloseState(signals[state])).toBe(state)
      expect(needsAttention({ ...base, monthlyClose: state })).toBe(operatorMoves.includes(state))
      for (const lang of LOCALES) {
        const copy = messages(lang).monthlyClose
        expect(copy.states[state], `${lang}:${state}`).toBeTruthy()
        expect(copy.actions[state], `${lang}:${state}`).toBeTruthy()
        const href = guidedMonthlyReportHref(lang, CLIENT, '2026-12', { view: 'report' })
        expect(href).toBe(`/${lang}/dashboard/reports/monthly/${CLIENT}?m=2026-12&view=report`)
      }
    }
  })
})
