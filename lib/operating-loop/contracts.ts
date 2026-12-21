export type EvidenceState = 'measured' | 'partial' | 'not_measured' | 'unavailable'

export interface EvidenceSummary {
  state: EvidenceState
  asOf?: string
}

export type ViewState = 'loading' | 'ready' | 'empty' | 'error'

export type LoopStage = 'monitor' | 'decide' | 'act' | 'deliver' | 'measure'

export type LoopStageState = 'active' | 'complete' | 'idle' | 'blocked' | 'unavailable'

export interface LoopStageView {
  key: LoopStage
  href: string
  state: LoopStageState
  statusLabel: string
}

export interface ActionLink {
  label: string
  href: string
}

export interface EvidenceSource {
  id: string
  title: string
  kind: 'answer' | 'scan-check' | 'pulse-metric' | 'source' | 'delivery' | 'outcome'
  summary: string
  observedAt?: string
  href?: string
  limitations?: readonly string[]
}

export type WorkState =
  | 'suggested'
  | 'drafting'
  | 'awaiting_review'
  | 'changes_requested'
  | 'approved'
  | 'delivered'
  | 'outcome_recorded'
  | 'dismissed'

export interface WorkSummary {
  id: string
  title: string
  whyItMatters: string
  stage: Exclude<LoopStage, 'monitor'>
  status: WorkState
  evidence: EvidenceSummary
  primaryAction: ActionLink
  secondaryAction?: ActionLink
  href: string
  brandId: string
  owner?: { displayName: string } | null
  due?: string
}

export type WorkEventKind =
  | 'suggested'
  | 'draft_saved'
  | 'submitted'
  | 'changes_requested'
  | 'approved'
  | 'delivered'
  | 'verification'
  | 'outcome_recorded'
  | 'note'

export interface WorkEvent {
  id: string
  at: string
  stage: 'decide' | 'act' | 'deliver' | 'measure'
  kind: WorkEventKind
  title: string
  detail?: string
  actor?: { displayName: string; roleLabel?: string } | null
  href?: string
  tone?: 'neutral' | 'attention' | 'success'
}

export type WorkTimelineSnapshotStatus = 'loading' | 'ready' | 'unavailable'

/** Last read result handed from an existing Work child reader to the parent timeline. */
export interface WorkTimelineSnapshot<T> {
  versionId: string
  contentHash: string
  status: WorkTimelineSnapshotStatus
  value: T | null
}

export const GUIDED_WORK_VIEWS = ['overview', 'evidence', 'draft', 'review', 'delivery', 'outcome'] as const

export type GuidedWorkView = (typeof GUIDED_WORK_VIEWS)[number]

export function readGuidedWorkView(value: unknown): GuidedWorkView {
  return typeof value === 'string' && (GUIDED_WORK_VIEWS as readonly string[]).includes(value)
    ? (value as GuidedWorkView)
    : 'overview'
}
