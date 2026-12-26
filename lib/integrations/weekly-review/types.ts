import type { Facts, Gap, Proposal } from './project'

export const decisions = ['accept', 'return', 'dismiss'] as const
export type Decision = typeof decisions[number]
export type GrantInput = { pages: string[]; currency: string; simulate: boolean }
export type Connection = {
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
}
