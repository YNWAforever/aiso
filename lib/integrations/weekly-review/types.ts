import type { Facts, Gap, Proposal } from './project'

export const decisions = ['accept', 'return', 'dismiss'] as const
export type Decision = typeof decisions[number]
export type GrantInput = { pages: string[]; currency: string; simulate: boolean }
export type SandboxRun = {version:number; recordedAt:string; passed:boolean; submissions:number; reads:number; negotiations:number}
export type SandboxVerdict = 'accept'|'return'
export type SandboxValidation = Awaited<ReturnType<typeof import('./validation').validateSandbox>> &
  {version:number;recordedAt:string}
export type SandboxDecision = {version:number; runVersion:number; decision:SandboxVerdict
  recordedAt:string; reviewer:string; eligible:boolean}
export type Connection = {
  sandbox?: Awaited<ReturnType<typeof import('./sandbox').rehearseSandbox>>
  releaseReview?: ReturnType<typeof import('./release').reviewRelease>
  policy: ReviewPolicy
  preflight?: import('./creative-max').Preflight
  diagnostic?: { status: import('./creative-max').Diagnostic['status'] | 'guard'; protocol: string
    passed: number; total: number; guards: number; matches: boolean; checkedAt: string
    recoveryPassed: number | null; recoveryTotal: number; runs?:SandboxRun[]; decisions?:SandboxDecision[]
    validations?:SandboxValidation[] }
  revision: number; active: boolean; enabled: boolean; manager: boolean; domain: string
  settings: GrantInput | null; expires: string | null; owner: string | null
}
export type Release = { artifactId: string; hash: string }
export type Status = 'queued' | 'submitting' | 'waiting' | 'reading' | 'reconcile' | 'held' | 'failed' | 'budget' | 'draft'
export type Recovery = 'check' | 'close' | null
export type AnswerGroup = 'absent' | 'mentioned' | 'unknown'
export type Answer = { question: string; excerpt: string; platform: string; observedAt: string } | null
export type Answers = { group: AnswerGroup; page: number; total: number; rows: Answer[] }
export const pageSize = 6
export type Hold = Gap | 'connect' | 'changed' | 'approval' | 'period' | 'stale' | 'unavailable'
export type History = { version: number; reviewer: string; time: string; decision: Decision }
export type Review = { hold: Hold } | {
  hold: null; revision: number; simulate: boolean; canRequest: boolean; canDecide: boolean
  start: string; end: string; facts: Facts; status: Status | 'ready'; polls: number
  proposal: Proposal | null; version: number; history: History[]
  recovery: Recovery; hasSample: boolean; updatedAt: string | null
  workId: string | null; superseded: boolean
}

export type WeeklySnapshot = Facts & { start: string; end: string }
export type WorkStage = 'todo' | 'in_progress' | 'done'
export type WorkAction = 'startWork' | 'completeWork' | 'measureWork'
export type WorkCommand = {
  op: WorkAction; workId: string; revision: number; version: number; expectedRevision: number
}
export type Coordination = Omit<WorkCommand, 'op'> & (
  | { op: 'assignWork'; ownerId: string; due: string }
  | { op: 'escalateWork' | 'acknowledgeWork' }
)
export type Attention = 'overdue' | 'unavailable' | 'requested' | 'acknowledged' | null
export type Measurement = { reportId: string; facts: WeeklySnapshot; recordedAt: string; automatic: boolean }
export type ReviewPolicy = { version: number; autoMeasure: boolean; reminderDays: number }
export type Workload = { id: string; name: string; open: number; overdue: number; dueSoon: number; escalations: number
  limit: number | null; capacityVersion: number; forecast: import('./planning').Forecast }
export type ReviewException = {
  late: boolean; hours: number; respondBy: string | null
  history: { kind: 'take' | 'release'; actor: string; at: string }[]
  artifactId: string; state: Status | 'measurement'; updated: string; owner: string | null; mine: boolean
  caseVersion: number; jobId: string; occurrence: string
}
export type ClaimForecast = { startsOn:string; method:'mean'|'weighted'|'recent'; predicted:number; samples:number; radius:number|null; standard:number|null
  basePrediction?:number }
export type RecordedForecast = ClaimForecast & { actual:number|null }
export type ExceptionSummary = {
  tomorrow:string
  canRecord:boolean
  forecasts:RecordedForecast[]
  progress?:{startsOn:string;day:number;observed:number}[]
  validation: ReturnType<typeof import('./outlook').validateForecast>
  deadlines: { hours:number; due:number }[]
  approaching: number
  warnings: { artifactId: string; risk: 'polls' | 'delay' | 'draft'; deadline: string }[]
  trend: { week: string; coverage: 'none' | 'partial' | 'full'; claims: number
    timed: number; timely: number; minutes: number | null }[]
  target: number; targetVersion: number; minutes: number | null; oldest: number | null
  breakdown: { category: 'delayed' | 'reconcile' | 'blocked' | 'measurement'; open: number; overdue: number
    timed: number; timely: number; minutes: number | null }[]
  open: number; unassigned: number; overdue: number; claimed: number; timed: number; timely: number
  verified: number; closed: number
}
export type PlanChange = {
  kind: 'assigned' | 'escalated' | 'acknowledged'; actor: string; owner: string; due: string
  previousOwner: string | null; previousDue: string | null; recordedAt: string
}
export type TrackedWork = {
  scheduledAt: string | null
  id: string; version: number; revision: number; artifactId: string
  action: Proposal['action']; owner: string; due: string; overdue: boolean; stage: WorkStage
  created: string; started: string | null; completed: string | null; measured: string | null
  baseline: WeeklySnapshot; followup: WeeklySnapshot | null; nextReportId: string | null
  ownerId: string; mine: boolean; attention: Attention; changes: PlanChange[]; measurements: Measurement[]
  unmeasured: boolean; held: boolean; reopened: boolean
}
export type Monitor = {
  trialPrevious?:import('./planning').RankProfile|null
  rankHistory:import('./calibration').PolicyRecord[]
  allocationResults:import('./allocation-results').AllocationResults|null
  rankPolicy:import('./planning').RankPolicy
  rankOptions:ReturnType<typeof import('./planning').rankOptions>
  asOf: string
  accuracy: import('./accuracy').Accuracy
  scheduleUntil: string | null
  schedule: { ownerId: string; name: string; start: string; elapsed: boolean; workId: string | null }[]
  exceptions: ExceptionSummary | null
  ranking: ReturnType<typeof import('./planning').assessOrder>
  effectiveness: import('./effectiveness').ActionSummary[]
  manager: boolean; active: boolean; today: string; lastDue: string; assignees: Workload[]; policy: ReviewPolicy
  revision: number; canManage: boolean; items: TrackedWork[]; more: boolean
  counts: { pending: number; stuck: number; reconcile: number; blocked: number; drafts: number }
  attention: ReviewException[]
}
export type CustomerRow = {
  improvements:{step:RecoveryActionEvent['step'];initial:number;final:number;current:number|null
    state:'held'|'returned'|'pending'|'unknown';heldDays:number;nextCheck:string|null}[]
  actions:RecoveryActionEvent[]
  followup: { version:number; owner:string|null; mine:boolean; hours:number|null } | null
  watch: 'returned' | 'quiet' | 'due' | 'soon' | 'nextWeek' | 'expiry' | 'gap' | 'setback' | null
  durability: DurabilityPoint[]
  group: RecoveryGroup
  recovery: RecoveryRecord | null; revision: number | null
  direction: 'unknown' | 'improving' | 'worsening' | 'stable'
  history: HealthPoint[]
  health: 'attention' | 'watch' | 'clear' | 'setup' | 'quiet'
  unmeasured: number; dueSoon: number; blocked: number; automation: boolean
  clientId: string; name: string; state: 'active' | 'inactive' | 'expiring' | 'expired' | 'disconnected'
  expiry: string | null; open: number; overdue: number; escalations: number; exceptions: number
  awaiting: number; measured: number; lastMeasurement: string | null
}
export type RecoveryRecord = {
  checks: number; elapsedMinutes: number
  signals: Record<'overdue' | 'escalations' | 'exceptions' | 'blocked' | 'unmeasured' | 'awaiting' | 'dueSoon', [number,number]>
  version: number; episode: number; owner: string; started: string; lastCheck: string; due: string
  state: 'started' | 'checked' | 'recovered'; initial: 'watch' | 'attention'; overdue: boolean
  lastHealth: 'watch' | 'attention' | 'quiet' | 'clear'
}
export type HealthPoint = {
  week: string; health: 'attention' | 'watch' | 'clear' | 'quiet'; open: number; overdue: number; escalations: number
  exceptions: number; blocked: number; unmeasured: number
}
export type RecoveryActionEvent = {
  version:number; startVersion:number; kind:'begin'|'complete'|'cancel'
  step:import('./recovery-advice').Step; at:string; actor:string; canClose:boolean
  health:HealthPoint['health']; count:number|null; initial:number|null
}
export type RecoveryGroup = 'all' | 'start' | 'active' | 'due' | 'recovered' | 'watch' | 'mine' | 'actions' | 'lasting' | 'setbacks'
export type DurabilityState = 'sustained' | 'relapsed' | 'pending' | 'unknown'
export type DurabilityPoint = { days: number; state: DurabilityState; opens: string; closes: string }
export type DurabilityTotals = Record<DurabilityState,number> & { days: number }
export type RecoveryCohort = { days:number; assigned:boolean; total:number; sustained:number; relapsed:number; unknown:number }
export type Customers = { rows: CustomerRow[]; more: boolean; summary: Record<RecoveryGroup,number> & {
  actionDurability:{step:RecoveryActionEvent['step'];days:number;total:number;held:number;returned:number
    interrupted:number;unknown:number;pending:number}[]
  actionOutcomes:{step:RecoveryActionEvent['step'];started:number;open:number;completed:number;cancelled:number
    median:number|null;cleared:number;reduced:number;unchanged:number;worse:number;unscored:number
    held:number;returned:number;pending:number;unknown:number}[]
  causes: {signal:keyof RecoveryRecord['signals']|'other'; started:number; verified:number; minutes:number|null
    elapsed:number; sustained:number; relapsed:number; unknown:number; observed:number; repeated:number|null}[]
  effectiveness: RecoveryCohort[]
  durability: DurabilityTotals[]
  episodes: number; resolved: number; repeats: number
  withinWeek: number; meanMinutes: number | null; sustained: number; relapsed: number; unobserved: number
} }
