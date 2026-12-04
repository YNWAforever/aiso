import { beforeEach, expect, it, vi } from 'vitest'
import { emptyStudioEvidence, savedStudioEvidence } from '@/__tests__/helpers/studio-evidence'
import { composeStudioTurn } from '@/lib/conversation-studio/compose-server'
import { loadStudioEvidence } from '@/lib/conversation-studio/evidence'
import { loadStudioWeeks } from '@/lib/conversation-studio/overview'
import en from '@/messages/en.json'
import zh from '@/messages/zh-HK.json'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/conversation-studio/evidence', () => ({ loadStudioEvidence: vi.fn() }))
vi.mock('@/lib/conversation-studio/overview', () => ({ loadStudioWeeks: vi.fn() }))
vi.mock('@/lib/conversation-studio/opportunities', () => ({ loadStudioOpportunities: vi.fn() }))
const current = { week: '2026-10-26', sovScore: 50, brandMentions: 15, totalQueries: 44 }
const previous = { week: '2026-10-19', sovScore: 37.5, brandMentions: 9, totalQueries: 27 }
const input = { accountId: 'one-account', clientId: 'one-brand', language: 'en' as const, prompt: en.conversationStudio.templates.pulse.prompt, task: null }

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(loadStudioEvidence).mockResolvedValue(savedStudioEvidence)
  vi.mocked(loadStudioWeeks).mockResolvedValue({ status: 'ok', data: [current, previous] })
})

it('reads the same brand and selected observation week for the typed weekly question only', async () => {
  const composed = await composeStudioTurn(input)
  expect(loadStudioWeeks).toHaveBeenCalledExactlyOnceWith(input.accountId, input.clientId, current.week)
  expect(composed?.reply.weeklyPulse).toEqual({ status: 'ready', selectedWeek: current.week, current, previous })
  expect(composed?.receipts.at(-1)?.kind).toBe('compose')
  const other = await composeStudioTurn({ ...input, prompt: 'A brief', task: 'brief' })
  expect(other?.reply.weeklyPulse).toBeUndefined()
  expect(loadStudioWeeks).toHaveBeenCalledTimes(1)
})

it.each([en.conversationStudio.weekly.openThreadPrompt, zh.conversationStudio.weekly.openThreadPrompt])('honours the dated handoff %s', async pattern => {
  const week = previous.week
  vi.mocked(loadStudioEvidence).mockResolvedValue({ ...emptyStudioEvidence, week })
  const composed = await composeStudioTurn({ ...input, prompt: pattern.replace('{week}', week), task: 'pulse' })
  expect(loadStudioEvidence).toHaveBeenCalledWith(input.accountId, input.clientId, week)
  expect(loadStudioWeeks).toHaveBeenCalledWith(input.accountId, input.clientId, week)
  expect(composed?.reply).toMatchObject({ status: 'evidenced', observations: [], weeklyPulse: {
    status: 'ready', selectedWeek: week, current: previous, previous: null }, coverage: { pulse: 'present' } })
})

it('records a failed report read without discarding saved observations or turning failure into zero', async () => {
  vi.mocked(loadStudioWeeks).mockResolvedValue({ status: 'unavailable' })
  const composed = await composeStudioTurn(input)
  expect(composed?.reply.weeklyPulse).toEqual({ status: 'unavailable', selectedWeek: current.week })
  expect(composed?.reply.observations).toEqual(savedStudioEvidence.observations)
})
