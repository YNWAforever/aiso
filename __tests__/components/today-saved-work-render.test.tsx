import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createTranslator, type AbstractIntlMessages } from 'next-intl'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ComponentPropsWithoutRef } from 'react'
import en from '@/messages/en.json'
import zh from '@/messages/zh-HK.json'
import type { WorkspaceHome } from '@/lib/view-models/workspace-home'
import type { TaskRow } from '@/lib/tasks/status'
import { projectPrimaryNextStep } from '@/lib/view-models/primary-next-step'
import type { MonitoringGuidanceRead } from '@/lib/view-models/monitoring-guidance'
import { coverageFromCounts } from '@/lib/pulse/runs/schema'

const copy = vi.hoisted(() => ({ lang: 'en', links: [] as { href: string; prefetch: boolean | undefined }[] }))
vi.mock('next-intl/server', () => ({
  getTranslations: async (namespace: string) => {
    const source = copy.lang === 'en' ? en : zh
    const messages: AbstractIntlMessages = {
      today: source.today,
      workspaceHome: source.workspaceHome,
      runProgress: source.runProgress,
      deliveryVerification: source.deliveryVerification,
    }
    return createTranslator({ locale: copy.lang, messages, namespace })
  },
}))
vi.mock('next/link', () => ({ default: ({ href, prefetch, children, ...props }: ComponentPropsWithoutRef<'a'> & { href: string; prefetch?: boolean }) => {
  copy.links.push({ href, prefetch })
  return <a href={href} {...props}>{children}</a>
} }))
vi.mock('@/components/dashboard/today/TodayAsk', () => ({ TodayAsk: () => null }))
vi.mock('@/components/reports/MonthlyReportEntry', () => ({ MonthlyReportEntry: () => null }))
vi.mock('@/components/dashboard/overview/OverviewStats', () => ({ OverviewStats: () => null }))
vi.mock('@/components/dashboard/overview/ScoreTrend', () => ({ ScoreTrend: () => null }))
vi.mock('@/components/PillarScoreCards', () => ({ PillarScoreCards: () => null }))
vi.mock('@/components/pulse/RunProgress', () => ({ RunProgress: () => null }))

import { BrandToday } from '@/components/dashboard/today/BrandToday'

function home(overrides: Partial<WorkspaceHome> = {}): WorkspaceHome {
  return {
    client: { id: 'c1', brand_name: 'Example', domain: 'example.com', industry: 'technology', status: 'active' },
    priorities: { state: 'ready', priorities: [], primaryAction: null, needsEvidence: [], observedFindings: 0 },
    nextStep: { kind: 'review_opportunity', labelKey: 'opportunities', href: '/__locale__/dashboard/c1/opportunities' },
    siteHealth: { state: 'empty', data: null, observedAt: null, freshness: 'unknown' },
    history: { state: 'empty', data: null, observedAt: null, freshness: 'unknown' },
    visibility: { state: 'empty', data: null, observedAt: null, freshness: 'unknown' },
    recommendations: { state: 'empty', data: null, observedAt: null, freshness: 'unknown', generated: true },
    ...overrides,
  }
}
const task = (status: TaskRow['status'] = 'draft', title = 'Repair crawl access', verification?: TaskRow['verification']): TaskRow => ({
  id: 'work-1',
  title,
  status,
  checkKey: null,
  versionNumber: status === 'draft' ? null : 2,
  updatedAt: '2026-11-14T00:00:00Z',
  ...(verification ? { verification } : {}),
})
async function hero(workspace: WorkspaceHome): Promise<string> {
  const html = renderToStaticMarkup(await BrandToday({ workspace, lang: copy.lang, chatEnabled: false, clientReportsOnline: false }))
  const start = html.indexOf('<section aria-labelledby="today-action-heading"')
  expect(start).toBeGreaterThan(-1)
  return html.slice(start, html.indexOf('</section>', start))
}
beforeEach(() => { copy.lang = 'en'; copy.links = [] })

const recoveryStates = ['first-answer', 'first-progress', 'first-incomplete', 'first-absent', 'first-blocked', 'first-unavailable', 'first-work-secondary', 'first-sitefix-suppressed'] as const
const fixtureStates = ['primary', 'setup', 'scoped', 'recorded', 'unavailable', 'empty', 'dedup', 'long', 'sitefix', ...recoveryStates] as const

function recoveryFixture(state: typeof recoveryStates[number]): WorkspaceHome {
  const workspace = state === 'first-sitefix-suppressed' ? fixture('sitefix') : home()
  delete workspace.savedWork
  const week = '2026-11-09'
  const id = '22222222-2222-4222-8222-222222222222'
  const setup = { active: 2, contextConfirmed: true }
  const current = { observationId: '33333333-3333-4333-8333-333333333333', week, runId: id, recordedAt: '2026-11-09T12:00:00.000Z' }
  const previous = { ...current, week: '2026-11-02', runId: null, recordedAt: '2026-11-02T12:00:00.000Z' }
  const absent = state === 'first-absent' ? 2 : 0
  const failed = state === 'first-incomplete' ? 2 : 0
  const succeeded = state === 'first-answer' ? 2 : 0
  const coverage = coverageFromCounts({ expected: 2, succeeded, classified: succeeded, mentioned: succeeded / 2,
    absent, failed, pending: 2 - absent - failed - succeeded, blocked: 0 })
  if (succeeded) {
    workspace.visibility = { state: 'complete', observedAt: week, freshness: 'unknown',
      data: { sovScore: 50, brandMentions: 1, totalQueries: 2, platformCount: 1, scanWeek: week } }
  } else if (state !== 'first-blocked') {
    workspace.visibility = { ...workspace.visibility, observedAt: week,
      state: state === 'first-unavailable' ? 'error' : absent ? 'complete' : failed ? 'failed' : 'pending' }
  }
  const blocked = state === 'first-blocked'
  const work = state === 'first-work-secondary'
  const latest = work ? previous : succeeded ? current : null
  const guidance: MonitoringGuidanceRead = state === 'first-unavailable' ? { status: 'unavailable', firstWeek: true } : {
    status: 'ready', firstWeek: true, facts: {
      week, setup, currentCanonicalId: blocked ? null : id, run: blocked ? null : { id, week, purpose: 'canonical', coverage },
      availability: blocked ? { canStart: false, reasons: ['quota_exceeded'], action: 'wait' }
        : { canStart: false, reasons: ['existing_run'], action: 'view_existing' },
      evidence: { first: latest, latest, current: succeeded ? current : null },
    },
  }
  workspace.activationGuidance = guidance
  workspace.nextStep = projectPrimaryNextStep({
    lang: '__locale__', clientId: workspace.client.id, guidance, setup,
    daily: work ? {
      state: 'pending', coverage, lastCompleteAt: null, nextDueAt: null, partialReads: false,
      nextActions: [{ kind: 'review-source', path: '/sources?source=source1&version=v1#source-review' }],
    } : null,
  })
  return workspace
}

function fixture(state: typeof fixtureStates[number]): WorkspaceHome {
  if (state.startsWith('first-')) return recoveryFixture(state as typeof recoveryStates[number])
  const workspace = home({ savedWork: { status: 'ok', data: [task()] } })
  if (state === 'setup') {
    workspace.visibility = { ...workspace.visibility, state: 'pending' }
    workspace.nextStep = { kind: 'confirm_prompts', labelKey: 'configure', href: '/__locale__/dashboard/c1/prompts' }
    workspace.gettingStarted = { done: 1, steps: [{ key: 'brand', state: 'done' }, { key: 'scan', state: 'current' }, { key: 'fixes', state: 'todo' }, { key: 'questions', state: 'todo' }] }
  }
  if (state === 'scoped') workspace.nextStep = { kind: 'review_run', labelKey: 'repair', href: '/__locale__/dashboard/c1/observations?run=saved&week=2026-11-09#run-status' }
  if (state === 'recorded') workspace.savedWork = { status: 'ok', data: [task('delivered')] }
  if (state === 'unavailable') {
    workspace.savedWork = { status: 'error', data: [task('approved', 'STALE PRIVATE TITLE')] }
    workspace.monthlyReport = 'unavailable'
  }
  if (state === 'empty') workspace.savedWork = { status: 'ok', data: [] }
  if (state === 'dedup') workspace.nextStep = { kind: 'review_work', labelKey: 'work', href: '/__locale__/dashboard/c1/opportunities?draft=work-1' }
  if (state === 'long') workspace.savedWork = { status: 'ok', data: [task('draft', '檢查並改善公開頁面 '.repeat(12) + 'VeryLongSavedTaskTitle'.repeat(8))] }
  if (state === 'sitefix') {
    workspace.nextStep = { kind: 'start_run', labelKey: 'start', href: '/__locale__/dashboard/c1?step=monitor#first-monitoring' }
    workspace.siteHealth = { state: 'ready', data: { scanId: 'scan-a', domain: 'example.com', score: 62, grade: 'C', pillarScores: null }, observedAt: '2026-11-14T00:00:00Z', freshness: 'unknown' }
    const primaryAction = { checkKey: 'c1_robots', bucket: 'core', assessment: 'fail', pointsAtStake: 12 } as const
    workspace.priorities = { state: 'ready', priorities: [primaryAction], primaryAction, needsEvidence: [], observedFindings: 1 }
  }
  return workspace
}

// Real server-component markup and actual messages, isolated from Auth/providers.
// The existing C8A fixture environment supplies the final build CSS in CI.
afterAll(async () => {
  const directory = process.env.C8A_HTML_DIR
  if (!directory) return
  mkdirSync(directory, { recursive: true })
  for (const lang of ['en', 'zh-HK']) for (const state of fixtureStates) {
    copy.lang = lang
    const html = renderToStaticMarkup(await BrandToday({ workspace: fixture(state), lang, chatEnabled: false, clientReportsOnline: state === 'setup' || state === 'unavailable' }))
    writeFileSync(join(directory, `${lang}-today-${state}.html`), html, 'utf8')
  }
})

describe.each(['en', 'zh-HK'])('saved-work hero with actual %s messages', lang => {
  beforeEach(() => { copy.lang = lang })

  it.each(recoveryStates)('projects %s through the real Today action', async state => {
    const workspace = fixture(state)
    const html = await hero(workspace)
    const steps = (lang === 'en' ? en : zh).workspaceHome.nextStep
    const expected = {
      'first-answer': steps.savedAnswer, 'first-progress': steps.progress, 'first-incomplete': steps.reviewChecks,
      'first-absent': steps.reviewChecks, 'first-blocked': steps.status, 'first-unavailable': steps.status,
      'first-work-secondary': steps.progress, 'first-sitefix-suppressed': steps.progress,
    }
    expect(html).toContain(expected[state])
    expect(html).not.toContain('workspaceHome.nextStep')
    expect(html.match(/<a [^>]*bg-primary /g)).toHaveLength(1)
    const questions = (lang === 'en' ? en : zh).runProgress.questions
    if (state === 'first-absent') expect(html).toContain(questions.states.no_overview)
    if (state === 'first-answer' || state === 'first-progress') {
      expect(html).toContain(questions.saved.replace('{saved}', state === 'first-answer' ? '2' : '0').replace('{total}', '2'))
    }
    if (state === 'first-unavailable') expect(html).not.toContain(questions.saved.replace('{saved}', '0').replace('{total}', '2'))
    if (state === 'first-work-secondary') {
      expect(html.indexOf(steps.savedAnswer)).toBeGreaterThan(html.indexOf(steps.progress))
      expect(html.indexOf(steps.work)).toBeGreaterThan(html.indexOf(steps.savedAnswer))
    }
  })

  it.each([
    ['progress', 'View monitoring progress', '查看監測進度'],
    ['savedAnswer', 'Open saved answer', '查看已儲存的回答'],
    ['reviewChecks', 'Review incomplete checks', '查看未完成的檢查'],
    ['reviewEvidence', 'Review saved evidence', '查看已儲存證據'],
  ] as const)('labels the %s primary link', async (labelKey, english, chinese) => {
    const html = await hero(home({ nextStep: { kind: 'review_run', href: '/__locale__/dashboard/c1/observations?run=r1', labelKey } }))
    expect(html).toContain(lang === 'en' ? english : chinese)
    expect(html).not.toContain('workspaceHome.nextStep')
    expect(html.match(/<a /g)).toHaveLength(1)
  })

  it('keeps the exact answer before pending work and deduplicates existing task links', async () => {
    const base = '/__locale__/dashboard/c1'
    const answer = { href: `${base}/observations?week=2026-10-05&observation=obs`, labelKey: 'savedAnswer' as const }
    const draft = { href: `${base}/opportunities?draft=work-1`, labelKey: 'work' as const }
    const nextStep = { kind: 'review_run', labelKey: 'progress', href: `${base}?step=monitor&run=r1#first-monitoring` } as const
    for (const savedWork of [undefined, { status: 'ok' as const, data: [task()] }]) {
      copy.links = []
      const html = await hero(home({ nextStep: { ...nextStep, secondary: [answer, draft] }, savedWork }))
      const links = html.match(/<a [^>]+>/g) ?? []
      expect(links).toHaveLength(3)
      expect(links[1]).toContain(`/${lang}/dashboard/c1/observations?week=2026-10-05&amp;observation=obs`)
      expect(links[2]).toContain(`/${lang}/dashboard/c1/opportunities?draft=work-1`)
      for (const link of links.slice(1)) {
        expect(link).toContain('min-h-11')
        expect(link).toContain('focus-visible:')
      }
      expect(copy.links.slice(1, 3).every(link => link.prefetch === false)).toBe(true)
    }
  })

  it('labels the latest monthly draft when an earlier version is shared', async () => {
    const workspace = home({ monthlyReport: { month: '2026-12', status: 'published_with_changes', versionNumber: 2 } })
    const html = renderToStaticMarkup(await BrandToday({ workspace, lang, chatEnabled: false, clientReportsOnline: true }))
    const label = (lang === 'en' ? en : zh).workspaceHome.monthlyReport.status.published_with_changes
    expect(html).toContain(label)
    expect(html).toContain(`href="/${lang}/dashboard/c1/month/report?m=2026-12"`)
  })

  it('keeps setup primary and provides exactly one saved-work continuation', async () => {
    const html = await hero(home({ nextStep: { kind: 'confirm_prompts', labelKey: 'configure', href: '/__locale__/dashboard/c1/prompts' }, savedWork: { status: 'ok', data: [task('in_review')] } }))
    expect(html).toContain(`href="/${lang}/dashboard/c1/prompts"`)
    expect(html).toContain(`href="/${lang}/dashboard/c1/work-items/work-1/versions"`)
    expect((html.match(/<a /g) ?? [])).toHaveLength(2)
    expect(html).toContain(lang === 'en' ? 'Awaiting independent review' : '等待獨立審批')
    expect(html).not.toContain('savedWork.')
    expect(copy.links.filter(link => link.href === `/${lang}/dashboard/c1/work-items/work-1/versions`)).toEqual([{ href: `/${lang}/dashboard/c1/work-items/work-1/versions`, prefetch: false }])
  })

  it('promotes a generic fallback once and escapes the saved title as text', async () => {
    const html = await hero(home({ savedWork: { status: 'ok', data: [task('draft', 'Repair <img src=x onerror=alert(1)>')] } }))
    expect((html.match(/<a /g) ?? [])).toHaveLength(1)
    expect(html).toContain(`href="/${lang}/dashboard/c1/opportunities?draft=work-1"`)
    expect(html).toContain(lang === 'en' ? 'Open task' : '開啟工作')
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;')
    expect(html).not.toContain('<img src=x')
    expect(copy.links.filter(link => link.href === `/${lang}/dashboard/c1/opportunities?draft=work-1`)).toEqual([{ href: `/${lang}/dashboard/c1/opportunities?draft=work-1`, prefetch: false }])
  })

  it('describes delivered as a record and keeps it secondary', async () => {
    const html = await hero(home({ savedWork: { status: 'ok', data: [task('delivered')] } }))
    expect((html.match(/<a /g) ?? [])).toHaveLength(2)
    expect(html).toContain(lang === 'en' ? 'Open delivery record:' : '查看交付記錄：')
    expect(html).toContain(lang === 'en' ? 'Delivery recorded' : '已記錄交付')
    expect(html).not.toMatch(/verified|已驗證|verified_live/i)
    expect(copy.links.find(link => link.href === `/${lang}/dashboard/c1/work-items/work-1/versions`)?.prefetch).toBe(false)
  })

  it('shows every shared live state beside delivered saved work without changing its links', async () => {
    const live = (lang === 'en' ? en : zh).deliveryVerification.taskStatus
    copy.links = []
    await hero(home({ savedWork: { status: 'ok', data: [task('delivered')] } }))
    const baselineLinks = [...copy.links]
    for (const state of ['confirmed', 'not_matched', 'unavailable', 'unchecked'] as const) {
      copy.links = []
      const html = await hero(home({
        savedWork: {
          status: 'ok',
          data: [task('delivered', 'Repair crawl access', {
            state,
            checkedAt: state === 'unchecked' ? null : '2026-12-17T01:02:03.000Z',
          })],
        },
      }))
      expect(html).toContain(live[state])
      expect(html).toContain(lang === 'en' ? 'Open delivery record:' : '查看交付記錄：')
      expect(html).toContain(lang === 'en' ? 'Delivery recorded' : '已記錄交付')
      expect(copy.links).toEqual(baselineLinks)
    }
  })

  it('does not invent a live state when verification is omitted or saved work is not delivered', async () => {
    const live = (lang === 'en' ? en : zh).deliveryVerification.taskStatus
    const omitted = await hero(home({ savedWork: { status: 'ok', data: [task('delivered')] } }))
    expect(omitted).not.toContain(live.unchecked)

    const approved = await hero(home({
      nextStep: { kind: 'confirm_prompts', labelKey: 'configure', href: '/__locale__/dashboard/c1/prompts' },
      savedWork: {
        status: 'ok',
        data: [task('approved', 'Repair crawl access', { state: 'confirmed', checkedAt: '2026-12-17T01:02:03.000Z' })],
      },
    }))
    expect(approved).not.toContain(live.confirmed)
  })

  it('shows read failure with a Tasks recovery link and never renders stale rows', async () => {
    const html = await hero(home({ savedWork: { status: 'error', data: [task('approved', 'STALE PRIVATE TITLE')] } }))
    expect(html).toContain(lang === 'en' ? 'Could not read saved work.' : '未能讀取已儲存工作。')
    expect(html).toContain(`href="/${lang}/dashboard/c1/tasks"`)
    expect(html).not.toContain('STALE PRIVATE TITLE')
    expect(copy.links.find(link => link.href === `/${lang}/dashboard/c1/tasks`)?.prefetch).toBe(false)
    expect(html).toContain(`href="/${lang}/dashboard/c1/opportunities"`)
  })

  it('keeps one original primary link when the existing saved-work action already has the same destination', async () => {
    const href = `/${lang}/dashboard/c1/opportunities?draft=work-1`
    const html = await hero(home({ nextStep: { kind: 'review_work', labelKey: 'work', href: '/__locale__/dashboard/c1/opportunities?draft=work-1' }, savedWork: { status: 'ok', data: [task()] } }))
    expect((html.match(/<a /g) ?? [])).toHaveLength(1)
    expect(html).toContain('Repair crawl access')
    expect(html).toContain(lang === 'en' ? 'Saved draft' : '已儲存草稿')
    // Dedup keeps the old primary's behavior; only new links opt out of prefetch.
    expect(copy.links.filter(link => link.href === href)).toEqual([{ href, prefetch: undefined }])
  })

  it('does not add secondary labels or links when saved work is absent or actually empty', async () => {
    expect(await hero(home({ savedWork: { status: 'ok', data: [] } }))).toEqual(await hero(home()))
  })
})
