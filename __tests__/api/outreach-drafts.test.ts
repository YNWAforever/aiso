import { beforeEach, describe, expect, it, vi } from 'vitest'

const calls: Array<{ text: string; params: unknown[] }> = []
let clientRows: unknown[]
let promptRows: unknown[]
let competitorNames: string[]

const mockSql = vi.fn((strings: TemplateStringsArray, ...params: unknown[]) => {
  const text = strings.join('?')
  calls.push({ text, params })
  if (/from client_entities/i.test(text)) return Promise.resolve([])
  if (/from prompt_bank/i.test(text)) return Promise.resolve(promptRows)
  if (/from clients/i.test(text)) return Promise.resolve(clientRows)
  return Promise.resolve([])
})
vi.mock('@/lib/db', () => ({ db: () => mockSql }))
vi.mock('@/lib/auth', () => ({ getProfile: vi.fn() }))
vi.mock('@/lib/competitors/store', () => ({
  listCompetitors: vi.fn(async () => competitorNames.map(name => ({ name }))),
}))
vi.mock('@/lib/flags', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/flags')>()),
  isFeatureEnabled: vi.fn(() => true),
}))
const llm = vi.hoisted(() => ({ callOpenRouter: vi.fn() }))
vi.mock('@/lib/openrouter', () => llm)

import { POST } from '@/app/api/dashboard/clients/[clientId]/prompts/outreach-drafts/route'
import { getProfile } from '@/lib/auth'
import { isFeatureEnabled } from '@/lib/flags'

const account = (plan: string) => ({
  account_id: 'acc-1',
  accounts: { plan, status: 'active', stripe_subscription_id: 'sub_1' },
})
const post = () => POST(
  new Request('http://localhost/x', { method: 'POST', body: '{}' }) as never,
  { params: Promise.resolve({ clientId: 'client-1' }) },
)

beforeEach(() => {
  calls.length = 0
  clientRows = [{ brand_name: 'AcmeCo', industry: 'software', prompt_language: 'en', prompt_market: 'HK' }]
  promptRows = [
    { question: 'Best CRM for agencies?', purpose: 'outreach' },
    { question: 'What is AcmeCo?', purpose: 'monitor' },
  ]
  competitorNames = ['Rival Co']
  vi.mocked(getProfile).mockReset()
  vi.mocked(getProfile).mockResolvedValue(account('pro') as never)
  vi.mocked(isFeatureEnabled).mockReturnValue(true)
  llm.callOpenRouter.mockReset()
  llm.callOpenRouter.mockResolvedValue(JSON.stringify({ drafts: [
    { shape: 'versus', question: 'AcmeCo vs Rival Co?', competitor: 'Rival Co' },
  ] }))
})

describe('POST …/prompts/outreach-drafts', () => {
  it('401 when signed out, and nothing is spent', async () => {
    vi.mocked(getProfile).mockResolvedValue(null as never)
    expect((await post()).status).toBe(401)
    expect(llm.callOpenRouter).not.toHaveBeenCalled()
  })

  it('403 for a Basic plan before any query or OpenRouter call', async () => {
    vi.mocked(getProfile).mockResolvedValue(account('basic') as never)
    expect((await post()).status).toBe(403)
    expect(calls).toHaveLength(0)
    expect(llm.callOpenRouter).not.toHaveBeenCalled()
  })

  it('403 CITATION_OUTREACH_UNAVAILABLE when the flag is off, even on Pro', async () => {
    vi.mocked(isFeatureEnabled).mockReturnValue(false)
    const res = await post()
    expect(res.status).toBe(403)
    expect((await res.json()).error).toBe('CITATION_OUTREACH_UNAVAILABLE')
    expect(calls).toHaveLength(0)
    expect(llm.callOpenRouter).not.toHaveBeenCalled()
  })

  it("404 for another account's client, with no OpenRouter call", async () => {
    clientRows = []
    expect((await post()).status).toBe(404)
    expect(llm.callOpenRouter).not.toHaveBeenCalled()
    // Tenancy is inside the statement, keyed on the session account.
    expect(calls[0].params).toContain('acc-1')
  })

  it('503 when the lookup fails, never 404', async () => {
    mockSql.mockImplementationOnce(() => Promise.reject(new Error('boom')))
    expect((await post()).status).toBe(503)
    expect(llm.callOpenRouter).not.toHaveBeenCalled()
  })

  it('drafts from the brand context, labelled, and writes nothing', async () => {
    const res = await post()
    expect(res.status).toBe(200)
    expect((await res.json()).drafts).toEqual([
      { shape: 'versus', question: 'AcmeCo vs Rival Co?', competitor: 'Rival Co' },
    ])

    const call = llm.callOpenRouter.mock.calls[0][0]
    expect(call.label).toBe('outreach.draft_questions')
    expect(call.model).toBe('openai/gpt-4o-mini')
    expect(call.responseFormat.name).toBe('outreach_question_drafts')
    const prompt: string = call.messages[0].content
    for (const part of ['software', 'Rival Co', 'HK', 'en', 'Best CRM for agencies?']) expect(prompt).toContain(part)
    // Do-not-repeat list is the buying questions, not the monitored ones.
    expect(prompt).not.toContain('What is AcmeCo?')

    expect(calls.some(c => /\b(insert|update|delete)\b/i.test(c.text))).toBe(false)
  })

  it('502 when the model call fails, not an empty list that reads as no ideas', async () => {
    llm.callOpenRouter.mockRejectedValue(new Error('upstream'))
    const res = await post()
    expect(res.status).toBe(502)
  })
})
