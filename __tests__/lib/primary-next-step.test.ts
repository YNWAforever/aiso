import {describe,it,expect} from 'vitest'
import {projectPrimaryNextStep} from '@/lib/view-models/primary-next-step'
import type { MonitoringGuidanceRead } from '@/lib/pulse/runs/monitoring-guidance-read'
import type { AnswerEvidence, AnswerRef } from '@/lib/pulse/answer-evidence'
import type { MonitoringFacts, MonitoringSetup } from '@/lib/view-models/monitoring-guidance'
import type { PulseAvailability } from '@/lib/pulse/runs/availability'
describe('owned primary next step',()=>{
 it('uses the actual prompt route before starting',()=>{expect(projectPrimaryNextStep({lang:'en',clientId:'c',setup:{active:0,contextConfirmed:false},daily:null}).href).toBe('/en/dashboard/c/prompts')})
 it('starts configured brands and keeps partial runs repairable',()=>{
 const input={lang:'en',clientId:'c',setup:{active:3,contextConfirmed:true},daily:null,availability:{canStart:true,reasons:[],action:'start' as const}}
 expect(projectPrimaryNextStep(input).kind).toBe('start_run')
 expect(projectPrimaryNextStep({...input,daily:{state:'partial'} as never}).href).toBe('/en/dashboard/c/observations?result=incomplete')
 expect(projectPrimaryNextStep({...input,daily:{state:'complete'} as never}).kind).toBe('review_results')
 })
 it('does not equate a setup outage with zero prompts',()=>{expect(projectPrimaryNextStep({lang:'en',clientId:'c',setup:null,daily:null}).reasonKey).toBe('unknown')})
})

describe('T33 primary action from confirmed monitoring and work state',()=>{
 const base={lang:'en',clientId:'owned',setup:{active:2,contextConfirmed:true},daily:null}
 const available={canStart:true,reasons:[],action:'start' as const}
 it('unknown monitoring never presents start',()=>expect(projectPrimaryNextStep(base)).toMatchObject({kind:'monitoring_status',labelKey:'status',reasonKey:'unknown'}))
 it('setup read failure has an unknown status action',()=>expect(projectPrimaryNextStep({...base,setup:null,availability:available})).toMatchObject({kind:'monitoring_status',reasonKey:'unknown'}))
 it('paused state remains a status while available state navigates to confirmation',()=>{expect(projectPrimaryNextStep({...base,availability:{canStart:false,reasons:['paused'],action:'wait'}})).toMatchObject({kind:'monitoring_status',reasonKey:'paused'});expect(projectPrimaryNextStep({...base,availability:available})).toMatchObject({kind:'start_run',labelKey:'start'})})
 it('pending run goes to saved progress ahead of work',()=>expect(projectPrimaryNextStep({...base,daily:{state:'pending',nextActions:[{kind:'review-pending-run',path:'/observations?run=saved#run-status'},{kind:'open-draft',path:'/opportunities?draft=private'}]} as never})).toMatchObject({kind:'review_run',href:'/en/dashboard/owned/observations?run=saved#run-status'}))
 it('partial evidence never becomes empty or new collection',()=>expect(projectPrimaryNextStep({...base,daily:{state:'partial',nextActions:[{kind:'review-classification',path:'/observations?run=saved&runStatus=unclassified'}]} as never,availability:available})).toMatchObject({kind:'review_run',href:'/en/dashboard/owned/observations?run=saved&runStatus=unclassified'}))
 it.each(['review-source','open-draft'])('saved %s work precedes complete results',kind=>expect(projectPrimaryNextStep({...base,daily:{state:'complete',nextActions:[{kind,path:kind==='review-source'?'/sources?source=s&version=v':'/opportunities?draft=d'}]} as never})).toMatchObject({kind:'review_work',labelKey:'work'}))
 it('cannot create an external or cross-client work link',()=>expect(projectPrimaryNextStep({...base,daily:{state:'complete',nextActions:[{kind:'open-draft',path:'//foreign.example/p'}]} as never})).toMatchObject({kind:'review_results',href:'/en/dashboard/owned/observations'}))
})

describe('a plan that cannot edit questions is never sent to a locked page', () => {
  it('opens deferred starter questions on Basic after returning to the saved brand', () => {
    const step = projectPrimaryNextStep({ lang: 'zh-HK', clientId: 'saved', daily: null,
      setup: { active: 0, contextConfirmed: false, canEditPrompts: false, unfinishedOnboarding: true } })
    expect(step).toMatchObject({ kind: 'resume_questions', labelKey: 'configure', href: '/zh-HK/dashboard/saved/prompts' })
  })
  it('routes confirm_prompts to plans with a label that says why', () => {
    const step = projectPrimaryNextStep({ lang: 'en', clientId: 'c', setup: { active: 0, contextConfirmed: false, canEditPrompts: false }, daily: null })
    expect(step).toMatchObject({ kind: 'confirm_prompts', labelKey: 'configureNeedsPro', href: '/en/pricing' })
  })
  it('keeps the prompts page for plans that can edit, and when the plan is unknown', () => {
    expect(projectPrimaryNextStep({ lang: 'en', clientId: 'c', setup: { active: 0, contextConfirmed: false, canEditPrompts: true }, daily: null }).href).toBe('/en/dashboard/c/prompts')
    expect(projectPrimaryNextStep({ lang: 'en', clientId: 'c', setup: { active: 0, contextConfirmed: false }, daily: null }).href).toBe('/en/dashboard/c/prompts')
  })
})

describe('first-answer recovery guidance projection', () => {
  const previousRef: AnswerRef = { observationId: 'obs-prev', week: '2026-09-28', runId: null, recordedAt: '2026-09-28T10:00:00.000Z' }
  const currentRef: AnswerRef = { observationId: 'obs-cur', week: '2026-10-05', runId: 'run-cur', recordedAt: '2026-10-05T10:00:00.000Z' }
  const setup = (patch: Partial<MonitoringSetup> = {}): MonitoringSetup => ({ active: 2, contextConfirmed: true, canEditPrompts: true, ...patch })
  const availability = (patch: Partial<PulseAvailability> = {}): PulseAvailability => ({ canStart: true, reasons: [], action: 'start', ...patch })
  const emptyEvidence: AnswerEvidence = { first: null, latest: null, current: null }
  const facts = (patch: Partial<MonitoringFacts> = {}): MonitoringFacts => ({
    week: '2026-10-05', setup: setup(), availability: availability(), currentCanonicalId: null,
    run: null, evidence: emptyEvidence, ...patch,
  })
  const guidance = (input: MonitoringFacts | null, firstWeek = true): MonitoringGuidanceRead => input
    ? { status: 'ready', facts: input, firstWeek }
    : { status: 'unavailable', firstWeek }
  const dailyWork = {
    state: 'complete', coverage: null, lastCompleteAt: null, nextDueAt: null, partialReads: false,
    nextActions: [{ kind: 'review-source', path: '/sources?source=s1&version=v1' }],
  } as const
  const run = (patch: Partial<NonNullable<MonitoringFacts['run']>> = {}) => ({
    id: 'run-cur', week: '2026-10-05', purpose: 'canonical' as const,
    coverage: { expected: 2, succeeded: 1, failed: 0, pending: 1, blocked: 0, absent: 0, classified: 1, mentioned: 1, status: 'partial' as const, coverage: 0.5, mentionRate: 1 },
    ...patch,
  })
  const answered = facts({
    currentCanonicalId: currentRef.runId,
    run: run({ coverage: { ...run().coverage, pending: 0, succeeded: 2, classified: 2, status: 'completed', coverage: 1 } }),
    evidence: { first: currentRef, latest: currentRef, current: currentRef },
  })
  const base = (guidanceRead: MonitoringGuidanceRead, patch: Record<string, unknown> = {}) => projectPrimaryNextStep({
    lang: 'en', clientId: 'owned', setup: setup(), availability: availability(), daily: null, guidance: guidanceRead, ...patch,
  })

  it('prioritises first-week progress over work and keeps latest answer and work secondary in order', () => {
    const step = base(guidance(facts({
      currentCanonicalId: 'run-cur', run: run(),
      evidence: { first: previousRef, latest: previousRef, current: null },
    })), { daily: dailyWork })
    expect(step).toMatchObject({
      kind: 'review_run', labelKey: 'progress', href: '/en/dashboard/owned?step=monitor&run=run-cur#first-monitoring', suppressesSiteFix: true,
      secondary: [
        { href: '/en/dashboard/owned/observations?week=2026-09-28&observation=obs-prev', labelKey: 'savedAnswer' },
        { href: '/en/dashboard/owned/sources?source=s1&version=v1', labelKey: 'work' },
      ],
    })
  })

  it('keeps work primary for first-week answer and keeps the usable answer as a secondary link', () => {
    const step = base(guidance(answered), { daily: dailyWork })
    expect(step).toMatchObject({
      kind: 'review_work', labelKey: 'work', href: '/en/dashboard/owned/sources?source=s1&version=v1',
      secondary: [{ href: '/en/dashboard/owned/observations?run=run-cur&week=2026-10-05&observation=obs-cur', labelKey: 'savedAnswer' }],
    })
  })

  it('uses first-week answer as primary when no explicit work exists and does not duplicate it as secondary', () => {
    const step = base(guidance(answered))
    expect(step).toMatchObject({
      kind: 'review_results', labelKey: 'savedAnswer', suppressesSiteFix: true,
      href: '/en/dashboard/owned/observations?run=run-cur&week=2026-10-05&observation=obs-cur',
    })
    expect(step.secondary).toBeUndefined()
  })

  it('keeps first-week setup/resume ahead of explicit work and keeps work outranked only by run-action states', () => {
    const resume = base(guidance(facts({ setup: setup({ active: 0, contextConfirmed: false, unfinishedOnboarding: true }) })), { daily: dailyWork })
    expect(resume).toMatchObject({ kind: 'resume_questions', labelKey: 'configure', href: '/en/dashboard/owned/prompts' })
    const blocked = base(guidance(facts({ availability: availability({ canStart: false, reasons: ['paused'], action: 'wait' }) })), { daily: dailyWork })
    expect(blocked).toMatchObject({ kind: 'review_work', labelKey: 'work' })
  })

  it('returns to existing work order after the first week but still uses guidance when no work exists', () => {
    const established = guidance(facts({ currentCanonicalId: 'run-cur', run: run() }), false)
    expect(base(established, { daily: dailyWork })).toMatchObject({ kind: 'review_work', labelKey: 'work' })
    expect(base(guidance(answered, false)))
      .toMatchObject({ kind: 'review_results', labelKey: 'savedAnswer' })
  })

  it('keeps established scoped recovery before starting another week, with a previous answer reachable', () => {
    const href = '/observations?week=2026-09-28&run=last&runStatus=failed#run-status'
    const step = base(guidance(facts({ evidence: { first: previousRef, latest: previousRef, current: null } }), false), {
      daily: { ...dailyWork, state: 'failed', nextActions: [{ kind: 'review-failed-run', path: href }] },
    })
    expect(step).toMatchObject({ kind: 'review_run', labelKey: 'repair', href: `/en/dashboard/owned${href}`,
      secondary: [{ labelKey: 'savedAnswer', href: '/en/dashboard/owned/observations?week=2026-09-28&observation=obs-prev' }] })
  })

  it('keeps the old projection unchanged when guidance is absent and reports unknown for unavailable guidance', () => {
    const old = projectPrimaryNextStep({ lang: 'en', clientId: 'owned', setup: setup(), availability: availability(), daily: null })
    expect(old).toMatchObject({ kind: 'start_run', labelKey: 'start', href: '/en/dashboard/owned?step=monitor#first-monitoring' })
    expect(base({ status: 'unavailable', firstWeek: true })).toMatchObject({ kind: 'monitoring_status', labelKey: 'status', reasonKey: 'unknown' })
  })
})
