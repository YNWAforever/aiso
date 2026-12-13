import { describe, expect, it, vi } from 'vitest'
import { matchNames, judgePage, PAGE_JUDGE_FORMAT } from '@/lib/outreach/judge'

type Call = Parameters<typeof judgePage>[1]

const evidence = (payload: unknown) => ({
  answer: JSON.stringify(payload), actualModel: 'openai/gpt-4o-mini', requestId: null,
  promptTokens: 1, completionTokens: 1, costUsd: 0.001, httpStatus: 200,
})
const caller = (payload: unknown) => vi.fn(async () => evidence(payload)) as unknown as NonNullable<Call> & ReturnType<typeof vi.fn>

const brand = { name: 'Brand', aliases: ['Brand HK'] }
const rival = { name: 'Rival', aliases: ['RivalCo'] }

describe('matchNames', () => {
  it('matches a name inside full-width punctuation', () => {
    expect(matchNames('我們推薦（Brand）作為首選', [{ name: 'Brand', aliases: [] }])).toEqual(['Brand'])
  })
  it('does not match a Latin alias inside a longer word', () => {
    expect(matchNames('FACEBOOK is big', [{ name: 'Acme', aliases: ['Ace'] }])).toEqual([])
  })
  it('matches a full-width alias against ordinary text, any case', () => {
    expect(matchNames('we like brand a lot', [{ name: 'Acme', aliases: ['ＢＲＡＮＤ'] }])).toEqual(['Acme'])
  })
  it('matches a Chinese alias mid-sentence', () => {
    expect(matchNames('香港最好的茶餐廳是美心茶記喔', [{ name: 'Maxim', aliases: ['美心茶記'] }])).toEqual(['Maxim'])
  })
  it('matches a Latin name adjacent to CJK characters', () => {
    expect(matchNames('我喜歡Brand這個', [{ name: 'Brand', aliases: [] }])).toEqual(['Brand'])
  })
  it('collapses whitespace in aliases and text', () => {
    expect(matchNames('see Brand   HK today', [{ name: 'Brand', aliases: ['Brand  HK'] }])).toEqual(['Brand'])
  })
  it('ignores empty aliases', () => {
    expect(matchNames('anything', [{ name: 'X', aliases: ['', '  '] }])).toEqual([])
  })
})

describe('judgePage', () => {
  const base = { title: 'Best tools', brand, competitors: [rival] }

  it('passes a caller timeout to the model call as an abort signal, and none otherwise', async () => {
    const verdict = { page_type: 'listicle', competitors_named: [], brand_named: false, evidence: [], excerpt: 'x' }
    const bounded = caller(verdict)
    await judgePage({ ...base, text: 'Top picks.', timeoutMs: 7_000 }, bounded)
    expect(bounded.mock.calls[0][0].signal).toBeInstanceOf(AbortSignal)
    const unbounded = caller(verdict)
    await judgePage({ ...base, text: 'Top picks.' }, unbounded)
    expect(unbounded.mock.calls[0][0].signal).toBeUndefined()
  })

  it('keeps a deterministically found competitor the model omitted', async () => {
    const r = await judgePage({ ...base, text: 'Top picks: RivalCo and others.' },
      caller({ page_type: 'listicle', competitors_named: [], brand_named: false, evidence: [], excerpt: 'x' }))
    expect(r.competitorsNamed).toEqual(['Rival'])
    expect(r.brandNamed).toBe(false)
  })
  it('drops a model competitor claim whose quote is not in the text', async () => {
    const r = await judgePage({ ...base, text: 'Nothing relevant here.' },
      caller({ page_type: 'review', competitors_named: ['Rival'], brand_named: false, evidence: [{ name: 'Rival', quote: 'Rival is great' }], excerpt: 'x' }))
    expect(r.competitorsNamed).toEqual([])
  })
  it('accepts a brand claim backed by a verbatim quote', async () => {
    const r = await judgePage({ ...base, text: 'We rate the SuperBrand platform highly in this guide.' },
      caller({ page_type: 'guide', competitors_named: [], brand_named: true, evidence: [{ name: 'Brand', quote: 'rate the SuperBrand platform' }], excerpt: 'x' }))
    expect(r.brandNamed).toBe(true)
    expect(r.pageType).toBe('guide')
  })
  it('rejects a verbatim quote that does not mention the brand', async () => {
    const r = await judgePage({ ...base, text: 'Weather was lovely. We rate many platforms highly.' },
      caller({ page_type: 'guide', competitors_named: [], brand_named: true, evidence: [{ name: 'Brand', quote: 'We rate many platforms highly.' }], excerpt: '' }))
    expect(r.brandNamed).toBe(false)
  })
  it('rejects a verbatim competitor quote that does not mention the competitor', async () => {
    const r = await judgePage({ ...base, text: 'Weather was lovely.' },
      caller({ page_type: 'guide', competitors_named: ['Rival'], brand_named: false, evidence: [{ name: 'Rival', quote: 'Weather was lovely.' }], excerpt: '' }))
    expect(r.competitorsNamed).toEqual([])
  })
  it('finds a brand named after the model cap, and sends the model at most 12000 chars', async () => {
    const text = 'x '.repeat(7000) + 'finally Brand appears'
    const call = caller({ page_type: 'other', competitors_named: [], brand_named: false, evidence: [], excerpt: '' })
    const r = await judgePage({ ...base, text }, call)
    expect(r.brandNamed).toBe(true)
    const user = (call as unknown as ReturnType<typeof vi.fn>).mock.calls[0][0].messages[1].content as string
    const sent = user.split('<page_text>\n')[1].split('\n</page_text>')[0]
    expect(sent.length).toBeLessThanOrEqual(12_000)
    expect(user).not.toContain('finally Brand')
  })
  it('rejects a brand claim with no verbatim quote', async () => {
    const r = await judgePage({ ...base, text: 'Unrelated text.' },
      caller({ page_type: 'guide', competitors_named: [], brand_named: true, evidence: [{ name: 'Brand', quote: 'invented' }], excerpt: 'x' }))
    expect(r.brandNamed).toBe(false)
  })
  it('drops a competitor that is not in the given list', async () => {
    const r = await judgePage({ ...base, text: 'Stranger Inc is mentioned.' },
      caller({ page_type: 'news', competitors_named: ['Stranger Inc'], brand_named: false, evidence: [{ name: 'Stranger Inc', quote: 'Stranger Inc is mentioned' }], excerpt: 'x' }))
    expect(r.competitorsNamed).toEqual([])
  })
  it('trims a 900 char excerpt to 500', async () => {
    const r = await judgePage({ ...base, text: 'text' },
      caller({ page_type: 'other', competitors_named: [], brand_named: false, evidence: [], excerpt: 'a'.repeat(900) }))
    expect(r.excerpt).toHaveLength(500)
  })
  it('falls back to other for a page type the model may not choose', async () => {
    const r = await judgePage({ ...base, text: 'text' },
      caller({ page_type: 'owned', competitors_named: [], brand_named: false, evidence: [], excerpt: '' }))
    expect(r.pageType).toBe('other')
  })
  it('uses the page_judge label, strict format and temperature 0', async () => {
    const call = caller({ page_type: 'other', competitors_named: [], brand_named: false, evidence: [], excerpt: '' })
    await judgePage({ ...base, text: 'text' }, call)
    const opts = (call as unknown as ReturnType<typeof vi.fn>).mock.calls[0][0]
    expect(opts).toMatchObject({ label: 'outreach.page_judge', temperature: 0, responseFormat: PAGE_JUDGE_FORMAT })
  })
  it('throws on an unparseable reply instead of reading as not named', async () => {
    const call = vi.fn(async () => ({ ...evidence({}), answer: 'nope' })) as unknown as NonNullable<Call>
    await expect(judgePage({ ...base, text: 'text' }, call)).rejects.toThrow()
  })
})
