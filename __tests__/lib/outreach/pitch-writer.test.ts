import { describe, expect, it, vi } from 'vitest'
import { trimFacts, pitchLanguage, writePitch, type PitchInput } from '@/lib/outreach/pitch-writer'
import {
  OUTREACH_PITCH_FACTS_MAX_ENTRIES, OUTREACH_PITCH_FACTS_MAX_CHARS,
  OUTREACH_PITCH_BODY_MAX, OUTREACH_PITCH_SUBJECT_MAX,
} from '@/lib/pulse/limits'

type Call = NonNullable<Parameters<typeof writePitch>[1]>
const evidence = (payload: unknown) => ({
  answer: typeof payload === 'string' ? payload : JSON.stringify(payload), actualModel: 'openai/gpt-4o-mini',
  requestId: null, promptTokens: 1, completionTokens: 1, costUsd: 0.002, httpStatus: 200,
})
const caller = (payload: unknown) => vi.fn(async (..._a: unknown[]) => evidence(payload)) as unknown as Call & ReturnType<typeof vi.fn>
const good = { subject: 'Hello', body: 'Short body.', used_claims: [] as string[] }

const input = (over: Partial<PitchInput> = {}): PitchInput => ({
  brand: 'Brand',
  brief: { offer: 'Free audit', points: ['Fast setup', 'HK based'], signerName: 'Amy', signerRole: 'Founder', link: null, version: 1, updatedAt: '2026-12-14' },
  facts: [{ sourceLabel: 'Doc', question: 'What do we do?', answer: 'We audit.' }],
  target: { url: 'https://x.test/a', domain: 'x.test', title: 'T', pageType: 'listicle', competitorsNamed: [], questions: [], excerpt: null, pageText: 'text' },
  language: 'en',
  ...over,
})
const msgs = (c: ReturnType<typeof vi.fn>) => (c.mock.calls[0][0] as { messages: { role: string; content: string }[] }).messages

describe('trimFacts', () => {
  it('caps entries and characters', () => {
    const many = Array.from({ length: 60 }, (_, i) => ({ sourceLabel: 's', question: `q${i}`, answer: 'a' }))
    expect(trimFacts(many)).toHaveLength(OUTREACH_PITCH_FACTS_MAX_ENTRIES)
    const big = [1, 2, 3].map(i => ({ sourceLabel: 's', question: `q${i}`, answer: 'x'.repeat(2500) }))
    const out = trimFacts(big)
    expect(out.length).toBe(2)
    expect(out.reduce((n, f) => n + f.question.length + f.answer.length, 0)).toBeLessThanOrEqual(OUTREACH_PITCH_FACTS_MAX_CHARS)
  })
})

describe('pitchLanguage', () => {
  it('uses the page language first (declared, then detected from text), the question language only when the page gives none, else en', () => {
    expect(pitchLanguage({ pageLang: 'zh-Hant', pageText: 'abc', questionLanguage: 'en' })).toBe('zh-HK')
    expect(pitchLanguage({ pageLang: null, pageText: '我們提供最好的服務 ab', questionLanguage: 'en' })).toBe('zh-HK')
    expect(pitchLanguage({ pageLang: 'en', pageText: 'plain english 12345 中', questionLanguage: 'zh-HK' })).toBe('en')
    expect(pitchLanguage({ pageLang: 'en-GB', pageText: null, questionLanguage: 'zh-HK' })).toBe('en')
    expect(pitchLanguage({ pageLang: 'en', pageText: '我們提供香港中小企最好的項目管理服務', questionLanguage: 'en' })).toBe('zh-HK')
    expect(pitchLanguage({ pageLang: null, pageText: 'This guide compares project management tools for growing teams in Asia.', questionLanguage: 'zh-HK' })).toBe('en')
    expect(pitchLanguage({ pageLang: null, pageText: 'short', questionLanguage: 'zh-HK' })).toBe('zh-HK')
    expect(pitchLanguage({ pageLang: '', pageText: null, questionLanguage: 'zh-HK' })).toBe('zh-HK')
    expect(pitchLanguage({ pageLang: 'en', pageText: 'plain english', questionLanguage: 'en' })).toBe('en')
    expect(pitchLanguage({ pageLang: null, pageText: null, questionLanguage: null })).toBe('en')
  })
})

describe('writePitch', () => {
  it('the system prompt forbids invented claims and fences page text', async () => {
    const c = caller(good)
    await writePitch(input(), c)
    const [sys, user] = msgs(c)
    expect(sys.role).toBe('system')
    expect(sys.content).toContain('never state a number')
    expect(user.content).toContain('<page_text>')
    expect(user.content).toContain('<brand_facts>')
    expect(user.content).toContain('<brief>')
    expect(sys.content).toContain('<page_meta>')
    const meta = String(user.content).split('<page_meta>')[1].split('</page_meta>')[0]
    expect(meta).toContain(`Title: ${input().target.title ?? '(none)'}`)
    expect(meta).toContain('Competitors named on the page:')
    expect(String(user.content).split('<page_meta>')[0]).not.toContain('Competitors named')
  })
  it('listicle and review targets get different angles', async () => {
    const a = caller(good); await writePitch(input(), a)
    const b = caller(good); await writePitch(input({ target: { ...input().target, pageType: 'review' } }), b)
    expect(msgs(a)[1].content).toContain('page type: listicle')
    expect(msgs(b)[1].content).toContain('page type: review')
    expect(msgs(a)[0].content).toContain('listicle')
    expect(msgs(a)[0].content).toContain('trial or demo')
  })
  it('rejects a body over 4000 chars and an empty subject', async () => {
    await expect(writePitch(input(), caller({ ...good, body: 'x'.repeat(OUTREACH_PITCH_BODY_MAX + 1) }))).rejects.toThrow('pitch writer returned an unusable draft')
    await expect(writePitch(input(), caller({ ...good, subject: '  ' }))).rejects.toThrow('pitch writer returned an unusable draft')
    await expect(writePitch(input(), caller({ ...good, subject: 'x'.repeat(OUTREACH_PITCH_SUBJECT_MAX + 1) }))).rejects.toThrow('unusable')
    await expect(writePitch(input(), caller('not json'))).rejects.toThrow('unusable')
  })
  it('keeps only usedClaims that appear in the brief or facts', async () => {
    const out = await writePitch(input(), caller({ ...good, used_claims: ['fast setup', 'Invented award', 'What do we do?'] }))
    expect(out.usedClaims).toEqual(['fast setup', 'What do we do?'])
    expect(out.model).toBe('openai/gpt-4o-mini')
    expect(out.costUsd).toBe(0.002)
  })
  it('writes Chinese for a zh-HK target', async () => {
    const c = caller(good)
    const out = await writePitch(input({ language: 'zh-HK' }), c)
    expect(msgs(c)[1].content).toContain('Language: Traditional Chinese (Hong Kong)')
    expect(out.language).toBe('zh-HK')
  })
})
