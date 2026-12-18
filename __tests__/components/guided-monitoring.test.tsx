import { describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { GuidedRunProgress } from '@/components/pulse/GuidedRunProgress'
import type { readUserPulseOptions, UserPulseRun } from '@/lib/pulse/runs/user-dispatch'
import en from '@/messages/en.json'
import zh from '@/messages/zh-HK.json'
import type { MonitoringGuidance } from '@/lib/view-models/monitoring-guidance'

type Options = Awaited<ReturnType<typeof readUserPulseOptions>>
const options = { prompts: 2, variants: 5, expected: 10, contextConfirmed: true, enabled: true, week: '2026-11-09', remaining: 20, currentCanonicalId: null, latest: null, legacyCurrentWeek: false, legacyObservationIds: [], search: { requested: 'off' } } as unknown as Options
const run: UserPulseRun = { id: 'saved', week: '2026-11-09', purpose: 'canonical', sourceRunId: null, coverage: { expected: 10, succeeded: 3, classified: 2, mentioned: 0, failed: 0, pending: 7, blocked: 0, status: 'partial', coverage: 0.3, mentionRate: 0 }, reasons: ['classification_pending'], retryable: true, observedAt: null }
const render = (lang: string, patch: Partial<Parameters<typeof GuidedRunProgress>[0]> = {}) => renderToStaticMarkup(<GuidedRunProgress clientId="owned" lang={lang} brandName="Example brand" options={options} run={null} error={null} busy={false} repairOutcome={null} refresh={vi.fn()} start={vi.fn()} repair={vi.fn()} {...patch} />)

describe.each(['en', 'zh-HK'])('first answer on guided monitoring in %s', lang => {
  const { runProgress: copy, workspaceHome: { nextStep } } = lang === 'en' ? en : zh
  const base = `/${lang}/dashboard/owned`
  const ref = { observationId: 'observation', week: run.week, runId: run.id, recordedAt: '2026-11-09T12:00:00.000Z' }
  const old = { ...ref, week: '2026-11-02', runId: null }
  const current = { ...options, currentCanonicalId: run.id }
  const completed = { ...run, retryable: false, coverage: { ...run.coverage, status: 'completed' as const, pending: 0, succeeded: 10, classified: 10 } }
  const answer: MonitoringGuidance = { state: 'answer', answer: ref, latestAnswer: ref }
  const unavailable: MonitoringGuidance = { state: 'unavailable', reason: 'unknown', answer: null, latestAnswer: null }
  it('opens exactly one saved answer for the current canonical run', () => {
    const html = render(lang, { options: current, run: completed, guidance: answer })
    expect(html).toContain(`href="${base}/observations?run=saved&amp;week=2026-11-09&amp;observation=observation"`)
    expect(html.split(nextStep.savedAnswer)).toHaveLength(2)
    expect(html).not.toContain(copy.sme.start)
  })
  it.each([
    ['progress', 'progress', '?step=monitor&amp;run=saved#first-monitoring'],
    ['incomplete', 'reviewChecks', '/observations?run=saved&amp;week=2026-11-09&amp;runStatus=failed#run-status'],
    ['unclassified', 'reviewEvidence', '/observations?run=saved&amp;week=2026-11-09&amp;runStatus=unclassified#run-status'],
    ['absent', 'reviewChecks', '/observations?run=saved&amp;week=2026-11-09&amp;result=no_overview'],
    ['review', 'reviewEvidence', '/observations?run=saved&amp;week=2026-11-09'],
  ] as const)('shows the %s destination and a previous answer', (state, key, path) => {
    const coverage = state === 'absent' ? { ...completed.coverage, succeeded: 0, classified: 0, absent: 10 }
      : state === 'incomplete' ? { ...run.coverage, pending: 0, failed: 7 } : run.coverage
    const html = render(lang, { run: { ...run, coverage, retryable: false }, options: current, guidance: { state, answer: null, latestAnswer: old } })
    expect(html).toContain(nextStep[key])
    expect(html).toContain(`href="${base}${path}"`)
    expect(html).toContain(`href="${base}/observations?week=2026-11-02&amp;observation=observation"`)
    expect(html.indexOf(nextStep[key])).toBeLessThan(html.indexOf(nextStep.savedAnswer))
    expect(html).not.toContain(`>${copy.repair}</button>`)
    expect(html).not.toContain(`>${copy.sme.start}</button>`)
  })
  it.each(['configure', 'resume', 'blocked', 'existing', 'ready'] as const)('respects %s even when start appears available', state => {
    const html = render(lang, { canEditPrompts: false, guidance: { state, answer: null, latestAnswer: null,
      ...(state === 'blocked' ? { reason: 'quota_exceeded' as const } : {}) } })
    if (state === 'configure') expect(html).toContain(`href="/${lang}/pricing"`)
    if (state === 'resume') expect(html).toContain(nextStep.configure)
    if (state === 'blocked') {
      expect(html).toContain(copy.sme.blockers.quota_exceeded)
      expect(html.split('<details')[0]).toContain(`>${copy.refresh}</button>`)
      expect(html).not.toContain(`href="${base}?step=monitor#first-monitoring"`)
    }
    if (state === 'existing') expect(html).toContain(nextStep.status)
    expect(html.includes(`>${copy.sme.start}</button>`)).toBe(state === 'ready')
  })
  it('keeps saved questions readable without reporting an unresolved verdict as absent', () => {
    const questions = [{ id: 'q1', question: 'Question', models: [
      { model: 'example', state: 'absent' as const, observationId: 'obs1', reason: null },
    ] }]
    const html = render(lang, { run: { ...completed, questions }, options: current, guidance: { state: 'review', answer: null, latestAnswer: null } })
    expect(html).toContain(copy.questions.states.unknown)
    expect(html).not.toContain(copy.questions.states.absent)
    expect(html).toContain('observation=obs1')
  })
  it('keeps the selected links for a pinned run and retest', () => {
    for (const selected of [{ run, pinnedRun: true }, { run: { ...run, id: 'retest', purpose: 'retest' as const } }]) {
      const html = render(lang, { ...selected, options: current, guidance: answer })
      expect(html).toContain(`href="${base}/observations?run=${selected.run.id}&amp;week=${run.week}"`)
      expect(html).not.toContain(nextStep.savedAnswer)
    }
  })
  it('suppresses all writes during a guidance outage, even for a pinned run', () => {
    for (const selection of [{}, { run: { ...completed, retryable: true, classificationRepairIds: ['a'] }, pinnedRun: true }]) {
      const html = render(lang, { options: { ...options, legacyObservationIds: ['legacy'] }, guidance: unavailable, ...selection })
      expect(html).toContain(copy.unavailable)
      expect(html).toContain(copy.refresh)
      for (const label of [copy.sme.start, copy.retest, copy.repair, copy.repairSaved, copy.repairLegacy, copy.repairSummary]) {
        expect(html).not.toContain(`>${label}</button>`)
      }
    }
  })
})

describe('guided monitoring', () => {
  it.each(['en', 'zh-HK'])('starts with one clear action and collapsed technical detail in %s', lang => {
    const c = (lang === 'en' ? en : zh).runProgress.sme
    const html = render(lang)
    expect(html).toContain(c.ready)
    expect(html).toContain(c.start)
    expect(html).toContain('Example brand')
    expect(html.indexOf(c.start)).toBeLessThan(html.indexOf('<details'))
    expect(html).not.toContain(c.confirmTitle)
    expect(html).not.toContain('disabled=""')
  })
  it.each(['en', 'zh-HK'])('keeps pause distinct from empty answers in %s', lang => {
    const c = (lang === 'en' ? en : zh).runProgress.sme
    const html = render(lang, { options: { ...options, enabled: false } })
    expect(html.split(c.paused)).toHaveLength(2)
    expect(html.split(`>${(lang === 'en' ? en : zh).runProgress.refresh}</button>`)).toHaveLength(2)
    expect(html).not.toContain(`>${c.start}</button>`)
    for (const patch of [
      { contextConfirmed: false, remaining: 0, expected: 10 },
      { contextConfirmed: false, prompts: 0, variants: 0, expected: 0 },
    ]) {
      const blocked = render(lang, { options: { ...options, enabled: false, ...patch } })
      expect(blocked).toContain(c.paused)
      expect(blocked).toContain(c.blockers.context_missing)
      if (patch.remaining === 0) expect(blocked).toContain(c.blockers.quota_exceeded)
      if (patch.prompts === 0) {
        expect(blocked).toContain(c.blockers.no_prompts)
        expect(blocked).toContain(c.blockers.no_models)
      }
    }
  })
  it.each(['en','zh-HK'])('opens the recorded absence when no platform supplied an answer in %s', lang => {
    const copy = (lang === 'en' ? en : zh).runProgress
    const html = render(lang, { options: { ...options, currentCanonicalId: run.id }, run: { ...run, retryable:false, reasons:[],
      coverage: { expected:1, succeeded:0, classified:0, mentioned:0, failed:0, pending:0, blocked:0, absent:1, coverage:0, mentionRate:null, status:'completed' } } })
    expect(html).toContain('/observations?run=saved&amp;week=2026-11-09&amp;result=no_overview')
    expect(html).toContain(copy.legacyLink)
    expect(html).not.toContain(copy.repairSummary)
  })
  it.each(['en', 'zh-HK'])('names the Google AI Overview provider recorded for each attempt in %s', lang => {
    const { aiOverviewProviders, states } = (lang === 'en' ? en : zh).runProgress.questions
    const questions = [{ id: 'q1', question: 'Example question', models: [
      { model: 'dataforseo-google-aio', state: 'blocked' as const, reason: 'provider_balance_low' as const, observationId: null },
      { model: 'serpapi-google-aio', state: 'no_overview' as const, reason: null, observationId: 'obs' },
      { model: 'openai/gpt-4o', state: 'mentioned' as const, reason: null, observationId: null },
    ] }]
    const html = render(lang, { run: { ...run, questions } })
    expect(html).toContain(`${aiOverviewProviders['dataforseo-google-aio']} · ${states.blocked}`)
    expect(html).toContain(`${aiOverviewProviders['serpapi-google-aio']} · ${states.no_overview}`)
    expect(html).toContain(`openai/gpt-4o · ${states.mentioned}`)
    expect(html).not.toContain('dataforseo-google-aio')
    expect(html).not.toContain('serpapi-google-aio')
  })
  it('shows saved partial counts, source-scoped results and honest reasons', () => {
    const html = render('en', { options: { ...options, currentCanonicalId: 'saved' }, run })
    expect(html).toContain('3 of 10 checks completed')
    expect(html).toContain('Brand checked in 2 of 3 saved answers')
    expect(html).toContain('/observations?run=saved&amp;week=2026-11-09')
    expect(html).toContain(en.runProgress.reasons.classification_pending)
    expect(html).not.toContain('10 of 10')
  })
  it('keeps failed reads unavailable rather than presenting zero or executable actions', () => {
    const html = render('en', { options: null, error: en.runProgress.unavailable })
    expect(html).toContain('role="alert"')
    expect(html).not.toContain(en.runProgress.sme.start)
    expect(html).not.toContain('0 of 0')
  })
})
