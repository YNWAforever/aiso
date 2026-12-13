import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { NextIntlClientProvider } from 'next-intl'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { BuyingQuestionEditForm, buyingQuestionRefusalKey, editBuyingQuestion, saveBuyingQuestion } from '@/components/pulse/BuyingQuestionsSection'
import { PromptBankEditor } from '@/components/pulse/PromptBankEditor'
import { QuestionBankSection } from '@/components/pulse/QuestionBankSection'
import type { PromptBankItem } from '@/lib/types'

const messages = (l: 'en' | 'zh-HK') => JSON.parse(readFileSync(join(process.cwd(), `messages/${l}.json`), 'utf8'))
const row = (o: Partial<PromptBankItem>): PromptBankItem => ({
  id: 'p1', client_id: 'c1', category: 'brand_query', question: 'What is AcmeCo?', language: 'en',
  is_active: true, created_at: '2026-08-01T00:00:00Z', ...o,
})
const monitor = row({})
const buying = row({ id: 'b1', category: 'category_query', question: 'Best CRM for agencies?', purpose: 'outreach', outreach_shape: 'best_for' })
const wrap = (node: React.ReactNode, l: 'en' | 'zh-HK' = 'en') =>
  renderToStaticMarkup(<NextIntlClientProvider locale={l} messages={messages(l)} timeZone="UTC">{node}</NextIntlClientProvider>)
const editor = (citationOutreach: boolean, l: 'en' | 'zh-HK' = 'en') =>
  wrap(<PromptBankEditor clientId="c1" prompts={[monitor, buying]} onPromptsChange={() => {}} citationOutreach={citationOutreach} />, l)
// The bulk-maintenance list is its own details block; strip it to inspect the sections.
const withoutBulk = (html: string) => { const s = html.indexOf('<details'), e = html.indexOf('</details>', s); return html.slice(0, s) + html.slice(e + 10) }

afterEach(() => vi.unstubAllGlobals())

describe('buying questions section in the editor', () => {
  it('shows the count and the draft button when the account may use outreach', () => {
    const html = editor(true)
    expect(html).toContain('Buying questions · 1 of 10 active')
    expect(html).toContain('Draft buying questions')
    expect(html).toContain('Best CRM for agencies?')
    expect(html).toContain('Best for')
  })

  it('is hidden entirely, not disabled, when the account may not', () => {
    const html = editor(false)
    expect(html).not.toContain('Buying questions')
    expect(html).not.toContain('Draft buying questions')
    expect(html).not.toContain('Best CRM for agencies?')
  })

  it('is translated in zh-HK', () => {
    const html = editor(true, 'zh-HK')
    expect(html).toContain('購買問題 · 已啟用 1 / 10 條')
    expect(html).toContain('草擬購買問題')
  })

  it('keeps buying questions out of the monitoring sections and their counts', () => {
    const html = withoutBulk(editor(false))
    expect(html).toContain('What is AcmeCo?')
    expect(html).not.toContain('Best CRM for agencies?')
    // category_query would otherwise read 1 where the monitor list has none.
    const section = html.slice(html.indexOf(messages('en').pulse.cat_category_query))
    expect(section.slice(0, 400)).toMatch(/>0<\/span>/)
  })
})

describe('question bank header', () => {
  it('counts monitor questions only', () => {
    const html = wrap(<QuestionBankSection clientId="c1" initialPrompts={[monitor, buying, row({ id: 'p2', is_active: false })]} isFirstTime={false} />)
    expect(html).toContain('1 active / 2 total')
  })
})

describe('saveBuyingQuestion', () => {
  const draft = { shape: 'versus' as const, question: 'AcmeCo vs Rival Co?', competitor: 'Rival Co' }
  const ctx = { language: 'en', market: 'HK' }

  it('POSTs purpose outreach with the draft shape', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ prompt: buying }), { status: 201 }))
    vi.stubGlobal('fetch', fetchMock)
    const result = await saveBuyingQuestion('c1', draft, ctx)

    expect(fetchMock).toHaveBeenCalledWith('/api/dashboard/clients/c1/prompts', expect.objectContaining({ method: 'POST' }))
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      category: 'category_query', question: 'AcmeCo vs Rival Co?', purpose: 'outreach', outreachShape: 'versus', language: 'en', market: 'HK',
    })
    expect(result).toEqual({ ok: true, prompt: buying, paused: false })
  })

  it.each([[409, 'limit'], [403, 'unavailable'], [500, 'failed']])('maps %s to %s', async (status, reason) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{}', { status })))
    expect(await saveBuyingQuestion('c1', draft, ctx)).toEqual({ ok: false, reason })
  })

  it('maps a network failure to failed', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('down')))
    expect(await saveBuyingQuestion('c1', draft, ctx)).toEqual({ ok: false, reason: 'failed' })
  })
})

// I6: a buying question's text and shape can be edited in place.
describe('editing a buying question', () => {
  it('offers an edit control on every buying question, labelled with the question', () => {
    expect(editor(true)).toContain('aria-label="Edit buying question: Best CRM for agencies?"')
    expect(editor(true, 'zh-HK')).toContain('aria-label="編輯購買問題：Best CRM for agencies?"')
  })

  it('renders the edit form with the text, every shape and the current shape selected', () => {
    const html = wrap(<BuyingQuestionEditForm prompt={buying} saving={false} onSave={async () => true} onCancel={() => {}} />)
    expect(html).toContain('value="Best CRM for agencies?"')
    expect(html).toMatch(/<option value="best_for" selected="">Best for<\/option>/)
    expect(html).toContain('<option value="alternatives">Alternatives</option>')
    expect(html).toContain('<option value="versus">Versus</option>')
    expect(html).toContain('Buying question')
    expect(html).toContain('Question type')
    expect(html).toContain('>Save<')
    expect(html).toContain('>Cancel<')
  })

  it('is translated in zh-HK', () => {
    const html = wrap(<BuyingQuestionEditForm prompt={buying} saving={false} onSave={async () => true} onCancel={() => {}} />, 'zh-HK')
    expect(html).toContain('問題類型')
    expect(html).toContain('>最適合</option>')
  })

  it('PATCHes the text and the shape through the ordinary question route', async () => {
    const updated = { ...buying, question: 'Rival Co alternatives?', outreach_shape: 'alternatives' as const }
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ prompt: updated }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    expect(await editBuyingQuestion('c1', 'b1', { question: 'Rival Co alternatives?', shape: 'alternatives' })).toEqual({ ok: true, prompt: updated })
    expect(fetchMock).toHaveBeenCalledWith('/api/dashboard/clients/c1/prompts/b1', expect.objectContaining({ method: 'PATCH' }))
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ question: 'Rival Co alternatives?', outreachShape: 'alternatives' })
  })

  it.each([[400], [404], [500]])('reports %s as a failure', async status => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{}', { status })))
    expect(await editBuyingQuestion('c1', 'b1', { question: 'Q?', shape: 'versus' })).toEqual({ ok: false })
  })

  it('reports a network failure as a failure', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('down')))
    expect(await editBuyingQuestion('c1', 'b1', { question: 'Q?', shape: 'versus' })).toEqual({ ok: false })
  })
})

// M3: a refused buying-question toggle is worded with the outreach copy, not the monitoring limit.
describe('a refused buying-question toggle', () => {
  it('maps 409 to the outreach limit and 403 to outreach unavailable', () => {
    expect(buyingQuestionRefusalKey(409)).toBe('outreach.limit_reached')
    expect(buyingQuestionRefusalKey(403)).toBe('outreach.unavailable')
    expect(buyingQuestionRefusalKey(500)).toBe('outreach.save_failed')
    expect(buyingQuestionRefusalKey(undefined)).toBe('outreach.save_failed')
  })

  it('the outreach limit copy names the buying-question cap in both languages', () => {
    expect(messages('en').pulse.outreach.limit_reached).toMatch(/active buying questions/)
    expect(messages('zh-HK').pulse.outreach.limit_reached).toMatch(/購買問題/)
  })
})
