import { describe, expect, it } from 'vitest'
import { buildTodayView } from '@/lib/view-models/today'
import type { WorkspaceHome } from '@/lib/view-models/workspace-home'
import type { TaskRow } from '@/lib/tasks/status'

type Overrides = {
  nextStep?: WorkspaceHome['nextStep']
  priorities?: Partial<WorkspaceHome['priorities']>
  health?: WorkspaceHome['siteHealth']
  visibility?: WorkspaceHome['visibility']
  gettingStarted?: WorkspaceHome['gettingStarted']
  monthlyReport?: WorkspaceHome['monthlyReport']
  savedWork?: WorkspaceHome['savedWork']
  activationGuidance?: WorkspaceHome['activationGuidance']
}

function home(overrides: Overrides = {}): WorkspaceHome {
  return {
    client: { id: 'c1', brand_name: 'Example', domain: 'example.com' },
    priorities: {
      state: 'ready', priorities: [], primaryAction: null, needsEvidence: [], observedFindings: 0,
      ...overrides.priorities,
    },
    nextStep: overrides.nextStep,
    activationGuidance: overrides.activationGuidance,
    siteHealth: overrides.health ?? { state: 'empty', data: null, observedAt: null, freshness: 'unknown' },
    history: { state: 'empty', data: null, observedAt: null, freshness: 'unknown' },
    visibility: overrides.visibility ?? { state: 'empty', data: null, observedAt: null, freshness: 'unknown' },
    recommendations: { state: 'empty', data: null, observedAt: null, freshness: 'unknown', generated: true },
    monthlyReport: overrides.monthlyReport ?? null,
    gettingStarted: overrides.gettingStarted ?? null,
    ...(overrides.savedWork ? { savedWork: overrides.savedWork } : {}),
  } as WorkspaceHome
}

const health: WorkspaceHome['siteHealth'] = { state: 'ready', observedAt: '2026-11-01T00:00:00Z', freshness: 'unknown', data: { scanId: 's1', domain: 'example.com', score: 66, grade: 'C', pillarScores: null } }
const visibility: WorkspaceHome['visibility'] = { state: 'ready', observedAt: '2026-11-02T00:00:00Z', freshness: 'unknown', data: { sovScore: 32.44, brandMentions: 3, totalQueries: 10, platformCount: 2 } as NonNullable<WorkspaceHome['visibility']['data']> }
const fixPriority = { checkKey: 'c3_bot_access', bucket: 'core', assessment: 'fail', pointsAtStake: 6 } as unknown as NonNullable<WorkspaceHome['priorities']['primaryAction']>

describe('buildTodayView', () => {
  it('retains the existing top observed website-fix priority ahead of monitoring', () => {
    const view = buildTodayView(home({ nextStep: { kind: 'confirm_prompts', href: '/en/dashboard/c1/prompts', labelKey: 'configure' }, priorities: { primaryAction: fixPriority }, health }), { lang: 'en' })
    expect(view.action).toEqual({ kind: 'fix', href: '/en/dashboard/c1?step=results&scanId=s1', checkKey: 'c3_bot_access', points: 6 })
    expect(view.illustration).toBe('fixes')
  })

  it('keeps unfinished starter questions reachable when a scan has findings', () => {
    const nextStep = { kind:'resume_questions', labelKey:'configure', href:'/__locale__/dashboard/c1/prompts' } as const
    const view = buildTodayView(home({ nextStep, priorities:{ primaryAction:fixPriority }, health,
      gettingStarted:{ done:2, steps:[] } }), { lang:'zh-HK' })
    expect(view.action).toMatchObject({ kind:'next', href:'/zh-HK/dashboard/c1/prompts' })
    expect(view.firstTask).toEqual({ kind:'questions' })
  })

  it('preserves the monitoring action and reason when there is no fix', () => {
    const view = buildTodayView(home({ nextStep: { kind: 'review_run', href: '/en/dashboard/c1/observations', labelKey: 'review', reasonKey: 'no_models' }, health }), { lang: 'en' })
    expect(view.action).toEqual({ kind: 'next', href: '/en/dashboard/c1/observations', labelKey: 'review', reasonKey: 'no_models' })
  })

  it('keeps whatever the workspace projects for an ordinary next step', () => {
    const view = buildTodayView(home({ nextStep: { kind: 'review_opportunity', href: '/en/dashboard/c1/opportunities', labelKey: 'opportunities' } }), { lang: 'en' })
    expect(view.action).toEqual({ kind: 'next', href: '/en/dashboard/c1/opportunities', labelKey: 'opportunities' })
  })

  it('offers a scan when there is nothing to action', () => {
    const view = buildTodayView(home(), { lang: 'en' })
    expect(view.action).toEqual({ kind: 'none', href: '/en/dashboard/c1?step=scan' })
  })

  it('renders at most three metrics with honest states', () => {
    const view = buildTodayView(home({ visibility, health, monthlyReport: { month: '2026-11', status: 'draft', versionNumber: 2 } }), { lang: 'en', client_reports_online: true })
    expect(view.metrics.map(m => m.key)).toEqual(['visibility', 'score', 'report'])
    expect(view.metrics[0]).toMatchObject({ value: '32.4%', state: 'ready', href: '/en/dashboard/c1?step=monitor' })
    expect(view.metrics[1]).toMatchObject({ value: '66', state: 'ready', href: '/en/dashboard/c1?step=results&scanId=s1' })
    expect(view.metrics[2]).toMatchObject({ value: '2026-11', state: 'ready' })
  })

  it('never invents a number for a failed or missing read', () => {
    const failed = buildTodayView(home({
      health: { state: 'error', data: null, observedAt: null, freshness: 'unknown' },
      visibility: { state: 'error', data: null, observedAt: null, freshness: 'unknown' },
    }), { lang: 'en' })
    expect(failed.metrics[0]).toMatchObject({ value: null, state: 'unknown' })
    expect(failed.metrics[1]).toMatchObject({ value: null, state: 'unknown' })

    const locked = buildTodayView(home({ visibility }), { lang: 'en', client_reports_online: false })
    expect(locked.metrics[2]).toMatchObject({ value: null, state: 'locked' })
  })

  it.each(['pending', 'running', 'blocked', 'failed', 'partial', 'not_configured'] as const)('keeps the %s monitoring status when there is no mention rate', state => {
    const view = buildTodayView(home({ visibility: { ...visibility, state, data: null } }), { lang: 'en' })
    expect(view.metrics[0]).toMatchObject({ state, value: null })
  })

  it('distinguishes a measured zero from a completed run without a classified answer', () => {
    const zero = { ...visibility, state: 'complete' as const, data: { ...visibility.data!, sovScore: 0 } }
    expect(buildTodayView(home({ visibility: zero }), { lang: 'en' }).metrics[0]).toMatchObject({ state: 'ready', value: '0%' })
    expect(buildTodayView(home({ visibility: { ...zero, state: 'partial' } }), { lang: 'en' }).metrics[0]).toMatchObject({ state: 'partial', value: '0%' })
    expect(buildTodayView(home({ visibility: { ...zero, data: null } }), { lang: 'en' }).metrics[0]).toMatchObject({ state: 'no_rate', value: null })
  })

  it('distinguishes a first scan from a read error and opens this month’s editor before the first draft', () => {
    const view = buildTodayView(home(), { lang: 'zh-HK', client_reports_online: true })
    expect(view.metrics[1]).toMatchObject({ state: 'empty', value: null, href: '/zh-HK/dashboard/c1?step=scan' })
    expect(view.metrics[2]).toMatchObject({ state: 'empty', href: '/zh-HK/dashboard/c1/month/report' })
    const unavailable = home({ monthlyReport: 'unavailable' })
    expect(buildTodayView(unavailable, { lang: 'en', client_reports_online: true }).metrics[2]).toMatchObject({ state: 'unknown', href: '/en/dashboard/c1/month/report' })
    expect(buildTodayView(unavailable, { lang: 'en', client_reports_online: false }).metrics[2]).toMatchObject({ state: 'locked', href: '/en/dashboard/c1/reports?kind=monthly' })
  })

  it('keeps a failed scan linked to its own result with an incomplete score', () => {
    const incomplete = { ...health, data: { ...health.data!, displayState: 'failed' as const, score: null, grade: null } }
    const view = buildTodayView(home({ health: incomplete }), { lang: 'en' })
    expect(view.metrics[1]).toMatchObject({ state: 'scan_incomplete', value: null, href: '/en/dashboard/c1?step=results&scanId=s1' })
  })

  it('counts the unfinished setup steps that remain', () => {
    const view = buildTodayView(home({ gettingStarted: { done: 1, steps: [{ key: 'brand', state: 'done' }, { key: 'scan', state: 'current' }, { key: 'fixes', state: 'todo' }, { key: 'questions', state: 'todo' }] } }), { lang: 'en' })
    expect(view.setup).toMatchObject({ remaining: 3, currentKey: 'scan' })
    expect(view.setup?.steps.map(step => step.state)).toEqual(['done', 'current', 'todo', 'todo'])
  })

  const firstRun: WorkspaceHome['gettingStarted'] = { done: 1, steps: [{ key: 'brand', state: 'done' }, { key: 'scan', state: 'current' }, { key: 'fixes', state: 'todo' }, { key: 'questions', state: 'todo' }] }

  it('frames the one onboarding handoff while the first-run checklist is open', () => {
    const questions = buildTodayView(home({ nextStep: { kind: 'confirm_prompts', href: '/en/dashboard/c1/prompts', labelKey: 'configure' }, gettingStarted: firstRun }), { lang: 'en' })
    expect(questions.firstTask).toEqual({ kind: 'questions' })
    expect(questions.chatTask).toBe('pulse')
    const baseline = buildTodayView(home({ nextStep: { kind: 'start_run', href: '/en/dashboard/c1?step=monitor#first-monitoring', labelKey: 'start' }, gettingStarted: firstRun }), { lang: 'en' })
    expect(baseline.firstTask).toEqual({ kind: 'baseline', blocked: false })
    expect(baseline.chatTask).toBe('pulse')
    const blocked = buildTodayView(home({ nextStep: { kind: 'monitoring_status', href: '/en/dashboard/c1?step=monitor#first-monitoring', labelKey: 'status', reasonKey: 'paused' }, gettingStarted: firstRun }), { lang: 'en' })
    expect(blocked.firstTask).toEqual({ kind: 'baseline', blocked: true })
    expect(blocked.chatTask).toBe('pulse')
    const firstChange = buildTodayView(home({ nextStep: { kind: 'confirm_prompts', href: '/en/dashboard/c1/prompts', labelKey: 'configure' }, priorities: { primaryAction: fixPriority }, health, gettingStarted: firstRun }), { lang: 'en' })
    expect(firstChange.firstTask).toEqual({ kind: 'first_change' })
    expect(firstChange.chatTask).toBe('improve')
  })

  it('does not call an established brand’s ordinary action a first task', () => {
    const view = buildTodayView(home({ nextStep: { kind: 'confirm_prompts', href: '/en/dashboard/c1/prompts', labelKey: 'configure' }, priorities: { primaryAction: fixPriority }, health }), { lang: 'en' })
    expect(view.firstTask).toBeNull()
    expect(view.chatTask).toBe('improve')
  })

  it('keeps review steps out of the onboarding framing', () => {
    const view = buildTodayView(home({ nextStep: { kind: 'review_opportunity', href: '/en/dashboard/c1/opportunities', labelKey: 'opportunities' }, gettingStarted: firstRun }), { lang: 'en' })
    expect(view.firstTask).toBeNull()
    expect(view.chatTask).toBeNull()
  })
})

const savedTask = (status: TaskRow['status'] = 'draft', id = 'work-1', verification?: TaskRow['verification']): TaskRow => ({
  id,
  title: `Repair ${id}`,
  status,
  checkKey: null,
  versionNumber: status === 'draft' ? null : 2,
  updatedAt: '2026-11-14T00:00:00Z',
  ...(verification ? { verification } : {}),
})
const genericNext: NonNullable<WorkspaceHome['nextStep']> = { kind: 'review_opportunity', labelKey: 'opportunities', href: '/__locale__/dashboard/c1/opportunities' }

describe('Today saved-work continuation', () => {
  it.each(['en', 'zh-HK'])('keeps every saved status on the same destination as Tasks in %s', lang => {
    const destinations = {
      draft: `/${lang}/dashboard/c1/opportunities?draft=work-1`,
      in_review: `/${lang}/dashboard/c1/work-items/work-1/versions`,
      changes_requested: `/${lang}/dashboard/c1/work-items/work-1/versions`,
      approved: `/${lang}/dashboard/c1/work-items/work-1/versions`,
      delivered: `/${lang}/dashboard/c1/work-items/work-1/versions`,
    }
    for (const status of Object.keys(destinations) as TaskRow['status'][]) {
      const view = buildTodayView(home({ savedWork: { status: 'ok', data: [savedTask(status)] } }), { lang })
      expect(view.savedWork).toEqual({ state: 'ready', title: 'Repair work-1', status, href: destinations[status] })
    }
  })

  it('continues the first unfinished task in activity order without sorting the returned cohort', () => {
    const rows = [savedTask('delivered', 'latest'), savedTask('approved', 'next'), savedTask('draft', 'older')]
    Object.freeze(rows)
    const view = buildTodayView(home({ savedWork: { status: 'ok', data: rows } }), { lang: 'en' })
    expect(view.savedWork).toMatchObject({ title: 'Repair next', status: 'approved' })
    expect(rows.map(row => row.id)).toEqual(['latest', 'next', 'older'])
  })

  it('keeps an all-recorded cohort secondary and makes no total/completion claim', () => {
    const view = buildTodayView(home({ nextStep: genericNext, savedWork: { status: 'ok', data: [savedTask('delivered', 'latest'), savedTask('delivered', 'older')] } }), { lang: 'en' })
    expect(view.savedWork).toEqual({ state: 'ready', title: 'Repair latest', status: 'delivered', href: '/en/dashboard/c1/work-items/latest/versions' })
    expect(view.action).toEqual({ kind: 'next', href: '/en/dashboard/c1/opportunities', labelKey: 'opportunities' })
  })

  it('carries optional verification without changing saved-work selection, destination or activity order', () => {
    const checked = { state: 'confirmed' as const, checkedAt: '2026-12-17T01:02:03.000Z' }
    const retained = { state: 'unchecked' as const, checkedAt: null }
    const rows = [
      savedTask('delivered', 'latest', retained),
      savedTask('approved', 'next', checked),
      savedTask('draft', 'older'),
    ]
    Object.freeze(rows)

    const view = buildTodayView(home({ nextStep: genericNext, savedWork: { status: 'ok', data: rows } }), { lang: 'en' })

    expect(view.savedWork).toEqual({
      state: 'ready',
      href: '/en/dashboard/c1/work-items/next/versions',
      title: 'Repair next',
      status: 'approved',
      verification: checked,
    })
    expect(rows.map(row => row.id)).toEqual(['latest', 'next', 'older'])
  })

  it('keeps a delivered verification on the first saved row without promoting it to the primary action', () => {
    const verification = { state: 'not_matched' as const, checkedAt: '2026-12-17T01:02:03.000Z' }
    const view = buildTodayView(home({
      nextStep: genericNext,
      savedWork: { status: 'ok', data: [savedTask('delivered', 'latest', verification), savedTask('delivered', 'older')] },
    }), { lang: 'zh-HK' })

    expect(view.savedWork).toEqual({
      state: 'ready',
      href: '/zh-HK/dashboard/c1/work-items/latest/versions',
      title: 'Repair latest',
      status: 'delivered',
      verification,
    })
    expect(view.action).toEqual({ kind: 'next', href: '/zh-HK/dashboard/c1/opportunities', labelKey: 'opportunities' })
  })

  it('distinguishes not requested, empty and unavailable without changing the original action', () => {
    const baseline = buildTodayView(home({ nextStep: genericNext }), { lang: 'en' })
    expect(baseline.savedWork).toBeNull()
    for (const read of [{ status: 'ok', data: [] }, { status: 'error', data: [savedTask()] }, { status: 'locked', data: [] }] as const) {
      const view = buildTodayView(home({ nextStep: genericNext, savedWork: { status: read.status, data: [...read.data] } }), { lang: 'en' })
      expect(view.action).toEqual(baseline.action)
      expect(view.illustration).toEqual(baseline.illustration)
      expect(view.savedWork).toEqual(read.status === 'ok' ? { state: 'empty' } : { state: 'unavailable', href: '/en/dashboard/c1/tasks' })
      expect(JSON.stringify(view.savedWork)).not.toContain('Repair work-1')
    }
  })

  it.each(['en', 'zh-HK'])('promotes only the two exact typed fallback destinations in %s', lang => {
    for (const nextStep of [genericNext, { kind: 'review_results', labelKey: 'results', href: '/__locale__/dashboard/c1/observations' }] as const) {
      const view = buildTodayView(home({ nextStep, savedWork: { status: 'ok', data: [savedTask()] } }), { lang })
      expect(view.action).toEqual({ kind: 'saved_work', href: `/${lang}/dashboard/c1/opportunities?draft=work-1`, title: 'Repair work-1', status: 'draft' })
      expect(view.illustration).toBe('tasks')
    }
  })

  it('does not turn an absent next-step projection into a fabricated primary action', () => {
    const baseline = buildTodayView(home(), { lang: 'en' })
    const view = buildTodayView(home({ savedWork: { status: 'ok', data: [savedTask()] } }), { lang: 'en' })
    expect(view.action).toEqual(baseline.action)
    expect(view.illustration).toEqual(baseline.illustration)
    expect(view.savedWork?.state).toBe('ready')
  })

  it('preserves setup, start, blockers, scoped runs/source/drafts and generic-looking wrong kinds', () => {
    const preserved: NonNullable<WorkspaceHome['nextStep']>[] = [
      { kind: 'confirm_prompts', labelKey: 'configure', href: '/__locale__/dashboard/c1/prompts' },
      { kind: 'start_run', labelKey: 'start', href: '/__locale__/dashboard/c1?step=monitor#first-monitoring' },
      { kind: 'monitoring_status', labelKey: 'status', reasonKey: 'paused', href: '/__locale__/dashboard/c1?step=monitor#first-monitoring' },
      { kind: 'monitoring_status', labelKey: 'status', reasonKey: 'unknown', href: '/__locale__/dashboard/c1?step=monitor#first-monitoring' },
      { kind: 'review_run', labelKey: 'repair', href: '/__locale__/dashboard/c1/observations?run=saved&week=2026-11-09#run-status' },
      { kind: 'review_work', labelKey: 'work', href: '/__locale__/dashboard/c1/sources?source=saved&version=frozen' },
      { kind: 'review_work', labelKey: 'work', href: '/__locale__/dashboard/c1/opportunities?draft=another' },
      { kind: 'review_work', labelKey: 'work', href: '/__locale__/dashboard/c1/opportunities' },
      { ...genericNext, href: '/__locale__/dashboard/c1/opportunities?draft=another' },
      { ...genericNext, href: '/__locale__/dashboard/c1/opportunities#saved' },
      { ...genericNext, reasonKey: 'unknown' },
      { kind: 'review_results', labelKey: 'results', href: '/__locale__/dashboard/c1/observations?run=saved' },
    ]
    for (const nextStep of preserved) {
      const baseline = buildTodayView(home({ nextStep }), { lang: 'zh-HK' })
      const view = buildTodayView(home({ nextStep, savedWork: { status: 'ok', data: [savedTask()] } }), { lang: 'zh-HK' })
      expect(view.action).toEqual(baseline.action)
      expect(view.illustration).toEqual(baseline.illustration)
      expect(JSON.stringify(view)).not.toContain('__locale__')
    }
  })

  it('retains the observed fix and blocks promotion even when that fix has no readable scan', () => {
    for (const siteHealth of [health, { state: 'error', data: null, observedAt: null, freshness: 'unknown' } as const]) {
      const base = { nextStep: genericNext, priorities: { primaryAction: fixPriority }, health: siteHealth }
      const baseline = buildTodayView(home(base), { lang: 'en' })
      const view = buildTodayView(home({ ...base, savedWork: { status: 'ok', data: [savedTask()] } }), { lang: 'en' })
      expect(view.action).toEqual(baseline.action)
      expect(view.illustration).toEqual(baseline.illustration)
    }
    const nextStep = { kind: 'start_run', labelKey: 'start', href: '/__locale__/dashboard/c1?step=monitor#first-monitoring' } as const
    const view = buildTodayView(home({ nextStep, priorities: { primaryAction: fixPriority }, health, savedWork: { status: 'ok', data: [savedTask()] } }), { lang: 'en' })
    expect(view.action).toMatchObject({ kind: 'fix', checkKey: 'c3_bot_access', href: '/en/dashboard/c1?step=results&scanId=s1' })
  })
})

describe('Today semantic next steps', () => {
  const cases: NonNullable<WorkspaceHome['nextStep']>[] = [
    { kind: 'confirm_prompts', labelKey: 'configure', href: '/__locale__/dashboard/c1/prompts' },
    { kind: 'start_run', labelKey: 'start', href: '/__locale__/dashboard/c1?step=monitor#first-monitoring' },
    { kind: 'monitoring_status', labelKey: 'status', reasonKey: 'paused', href: '/__locale__/dashboard/c1?step=monitor#first-monitoring' },
    { kind: 'monitoring_status', labelKey: 'status', reasonKey: 'unknown', href: '/__locale__/dashboard/c1?step=monitor#first-monitoring' },
    { kind: 'review_run', labelKey: 'repair', href: '/__locale__/dashboard/c1/observations?run=saved&week=2026-11-09&result=incomplete#run-status' },
    { kind: 'review_run', labelKey: 'review', href: '/__locale__/dashboard/c1/observations?run=saved#run-status' },
    { kind: 'review_results', labelKey: 'results', href: '/__locale__/dashboard/c1/observations' },
    { kind: 'review_work', labelKey: 'work', href: '/__locale__/dashboard/c1/opportunities?draft=saved' },
  ]
  it.each(['en', 'zh-HK'])('normalizes only the locale prefix and keeps exact scope in %s', lang => {
    for (const nextStep of cases) {
      const view = buildTodayView(home({ nextStep }), { lang })
      const { href, labelKey, reasonKey } = nextStep
      expect(view.action).toEqual({ kind: 'next', href: href.replace('/__locale__/', `/${lang}/`), labelKey, ...(reasonKey ? { reasonKey } : {}) })
      expect(JSON.stringify(view.action)).not.toContain('__locale__')
    }
  })
  it('does not replace a scoped saved-run or saved-work link with an unrelated website fix', () => {
    const monitoring = buildTodayView(home({ nextStep: cases[4], priorities: { primaryAction: fixPriority }, health }), { lang: 'en' })
    expect(monitoring.action).toMatchObject({ kind: 'next', labelKey: 'repair', href: '/en/dashboard/c1/observations?run=saved&week=2026-11-09&result=incomplete#run-status' })
    const work = buildTodayView(home({ nextStep: cases[7], priorities: { primaryAction: fixPriority }, health }), { lang: 'en' })
    expect(work.action).toMatchObject({ kind: 'next', labelKey: 'work', href: '/en/dashboard/c1/opportunities?draft=saved' })
  })
})

describe('first-answer recovery Today projection', () => {
  it('does not mark starter questions done when setup or evidence cannot be read', () => {
    const view = buildTodayView(home({
      activationGuidance: { status: 'unavailable', firstWeek: true },
      nextStep: { kind: 'monitoring_status', href: '/__locale__/dashboard/c1?step=monitor', reasonKey: 'unknown', labelKey: 'status' },
      gettingStarted: { done: 1, steps: [{ key: 'questions', state: 'current' }] },
    }), { lang: 'en' })
    expect(view.firstTask).toBeNull()
  })

  it('withholds an unsupported current rate without hiding a confirmed zero', () => {
    const week = '2026-11-02'
    const ref = { observationId: 'saved', week, runId: 'run', recordedAt: '2026-11-02T00:00:00Z' }
    for (const current of [null, ref]) {
      const view = buildTodayView(home({
        visibility: { ...visibility, observedAt: week, data: { ...visibility.data!, scanWeek: week, sovScore: 0, brandMentions: 0 } },
        activationGuidance: { status: 'ready', firstWeek: true, facts: {
          week, currentCanonicalId: 'run', run: null, setup: { active: 1, contextConfirmed: true },
          availability: { canStart: false, reasons: ['existing_run'], action: 'view_existing' },
          evidence: { first: current, current, latest: current },
        } },
      }), { lang: 'en' })
      expect(view.metrics[0].value).toBe(current ? '0%' : null)
    }
  })

  const nextStepWithSecondary = {
    kind: 'review_run' as const, labelKey: 'progress' as const,
    href: '/__locale__/dashboard/c1?step=monitor&run=r1#first-monitoring',
    suppressesSiteFix: true as const,
    secondary: [
      { href: '/__locale__/dashboard/c1/observations?week=2026-09-28&observation=o1', labelKey: 'savedAnswer' as const },
      { href: '/__locale__/dashboard/c1/sources?source=s1&version=v1', labelKey: 'work' as const },
    ],
  }

  it('keeps first-week guidance when a site fix exists and carries secondary links', () => {
    const view = buildTodayView(home({ nextStep: nextStepWithSecondary, priorities: { primaryAction: fixPriority }, health }), { lang: 'en' })
    expect(view.action).toEqual({
      kind: 'next', href: '/en/dashboard/c1?step=monitor&run=r1#first-monitoring', labelKey: 'progress',
      secondary: [
        { href: '/en/dashboard/c1/observations?week=2026-09-28&observation=o1', labelKey: 'savedAnswer' },
        { href: '/en/dashboard/c1/sources?source=s1&version=v1', labelKey: 'work' },
      ],
    })
    expect(view.illustration).toBe('tasks')
  })

  it('still lets the existing site fix win when guidance does not suppress it', () => {
    const withoutSuppression = { ...nextStepWithSecondary, suppressesSiteFix: undefined }
    const view = buildTodayView(home({ nextStep: withoutSuppression, priorities: { primaryAction: fixPriority }, health }), { lang: 'en' })
    expect(view.action).toMatchObject({ kind: 'fix', checkKey: 'c3_bot_access' })
    expect(view.action.secondary?.[0]).toEqual({ labelKey: 'savedAnswer', href: '/en/dashboard/c1/observations?week=2026-09-28&observation=o1' })
  })
})
