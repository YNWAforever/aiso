import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/db', () => ({ db: () => { throw new Error('unit tests inject sql') } }))

import { draftPitch, setPitchTargetDismissed, type DraftPitchDeps } from '@/lib/outreach/pitch-draft'
import type { ReadCitedPageResult } from '@/lib/outreach/page-fetch'
import type { OutreachTarget } from '@/lib/outreach/targets'
import type { PitchBrief } from '@/lib/outreach/pitch-brief'
import type { PitchDraft, PitchDraftInput } from '@/lib/outreach/pitch-store'
import type { PitchInput } from '@/lib/outreach/pitch-writer'
import { OUTREACH_MIN_PAGE_TEXT } from '@/lib/pulse/limits'

const SCOPE = { accountId: '10000000-0000-4000-8000-000000000001', clientId: '20000000-0000-4000-8000-000000000001', actorId: '30000000-0000-4000-8000-000000000001' }
const NOW = new Date('2026-12-16T03:00:00Z') // a Wednesday; scan week starts 2026-12-14
const URL_A = 'https://blog.example.com/best-tools'
const Q_ID = '50000000-0000-4000-8000-000000000001'

const target = (over: Partial<OutreachTarget> = {}): OutreachTarget => ({
  url: URL_A, domain: 'example.com', title: 'Best tools', pageType: 'listicle',
  questions: [{ id: Q_ID, question: 'best crm hong kong' }], activeQuestions: 1, platforms: ['chatgpt'],
  competitorsNamed: ['Rival'], brandNamed: false, excerpt: 'stored excerpt', outcome: 'read', checkedAt: null, group: 'gap', ...over,
})

const brief: PitchBrief = { offer: 'A free trial', points: ['Fast setup'], signerName: 'Ann', signerRole: 'Founder', link: null, version: 3, updatedAt: '2026-12-14T00:00:00.000Z' }

const longText = 'x'.repeat(OUTREACH_MIN_PAGE_TEXT + 10)
const readOk = (over: Partial<Extract<ReadCitedPageResult, { outcome: 'read' }>> = {}): ReadCitedPageResult =>
  ({ outcome: 'read', title: 'Best tools', text: longText, links: [], emails: [], finalUrl: URL_A, lang: 'en', ...over })

function setup(opts: {
  targets?: OutreachTarget[]
  competitorDomains?: string[]
  brief?: PitchBrief | null
  claim?: boolean
  read?: ReadCitedPageResult
  writer?: (input: PitchInput) => Promise<unknown>
  questionLanguage?: string | null
  deadlineAt?: number
  facts?: () => Promise<{ sourceLabel: string; question: string; answer: string }[]>
  used?: number
} = {}) {
  const sqlCalls: string[] = []
  const sql = ((strings: TemplateStringsArray) => {
    sqlCalls.push(strings.join('?'))
    return Promise.resolve(opts.questionLanguage === undefined ? [] : [{ language: opts.questionLanguage }])
  }) as unknown as DraftPitchDeps['sql']
  const readPage = vi.fn(async () => opts.read ?? readOk())
  const writePitch = vi.fn(async (input: PitchInput) => (opts.writer ? opts.writer(input) : {
    subject: 'Hello', body: 'Body', language: input.language, usedClaims: ['Fast setup'], model: 'm', costUsd: 0.001,
  }))
  const saveDraft = vi.fn(async (_sql: unknown, _scope: unknown, draft: PitchDraftInput): Promise<PitchDraft> => ({
    ...draft, status: 'drafted', pitchedAt: null, draftedAt: NOW.toISOString(), editedAt: null,
  }))
  const discoverContact = vi.fn(async () => ({ email: 'editor@example.com', source: 'page' as const, foundOn: URL_A }))
  const claimSlot = vi.fn(async () => opts.claim ?? true)
  const deps: Partial<DraftPitchDeps> = {
    sql,
    now: () => NOW,
    loadTargets: (async () => ({ weeks: [], activeQuestions: 1, runsCompleted: 1, targets: opts.targets ?? [target()] })) as unknown as DraftPitchDeps['loadTargets'],
    loadContext: async () => ({
      brand: { name: 'Acme', aliases: [] },
      competitors: [{ name: 'Rival', aliases: [], domains: opts.competitorDomains ?? [] }],
      ownedDomains: ['acme.com'],
    }),
    loadBrief: async () => (opts.brief === undefined ? brief : opts.brief),
    loadFacts: opts.facts ?? (async () => [{ sourceLabel: 'FAQ', question: 'Q1', answer: 'A1' }]),
    claimSlot,
    attemptsUsed: async () => opts.used ?? 1,
    readPage: readPage as unknown as DraftPitchDeps['readPage'],
    readDeps: { fetcherFor: vi.fn(), robotsFetcher: vi.fn(), robots: vi.fn(), robotsCache: new Map() } as unknown as DraftPitchDeps['readDeps'],
    discoverContact: discoverContact as unknown as DraftPitchDeps['discoverContact'],
    writePitch: writePitch as unknown as DraftPitchDeps['writePitch'],
    saveDraft: saveDraft as unknown as DraftPitchDeps['saveDraft'],
    deadlineAt: opts.deadlineAt ?? NOW.getTime() + 45_000,
  }
  return { deps, readPage, writePitch, saveDraft, discoverContact, claimSlot, sqlCalls }
}

describe('draftPitch', () => {
  it('refuses a URL that is not a current target', async () => {
    const s = setup()
    expect(await draftPitch(SCOPE, 'https://other.example.org/page', s.deps)).toEqual({ ok: false, error: 'NOT_A_TARGET' })
    expect(await draftPitch(SCOPE, 'not a url', s.deps)).toEqual({ ok: false, error: 'NOT_A_TARGET' })
    expect(s.claimSlot).not.toHaveBeenCalled()
  })

  it('matches the stored target after normalising the URL', async () => {
    const s = setup()
    const r = await draftPitch(SCOPE, 'https://www.blog.example.com/best-tools/?utm_source=x#top', s.deps)
    expect(r.ok).toBe(true)
  })

  it("refuses a competitor's domain even if stored as a target", async () => {
    const s = setup({ competitorDomains: ['www.example.com'] })
    expect(await draftPitch(SCOPE, URL_A, s.deps)).toEqual({ ok: false, error: 'NOT_A_TARGET' })
    expect(s.claimSlot).not.toHaveBeenCalled()
  })

  it("refuses the brand's own domain", async () => {
    const own = 'https://news.acme.com/post'
    const s = setup({ targets: [target({ url: own, domain: 'acme.com' })] })
    expect(await draftPitch(SCOPE, own, s.deps)).toEqual({ ok: false, error: 'NOT_A_TARGET' })
  })

  it('PITCH_BRIEF_REQUIRED without a brief, before any slot is claimed', async () => {
    const s = setup({ brief: null })
    expect(await draftPitch(SCOPE, URL_A, s.deps)).toEqual({ ok: false, error: 'PITCH_BRIEF_REQUIRED' })
    expect(s.claimSlot).not.toHaveBeenCalled()
  })

  it('DRAFT_LIMIT_REACHED with resetsAt when the slot claim fails', async () => {
    const s = setup({ claim: false })
    expect(await draftPitch(SCOPE, URL_A, s.deps)).toEqual({ ok: false, error: 'DRAFT_LIMIT_REACHED', resetsAt: '2026-12-21T00:00:00.000Z' })
    expect(s.claimSlot).toHaveBeenCalledWith(expect.anything(), { accountId: SCOPE.accountId, clientId: SCOPE.clientId }, '2026-12-14')
    expect(s.readPage).not.toHaveBeenCalled()
    expect(s.writePitch).not.toHaveBeenCalled()
  })

  it('a slot-claim database error propagates (the route answers 503), not DRAFT_LIMIT_REACHED', async () => {
    const s = setup()
    s.claimSlot.mockRejectedValueOnce(new Error('db down'))
    await expect(draftPitch(SCOPE, URL_A, s.deps)).rejects.toThrow('db down')
    expect(s.writePitch).not.toHaveBeenCalled()
  })

  it('does not call the writer when no time is left to write and save', async () => {
    const s = setup({ deadlineAt: NOW.getTime() + 3_000 })
    expect(await draftPitch(SCOPE, URL_A, s.deps)).toEqual({ ok: false, error: 'DRAFT_FAILED' })
    expect(s.writePitch).not.toHaveBeenCalled()
    expect(s.saveDraft).not.toHaveBeenCalled()
  })

  it('does not fetch a robots-disallowed target but still tries the contact page', async () => {
    const s = setup({ targets: [target({ outcome: 'disallowed', excerpt: null })] })
    const r = await draftPitch(SCOPE, URL_A, s.deps)
    expect(s.readPage).not.toHaveBeenCalled()
    expect(s.discoverContact).toHaveBeenCalledWith({ url: URL_A, read: null }, expect.objectContaining({ readPage: expect.any(Function) }))
    expect(r.ok && r.draft.pageRead).toBe(false)
  })

  it('reads the target with links extracted and a bounded timeout', async () => {
    const s = setup()
    await draftPitch(SCOPE, URL_A, s.deps)
    expect(s.readPage).toHaveBeenCalledWith(URL_A, expect.objectContaining({ extract: 'links', timeoutMs: 15_000 }))
    expect(s.writePitch.mock.calls[0][0].target.pageText).toBe(longText)
    expect(s.saveDraft.mock.calls[0][2].pageRead).toBe(true)
  })

  it('drafts from stored data when the page cannot be read', async () => {
    const s = setup({ read: { outcome: 'blocked' } })
    const r = await draftPitch(SCOPE, URL_A, s.deps)
    expect(r.ok && r.draft.pageRead).toBe(false)
    const input = s.writePitch.mock.calls[0][0]
    expect(input.target.pageText).toBeNull()
    expect(input.target.excerpt).toBe('stored excerpt')
  })

  it('treats a short page as not read, but still hands its links and emails to contact discovery', async () => {
    const short = readOk({ text: 'tiny', emails: ['editor@example.com'] })
    const s = setup({ read: short })
    const r = await draftPitch(SCOPE, URL_A, s.deps)
    expect(r.ok && r.draft.pageRead).toBe(false)
    expect(s.writePitch.mock.calls[0][0].target.pageText).toBeNull()
    expect(s.discoverContact).toHaveBeenCalledWith({ url: URL_A, read: short }, expect.anything())
  })

  it('a failed writer saves nothing and returns DRAFT_FAILED', async () => {
    const s = setup({ writer: async () => { throw new Error('unusable') } })
    expect(await draftPitch(SCOPE, URL_A, s.deps)).toEqual({ ok: false, error: 'DRAFT_FAILED' })
    expect(s.saveDraft).not.toHaveBeenCalled()
  })

  it('skips the page read when under 25 s remain', async () => {
    const s = setup({ deadlineAt: NOW.getTime() + 24_999 })
    const r = await draftPitch(SCOPE, URL_A, s.deps)
    expect(s.readPage).not.toHaveBeenCalled()
    expect(r.ok && r.draft.pageRead).toBe(false)
    expect(s.writePitch.mock.calls[0][0].timeoutMs).toBe(24_999 - 3000)
  })

  it('passes zh-HK when the page lang is zh-HK', async () => {
    const s = setup({ read: readOk({ lang: 'zh-HK', text: longText }), questionLanguage: 'en' })
    await draftPitch(SCOPE, URL_A, s.deps)
    expect(s.writePitch.mock.calls[0][0].language).toBe('zh-HK')
  })

  it("falls back to the first citing question's language, read through an account-filtered query", async () => {
    const s = setup({ read: { outcome: 'timeout' }, questionLanguage: 'zh-HK' })
    await draftPitch(SCOPE, URL_A, s.deps)
    expect(s.writePitch.mock.calls[0][0].language).toBe('zh-HK')
    const q = s.sqlCalls.find(c => c.includes('prompt_bank'))
    expect(q).toMatch(/join clients/)
    expect(q).toMatch(/account_id/)
  })

  it('drafts with no facts when the facts cannot be loaded', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    const s = setup({ facts: async () => { throw new Error('down') } })
    const r = await draftPitch(SCOPE, URL_A, s.deps)
    expect(r.ok).toBe(true)
    expect(s.writePitch.mock.calls[0][0].facts).toEqual([])
    expect(err).toHaveBeenCalledTimes(1)
    err.mockRestore()
  })

  it('saves the contact, brief version and writer output, and reports attempts left', async () => {
    const s = setup({ used: 7 })
    const r = await draftPitch(SCOPE, URL_A, s.deps)
    expect(s.saveDraft.mock.calls[0][2]).toMatchObject({
      url: URL_A, contactEmail: 'editor@example.com', contactSource: 'page', contactFoundOn: URL_A,
      subject: 'Hello', body: 'Body', language: 'en', usedClaims: ['Fast setup'], briefVersion: 3, model: 'm', costUsd: 0.001,
    })
    expect(s.writePitch.mock.calls[0][0]).toMatchObject({ brand: 'Acme', facts: [{ sourceLabel: 'FAQ', question: 'Q1', answer: 'A1' }] })
    expect(r.ok && r.attemptsLeft).toBe(13)
  })

  it('throws (the route answers 503) when the save fails after the claim', async () => {
    const s = setup()
    s.saveDraft.mockRejectedValueOnce(new Error('db down'))
    await expect(draftPitch(SCOPE, URL_A, s.deps)).rejects.toThrow('db down')
  })
})

describe('setPitchTargetDismissed', () => {
  const dismissDeps = (opts: Parameters<typeof setup>[0] = {}) => {
    const s = setup(opts)
    const setDismissed = vi.fn(async () => {})
    return { deps: { sql: s.deps.sql, now: s.deps.now, loadTargets: s.deps.loadTargets, loadContext: s.deps.loadContext, setDismissed }, setDismissed, s }
  }

  it.each([true, false])('records dismissed=%s for a current target with no draft, using no slot or model', async dismissed => {
    const { deps, setDismissed, s } = dismissDeps()
    expect(await setPitchTargetDismissed(SCOPE, 'https://www.blog.example.com/best-tools/', dismissed, deps))
      .toEqual({ ok: true, url: URL_A, dismissed })
    expect(setDismissed).toHaveBeenCalledWith(deps.sql, { accountId: SCOPE.accountId, clientId: SCOPE.clientId }, SCOPE.actorId, URL_A, dismissed)
    expect(s.claimSlot).not.toHaveBeenCalled()
    expect(s.writePitch).not.toHaveBeenCalled()
  })

  it('refuses a url that is not a current target, or sits on a competitor domain', async () => {
    const a = dismissDeps()
    expect(await setPitchTargetDismissed(SCOPE, 'https://other.example.org/page', true, a.deps)).toEqual({ ok: false, error: 'NOT_A_TARGET' })
    expect(await setPitchTargetDismissed(SCOPE, 'not a url', true, a.deps)).toEqual({ ok: false, error: 'NOT_A_TARGET' })
    expect(a.setDismissed).not.toHaveBeenCalled()
    const b = dismissDeps({ competitorDomains: ['www.example.com'] })
    expect(await setPitchTargetDismissed(SCOPE, URL_A, true, b.deps)).toEqual({ ok: false, error: 'NOT_A_TARGET' })
    expect(b.setDismissed).not.toHaveBeenCalled()
  })

  it('lets a write failure throw', async () => {
    const { deps } = dismissDeps()
    deps.setDismissed.mockRejectedValue(new Error('down'))
    await expect(setPitchTargetDismissed(SCOPE, URL_A, true, deps)).rejects.toThrow('down')
  })
})
