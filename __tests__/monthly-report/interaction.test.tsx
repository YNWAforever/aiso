import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Children, isValidElement, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import en from '@/messages/en.json'
import zh from '@/messages/zh-HK.json'

// Event-handler unit harness, not DOM/browser coverage; hooks retain state across explicit renders.
const h = vi.hoisted(() => ({ values: [] as unknown[], cursor: 0, refresh: vi.fn() }))
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useLayoutEffect: vi.fn(),
  useRef(initial: unknown) {
    const index = h.cursor++
    return h.values[index] ??= { current: initial }
  },
  useState(initial: unknown) {
    const index = h.cursor++
    if (!(index in h.values)) h.values[index] = initial
    return [h.values[index], (next: unknown) => { h.values[index] = next }]
  },
}))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: h.refresh }) }))

import { MonthlyReportPublish } from '@/components/monthly-report/MonthlyReportPublish'
import { MonthlyReportEditor } from '@/components/monthly-report/MonthlyReportEditor'

type Element = ReactElement<Record<string, unknown> & { children?: ReactNode }>
function nodes(node: ReactNode): Element[] {
  return Children.toArray(node).flatMap(child => isValidElement(child)
    ? [child as Element, ...nodes((child as Element).props.children)] : [])
}
const clientId = '30000000-0000-4000-8000-000000000001', versionId = '50000000-0000-4000-8000-000000000001'
const link = 'https://fixture.example/en/r/public-fixture?v=1&s=fixture-signature'
const copyFor = (locale: string) => (locale === 'en' ? en : zh).monthlyReport
function publisher(locale = 'en', overrides: Partial<Parameters<typeof MonthlyReportPublish>[0]> = {}) {
  const t = copyFor(locale)
  h.cursor = 0
  return MonthlyReportPublish({ clientId, month: '2026-10', versionId, latestIsPublished: false, shareUrl: link, publishedVersionId: versionId, shareVersion: 1,
    copy: { shared: t.shared, notShared: t.not_shared, revoked: t.sharing_stopped, shareLink: t.share_link, publish: t.publish_latest,
      revoke: t.revoke, failed: t.publish_failed, stale: t.stale, sharingChanged: t.sharing_changed }, ...overrides })
}
function editor(locale: 'en' | 'zh-HK', overrides: Partial<Parameters<typeof MonthlyReportEditor>[0]> = {}) {
  const t = copyFor(locale)
  h.cursor = 0
  return MonthlyReportEditor({ clientId, month: '2026-10', locale, narrative: 'Keep my edited narrative.', versionId,
    copy: { language: t.language, narrative: t.narrative, save: t.save, failed: t.failed,
      brandingRequired: t.branding_required, invalidNarrative: t.invalid_narrative,
       saveConflict: t.save_conflict, keepEdits: t.keep_edits, useSavedDraft: t.use_saved_draft,
      aiDraft: t.ai_draft, aiDrafting: t.ai_drafting, aiDraftNote: t.ai_draft_note, aiDraftUnavailable: t.ai_draft_unavailable,
      aiDraftInvalid: t.ai_draft_invalid, aiDraftFirstSave: t.ai_draft_requires_draft, aiDraftSuperseded: t.ai_draft_superseded }, ...overrides })
}
function click(tree: ReactNode, label: string) {
  const button = nodes(tree).find(node => node.props.children === label && typeof node.props.onClick === 'function')!
  const onClick = button.props.onClick as () => void
  onClick()
}
const submit = (tree: Element) => (tree.props.onSubmit as (event: { preventDefault: () => void }) => void)({ preventDefault: () => {} })

beforeEach(() => { h.values = []; h.cursor = 0; h.refresh.mockReset() })

describe.each(['en', 'zh-HK'] as const)('monthly report interaction in %s', locale => {
  it.each([409, 503, 'network'] as const)('refreshes the reviewed version and shows a publish error for %s', async failure => {
    const fetch = vi.fn()
    if (failure === 'network') fetch.mockRejectedValue(new Error('PRIVATE_NETWORK_SENTINEL'))
    else fetch.mockResolvedValue(new Response('PRIVATE_RESPONSE_SENTINEL', { status: failure }))
    vi.stubGlobal('fetch', fetch)
    click(publisher(locale), copyFor(locale).publish_latest)
    await vi.waitFor(() => expect(h.values[0]).toBeNull())
    expect(fetch).toHaveBeenCalledWith(`/api/clients/${clientId}/months/2026-10/report/publish`, expect.objectContaining({
      method: 'POST', body: JSON.stringify({ versionId, shareVersion: 1 }),
    }))
    const html = renderToStaticMarkup(publisher(locale))
    expect(html).toContain('role="alert"')
    expect(html).toContain(failure === 409 ? copyFor(locale).stale : copyFor(locale).publish_failed)
    expect(html).not.toContain('PRIVATE_')
    expect(h.refresh).toHaveBeenCalledOnce()
    expect(html).toContain(link.replace(/&/g, '&amp;'))
  })

  it('disables publish and revoke while pending, refreshes on success, and renders a read-only share link', async () => {
    let finish!: (response: Response) => void
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(resolve => { finish = resolve })))
    click(publisher(locale), copyFor(locale).publish_latest)
    const pending = nodes(publisher(locale)).filter(node => node.props.onClick)
    expect(pending).toHaveLength(2)
    expect(pending.every(node => node.props.disabled === true)).toBe(true)
    expect(nodes(publisher(locale)).some(node => node.type === 'input')).toBe(false)
    finish(Response.json({ shareUrl: link }))
    await vi.waitFor(() => expect(h.refresh).toHaveBeenCalledOnce())
    expect(h.values[0]).toBeNull()
    expect(nodes(publisher(locale)).filter(node => node.props.onClick).every(node => !node.props.disabled)).toBe(true)
  })

  it('recovers after a failed revoke before a manual retry', async () => {
    const fetch = vi.fn().mockRejectedValueOnce(new Error('PRIVATE_REVOKE_SENTINEL')).mockResolvedValueOnce(Response.json({ revoked: true }))
    vi.stubGlobal('fetch', fetch)
    click(publisher(locale), copyFor(locale).revoke)
    await vi.waitFor(() => expect(h.values[0]).toBeNull())
    expect(renderToStaticMarkup(publisher(locale))).toContain(copyFor(locale).publish_failed)
    expect(h.refresh).toHaveBeenCalledOnce()
    click(publisher(locale), copyFor(locale).revoke)
    await vi.waitFor(() => expect(h.refresh).toHaveBeenCalledTimes(2))
    expect(fetch).toHaveBeenLastCalledWith(`/api/clients/${clientId}/months/2026-10/report/revoke`, expect.objectContaining({ method: 'POST', body: JSON.stringify({ publishedVersionId: versionId, shareVersion: 1 }) }))
  })

  it.each(['BRANDING_REQUIRED', 'INVALID_NARRATIVE', 'unavailable', 'network'])('preserves the draft and surfaces save failure %s', async failure => {
    const fetch = vi.fn()
    if (failure === 'network') fetch.mockRejectedValue(new Error('PRIVATE_SAVE_SENTINEL'))
    else fetch.mockResolvedValue(Response.json({ error: failure }, { status: failure === 'unavailable' ? 503 : 409 }))
    vi.stubGlobal('fetch', fetch)
    submit(editor(locale) as Element)
    await vi.waitFor(() => expect(h.values[1]).toBe(false))
    const tree = editor(locale), html = renderToStaticMarkup(tree)
    const t = copyFor(locale)
    expect(html).toContain(failure === 'BRANDING_REQUIRED' ? t.branding_required : failure === 'INVALID_NARRATIVE' ? t.invalid_narrative : t.failed)
    expect(html).toContain('Keep my edited narrative.')
    expect(html).not.toContain('PRIVATE_')
    expect(h.refresh).toHaveBeenCalledTimes(failure === 'network' || failure === 'unavailable' ? 1 : 0)
    expect(fetch).toHaveBeenCalledWith(`/api/clients/${clientId}/months/2026-10/report`, expect.objectContaining({
      body: JSON.stringify({ locale, narrative: 'Keep my edited narrative.', baseVersionId: versionId }),
    }))
  })

  it('offers only revoke for an old published month and no actions for an already published latest version', () => {
    const old = renderToStaticMarkup(publisher(locale, { canPublish: false }))
    expect(old).toContain(copyFor(locale).revoke)
    expect(old).not.toContain(copyFor(locale).publish_latest)
    const current = renderToStaticMarkup(publisher(locale, { latestIsPublished: true, shareUrl: null }))
    expect(current).not.toContain('<button')
  })

  it('says sharing stopped, not "not shared", once a published link was revoked', () => {
    const html = renderToStaticMarkup(publisher(locale, { shareUrl: null, publishedVersionId: versionId, revoked: true }))
    expect(html).toContain(copyFor(locale).sharing_stopped)
    expect(html).not.toContain(copyFor(locale).not_shared)
    const neverShared = renderToStaticMarkup(publisher(locale, { shareUrl: null, publishedVersionId: null, revoked: false }))
    expect(neverShared).toContain(copyFor(locale).not_shared)
    expect(neverShared).not.toContain(copyFor(locale).sharing_stopped)
  })

  it('fills the textarea with an AI draft but never saves it', async () => {
    const t = copyFor(locale)
    const fetch = vi.fn(async () => Response.json({ narrative: 'AI whispered a reviewed sentence.', polished: true, code: 'ai_polished', versionId }))
    vi.stubGlobal('fetch', fetch)
    click(editor(locale), t.ai_draft)
    await vi.waitFor(() => expect(renderToStaticMarkup(editor(locale))).toContain('AI whispered a reviewed sentence.'))
    await vi.waitFor(() => expect(renderToStaticMarkup(editor(locale))).toContain(t.ai_draft_note))
    expect(fetch).toHaveBeenCalledOnce()
    expect(fetch).toHaveBeenCalledWith(`/api/clients/${clientId}/months/2026-10/report/ai-narrative`, expect.objectContaining({
      method: 'POST', body: JSON.stringify({ locale, versionId }),
    }))
    // A draft is wording, not a version: only the save path advances the report.
    expect(h.refresh).not.toHaveBeenCalled()
  })

  it('keeps the operator text when the AI draft is refused or fails', async () => {
    const t = copyFor(locale)
    const cases = [
      [Response.json({ error: 'DRAFT_REQUIRED' }, { status: 409 }), t.ai_draft_requires_draft],
      [Response.json({ error: 'MONTHLY_REPORT_UNAVAILABLE' }, { status: 503 }), t.ai_draft_unavailable],
      [Response.json({ narrative: 'x', polished: false, code: 'ai_invalid_output' }), t.ai_draft_invalid],
    ] as const
    for (const [response, message] of cases) {
      h.values = []; h.cursor = 0
      vi.stubGlobal('fetch', vi.fn(async () => response.clone()))
      click(editor(locale), t.ai_draft)
      await vi.waitFor(() => expect(nodes(editor(locale)).find(node => node.props.role === 'alert')?.props.children).toBe(message))
      expect(renderToStaticMarkup(editor(locale))).toContain('Keep my edited narrative.')
      expect(h.refresh).not.toHaveBeenCalled()
    }
  })

  it('disables the AI button until the month has a saved draft', () => {
    const html = renderToStaticMarkup(editor(locale, { versionId: null }))
    expect(html).toMatch(new RegExp(`<button[^>]*disabled[^>]*>${copyFor(locale).ai_draft}</button>`))
  })
})
