import type { OpportunityResponse } from '@/lib/opportunities/types'
import type { VersionDetail, VersionSummary } from '@/lib/change-sets/types'
import type { DraftSnapshotV1 } from '@/lib/opportunities/types'
import type { TaskRow, TaskStatus } from '@/lib/tasks/status'
import {
  guidedScanHref, guidedWorkHref, workViewForTaskStatus,
} from './links'
import type { EvidenceSummary, LoopStage, WorkEvent, WorkState, WorkSummary } from './contracts'

export type GuidedTranslate = (key: string, values?: Record<string, string | number>) => string

export type SuggestionItem = OpportunityResponse['suggestions'][number]

export const WORK_GROUP_ORDER = ['attention', 'progress', 'review', 'approved', 'delivered', 'results'] as const
export type WorkGroupKey = (typeof WORK_GROUP_ORDER)[number]
export type ActionStatusFilter = 'all' | WorkGroupKey

export function readActionStatusFilter(value: unknown): ActionStatusFilter {
  if (typeof value !== 'string') return 'attention'
  if (value === 'all' || (WORK_GROUP_ORDER as readonly string[]).includes(value)) return value as ActionStatusFilter
  return 'attention'
}

export const WORK_GROUP_STATES: Record<WorkGroupKey, readonly WorkState[]> = {
  attention: ['suggested', 'changes_requested'],
  progress: ['drafting'],
  review: ['awaiting_review'],
  approved: ['approved'],
  delivered: ['delivered'],
  results: ['outcome_recorded'],
}

export function workGroupForState(state: WorkState): WorkGroupKey | null {
  for (const group of WORK_GROUP_ORDER) {
    if (WORK_GROUP_STATES[group].includes(state)) return group
  }
  return null
}

export function workStateForTask(status: TaskStatus): WorkState {
  switch (status) {
    case 'draft': return 'drafting'
    case 'in_review': return 'awaiting_review'
    case 'changes_requested': return 'changes_requested'
    case 'approved': return 'approved'
    case 'delivered': return 'delivered'
  }
}

export function stageForWorkState(state: WorkState): Exclude<LoopStage, 'monitor'> {
  switch (state) {
    case 'suggested': return 'decide'
    case 'drafting':
    case 'changes_requested': return 'act'
    case 'awaiting_review':
    case 'approved': return 'deliver'
    case 'delivered':
    case 'outcome_recorded': return 'measure'
    case 'dismissed': return 'decide'
  }
}

/** Only a verified live check supports "measured"; absent checks stay unknown. */
export function taskEvidence(task: Pick<TaskRow, 'status' | 'verification'>): EvidenceSummary {
  if (task.status !== 'delivered' || !task.verification) return { state: 'not_measured' }
  const { state, checkedAt } = task.verification
  if (state === 'confirmed') return checkedAt ? { state: 'measured', asOf: checkedAt } : { state: 'measured' }
  if (state === 'unavailable') return { state: 'unavailable' }
  if (state === 'not_matched') return { state: 'partial' }
  return { state: 'not_measured' }
}

export function taskWorkSummary(
  task: TaskRow,
  context: { lang: string; clientId: string; translate: GuidedTranslate },
): WorkSummary {
  const state = workStateForTask(task.status)
  return {
    id: task.id,
    title: task.title,
    whyItMatters: context.translate(`why.${state}`),
    stage: stageForWorkState(state),
    status: state,
    evidence: taskEvidence(task),
    primaryAction: {
      label: context.translate(`taskAction.${task.status}`),
      href: guidedWorkHref(context.lang, context.clientId, task.id, workViewForTaskStatus(task.status)),
    },
    href: guidedWorkHref(context.lang, context.clientId, task.id),
    brandId: context.clientId,
    owner: null,
  }
}

export function suggestionEvidence(suggestion: Pick<SuggestionItem, 'evidence' | 'saveAvailability'>): EvidenceSummary {
  if (suggestion.saveAvailability === 'limited-evidence') return { state: 'partial' }
  const recordedAt = suggestion.evidence.recordedAt
  return recordedAt ? { state: 'measured', asOf: recordedAt } : { state: 'measured' }
}

export function suggestionWorkSummary(
  suggestion: SuggestionItem,
  context: {
    lang: string
    clientId: string
    translate: GuidedTranslate
    describe: (suggestion: SuggestionItem) => { title: string; why: string }
  },
): WorkSummary {
  const copy = context.describe(suggestion)
  const saved = suggestion.savedDraftId
  const state: WorkState = saved ? 'drafting' : 'suggested'
  return {
    id: saved ?? `suggestion:${suggestion.key}`,
    title: copy.title,
    whyItMatters: copy.why,
    stage: stageForWorkState(state),
    status: state,
    evidence: suggestionEvidence(suggestion),
    primaryAction: saved
      ? {
          label: context.translate('taskAction.continueDraft'),
          href: guidedWorkHref(context.lang, context.clientId, saved, 'draft'),
        }
      : {
          label: suggestion.saveAvailability === 'limited-evidence'
            ? context.translate('taskAction.limitedEvidence')
            : context.translate('taskAction.saveDraft'),
          href: `#save-${encodeURIComponent(suggestion.key)}`,
        },
    href: saved ? guidedWorkHref(context.lang, context.clientId, saved) : `#suggestion-${encodeURIComponent(suggestion.key)}`,
    brandId: context.clientId,
    owner: null,
  }
}

/** Merges tasks and opportunities without listing a saved suggestion twice. */
export function buildWorkSummaries(
  tasks: readonly TaskRow[],
  suggestions: readonly SuggestionItem[],
  context: {
    lang: string
    clientId: string
    translate: GuidedTranslate
    describe: (suggestion: SuggestionItem) => { title: string; why: string }
  },
): WorkSummary[] {
  const taskIds = new Set(tasks.map(task => task.id))
  const taskItems = tasks.map(task => taskWorkSummary(task, context))
  const suggestionItems = suggestions
    .filter(suggestion => !suggestion.savedDraftId || !taskIds.has(suggestion.savedDraftId))
    .map(suggestion => suggestionWorkSummary(suggestion, context))
  return [...suggestionItems.filter(item => item.status === 'suggested'), ...taskItems, ...suggestionItems.filter(item => item.status !== 'suggested')]
}

export function groupWorkSummaries(items: readonly WorkSummary[]): { key: WorkGroupKey; items: WorkSummary[] }[] {
  const order = items.map(item => item.id)
  return WORK_GROUP_ORDER
    .map(key => ({
      key,
      items: items
        .filter(item => workGroupForState(item.status) === key)
        .sort((left, right) => order.indexOf(left.id) - order.indexOf(right.id)),
    }))
    .filter(group => group.items.length > 0)
}

export function workStateFromVersion(input: {
  hasDraft: boolean
  latestDecision?: 'approved' | 'changes_requested' | null
  latestSubmitted?: boolean
}): WorkState {
  if (!input.latestSubmitted) return input.hasDraft ? 'drafting' : 'suggested'
  if (input.latestDecision === 'changes_requested') return 'changes_requested'
  if (input.latestDecision === 'approved') return 'approved'
  return 'awaiting_review'
}

export function buildWorkTimeline(input: {
  draft?: { createdAt: string; updatedAt: string } | null
  versions: readonly VersionSummary[]
  translate: GuidedTranslate
  lang: string
  clientId: string
}): WorkEvent[] {
  const events: WorkEvent[] = []
  const { draft, versions, translate } = input
  if (draft) {
    events.push({
      id: `draft-created:${draft.createdAt}`,
      at: draft.createdAt,
      stage: 'act',
      kind: 'draft_saved',
      title: translate('timeline.draftSaved'),
      tone: 'neutral',
    })
    if (draft.updatedAt !== draft.createdAt) {
      events.push({
        id: `draft-updated:${draft.updatedAt}`,
        at: draft.updatedAt,
        stage: 'act',
        kind: 'draft_saved',
        title: translate('timeline.draftUpdated'),
        tone: 'neutral',
      })
    }
  }
  const ordered = [...versions].sort((left, right) => left.versionNumber - right.versionNumber)
  for (const version of ordered) {
    events.push({
      id: `version:${version.id}`,
      at: version.submittedAt,
      stage: 'deliver',
      kind: 'submitted',
      title: translate('timeline.versionSubmitted', { number: version.versionNumber }),
      actor: version.submittedBy.displayName ? { displayName: version.submittedBy.displayName } : null,
      href: guidedWorkHref(input.lang, input.clientId, version.workItemId, 'review'),
      tone: 'neutral',
    })
    if (version.decision) {
      const approved = version.decision.decision === 'approved'
      events.push({
        id: `decision:${version.id}`,
        at: version.decision.decidedAt,
        stage: 'deliver',
        kind: version.decision.decision,
        title: translate(approved ? 'timeline.approved' : 'timeline.changesRequested', { number: version.versionNumber }),
        detail: version.decision.reason,
        actor: version.decision.decidedBy.displayName ? { displayName: version.decision.decidedBy.displayName } : null,
        href: guidedWorkHref(input.lang, input.clientId, version.workItemId, 'review'),
        tone: approved ? 'success' : 'attention',
      })
    }
  }
  return events.sort((left, right) => Date.parse(right.at) - Date.parse(left.at))
}

export function scanEvidenceSummary(state: 'measured' | 'partial' | 'not_measured' | 'unavailable'): EvidenceSummary {
  return { state }
}

export function evidenceForSnapshot(snapshot: Pick<DraftSnapshotV1, 'evidence' | 'limitations'>): EvidenceSummary {
  const limited = snapshot.limitations.length > 0 || (snapshot.evidence.kind === 'scan-check' && snapshot.evidence.limited)
  const recordedAt = snapshot.evidence.recordedAt ?? undefined
  return {
    state: limited ? 'partial' : 'measured',
    ...(recordedAt ? { asOf: recordedAt } : {}),
  }
}

export function evidenceForVersion(version: VersionDetail): EvidenceSummary {
  const snapshots = version.schemaVersion === 1 ? [version.evidenceSnapshot] : version.evidenceSnapshots
  let limited = false
  let recordedAt: string | undefined
  for (const snapshot of snapshots) {
    if (snapshot.limitations.length > 0 || (snapshot.evidence.kind === 'scan-check' && snapshot.evidence.limited)) limited = true
    if (!recordedAt && snapshot.evidence.recordedAt) recordedAt = snapshot.evidence.recordedAt
  }
  return {
    state: limited ? 'partial' : 'measured',
    ...(recordedAt ? { asOf: recordedAt } : {}),
  }
}

export function scanRunHref(lang: string, clientId: string): string {
  return guidedScanHref(lang, clientId)
}
