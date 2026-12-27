import { buildScanEvidence } from '@/lib/scan-evidence'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CommercialAccount } from '@/lib/tier'

const state = vi.hoisted(() => ({ calls: [] as { text: string; values: unknown[] }[], missing: false, failed: '', selectedMissing: false, dateRows: false, unscored: false, scanResults: {} as Record<string, unknown>, pulse: [] as Record<string, unknown>[], savedRows: [] as Record<string, unknown>[], agents: [{ platform: 'gemini', recommendation: 'Draft', created_at: '2026-09-01' }, { platform: 'gpt4o', recommendation: 'Paid draft', created_at: '2026-09-01' }] }))
vi.mock('server-only', () => ({}))
const monitoringMock=vi.hoisted(()=>vi.fn())
const guidanceMock=vi.hoisted(()=>vi.fn())
vi.mock('@/lib/pulse/runs/user-dispatch',()=>({readUserPulseOptions:monitoringMock}))
vi.mock('@/lib/pulse/runs/monitoring-guidance-read', async original => ({
  ...await original<typeof import('@/lib/pulse/runs/monitoring-guidance-read')>(),
  readMonitoringGuidanceFor: guidanceMock,
}))
vi.mock('@/lib/db', () => ({ db: () => async (strings: TemplateStringsArray, ...values: unknown[]) => {
  const text = strings.join('?')
  state.calls.push({ text, values })
  if (state.failed && text.includes(state.failed)) throw new Error('Database incident')
  if (text.includes('from clients') && !text.includes('join')) return state.missing || !values.includes('account-a') || !values.includes('client-a') ? [] : [{ id: 'client-a', brand_name: 'Acme', domain: 'example.com', industry: 'technology', status: 'active', created_at: '2026-09-01T00:00:00Z' }]
  if (text.includes('select w.id, w.title, w.check_key,')) return state.savedRows
  if (text.includes('select count(*)::int as n from evidence_work_items')) return [{ n: 0 }]
  if (text.includes('select r.id as run_id')) return []
  if (text.includes('left join prompt_bank p')) return [{ id:'prompt-a', language:'en', market:'HK', prompt_status:'ready' }]
  if (text.includes('agent_')) return state.agents
  if (text.includes('with recent_weeks')) {
    // Emulate the SQL window over 45 weeks: ascending-before-limit would lose the latest.
    const newestFirst = /order by [\w.]*scan_week desc/.test(text)
    return newestFirst ? state.pulse.slice(-40) : state.pulse.slice(0, 40)
  }
  if (text.includes('from pulse_metrics')) return []
  if (text.includes('select id, domain')) return [{ id: 'scan-a', domain: 'example.com', score: state.unscored ? null : state.dateRows ? '30' : 30, grade: state.unscored ? null : 'F', created_at: state.dateRows ? new Date('2026-09-01T00:00:00Z') : '2026-09-01', evidence: state.scanResults.evidence }]
  if (text.includes('from scans')) return state.selectedMissing ? [] : [{ id: 'scan-a', domain: 'example.com', score: state.unscored ? null : state.dateRows ? '30' : 30, grade: state.unscored ? null : 'F', created_at: state.dateRows ? new Date('2026-09-01T00:00:00Z') : '2026-09-01', results: state.scanResults, agent_status: 'complete' }]
  throw new Error('Unexpected query')
} }))

import { loadOwnedWorkspace, workspaceOverview } from '@/lib/workspace/load-owned-workspace'
import { buildWorkspaceHome } from '@/lib/view-models/workspace-home'
import type { OwnedWorkspace } from '@/lib/workspace/load-owned-workspace'
const paid: CommercialAccount = { plan: 'enterprise', status: 'active', stripe_subscription_id: 'sub' }
const load = (account: CommercialAccount = paid, scanId?: string) => loadOwnedWorkspace({ clientId: 'client-a', profile: { account_id: 'account-a', accounts: account }, scanId })
const pulseRow = (week: string, total: unknown = 2, successful: unknown = 2) => ({ scan_week: week, platform: null, total_queries: total, brand_mentions: 0, sov_score: 0, successful_queries: successful, observed_queries: 2, collected_queries: 2, observed_brand_mentions: 0, successful_platform_count: 1 })

beforeEach(() => { monitoringMock.mockReset().mockRejectedValue(new Error('Synthetic monitoring unknown')); guidanceMock.mockReset(); state.calls = []; state.missing = false; state.failed = ''; state.selectedMissing = false; state.dateRows = false; state.unscored = false; state.scanResults = {}; state.pulse = []; state.savedRows = [] })

describe('owned workspace loader', () => {
  it('normalizes Neon numeric strings and preserves unknown nullable agent values',async()=>{
    const original=state.agents
    state.agents=[{...original[0],...{impact_score:'4.50',current_value:'12.50',previous_value:null,delta:'1.25',mention_rate:'20.50',your_rate:'12.50'}}]
    try{
      const workspace=(await load())!
      expect(workspace.recommendations.data[0].impact_score).toBe(4.5)
      expect(workspace.progress.data[0]).toMatchObject({current_value:12.5,previous_value:null,delta:1.25})
      expect(workspace.competitors.data[0]).toMatchObject({mention_rate:20.5,your_rate:12.5})
      Object.assign(state.agents[0],{previous_value:' ',delta:'not-a-number'})
      expect((await load())!.progress.data[0]).toMatchObject({previous_value:null,delta:null})
    }finally{state.agents=original}
  })
  it('partial_run_guides_to_failed_items instead of claiming 100 percent coverage',async()=>{
    const workspace={...(await load())!,maintenance:{status:'ok',data:{eligible:true,ledgerEnabled:true,runRead:'ok',sourceRead:'ok',draftRead:'ok',latestRun:{id:'11111111-1111-4111-8111-111111111111',week:'2026-09-28',expected:15,succeeded:13,failed:2,pending:0,blocked:0,classified:13,mentioned:4},lastCompleteAt:null,awaitingSource:null,latestDraftId:null}}}
    const home=buildWorkspaceHome(workspace as unknown as OwnedWorkspace) as ReturnType<typeof buildWorkspaceHome>&{dailyWork?:{state:string;coverage:{expected:number;succeeded:number};nextActions:{path:string}[]}}
    expect(home.dailyWork).toMatchObject({state:'partial',coverage:{expected:15,succeeded:13}})
    expect(home.dailyWork?.nextActions[0].path).toContain('runStatus=failed')
  })
  it('unapproved_source_links_to_exact_version and free_empty_is_not_scheduler_failure',async()=>{
    const workspace={...(await load({plan:'free'}))!,maintenance:{status:'ok',data:{eligible:false,ledgerEnabled:false,runRead:'ok',sourceRead:'ok',draftRead:'ok',latestRun:null,lastCompleteAt:null,awaitingSource:{id:'22222222-2222-4222-8222-222222222222',versionId:'33333333-3333-4333-8333-333333333333'},latestDraftId:null}}}
    const home=buildWorkspaceHome(workspace as unknown as OwnedWorkspace) as ReturnType<typeof buildWorkspaceHome>&{dailyWork?:{state:string;nextActions:{path:string}[]}}
    expect(home.dailyWork?.state).toBe('not_configured')
    expect(home.dailyWork?.nextActions[0].path).toContain('version=33333333-3333-4333-8333-333333333333')
  })
  it('binds ownership first and denies an actual mismatching account before other reads', async () => {
    expect(await loadOwnedWorkspace({ clientId: 'client-a', profile: { account_id: 'other-account', accounts: paid } })).toBeNull()
    expect(state.calls).toHaveLength(1)
    expect(state.calls[0].values).toEqual(['client-a', 'other-account'])
  })
  it('does not load or serialize saved work by default or for the legacy checklist count', async () => {
    for (const withTaskCount of [false, true]) {
      state.calls = []
      const workspace = (await loadOwnedWorkspace({ clientId: 'client-a', profile: { account_id: 'account-a', accounts: paid }, withTaskCount }))!
      expect(workspace).not.toHaveProperty('savedWork')
      expect(buildWorkspaceHome(workspace)).not.toHaveProperty('savedWork')
      expect(state.calls.filter(call => call.text.includes('select w.id, w.title, w.check_key,'))).toHaveLength(0)
      const counts = state.calls.filter(call => call.text.includes('select count(*)::int as n from evidence_work_items'))
      expect(counts).toHaveLength(withTaskCount ? 1 : 0)
      if (withTaskCount) expect(counts[0].text).toContain("source_kind <> 'agent-recommendation'")
    }
  })
  it('loads the existing bounded task statement once after ownership and keeps public overview unchanged', async () => {
    const originalKeys = Object.keys(workspaceOverview((await load())!)).sort()
    state.calls = []
    state.savedRows = [{ id: 'work-a', title: 'Saved repair', check_key: 'c3_bot_access', version_id: 'version-a', version_number: 2, decision: 'approved', delivered: true, updated_at: '2026-11-14T00:00:00Z' }]
    const workspace = (await loadOwnedWorkspace({ clientId: 'client-a', profile: { account_id: 'account-a', accounts: paid }, withSavedWork: true }))!
    const savedQueries = state.calls.filter(call => call.text.includes('select w.id, w.title, w.check_key,'))
    expect(savedQueries).toHaveLength(1)
    expect(state.calls[0].text).toContain('from clients')
    expect(savedQueries[0].values).toEqual(['account-a', 'client-a', 200])
    expect(savedQueries[0].text).not.toMatch(/\b(insert|update|delete)\b/i)
    expect(workspace.savedWork).toEqual({ status: 'ok', data: [{ id: 'work-a', title: 'Saved repair', checkKey: 'c3_bot_access', status: 'delivered', versionNumber: 2, updatedAt: '2026-11-14T00:00:00Z' }] })
    expect(buildWorkspaceHome(workspace).savedWork).toBe(workspace.savedWork)
    expect(Object.keys(workspaceOverview(workspace)).sort()).toEqual(originalKeys)
    expect(workspaceOverview(workspace)).not.toHaveProperty('savedWork')
  })
  it('never starts saved-work reads on a foreign brand or an ownership lookup failure', async () => {
    expect(await loadOwnedWorkspace({ clientId: 'client-a', profile: { account_id: 'other-account', accounts: paid }, withSavedWork: true })).toBeNull()
    expect(state.calls).toHaveLength(1)
    state.calls = []
    state.failed = 'from clients'
    await expect(loadOwnedWorkspace({ clientId: 'client-a', profile: { account_id: 'account-a', accounts: paid }, withSavedWork: true })).rejects.toThrow('Database incident')
    expect(state.calls).toHaveLength(1)
  })
  it('keeps an actual empty saved list distinct from an isolated failed read', async () => {
    const input = { clientId: 'client-a', profile: { account_id: 'account-a', accounts: paid }, withSavedWork: true }
    const empty = (await loadOwnedWorkspace(input))!
    expect(empty.savedWork).toEqual({ status: 'ok', data: [] })
    state.failed = 'select w.id, w.title, w.check_key,'
    const failed = (await loadOwnedWorkspace(input))!
    expect(failed.savedWork).toEqual({ status: 'error', data: [] })
    expect(buildWorkspaceHome(failed).savedWork?.status).toBe('error')
    expect(failed.scan.status).toBe('ok')
    expect(() => workspaceOverview(failed)).not.toThrow()
  })
  it('binds every dependent read to both tenant and client and never writes', async () => {
    await load()
    const manifests = state.calls.filter(call => call.text.includes('select r.id as run_id'))
    expect(manifests).toHaveLength(1)
    expect(manifests[0].values).toEqual(['account-a', ['client-a']])
    for (const call of state.calls) {
      if (call !== manifests[0]) expect(call.values).toContain('client-a')
      expect(call.values).toContain('account-a')
      expect(call.text).toContain('account_id')
      expect(call.text).not.toMatch(/\b(insert|update|delete)\b/i)
    }
  })
  it('keeps an explicit missing scan empty and does not query agents or fall back', async () => {
    state.selectedMissing = true
    const home = buildWorkspaceHome((await load(paid, 'foreign-scan'))!)
    expect(home.siteHealth.state).toBe('empty')
    expect(state.calls.some(call => call.values.includes('foreign-scan') && call.values.includes('client-a') && call.values.includes('account-a'))).toBe(true)
    expect(state.calls.some(call => call.text.includes('agent_recommendations'))).toBe(false)
  })
  it('keeps a malformed explicit scan ID scoped and empty rather than falling back', async () => {
    state.selectedMissing = true
    const home = buildWorkspaceHome((await load(paid, 'not a scan'))!)
    expect(home.siteHealth.state).toBe('empty')
    expect(state.calls.some(call => call.values.includes('not a scan') && call.values.includes('client-a') && call.values.includes('account-a'))).toBe(true)
    expect(state.calls.some(call => call.text.includes('agent_recommendations'))).toBe(false)
  })
  it('throws for ownership lookup outage, but keeps optional failures distinct', async () => {
    state.failed = 'from clients'
    await expect(load()).rejects.toThrow()
    state.failed = 'with recent_weeks'
    const workspace = (await load())!
    expect(buildWorkspaceHome(workspace).visibility.state).toBe('error')
    expect(buildWorkspaceHome(workspace).siteHealth.state).toBe('ready')
    expect(() => workspaceOverview(workspace)).toThrow()
  })
  it('returns a true latest week after more than 40 historical weeks', async () => {
    state.pulse = Array.from({ length: 45 }, (_, i) => pulseRow(new Date(Date.UTC(2025, 0, 6 + i * 7)).toISOString().slice(0, 10)))
    const home = buildWorkspaceHome((await load())!)
    expect(home.visibility.data?.scanWeek).toBe(state.pulse[44].scan_week)
    expect(home.visibility.data?.sovScore).toBe(0)
    expect(home.visibility.freshness).toBe('unknown')
  })
  it.each([[0, 0], [2, null], [2, 0]])('withholds KPI for unproven denominator %s/%s', async (total, successful) => {
    state.pulse = [pulseRow('2026-09-01', total, successful)]
    const v=buildWorkspaceHome((await load())!).visibility;expect(v.state).toBe('partial');expect(v.data).toBeNull()
  })
  it('requires whitespace-aware raw answers in collection predicates', async () => {
    await load()
    const query = state.calls.find(call => call.text.includes('with recent_weeks'))!.text
    expect(query).toContain("raw_answer ~ '[^[:space:]]'")
  })
  it('rejects a stale aggregate numerator after a same-count retry', async () => {
    state.pulse = [{ ...pulseRow('2026-09-01'), observed_brand_mentions: 1 }]
    const v=buildWorkspaceHome((await load())!).visibility;expect(v.state).toBe('partial');expect(v.data).toBeNull()
  })
  it('does not use an older aggregate when newest week has only platform rows', async () => {
    state.pulse = [pulseRow('2026-08-24'), { ...pulseRow('2026-08-31'), platform: 'gemini-flash' }]
    expect(buildWorkspaceHome((await load())!).visibility.state).toBe('empty')
  })
  it.each([
    [{ plan: 'free' }, false, false, false],
    [{ plan: 'basic', status: 'active', stripe_subscription_id: 'sub' }, true, false, false],
    [{ plan: 'pro', status: 'active', stripe_subscription_id: 'sub' }, true, true, false],
    [paid, true, true, true],
    [{ ...paid, status: 'cancelled' }, false, false, false],
    [{ ...paid, status: 'past_due' }, false, false, false],
    [{ plan: 'pro', trial_ends_at: '2999-01-01' }, true, true, false],
    [{ plan: 'pro', trial_ends_at: '2000-01-01' }, false, false, false],
    [{ ...paid, status: 'cancelled', override_plan: 'basic' }, true, false, false],
    [{ ...paid, status: 'cancelled', override_plan: 'basic', override_expires_at: '2000-01-01' }, false, false, false],
    [{ plan: 'pro', status: 'trialing', stripe_subscription_id: 'sub' }, true, true, false],
    [{ plan: 'unknown', status: 'active', stripe_subscription_id: 'sub' }, false, false, false],
  ] as const)('projects real entitlement %j before reading paid arrays', async (account, recs, progress, competitors) => {
    const workspace = (await load(account))!
    const dto = workspaceOverview(workspace)
    for (const [table, permitted] of [['agent_recommendations', recs], ['agent_progress', progress], ['agent_competitors', competitors]] as const) expect(state.calls.some(call => call.text.includes(table))).toBe(permitted)
    if (!recs) { expect(dto.recommendations).toEqual([]); expect(buildWorkspaceHome(workspace).recommendations.state).toBe('locked') }
    if (!progress) expect(dto.progress).toEqual([])
    if (!competitors) expect(dto.competitors).toEqual([])
    if (recs && (account.plan === 'basic' || 'override_plan' in account)) expect(dto.recommendations.map(row => row.platform)).toEqual(['gemini'])
  })
  it('loads a retained access denial in the brand overview and history', async () => {
    state.unscored = true
    state.scanResults = { evidence: buildScanEvidence({ requestedUrl: 'https://example.com', evaluatedUrl: 'https://example.com', industry: null, region: null, sitemapSource: 'unknown', checks: {}, observations: [{ check: 'page', collection: 'failed', httpStatus: 403, target: { origin: 'https://example.com' } }] }) }
    const workspace = (await load())!
    expect(workspaceOverview(workspace).latestScan).toMatchObject({ id: 'scan-a', score: null, grade: null })
    const home = buildWorkspaceHome(workspace)
    expect(home.siteHealth.data).toMatchObject({ displayState: 'failed', score: null })
    expect(home.history.data?.[0]).toMatchObject({ displayState: 'failed', score: null })
  })
  it('normalizes driver Date timestamps and numeric scores without changing stored diagnostics', async () => {
    state.dateRows = true
    state.scanResults = {evidence:buildScanEvidence({requestedUrl:'https://example.com',evaluatedUrl:'https://example.com',industry:null,region:null,sitemapSource:'unknown',checks:{},observations:[{check:'page',collection:'complete',httpStatus:200,target:{origin:'https://example.com'}}]})}
    const home = buildWorkspaceHome((await load())!)
    expect(home.siteHealth.observedAt).toBe('2026-09-01T00:00:00.000Z')
    expect(home.siteHealth.data?.score).toBe(30)
    expect(home.history.data?.[0].created_at).toBe('2026-09-01T00:00:00.000Z')
    expect(home.history.data?.[0].score).toBe(30)
  })
  it('preserves permitted progress and competitor platform vocabularies', async () => {
    const original = state.agents
    state.agents = [{ platform: 'openai', recommendation: 'Draft', created_at: '2026-09-01' }]
    try {
      const dto = workspaceOverview((await load())!)
      expect(dto.progress).toHaveLength(1)
      expect(dto.competitors).toHaveLength(1)
      expect(dto.recommendations).toHaveLength(0)
    } finally { state.agents = original }
  })
  it('preserves the exact valid stored historical diagnostic snapshot', async () => {
    const pillar = { score: 42, earned: 21, maximum: 50, coverage: 1, checks: 11, covered: 11, passing: 5, warnings: 2, failing: 4 }
    const stored = { methodologyVersion: '2026-08-26.v1', seo: pillar, aeo: pillar, geo: pillar }
    state.scanResults = { pillarScores: stored }
    expect(buildWorkspaceHome((await load())!).siteHealth.data?.pillarScores).toBe(stored)
  })
  it('emits no synthetic diagnostic snapshot and marks recommendations generated', async () => {
    const home = buildWorkspaceHome((await load())!)
    expect(home.siteHealth.data?.pillarScores).toBeNull()
    expect(home.recommendations.generated).toBe(true)
    expect(home.siteHealth.observedAt).toBe('2026-09-01')
  })
})

it('UC05 applies failed collection to brand site health without mutating raw storage', async () => {
 state.scanResults={evidence:buildScanEvidence({requestedUrl:'https://example.com',evaluatedUrl:'https://example.com',industry:null,region:null,sitemapSource:'unknown',checks:{},observations:[{check:'page',collection:'failed',httpStatus:503,target:{origin:'https://example.com'}}]})}
 const workspace=(await load())!; const home=buildWorkspaceHome(workspace)
 expect(workspace.scan.data?.score).toBe(30)
 expect(home.siteHealth.data?.score).toBeNull()
 expect(home.siteHealth.data?.grade).toBeNull()
})

it('shows complete raw samples without a rollup and partial negative samples with their actual denominator',async()=>{
 state.pulse=[pulseRow('2026-09-01',null,2)];expect(buildWorkspaceHome((await load())!).visibility.data?.totalQueries).toBe(2);
 state.pulse=[pulseRow('2026-09-01',2,1)];const v=buildWorkspaceHome((await load())!).visibility;expect(v.state).toBe('partial');expect(v.data?.sovScore).toBe(0);expect(v.data?.totalQueries).toBe(1);
});

it('T33 owned monitoring read projects availability and never probes a foreign client',async()=>{
 const availability={canStart:false,reasons:['paused'],action:'wait'}
 monitoringMock.mockResolvedValue({availability})
 const owned=await load();expect(owned?.monitoring).toEqual({status:'ok',data:availability})
 expect(monitoringMock).toHaveBeenCalledWith({accountId:'account-a',clientId:'client-a'})
 expect(buildWorkspaceHome(owned!).nextStep).toMatchObject({kind:'monitoring_status',reasonKey:'paused'})
 monitoringMock.mockClear();state.missing=true;expect(await load()).toBeNull();expect(monitoringMock).not.toHaveBeenCalled()
})
it('T33 failed monitoring read stays unknown while prompt setup is available',async()=>{
 const owned=await load();expect(owned?.monitoring).toEqual({status:'error',data:null})
 expect(owned?.setup?.status).toBe('ok');expect(buildWorkspaceHome(owned!).nextStep).toMatchObject({kind:'monitoring_status',reasonKey:'unknown'})
})

describe('first-answer activation loader projection', () => {
  const availability = { canStart: true, reasons: [], action: 'start' as const }
  const options = {
    prompts: 2, variants: 1, expected: 2, contextConfirmed: true, remaining: 10, cap: 10,
    week: '2026-10-05', enabled: true, currentCanonicalId: null, latest: null, legacyObservationIds: [],
    legacyCurrentWeek: false, legacyDispatchPending: false, availability,
    search: { requested: 'off', execution: 'unknown', nativeVariants: 0 }, costEstimateUsd: null,
    nextDueAt: null, scheduleState: 'unknown',
  }
  const ref = { observationId: 'obs-1', week: '2026-09-28', runId: null, recordedAt: '2026-09-28T10:00:00.000Z' }
  const readyGuidance = {
    status: 'ready' as const, firstWeek: true,
    facts: {
      week: '2026-10-05', setup: { active: 2, contextConfirmed: true, canEditPrompts: true, unfinishedOnboarding: false },
      availability, currentCanonicalId: null, run: null,
      evidence: { first: ref, latest: ref, current: null },
    },
  }
  const activationInput = { clientId: 'client-a', profile: { account_id: 'account-a', accounts: paid }, withActivation: true }

  it('reuses one monitoring options read and projects guidance only when opted in', async () => {
    monitoringMock.mockResolvedValue(options)
    guidanceMock.mockResolvedValue(readyGuidance)
    const owned = (await loadOwnedWorkspace(activationInput))!
    expect(monitoringMock).toHaveBeenCalledTimes(1)
    expect(guidanceMock).toHaveBeenCalledExactlyOnceWith(
      { accountId: 'account-a', clientId: 'client-a' },
      options,
      { setup: { active: 1, contextConfirmed: true, canEditPrompts: true, unfinishedOnboarding: false }, brandCreatedAt: '2026-09-01T00:00:00Z', hasOnboardingProgress: true },
    )
    expect(owned.activationGuidance).toBe(readyGuidance)
    const home = buildWorkspaceHome(owned)
    expect(home.activationGuidance).toBe(readyGuidance)
    expect(home.nextStep).toMatchObject({
      kind: 'start_run', labelKey: 'start', href: '/__locale__/dashboard/client-a?step=monitor#first-monitoring', suppressesSiteFix: true,
      secondary: [{ href: '/__locale__/dashboard/client-a/observations?week=2026-09-28&observation=obs-1', labelKey: 'savedAnswer' }],
    })
  })

  it('performs no guidance read or field when activation is not requested', async () => {
    monitoringMock.mockResolvedValue(options)
    const owned = (await loadOwnedWorkspace({ clientId: 'client-a', profile: { account_id: 'account-a', accounts: paid } }))!
    expect(guidanceMock).not.toHaveBeenCalled()
    expect(owned).not.toHaveProperty('activationGuidance')
    expect(owned.client).not.toHaveProperty('created_at')
    expect(buildWorkspaceHome(owned)).not.toHaveProperty('activationGuidance')
    expect(buildWorkspaceHome(owned).nextStep).toMatchObject({ kind: 'start_run' })
  })

  it('returns unavailable activation guidance when monitoring or setup was not readable', async () => {
    monitoringMock.mockResolvedValue(options)
    state.failed = 'left join prompt_bank'
    const owned = (await loadOwnedWorkspace(activationInput))!
    expect(guidanceMock).not.toHaveBeenCalled()
    expect(owned.activationGuidance).toMatchObject({ status: 'unavailable' })
    expect(buildWorkspaceHome(owned).nextStep).toMatchObject({ kind: 'monitoring_status', reasonKey: 'unknown' })
  })
})
