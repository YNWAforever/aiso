import { beforeEach, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { randomUUID } from 'node:crypto'
import { createTranslator } from 'next-intl'
import en from '@/messages/en.json'
import zh from '@/messages/zh-HK.json'
import { changeImprovement } from '@/app/[lang]/dashboard/[clientId]/studio/improvements/actions'
import { renderWithIntl } from '@/__tests__/helpers/intl'
import { BuyerSectionEditor, BuyerSectionHandoff } from '@/components/dashboard/StudioBuyerSection'
import { initialSectionDraft, sectionHtml } from '@/lib/conversation-studio/buyer-section'
import { createSection, inspectHtml, placementCurrent, sectionCheck } from '@/lib/conversation-studio/page-inspection'
import { changeBuyerSection, inspectJourney } from '@/lib/conversation-studio/section-actions'
import { type Improvement } from '@/lib/conversation-studio/page-improvements'

const state = vi.hoisted(() => ({ fetch: vi.fn(), save: vi.fn(), approve: vi.fn(), check: vi.fn(), read: vi.fn(), attach: vi.fn() }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw new Error(url) } }))
vi.mock('next-intl/server', () => ({ getTranslations: async ({ locale }: { locale: string }) =>
  createTranslator({ locale, messages: locale === 'en' ? en : zh, namespace: 'studioImprovements' }) }))
vi.mock('@/lib/conversation-studio/secondary', () => ({ requireStudioBrand: async () => ({ accountId: scope.accountId, brand: { domain }, profile: { id: 'owner' } }) }))
vi.mock('@/lib/work-items/service', () => ({
  readAuthenticatedDraft: async () => ({ item: { notes: '', action: 'manual', title: 'Offer page', revision: 1 } }),
  editAuthenticatedDraft: state.attach, WorkItemServiceError: class extends Error {},
}))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/security/public-url', () => ({ createPublicUrlFetcher: () => state.fetch }))
vi.mock('@/lib/conversation-studio/page-improvements', () => ({
  saveSection: state.save, approveSection: state.approve, recordSectionCheck: state.check, readImprovement: state.read,
}))
const domain = 'food.example', target = `https://${domain}/`, source = target + 'trial'
const question = 'How do I order a trial pack?'
const terms = 'The first trial pack is free, one per household.', fee = 'Delivery costs HK$40.'
const published = `${terms} ${fee}`, label = 'View trial packs', blocks = `<p>${terms}</p><p>${fee}</p>`
const underHeading = (content: string) => `<main><h1>Our food</h1><section id="trial"><h2>Order a trial pack</h2>${content}</section></main>`
const offer = `<main><h1>Trial packs</h1>${blocks}</main>`
const page = (html: string) => inspectHtml(html, target, question)
const plan = (html: string) => createSection(page(html), inspectHtml(offer, source, question), question)!
const scope = { accountId: 'account', clientId: 'brand' }
let live: string
beforeEach(() => {
  vi.clearAllMocks()
  live = underHeading(blocks)
  state.fetch.mockImplementation(async (url: string) => new Response(url === source ? offer : live, { headers: { 'content-type': 'text/html' } }))
})

it('adds only a link beside a published answer, including exact localized wording', () => {
  for (const existing of [blocks, `<p>${initialSectionDraft(plan(underHeading('')), 'zh-HK').answer}</p>`]) {
    const section = plan(underHeading(existing))
    const draft = initialSectionDraft(section, 'en')
    expect(draft.answer).toBe(existing.replaceAll('</p><p>', ' ').slice(3, -4))
    expect(sectionHtml(section, { ...draft, linkLabel: 'A & B' }, source)).toBe(`<a href="${source}">A &amp; B</a>`)
    expect(placementCurrent(page(underHeading(existing)), section, source)).toBe(true)
    expect(placementCurrent(page(underHeading('') + existing), section, source)).toBe(false)
    expect(placementCurrent(page(underHeading(existing + '<a href="/trial">Read more</a>')), section, source)).toBe(false)
  }
})

it('keeps the answer immutable during save, rewrite and approval, then verifies both pieces under the heading', async () => {
  const inspection = await inspectJourney(target, source, domain, question, 'trials', 'zh-HK')
  const section = inspection.section!
  const item = { id: 'item', selection: null, inspection, question, goal: 'trials' } as Improvement
  const run = (action: string, current = item) => {
    const form = new FormData()
    for (const [key, value] of Object.entries({ action, answer: 'Forged replacement', linkLabel: label })) form.set(key, value)
    return changeBuyerSection(scope, current, form, domain, 'owner')
  }
  const draft = { answer: published, linkLabel: label }
  await run('saveSection')
  expect(state.save).toHaveBeenCalledWith(scope, item, draft)
  expect(await run('rewriteSection')).toBe('invalid')
  live = underHeading('<p>New wording</p>')
  expect(await run('approveSection')).toBe('placementChanged')
  live = underHeading(blocks)
  await run('approveSection')
  expect(state.approve).toHaveBeenCalledWith(scope, item, draft, 'owner')
  const approved = { ...item, selection: 0, approved_section: draft }
  await run('verifySection', approved)
  expect(state.check).toHaveBeenLastCalledWith(scope, approved, 'answerOnly', { state: 'current' })
  const anchor = `<a href="${source}">${label}</a>`
  live = underHeading(blocks + anchor)
  await run('verifySection', approved)
  expect(state.check).toHaveBeenLastCalledWith(scope, approved, 'found', { state: 'current' })
  expect(sectionCheck(page(underHeading(blocks) + `<footer>${anchor}</footer>`), section, draft, source)).toBe('answerOnly')
  expect(sectionCheck(page(underHeading(anchor)), section, draft, source)).toBe('linkOnly')
  expect(sectionCheck(page(underHeading(blocks + anchor + anchor)), section, draft, source)).toBe('linkConflict')
  expect(sectionCheck(page(underHeading(blocks + '<a href="/trial">More</a>')), section, draft, source)).toBe('linkConflict')
})

it('shows just the link in the CMS copy and preserves the full edit for a legacy proposal', () => {
  const section = plan(underHeading(blocks)), draft = { answer: published, linkLabel: label }
  for (const locale of ['en', 'zh-HK']) {
    const editor = renderWithIntl(createElement(BuyerSectionEditor, {
      action: async () => '', id: 'item', revision: 1, proposal: section, source, saved: draft,
      locale, canRewrite: true, requestId: 'request', rewriteState: null,
    }), locale)
    expect(editor).toContain('name="linkLabel"')
    expect(editor).not.toContain('name="answer"')
    expect(editor).not.toContain('name="language"')
    const handoff = renderWithIntl(createElement(BuyerSectionHandoff, { proposal: section, draft, source, target }), locale)
    expect(handoff).toContain(`${label}\n${source}</pre>`)
    expect(handoff).not.toContain(published)
  }
  const legacy = { placement: section.placement, passages: section.passages, linkLabel: label, reuseLink: false }
  expect(sectionHtml(legacy, draft, source)).toBe(`<p>${published}</p>\n<p><a href="${source}">${label}</a></p>`)
  expect(placementCurrent(page(underHeading('')), legacy, source)).toBe(true)
  expect(placementCurrent(page(underHeading(blocks)), legacy, source)).toBe(false)
})

it.each([['en', en], ['zh-HK', zh]] as const)('attaches only the approved anchor to a %s work item', async (locale, messages) => {
  const id = randomUUID(), workId = randomUUID(), section = plan(live)
  const linkLabel = 'Trial <packs> & prices'
  state.read.mockResolvedValue({
    id, revision: 1, selection: 0, approved_text: published, approved_section: { answer: published, linkLabel }, question,
    inspection: { section, target, source, findings: [] },
  })
  const form = new FormData()
  for (const [key, value] of Object.entries({ id, revision: '1', workItem: workId, workRevision: '1', action: 'attach' })) form.set(key, value)
  await expect(changeImprovement(locale, scope.clientId, '', form)).rejects.toThrow(`/work-items/${workId}/versions`)
  const request = state.attach.mock.lastCall![2] as Request
  const { notes } = await request.json()
  expect(notes).toContain(messages.studioImprovements.linkEdit.keepAnswer)
  expect(notes).toContain(`<a href="${source}">Trial &lt;packs&gt; &amp; prices</a>`)
  expect(notes).not.toContain(published)
  const item = await state.read.mock.results[0].value
  state.read.mockResolvedValue({ ...item, section_check: 'placementMissing' })
  expect(await changeImprovement(locale, scope.clientId, '', form)).toBe('placementChanged')
  expect(state.attach).toHaveBeenCalledTimes(1)
})
