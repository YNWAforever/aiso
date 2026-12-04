import 'server-only'
import { loadStudioEvidence } from './evidence'
import { loadStudioOpportunities } from './opportunities'
import { loadStudioWeeks } from './overview'
import { loadWeeklyPulseComparison } from './weekly-sources'
import { areConsecutiveWeeks, requestedPulseWeek, selectWeeklyPulse, type WeeklyPulse } from './weekly-view'
import { buildStudioReceipts, type StudioReceipt } from './receipts'
import { composeSavedReply, isWeeklyPulseQuestion, STUDIO_PENDING_OPPORTUNITIES } from './reply'
import { applyStudioReplyBudget } from './reply-budget'
import { HOME_TASKS, type StudioHomeTemplate } from './home'
import type { StudioOpportunities, StudioReply } from './types'

export type StudioComposeLanguage = 'en' | 'zh-HK'

export type ComposedStudioTurn = {
  reply: StudioReply
  receipts: StudioReceipt[]
}

/**
 * Compose one saved-evidence answer from account-scoped records on the server.
 *
 * The caller has already authorised (account, brand, profile); this function
 * only reads what that brand owns. Evidence is mandatory: without a readable
 * snapshot there is no answer to store, so it returns null and the route fails
 * closed rather than storing an unevidenced "success". Opportunities are read
 * only for the opportunity template — every other template would never use them.
 * The same pure composer the page uses runs here, so a stored reply and the
 * optimistic one the user saw cannot disagree about the records.
 */
export async function composeStudioTurn(input: {
  accountId: string
  clientId: string
  language: StudioComposeLanguage
  prompt: string
  task: StudioHomeTemplate | null
  followup?: WeeklyPulse
}): Promise<ComposedStudioTurn | null> {
  if (input.followup) {
    // A question about the previous answer uses the exact snapshot the operator saw.
    const evidence = { week: null, totalRecorded: 0, truncated: false, observations: [], scan: null }
    const reply = composeSavedReply(input.prompt, 'pulse', evidence)
    reply.weeklyPulse = input.followup
    if (input.followup.citedObservation) {
      reply.status = 'evidenced'
      reply.coverage.pulse = 'present'
    }
    if (input.followup.status === 'ready') {
      reply.coverage.pulse = 'present'
      if (input.followup.current.totalQueries > 0) reply.status = 'evidenced'
    }
    return { reply, receipts: buildStudioReceipts({ evidence, reply, opportunities: null }) }
  }
  const explicitWeek = input.task === 'pulse' || (!input.task && isWeeklyPulseQuestion(input.prompt)) ? requestedPulseWeek(input.prompt) : null
  const evidence = await loadStudioEvidence(input.accountId, input.clientId, explicitWeek)
  if (!evidence) return null
  let opportunities: StudioOpportunities | null = null
  if (input.task === 'opportunity') {
    try {
      opportunities = await loadStudioOpportunities(input.clientId, input.language)
    } catch {
      // A failed opportunity read stays pending; the reply says so instead of
      // pretending there were no suggestions.
      opportunities = null
    }
  }
  // The client composes with the task's capability, not its home label: `improve`
  // is a home task whose capability is a different StudioTemplate. Match that.
  const template = input.task ? HOME_TASKS[input.task].capability : null
  const composed = composeSavedReply(input.prompt, template, evidence, opportunities ?? STUDIO_PENDING_OPPORTUNITIES)
  if (composed.template === 'pulse') {
    const week = explicitWeek ?? evidence.week
    composed.weeklyPulse = selectWeeklyPulse(week, await loadStudioWeeks(input.accountId, input.clientId, week))
    if (composed.weeklyPulse.status === 'ready') {
      const { current, previous } = composed.weeklyPulse
      if (previous && areConsecutiveWeeks(current, previous)) composed.weeklyPulse.comparison = await loadWeeklyPulseComparison(input, current, previous)
      composed.coverage.pulse = 'present'
      if (composed.weeklyPulse.current.totalQueries > 0) composed.status = 'evidenced'
    }
  }
  // The reply is one bounded document; trim it deterministically and record the
  // trim on the receipts rather than letting a large week fail the append.
  const budgeted = applyStudioReplyBudget(composed)
  return {
    reply: budgeted.reply,
    receipts: buildStudioReceipts({
      evidence, reply: budgeted.reply, opportunities,
      trimmed: { observations: budgeted.trimmedObservations, scan: budgeted.trimmedScan },
    }),
  }
}
