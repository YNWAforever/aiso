import { describe, expect, it } from 'vitest'
import {
  brandBase, filterObservationQuery, guidedActionsHref, guidedMonitorAnswersHref, guidedScanHref,
  guidedScanResultHref, guidedWorkHref, toGuidedHref, workViewForTaskStatus,
} from '@/lib/operating-loop/links'
import { guidedLegacyRedirect, guidedStepRedirect } from '@/lib/operating-loop/redirects'
import {
  buildWorkSummaries, buildWorkTimeline, evidenceForSnapshot, evidenceForVersion, hasObservedOutcome, hasRecordedDelivery,
  groupWorkSummaries, readActionStatusFilter, taskEvidence, taskWorkSummary, workStateFromVersion,
  type SuggestionItem,
} from '@/lib/operating-loop/work'
import type { TaskRow } from '@/lib/tasks/status'
import type { VersionDetail, VersionSummary } from '@/lib/change-sets/types'
import type { DeliveryEvent, DeliveryPage } from '@/lib/delivery/types'
import type { DeliveryVerificationView } from '@/lib/delivery/verification'
import type { OutcomeWindow } from '@/lib/outcomes/types'
import type { SelectedOutcomeResponse } from '@/lib/outcomes/client-context'
import type { WorkTimelineSnapshot } from '@/lib/operating-loop/contracts'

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

  const timelineVersion: VersionSummary = {
    schemaVersion: 1 as const, id: versionId, versionNumber: 1, workItemId: workId, draftRevision: 2,
    contentHash: 'h', submittedBy: { profileId: 'p1', displayName: 'Owner', role: 'account_member' as const },
    submittedAt: '2026-12-10T00:00:00.000Z', capabilities: { canDecide: false },
    decision: { decision: 'approved' as const, reason: 'Looks right', decidedAt: '2026-12-11T00:00:00.000Z',
      decidedBy: { profileId: 'p2', displayName: 'Reviewer', role: 'account_approver' as const } },
  }
  const timelineBase = { versions: [timelineVersion], lang: 'en', clientId }
  const actor = { profileId: 'p1', displayName: 'Owner', role: 'account_member' as const }
  const deliveryEvent = (kind: 'attest' | 'withdraw', id: string, at: string, extra: Record<string, unknown> = {}): DeliveryEvent => kind === 'attest'
    ? { schemaVersion: 1, eventId: id, versionId, contentHash: 'h', actor, recordedAt: at, kind, destination: 'Website CMS',
        deliveredAt: at, note: 'Published', provenance: 'self_reported', ...extra } as DeliveryEvent
    : { schemaVersion: 1, eventId: id, versionId, contentHash: 'h', actor, recordedAt: at, kind, targetAttestationId: 'event-1',
        reason: 'Wrong page', ...extra } as DeliveryEvent
  const deliveryPage = (events: DeliveryEvent[]): DeliveryPage => ({
    events, activeAttestationId: null, nextCursor: null,
    capabilities: { canExport: true, canAttest: false, canWithdraw: false, attestReason: 'active_attestation', withdrawReason: 'no_active_attestation' },
  })
  const deliverySnapshot = (value: DeliveryPage | null, status: WorkTimelineSnapshot<DeliveryPage>['status'] = 'ready'): WorkTimelineSnapshot<DeliveryPage> => ({
    versionId, contentHash: 'h', status, value,
  })
  const verificationView = (state: 'confirmed' | 'not_matched' | 'unavailable' | 'unchecked' | null = null, checkedAt = '2026-12-14T00:00:00.000Z'): DeliveryVerificationView => ({
    versionId, contentHash: 'h', block: null, canCheck: false, nextCheckAt: null,
    delivery: { state: 'self_reported', at: '2026-12-12T00:00:00.000Z' },
    check: state === null || state === 'unchecked' ? null : { outcome: 'found', checkedAt, state, structuredData: null },
  })
  const verificationSnapshot = (value: DeliveryVerificationView | null, status: WorkTimelineSnapshot<DeliveryVerificationView>['status'] = 'ready'): WorkTimelineSnapshot<DeliveryVerificationView> => ({
    versionId, contentHash: 'h', status, value,
  })
  const outcomeWindow = (timeState: OutcomeWindow['timeState'], overrides: Partial<OutcomeWindow> = {}): OutcomeWindow => ({
    day: 7, startsAt: '2026-12-12T00:00:00.000Z', endsAt: '2026-12-19T00:00:00.000Z', timeState,
    evidenceState: timeState === 'observation-available' ? 'available' : 'unavailable',
    provisional: false, selected: timeState === 'observation-available' ? {
      source: { kind: 'scan-check', id: 'observation-1', checkKey: 'c1_robots' },
      recordedAt: '2026-12-15T00:00:00.000Z', collectedAt: '2026-12-15T00:00:00.000Z', verdict: 'pass', reasons: [],
    } : null, reasons: [], comparison: { status: 'comparable', outcome: 'improved', baselineVerdict: 'fail', observedVerdict: 'pass' },
    ...overrides,
  })
  const outcomeResponse = (windows: OutcomeWindow[]): SelectedOutcomeResponse => ({
    schemaVersion: 1, policyVersion: 'stored-outcomes.v1', clientId, itemId: workId, versionId, contentHash: 'h',
    evaluatedAt: '2026-12-16T00:00:00.000Z', anchorState: 'active',
    anchor: { id: 'event-1', deliveredAt: '2026-12-12T00:00:00.000Z', recordedAt: '2026-12-12T00:00:00.000Z' },
    baseline: null, windows, diagnostics: [], truncated: false, reasons: [],
  })
  const outcomeSnapshot = (value: SelectedOutcomeResponse | null, status: WorkTimelineSnapshot<SelectedOutcomeResponse>['status'] = 'ready'): WorkTimelineSnapshot<SelectedOutcomeResponse> => ({
    versionId, contentHash: 'h', status, value,
  })

  it('projects self-reported, verified-live and withdrawn delivery records only from a ready matching snapshot', () => {
    const events = buildWorkTimeline({
      ...timelineBase,
      delivery: deliverySnapshot(deliveryPage([
        deliveryEvent('attest', 'event-1', '2026-12-12T00:00:00.000Z'),
        deliveryEvent('attest', 'event-2', '2026-12-13T00:00:00.000Z', { provenance: 'verified_live' }),
        deliveryEvent('withdraw', 'event-3', '2026-12-14T00:00:00.000Z'),
      ])),
      translate,
    })
    const delivered = events.filter(event => event.kind === 'delivered')
    expect(delivered).toHaveLength(3)
    expect(delivered.map(event => event.title)).toEqual(['timeline.deliveryWithdrawn', 'timeline.deliveryVerifiedLive', 'timeline.deliverySelfReported'])
    expect(delivered[2]).toMatchObject({ detail: 'Website CMS', tone: 'neutral', stage: 'deliver', actor: { displayName: 'Owner' } })
    expect(delivered[1]).toMatchObject({ tone: 'success' })
    expect(delivered[0]).toMatchObject({ detail: 'Wrong page', tone: 'attention' })
    expect(delivered[0]!.href).toBe(`${base}/actions/${workId}?view=delivery`)
    expect(buildWorkTimeline({ ...timelineBase, delivery: deliverySnapshot(null, 'loading'), translate }).filter(event => event.kind === 'delivered')).toHaveLength(0)
    expect(buildWorkTimeline({ ...timelineBase, delivery: { ...deliverySnapshot(deliveryPage([])), contentHash: 'other' }, translate }).filter(event => event.kind === 'delivered')).toHaveLength(0)
  })

  it.each([
    ['confirmed', 'timeline.verificationConfirmed', 'success'],
    ['not_matched', 'timeline.verificationNotMatched', 'attention'],
    ['unavailable', 'timeline.verificationUnavailable', 'attention'],
  ] as const)('projects verification state %s only from a recorded check', (state, title, tone) => {
    const [event] = buildWorkTimeline({ ...timelineBase, verification: verificationSnapshot(verificationView(state)), translate })
    expect(event).toMatchObject({ kind: 'verification', stage: 'measure', title, tone, at: '2026-12-14T00:00:00.000Z' })
    expect(event!.href).toBe(`${base}/actions/${workId}?view=delivery`)
    expect(buildWorkTimeline({ ...timelineBase, verification: verificationSnapshot(verificationView('unchecked')), translate }).filter(event => event.kind === 'verification')).toHaveLength(0)
    expect(buildWorkTimeline({ ...timelineBase, verification: verificationSnapshot(null, 'unavailable'), translate }).filter(event => event.kind === 'verification')).toHaveLength(0)
    expect(buildWorkTimeline({ ...timelineBase, verification: { ...verificationSnapshot(verificationView('confirmed')), contentHash: 'other' }, translate }).filter(event => event.kind === 'verification')).toHaveLength(0)
  })

  it('records an outcome only for an observed window and keeps limited comparisons distinct from measured ones', () => {
    const projected = (window: OutcomeWindow) => buildWorkTimeline({
      ...timelineBase, delivery: deliverySnapshot({ ...deliveryPage([deliveryEvent('attest', 'event-1', '2026-12-12T00:00:00.000Z')]), activeAttestationId: 'event-1' }),
      outcomes: outcomeSnapshot(outcomeResponse([window])), translate,
    }).find(event => event.kind === 'outcome_recorded')
    expect(projected(outcomeWindow('not-due', { evidenceState: 'unavailable' }))).toBeUndefined()
    expect(projected(outcomeWindow('awaiting-evidence', { evidenceState: 'unavailable' }))).toBeUndefined()
    expect(projected(outcomeWindow('missing-evidence', { evidenceState: 'unavailable' }))).toBeUndefined()
    expect(projected(outcomeWindow('observation-available'))).toMatchObject({ kind: 'outcome_recorded', stage: 'measure', title: 'timeline.outcomeMeasured', tone: 'success', at: '2026-12-15T00:00:00.000Z' })
    expect(projected(outcomeWindow('observation-available', { comparison: { status: 'not_comparable', outcome: 'cannot_determine', baselineVerdict: null, observedVerdict: null } }))).toMatchObject({ title: 'timeline.outcomeObservedLimited', tone: 'attention' })
    expect(projected(outcomeWindow('observation-available', { comparison: { status: 'partially_comparable', outcome: 'improved', baselineVerdict: 'fail', observedVerdict: 'pass' } }))).toMatchObject({ title: 'timeline.outcomeObservedLimited', tone: 'attention' })
    expect(projected(outcomeWindow('observation-available', { provisional: true }))).toMatchObject({ title: 'timeline.outcomeObservedLimited', tone: 'attention' })
    expect(buildWorkTimeline({ ...timelineBase, outcomes: outcomeSnapshot(null, 'loading'), translate }).filter(event => event.kind === 'outcome_recorded')).toHaveLength(0)
    expect(buildWorkTimeline({ ...timelineBase, outcomes: { ...outcomeSnapshot(outcomeResponse([outcomeWindow('observation-available')])), versionId: other }, translate }).filter(event => event.kind === 'outcome_recorded')).toHaveLength(0)
    expect(buildWorkTimeline({
      ...timelineBase,
      outcomes: outcomeSnapshot({ ...outcomeResponse([outcomeWindow('observation-available')]), anchorState: 'withdrawn', anchor: null }),
      translate,
    }).filter(event => event.kind === 'outcome_recorded')).toHaveLength(0)
  })

  it('does not call a multi-source day measured when one frozen source is still limited', () => {
    const measured = outcomeWindow('observation-available')
    const limited = outcomeWindow('observation-available', { comparison: { status: 'partially_comparable', outcome: 'improved', baselineVerdict: 'fail', observedVerdict: 'pass' } })
    const response: SelectedOutcomeResponse = {
      schemaVersion: 2, policyVersion: 'stored-outcomes.v2', clientId, itemId: workId, versionId, contentHash: 'h',
      evaluatedAt: '2026-12-16T00:00:00.000Z', anchorState: 'active',
      anchor: { id: 'event-1', deliveredAt: '2026-12-12T00:00:00.000Z', recordedAt: '2026-12-12T00:00:00.000Z' },
      sources: [
        { sourceIndex: 0, baseline: null, windows: [measured], diagnostics: [], truncated: false, reasons: [] },
        { sourceIndex: 1, baseline: null, windows: [limited], diagnostics: [], truncated: false, reasons: [] },
      ],
    }
    const active = deliverySnapshot({ ...deliveryPage([deliveryEvent('attest', 'event-1', '2026-12-12T00:00:00.000Z')]), activeAttestationId: 'event-1' })
    const [event] = buildWorkTimeline({ ...timelineBase, delivery: active, outcomes: outcomeSnapshot(response), translate }).filter(item => item.kind === 'outcome_recorded')
    expect(event).toMatchObject({ title: 'timeline.outcomeObservedLimited', tone: 'attention' })
  })

  it('keeps delivery and outcome state derivation on the current authorised delivery read', () => {
    const active = deliverySnapshot({ ...deliveryPage([deliveryEvent('attest', 'event-1', '2026-12-12T00:00:00.000Z')]), activeAttestationId: 'event-1' })
    const withdrawn = deliverySnapshot(deliveryPage([
      deliveryEvent('withdraw', 'event-2', '2026-12-14T00:00:00.000Z'),
      deliveryEvent('attest', 'event-1', '2026-12-12T00:00:00.000Z'),
    ]))
    expect(workStateFromVersion({ hasDraft: true, latestSubmitted: true, latestDecision: 'approved', delivered: true })).toBe('delivered')
    expect(workStateFromVersion({ hasDraft: true, latestSubmitted: true, latestDecision: 'approved', delivered: true, outcomeRecorded: true })).toBe('outcome_recorded')
    expect(hasRecordedDelivery(deliverySnapshot(deliveryPage([deliveryEvent('attest', 'event-1', '2026-12-12T00:00:00.000Z')])))).toBe(false)
    expect(hasRecordedDelivery(active)).toBe(true)
    expect(hasRecordedDelivery(deliverySnapshot(null, 'unavailable'))).toBe(false)
    expect(hasRecordedDelivery(withdrawn)).toBe(false)
    expect(hasObservedOutcome(outcomeSnapshot(outcomeResponse([outcomeWindow('awaiting-evidence')])), active)).toBe(false)
    expect(hasObservedOutcome(outcomeSnapshot(outcomeResponse([outcomeWindow('observation-available')])), active)).toBe(true)
    expect(hasObservedOutcome(outcomeSnapshot(outcomeResponse([outcomeWindow('observation-available')])), withdrawn)).toBe(false)
    expect(hasObservedOutcome(outcomeSnapshot(outcomeResponse([outcomeWindow('observation-available')])), deliverySnapshot(null, 'loading'))).toBe(false)
    expect(hasObservedOutcome(outcomeSnapshot(null, 'unavailable'), active)).toBe(false)
    expect(buildWorkTimeline({
      ...timelineBase, delivery: withdrawn, outcomes: outcomeSnapshot(outcomeResponse([outcomeWindow('observation-available')])), translate,
    }).filter(event => event.kind === 'outcome_recorded')).toHaveLength(0)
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
