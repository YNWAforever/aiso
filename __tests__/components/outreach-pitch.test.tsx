import { afterEach, describe, expect, it, vi } from 'vitest'

import { copyPitch, pitchClipboardText } from '@/components/dashboard/PitchDraftPanel'
import { OutreachTargets, OutreachTargetsView, pickTopN, type OutreachTargetsPayload, type PitchView } from '@/components/dashboard/OutreachTargets'
import { renderWithIntl } from '@/__tests__/helpers/intl'
import type { PitchDraft } from '@/lib/outreach/pitch-store'
import type { OutreachTarget } from '@/lib/outreach/targets'
import en from '@/messages/en.json'
import zh from '@/messages/zh-HK.json'

type Row = OutreachTarget & { draft?: PitchDraft | null; dismissed?: boolean }

const target = (over: Partial<Row> = {}): Row => ({
  url: 'https://best.example/top-banks', domain: 'best.example', title: 'Top banks in Hong Kong', pageType: 'listicle',
  questions: [{ id: 'q1', question: 'Best bank?' }], activeQuestions: 5,
  platforms: ['perplexity-s'], competitorsNamed: ['HSBC'], brandNamed: false, excerpt: null,
  outcome: 'read', checkedAt: '2026-12-01T00:00:00.000Z', group: 'gap', draft: null, dismissed: false, ...over,
})
const draft = (over: Partial<PitchDraft> = {}): PitchDraft => ({
  url: 'https://best.example/top-banks', contactEmail: 'editor@best.example', contactSource: 'page', contactFoundOn: 'https://best.example/top-banks',
  subject: 'Could Acme be considered for your list?', body: 'Hello,\n\nWe would love to be considered.', language: 'en',
  usedClaims: ['brief point 1', 'Cantonese support'], briefVersion: 2, pageRead: true, status: 'drafted',
  pitchedAt: null, draftedAt: '2026-12-14T01:00:00.000Z', editedAt: null, ...over,
})
const payload = (targets: Row[], briefVersion: number | null = 2): OutreachTargetsPayload => ({
  targets, state: 'ready', weeks: ['2026-12-07'], activeQuestions: 5, total: targets.length, page: 1, pageSize: 50,
  pitch: { briefVersion, attemptsLeft: 17, topN: 5 },
})
const pitchView = (over: Partial<PitchView> = {}): PitchView => ({
  showDismissed: false, onToggleDismissed: () => {}, inFlight: new Set(), rowErrors: {},
  onDraft: () => {}, onPatch: async () => ({ ok: true }), onSetDismissed: async () => true, onTopN: () => {}, run: null, runResult: null, limitResetsAt: null, ...over,
})
const view = (data: OutreachTargetsPayload, pitch: PitchView = pitchView(), locale = 'en') =>
  renderWithIntl(<OutreachTargetsView data={data} clientId="c1" lang={locale} onMore={() => {}} pitch={pitch} />, locale)

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe('pitch area on the outreach targets tab', () => {
  it('shows the brief prompt instead of buttons when no brief', () => {
    const html = view(payload([target()], null))
    expect(html).toContain('Write your pitch brief to start drafting')
    expect(html).not.toContain('Draft pitch for')
    expect(html).not.toMatch(/<button[^>]*>Draft the top 5/)
  })

  it('offers a uniquely named draft button per row, disabled while that row is in flight', () => {
    const html = view(payload([target(), target({ url: 'https://other.example/x', domain: 'other.example', title: null })]), pitchView({ inFlight: new Set(['https://best.example/top-banks']) }))
    const button = (name: string) => html.match(new RegExp(`<button[^>]*aria-label="Draft pitch for ${name}"[^>]*>`))?.[0] ?? ''
    expect(button('Top banks in Hong Kong')).toContain('disabled=""')
    expect(button('other\\.example')).toMatch(/^<button/)
    expect(button('other\\.example')).not.toContain('disabled=""')
    expect(html).toContain('Drafting…')
    expect(html).toContain('17 of 20 draft attempts left this week')
    expect(html).toContain('Draft the top 5')
  })

  it('renders the draft with address source and Based on', () => {
    const html = view(payload([target({ draft: draft() })]))
    expect(html).toContain('value="editor@best.example"')
    expect(html).toContain('found on the page')
    expect(html).toContain('Could Acme be considered for your list?')
    expect(html).toContain('Based on: brief point 1, Cantonese support')
    for (const name of ['Redraft for', 'Copy pitch for', 'Mark as pitched for', 'Dismiss for', 'Save changes for']) expect(html).toContain(`${name} Top banks in Hong Kong`)
    // Labelled textareas.
    expect(html).toMatch(/<label[^>]*for="([^"]+)"[^>]*>Subject<\/label>[\s\S]*<textarea[^>]*id="\1"/)
    expect(html).toMatch(/<label[^>]*for="([^"]+)"[^>]*>Body<\/label>[\s\S]*<textarea[^>]*id="\1"/)
    const typed = view(payload([target({ draft: draft({ contactSource: 'member', contactFoundOn: null }) })]))
    expect(typed).toContain('typed by you')
    const contact = view(payload([target({ draft: draft({ contactSource: 'contact_page' }) })]))
    expect(contact).toContain('found on the contact page')
    const none = view(payload([target({ draft: draft({ contactEmail: null, contactSource: null, contactFoundOn: null }) })]))
    expect(none).toContain('No address found')
  })

  it('shows Undo for a pitched draft and Restore for a dismissed one', () => {
    expect(view(payload([target({ draft: draft({ status: 'pitched', pitchedAt: '2026-12-14T02:00:00.000Z' }) })]))).toContain('Undo for Top banks in Hong Kong')
    const html = view(payload([target({ draft: draft(), dismissed: true })]), pitchView({ showDismissed: true }))
    expect(html).toContain('Restore for Top banks in Hong Kong')
    expect(html).not.toContain('Dismiss for Top banks in Hong Kong')
  })

  it('offers Dismiss on a row with no draft, with or without a brief, and Restore once dismissed', () => {
    expect(view(payload([target()]))).toContain('Dismiss for Top banks in Hong Kong')
    const noBrief = view(payload([target()], null))
    expect(noBrief).toContain('Write your pitch brief to start drafting')
    expect(noBrief).toContain('Dismiss for Top banks in Hong Kong')
    const restored = view(payload([target({ dismissed: true })], null), pitchView({ showDismissed: true }))
    expect(restored).toContain('Restore for Top banks in Hong Kong')
    expect(restored).toMatch(/<button[^>]*aria-pressed="true"[^>]*>Show dismissed \(1\)/)
  })

  it('Copy pitch writes Subject + blank line + body', async () => {
    expect(pitchClipboardText('Hi there', 'Line one\nLine two')).toBe('Subject: Hi there\n\nLine one\nLine two')
    const writeText = vi.fn(async () => {})
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    await expect(copyPitch('Hi there', 'Body')).resolves.toBe(true)
    expect(writeText).toHaveBeenCalledWith('Subject: Hi there\n\nBody')
    vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn(async () => { throw new Error('denied') }) } })
    await expect(copyPitch('a', 'b')).resolves.toBe(false)
  })

  it('shows older-brief and not-re-read notes', () => {
    const html = view(payload([target({ draft: draft({ briefVersion: 1, pageRead: false }) })], 2))
    expect(html).toContain('Written from an older brief')
    expect(html).toContain('Drafted without re-reading the page')
    const fresh = view(payload([target({ draft: draft() })], 2))
    expect(fresh).not.toContain('Written from an older brief')
    expect(fresh).not.toContain('Drafted without re-reading the page')
  })

  it('dismissed rows hide until Show dismissed', () => {
    const rows = [target({ url: 'https://kept.example/', title: 'Kept page' }), target({ url: 'https://gone.example/', title: 'Gone page', dismissed: true })]
    const hidden = view(payload(rows))
    expect(hidden).toContain('Kept page')
    expect(hidden).not.toContain('Gone page')
    expect(hidden).toMatch(/<button[^>]*aria-pressed="false"[^>]*>Show dismissed \(1\)/)
    const shown = view(payload(rows), pitchView({ showDismissed: true }))
    expect(shown).toContain('Gone page')
    expect(shown).toMatch(/<button[^>]*aria-pressed="true"[^>]*>Show dismissed \(1\)/)
  })

  it('puts progress and the limit in a polite live region', () => {
    const running = view(payload([target()]), pitchView({ run: { done: 3, total: 5 } }))
    expect(running).toMatch(/aria-live="polite"[^>]*>[\s\S]*Drafting 3 of 5…/)
    expect(running).toMatch(/<button[^>]*disabled=""[^>]*>Draft the top 5/)
    const limited = view(payload([target()]), pitchView({ limitResetsAt: '2026-12-21T00:00:00.000Z' }))
    expect(limited).toContain('Draft limit reached — resets')
    expect(limited).toContain('Dec 21, 2026')
  })

  it('picks the first targets in response order with no draft, not pitched and not dismissed', () => {
    const rows = [
      target({ url: 'https://0.example/', dismissed: true }),
      target({ url: 'https://1.example/' }),
      target({ url: 'https://2.example/', draft: draft({ url: 'https://2.example/' }) }),
      target({ url: 'https://3.example/' }),
      target({ url: 'https://4.example/' }),
      target({ url: 'https://5.example/' }),
      target({ url: 'https://6.example/' }),
      target({ url: 'https://7.example/' }),
    ]
    expect(pickTopN(rows, 5)).toEqual(['https://1.example/', 'https://3.example/', 'https://4.example/', 'https://5.example/', 'https://6.example/'])
  })
})

describe('pitch brief form', () => {
  it('Basic plan sees the brief form disabled', () => {
    const spy = vi.spyOn(globalThis, 'fetch')
    const html = renderWithIntl(<OutreachTargets clientId="c1" lang="en" entitled={false} />)
    expect(html).toContain('Pitch drafts are on the Pro plan')
    expect(html).toMatch(/<fieldset[^>]*disabled=""/)
    expect(html).toContain('What we can offer an editor')
    expect(spy).not.toHaveBeenCalled()
  })
})

describe('pitch copy in zh-HK', () => {
  const flat = (o: unknown, p = ''): string[] => o && typeof o === 'object'
    ? Object.entries(o as Record<string, unknown>).flatMap(([k, v]) => flat(v, p ? `${p}.${k}` : k)) : [p]

  it('zh-HK renders every new string', () => {
    expect(flat(zh.citations.outreach.pitch).sort()).toEqual(flat(en.citations.outreach.pitch).sort())
    const zhPitch = zh.citations.outreach.pitch as Record<string, string>
    const enPitch = en.citations.outreach.pitch as Record<string, string>
    for (const key of Object.keys(enPitch)) expect(zhPitch[key], key).not.toBe(enPitch[key])
    const html = view(payload([target({ draft: draft({ briefVersion: 1, pageRead: false }) })], 2), pitchView(), 'zh-HK')
    for (const key of ['older_brief', 'not_reread', 'source_page', 'subject_label', 'body_label']) expect(html).toContain(zhPitch[key])
    expect(html).not.toContain('Written from an older brief')
  })
})
