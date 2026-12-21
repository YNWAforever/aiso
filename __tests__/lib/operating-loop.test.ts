import { describe, expect, it } from 'vitest'
import {
  brandBase, filterObservationQuery, guidedActionsHref, guidedMonitorAnswersHref, guidedScanHref,
  guidedScanResultHref, guidedWorkHref, toGuidedHref, workViewForTaskStatus,
} from '@/lib/operating-loop/links'
import { guidedLegacyRedirect, guidedStepRedirect } from '@/lib/operating-loop/redirects'
import {
  buildWorkSummaries, buildWorkTimeline, evidenceForSnapshot, evidenceForVersion,
  groupWorkSummaries, readActionStatusFilter, taskEvidence, taskWorkSummary, workStateFromVersion,
  type SuggestionItem,
} from '@/lib/operating-loop/work'
import type { TaskRow } from '@/lib/tasks/status'
import type { VersionDetail, VersionSummary } from '@/lib/change-sets/types'

const clientId = '11111111-1111-4111-8111-111111111111'
const other = '22222222-2222-4222-8222-222222222222'
const workId = '33333333-3333-4333-8333-333333333333'
const versionId = '44444444-4444-4444-8444-444444444444'
const base = brandBase('en', clientId)

function task(overrides: Partial<TaskRow> = {}): TaskRow {
  return {
    id: workId, title: 'Publish an llms.txt file', checkKey: 'c2_llms_txt', status: 'draft',
    versionNumber: null, updatedAt: '2026-12-10T00:00:00.000Z', ...overrides,
  }
}

function suggestion(overrides: Partial<SuggestionItem> = {}): SuggestionItem {
  const evidence = {
    kind: 'pulse-metric', id: 'obs', promptId: null, question: 'Which books?', platform: 'gpt',
    scanWeek: '2026-12-07', recordedAt: '2026-12-08T00:00:00.000Z', result: 'success',
    hasAnswer: true, brandMentioned: false, provenance: 'retained-pulse-metric', limitations: [],
  } as const
  return {
    key: 'pulse:obs', ruleVersion: 'pulse-brand-absent.v1',
    source: { kind: 'pulse-metric', id: clientId }, fingerprint: 'a'.repeat(64),
    titleKey: 'review-question-coverage', actionKey: 'review-question-coverage', args: {},
    evidence: { ...evidence, limitations: [] }, limitations: [], savedDraftId: null,
    savedState: 'unsaved', saveAvailability: 'available',
    ...overrides,
  }
}

const translate = (key: string) => key

describe('guided operating links', () => {
  it('builds canonical destinations with allow-listed context', () => {
    expect(guidedWorkHref('en', clientId, workId)).toBe(`${base}/actions/${workId}`)
    expect(guidedWorkHref('en', clientId, workId, 'review')).toBe(`${base}/actions/${workId}?view=review`)
    expect(guidedScanHref('en', clientId)).toBe(`${base}/actions/scan`)
    expect(guidedScanResultHref('en', clientId, 'scan-a')).toBe(`${base}/actions/scans/scan-a`)
    expect(guidedActionsHref('en', clientId, { view: 'results', layer: 'outcomes' })).toBe(`${base}/actions?view=results&layer=outcomes`)
    expect(guidedMonitorAnswersHref('en', clientId, new URLSearchParams('week=2026-12-07&evil=1'))).toBe(`${base}/monitor/answers?week=2026-12-07`)
  })

  it.each([
    ['draft', 'draft'], ['in_review', 'review'], ['changes_requested', 'review'], ['approved', 'review'], ['delivered', 'delivery'],
  ] as const)('maps task status %s to the %s view', (status, view) => {
    expect(workViewForTaskStatus(status)).toBe(view)
  })

  it('rewrites legacy internal brand links and leaves other paths alone', () => {
    expect(toGuidedHref('en', clientId, `${base}?step=monitor&run=${versionId}`)).toBe(`${base}/monitor?run=${versionId}`)
    expect(toGuidedHref('en', clientId, `${base}?step=results&scanId=scan-a`)).toBe(`${base}/actions/scans/scan-a`)
    expect(toGuidedHref('en', clientId, `${base}?step=scan`)).toBe(`${base}/actions/scan`)
    expect(toGuidedHref('en', clientId, `${base}?step=roi`)).toBe(`${base}?view=roi`)
    expect(toGuidedHref('en', clientId, `${base}/opportunities?draft=${workId}`)).toBe(`${base}/actions/${workId}?view=draft`)
    expect(toGuidedHref('en', clientId, `${base}/opportunities`)).toBe(`${base}/actions?view=opportunities`)
    expect(toGuidedHref('en', clientId, `${base}/tasks`)).toBe(`${base}/actions`)
    expect(toGuidedHref('en', clientId, `${base}/work-items/${workId}/versions`)).toBe(`${base}/actions/${workId}?view=review`)
    expect(toGuidedHref('en', clientId, `${base}/observations?week=2026-12-07&result=success&evil=1`)).toBe(`${base}/monitor/answers?week=2026-12-07&result=success`)
    expect(toGuidedHref('en', clientId, `${base}/prompts`)).toBe(`${base}/monitor/questions`)
    expect(toGuidedHref('en', clientId, `${base}/visibility`)).toBe(`${base}/actions?view=results&layer=visibility`)
    expect(toGuidedHref('en', clientId, `${base}/outcomes`)).toBe(`${base}/actions?view=results&layer=outcomes`)
    expect(toGuidedHref('en', clientId, `/en/dashboard/${other}/opportunities`)).toBe(`/en/dashboard/${other}/opportunities`)
    expect(toGuidedHref('en', clientId, `${base}/reports?kind=monthly`)).toBe(`/en/dashboard/reports?brand=${clientId}&type=monthly`)
    expect(toGuidedHref('en', clientId, `${base}/month?m=2026-12`)).toBe(`/en/dashboard/reports/monthly/${clientId}?m=2026-12`)
    expect(toGuidedHref('en', clientId, `${base}/month/report?m=2026-12`)).toBe(`/en/dashboard/reports/monthly/${clientId}?m=2026-12&view=report`)
    expect(toGuidedHref('en', clientId, `${base}/studio?thread=${versionId}`)).toBe(`${base}/assistant?thread=${versionId}`)
    expect(toGuidedHref('en', clientId, `${base}/studio?thread=${versionId}&turn=${workId}`)).toBe(`${base}/assistant?thread=${versionId}&turn=${workId}`)
    expect(toGuidedHref('en', clientId, `${base}/studio/threads`)).toBe(`${base}/assistant?panel=history`)
    expect(toGuidedHref('en', clientId, `${base}/studio/connections`)).toBe(`${base}/assistant/connections`)
    expect(toGuidedHref('en', clientId, `${base}/studio/improvements?observation=${versionId}`))
      .toBe(`${base}/assistant/improvements?observation=${versionId}`)
    expect(toGuidedHref('en', clientId, `/en/report/${clientId}/combined`)).toBe(`/en/dashboard/reports/combined/${clientId}`)
  })

  it('drops invalid observation query values', () => {
    const filtered = filterObservationQuery(new URLSearchParams('week=2026-13-99&result=success&mention=bogus&platform=gpt&cursor=abc'))
    expect([...filtered.entries()]).toEqual([['platform', 'gpt'], ['result', 'success']])
  })
})

describe('guided legacy redirects', () => {
  it('normalises every step alias without loops', () => {
    expect(guidedStepRedirect('en', clientId, {})).toBeNull()
    expect(guidedStepRedirect('en', clientId, { step: 'home' })).toBe(base)
    expect(guidedStepRedirect('en', clientId, { step: 'overview' })).toBe(base)
    expect(guidedStepRedirect('en', clientId, { step: 'overview', scanId: versionId })).toBe(`${base}?scanId=${versionId}`)
    expect(guidedStepRedirect('en', clientId, { step: 'overview', scanId: 'scan-a' })).toBe(`${base}?scanId=scan-a`)
    expect(guidedStepRedirect('en', clientId, { step: 'home', scanId: 'scan-a' })).toBe(`${base}?scanId=scan-a`)
    expect(guidedStepRedirect('en', clientId, { step: 'overview', scanId: 'bad scan' })).toBe(base)
    expect(guidedStepRedirect('zh-HK', clientId, { step: 'overview', scanId: ['scan-a', 'scan-b'] })).toBe(`/zh-HK/dashboard/${clientId}`)
    expect(guidedStepRedirect('en', clientId, { step: 'roi' })).toBe(`${base}?view=roi`)
    expect(guidedStepRedirect('en', clientId, { step: 'monitor', run: versionId })).toBe(`${base}/monitor?run=${versionId}`)
    expect(guidedStepRedirect('en', clientId, { step: 'monitor', run: 'stale' })).toBe(`${base}/monitor`)
    expect(guidedStepRedirect('en', clientId, { step: 'scan', scanId: 'scan-a' })).toBe(`${base}/actions/scan?scanId=scan-a`)
    expect(guidedStepRedirect('en', clientId, { step: 'results', scanId: 'scan-a' })).toBe(`${base}/actions/scans/scan-a`)
    expect(guidedStepRedirect('en', clientId, { step: 'results' })).toBe(`${base}/actions?view=opportunities`)
    expect(guidedStepRedirect('en', clientId, { step: 'improve', scanId: versionId })).toBe(`${base}/actions?view=opportunities&scanId=${versionId}`)
    expect(guidedStepRedirect('en', clientId, { step: ['scan', 'monitor'] })).toBe(base)
    expect(guidedStepRedirect('en', clientId, { step: '__proto__' })).toBe(base)
  })

  it('preserves allow-listed context for legacy module routes', () => {
    expect(guidedLegacyRedirect('en', clientId, 'observations', [], { week: '2026-12-07', result: 'success', evil: '1' }))
      .toBe(`${base}/monitor/answers?week=2026-12-07&result=success`)
    expect(guidedLegacyRedirect('en', clientId, 'competitors')).toBe(`${base}/monitor/competitors`)
    expect(guidedLegacyRedirect('en', clientId, 'prompts', [], { starter: 'ready' })).toBe(`${base}/monitor/questions?starter=ready`)
    expect(guidedLegacyRedirect('en', clientId, 'prompts', [], { starter: 'bogus' })).toBe(`${base}/monitor/questions`)
    expect(guidedLegacyRedirect('en', clientId, 'citations', [], { kind: 'owned', page: '2', evil: '1' })).toBe(`${base}/monitor/citations?page=2&pageSize=25&kind=owned`)
    expect(guidedLegacyRedirect('en', clientId, 'opportunities', [], { draft: workId })).toBe(`${base}/actions/${workId}?view=draft`)
    expect(guidedLegacyRedirect('en', clientId, 'opportunities')).toBe(`${base}/actions?view=opportunities`)
    expect(guidedLegacyRedirect('en', clientId, 'tasks')).toBe(`${base}/actions`)
    expect(guidedLegacyRedirect('en', clientId, 'work-items', [workId, 'versions'], { version: versionId }))
      .toBe(`${base}/actions/${workId}?view=review&version=${versionId}`)
    expect(guidedLegacyRedirect('en', clientId, 'result', ['scan-a'])).toBe(`${base}/actions/scans/scan-a`)
    expect(guidedLegacyRedirect('en', clientId, 'visibility')).toBe(`${base}/actions?view=results&layer=visibility`)
    expect(guidedLegacyRedirect('en', clientId, 'outcomes')).toBe(`${base}/actions?view=results&layer=outcomes`)
    expect(guidedLegacyRedirect('en', clientId, 'unknown')).toBeNull()
  })
})

describe('work projection', () => {
  it('projects status without claiming delivery verification', () => {
    expect(taskEvidence(task({ status: 'draft' }))).toEqual({ state: 'not_measured' })
    expect(taskEvidence(task({ status: 'approved' }))).toEqual({ state: 'not_measured' })
    expect(taskEvidence(task({ status: 'delivered', verification: { state: 'unchecked', checkedAt: null } }))).toEqual({ state: 'not_measured' })
    expect(taskEvidence(task({ status: 'delivered', verification: { state: 'not_matched', checkedAt: null } }))).toEqual({ state: 'partial' })
    expect(taskEvidence(task({ status: 'delivered', verification: { state: 'unavailable', checkedAt: null } }))).toEqual({ state: 'unavailable' })
    expect(taskEvidence(task({ status: 'delivered', verification: { state: 'confirmed', checkedAt: '2026-12-12T00:00:00.000Z' } })))
      .toEqual({ state: 'measured', asOf: '2026-12-12T00:00:00.000Z' })
    expect(workStateFromVersion({ hasDraft: true, latestSubmitted: false })).toBe('drafting')
    expect(workStateFromVersion({ hasDraft: true, latestSubmitted: true, latestDecision: null })).toBe('awaiting_review')
    expect(workStateFromVersion({ hasDraft: true, latestSubmitted: true, latestDecision: 'approved' })).toBe('approved')
    expect(readActionStatusFilter('results')).toBe('results')
    expect(readActionStatusFilter('bogus')).toBe('attention')
  })

  it('deduplicates saved suggestions and orders suggested work first', () => {
    const saved = suggestion({ key: 'pulse:saved', savedDraftId: workId, savedState: 'saved' })
    const fresh = suggestion({ key: 'pulse:fresh' })
    const items = buildWorkSummaries([task()], [saved, fresh], {
      lang: 'en', clientId, translate,
      describe: row => ({ title: `title:${row.key}`, why: `why:${row.key}` }),
    })
    expect(items.map(item => item.id)).toEqual(['suggestion:pulse:fresh', workId])
    expect(items[0]!.status).toBe('suggested')
    expect(items[0]!.primaryAction.href).toBe('#save-pulse%3Afresh')
    expect(items[1]!.href).toBe(`${base}/actions/${workId}`)
    expect(items[1]!.primaryAction.href).toBe(`${base}/actions/${workId}?view=draft`)
    expect(groupWorkSummaries(items).map(group => group.key)).toEqual(['attention', 'progress'])
  })

  it('keeps a saved suggestion visible when the task list read is unavailable', () => {
    const saved = suggestion({ key: 'pulse:saved', savedDraftId: workId })
    const items = buildWorkSummaries([], [saved], {
      lang: 'en', clientId, translate, describe: () => ({ title: 'Saved', why: 'Draft exists' }),
    })
    expect(items).toHaveLength(1)
    expect(items[0]!.status).toBe('drafting')
    expect(items[0]!.href).toBe(`${base}/actions/${workId}`)
  })

  it('builds an honest timeline from stored version events', () => {
    const versions: VersionSummary[] = [{
      schemaVersion: 1 as const, id: versionId, versionNumber: 1, workItemId: workId, draftRevision: 2,
      contentHash: 'h', submittedBy: { profileId: 'p1', displayName: 'Owner', role: 'account_member' as const },
      submittedAt: '2026-12-10T00:00:00.000Z', capabilities: { canDecide: false },
      decision: { decision: 'approved' as const, reason: 'Looks right', decidedAt: '2026-12-11T00:00:00.000Z',
        decidedBy: { profileId: 'p2', displayName: 'Reviewer', role: 'account_approver' as const } },
    }]
    const events = buildWorkTimeline({
      draft: { createdAt: '2026-12-09T00:00:00.000Z', updatedAt: '2026-12-09T00:00:00.000Z' },
      versions, translate, lang: 'en', clientId,
    })
    expect(events.map(event => event.kind)).toEqual(['approved', 'submitted', 'draft_saved'])
    expect(events[0]!.detail).toBe('Looks right')
    expect(events[0]!.tone).toBe('success')
  })

  it('maps snapshot and version evidence without turning limitation into measured certainty', () => {
    const evidence = {
      kind: 'scan-check', scanId: 'scan-a', recordedAt: '2026-12-08T00:00:00.000Z', checkKey: 'c2_llms_txt',
      check: { assessment: 'fail' }, collection: 'complete', collectedAt: null,
      requested: {}, evaluated: {}, final: null, scannerVersion: '1', headlineMethod: 'm', pillarMethod: 'm',
      comparisonSignature: 's', comparison: {}, observations: [], limited: false, limitations: [], provenance: 'validated-scan-evidence',
    } as unknown as Extract<VersionDetail, { schemaVersion: 1 }>['evidenceSnapshot']['evidence']
    const snapshot = { evidence, limitations: [] } as unknown as Parameters<typeof evidenceForSnapshot>[0]
    expect(evidenceForSnapshot(snapshot)).toEqual({ state: 'measured', asOf: '2026-12-08T00:00:00.000Z' })
    const limited = { evidence, limitations: ['partial coverage'] } as unknown as Parameters<typeof evidenceForSnapshot>[0]
    expect(evidenceForSnapshot(limited).state).toBe('partial')
    const detail = { schemaVersion: 1, evidenceSnapshot: { evidence, limitations: [] } } as unknown as VersionDetail
    expect(evidenceForVersion(detail)).toEqual({ state: 'measured', asOf: '2026-12-08T00:00:00.000Z' })
  })

  it('uses canonical actions links in task summaries', () => {
    const summary = taskWorkSummary(task({ status: 'in_review', versionNumber: 1 }), { lang: 'en', clientId, translate })
    expect(summary.href).toBe(`${base}/actions/${workId}`)
    expect(summary.primaryAction.href).toBe(`${base}/actions/${workId}?view=review`)
    expect(summary.primaryAction.label).toBe('taskAction.in_review')
  })
})
