import type { PromptBankItem } from '@/lib/types'

export type ReviewQuestion = Pick<PromptBankItem, 'id' | 'question'> & { language: string | null; market: string | null }
export type ReviewQuestions =
  | { state: 'ready'; questions: ReviewQuestion[] }
  | { state: 'denied' | 'error' }

export async function readReviewQuestions(clientId: string, signal: AbortSignal): Promise<ReviewQuestions> {
  try {
    const response = await fetch(`/api/dashboard/clients/${encodeURIComponent(clientId)}/prompts`, {
      signal, method: 'GET', credentials: 'same-origin', cache: 'no-store', redirect: 'error', mode: 'same-origin',
    })
    if ([401, 403, 404].includes(response.status)) return { state: 'denied' }
    if (!response.ok) return { state: 'error' }
    const body: unknown = await response.json()
    if (!body || typeof body !== 'object' || !('prompts' in body) || !Array.isArray(body.prompts)) {
      return { state: 'error' }
    }
    const questions: ReviewQuestion[] = []
    for (const row of body.prompts) {
      if (!row || typeof row.client_id !== 'string' || typeof row.is_active !== 'boolean') return { state: 'error' }
      if (row.client_id !== clientId) return { state: 'denied' }
      if (!row.is_active) continue
      const { id, question, language, market } = row
      if (typeof id !== 'string' || !id || typeof question !== 'string' || !question.trim()
        || (language != null && typeof language !== 'string') || (market != null && typeof market !== 'string')) return { state: 'error' }
      questions.push({ id, question: question.trim(), language: language ?? null, market: market ?? null })
    }
    return { state: 'ready', questions }
  } catch {
    return { state: 'error' }
  }
}
