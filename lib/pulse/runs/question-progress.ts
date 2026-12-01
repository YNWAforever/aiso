import { collectionReason } from './collection-reason'

export const modelStates = ['queued', 'running', 'retry_wait', 'failed', 'blocked', 'assessing', 'mentioned', 'absent', 'no_overview', 'unknown'] as const
export type QuestionModel = {
  model: string
  state: typeof modelStates[number]
  observationId: string | null
  reason: ReturnType<typeof collectionReason> | null
}
export type MonitoringQuestion = { id: string; question: string; models: QuestionModel[] }
export type StoredQuestionModel = Omit<QuestionModel, 'reason'> & { id: string; question: string; errorCode: string | null }

export function groupQuestionModels(rows: StoredQuestionModel[]): MonitoringQuestion[] {
  const groups = new Map<string, MonitoringQuestion>()
  for (const row of rows) {
    const group = groups.get(row.id) ?? { id: row.id, question: row.question, models: [] }
    group.models.push({ model: row.model, state: row.state, observationId: row.observationId, reason: row.errorCode ? collectionReason(row.errorCode) : null })
    groups.set(row.id, group)
  }
  return Array.from(groups.values())
}

export function hasSavedAnswer(state: QuestionModel['state']) {
  return ['assessing', 'mentioned', 'absent', 'unknown'].includes(state)
}
