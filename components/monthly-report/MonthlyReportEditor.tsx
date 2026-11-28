'use client'
import { startTransition, useLayoutEffect, useRef, useState } from 'react'
import { MONTHLY_NARRATIVE_MAX, normalizeNarrative } from '@/lib/monthly-report/snapshot'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'

type Copy = {
  language: string; narrative: string; save: string; failed: string; brandingRequired: string; invalidNarrative: string
  saveConflict: string; keepEdits: string; useSavedDraft: string
  aiDraft: string; aiDrafting: string; aiDraftNote: string; aiDraftUnavailable: string; aiDraftInvalid: string; aiDraftFirstSave: string; aiDraftSuperseded: string
}

/**
 * Saves a draft (a new version) of the month's report, then re-reads the page.
 * The AI button only fills the textarea: wording becomes a version when the
 * operator saves it, never before.
 */
export function MonthlyReportEditor({ clientId, month, locale, narrative, versionId, copy }: {
  clientId: string; month: string; locale: 'en' | 'zh-HK'; narrative: string | null; versionId: string | null; copy: Copy
}) {
  const router = useRouter()
  const [edits, setEdits] = useState<{ lang: typeof locale; text: string; baseVersionId: string | null; aiVersionId?: string } | null>(null)
  const lang = edits?.lang ?? locale
  const text = edits?.text ?? narrative ?? ''
  const staleEdits = edits !== null && edits.baseVersionId !== versionId && (lang !== locale || normalizeNarrative(text) !== narrative)
  const [busy, setBusy] = useState(false)
  const [drafting, setDrafting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const revision = useRef(0)
  useLayoutEffect(() => {
    revision.current++
  }, [versionId])

  function edit(nextLang: typeof locale, nextText: string) {
    revision.current++
    setEdits(nextLang === locale && nextText === (narrative ?? '') ? null : {
      lang: nextLang, text: nextText, baseVersionId: edits ? edits.baseVersionId : versionId,
    })
    setError(null)
    setNotice(null)
  }

  function resolveConflict(keepEdits: boolean) {
    revision.current++
    setEdits(keepEdits && edits ? { ...edits, baseVersionId: versionId } : null)
    setError(null)
    if (!keepEdits) setNotice(null)
  }

  async function save() {
    if (busy || drafting || staleEdits) return
    const summary = normalizeNarrative(text)
    if (!summary && (versionId || text.trim())) {
      setError(copy.invalidNarrative)
      setNotice(null)
      return
    }
    setBusy(true); setError(null); setNotice(null)
    try {
      const res = await fetch(`/api/clients/${encodeURIComponent(clientId)}/months/${encodeURIComponent(month)}/report`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ locale: lang, narrative: summary ?? undefined, baseVersionId: versionId }),
      })
      const result = await res.json()
      if (res.status === 409 && result?.error === 'STALE_VERSION') {
        setError(copy.saveConflict)
        refreshAfterSave(false)
        return
      }
      if (res.status === 409 && result?.error === 'BRANDING_REQUIRED') {
        setError(copy.brandingRequired)
        setBusy(false)
        return
      }
      if (!res.ok && result?.error === 'INVALID_NARRATIVE') {
        setError(copy.invalidNarrative)
        setBusy(false)
        return
      }
      if (res.status !== 201 || typeof result?.reportId !== 'string' || !Number.isSafeInteger(result.versionNumber) || result.versionNumber < 1) {
        throw new Error('Unconfirmed monthly draft save')
      }
      refreshAfterSave(true)
    } catch {
      setError(copy.failed)
      refreshAfterSave(false)
    }
  }

  function refreshAfterSave(confirmed: boolean) {
    startTransition(() => {
      router.refresh()
      if (confirmed) setEdits(null)
      setBusy(false)
    })
  }
  async function draft() {
    if (busy || drafting || staleEdits || !versionId) return
    const requestedRevision = revision.current
    setDrafting(true); setError(null); setNotice(null)
    let refresh = false
    try {
      const res = await fetch(`/api/clients/${encodeURIComponent(clientId)}/months/${encodeURIComponent(month)}/report/ai-narrative`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ locale: lang, versionId }),
      })
      const result = await res.json()
      if (res.status === 409 && result?.error === 'STALE_VERSION') {
        setNotice(copy.aiDraftSuperseded)
        refresh = true
        return
      }
      if (res.status === 409 && result?.error === 'DRAFT_REQUIRED') { setError(copy.aiDraftFirstSave); return }
      if (!res.ok || result?.code === 'ai_unavailable') { setError(copy.aiDraftUnavailable); return }
      const summary = normalizeNarrative(result?.narrative)
      if (!summary || result.polished !== true || result.code !== 'ai_polished' || result.versionId !== versionId) {
        setError(copy.aiDraftInvalid)
        return
      }
      if (revision.current !== requestedRevision) { setNotice(copy.aiDraftSuperseded); return }
      setEdits({ lang, text: summary, baseVersionId: versionId, aiVersionId: versionId })
      setNotice(copy.aiDraftNote)
    } catch { setError(copy.aiDraftUnavailable) } finally {
      if (refresh) {
        startTransition(() => {
          router.refresh()
          setDrafting(false)
        })
      } else {
        setDrafting(false)
      }
    }
  }
  const pending = busy || drafting
  const draftNotice = edits?.aiVersionId && edits.aiVersionId !== versionId ? copy.aiDraftSuperseded : notice
  return (
    <form className="space-y-3 rounded-lg border border-border p-5" onSubmit={e => { e.preventDefault(); void save() }}>
      <label className="block space-y-1 text-sm">
        <span className="font-medium">{copy.language}</span>
        <select className="block min-h-11 rounded-md border border-border bg-background px-3" value={lang} disabled={busy} onChange={e => edit(e.target.value as typeof locale, text)}>
          <option value="en">English</option>
          <option value="zh-HK">繁體中文</option>
        </select>
      </label>
      <label className="block space-y-1 text-sm">
        <span className="font-medium">{copy.narrative}</span>
        <textarea className="block min-h-32 w-full rounded-md border border-border bg-background p-3" lang={lang} readOnly={busy} maxLength={MONTHLY_NARRATIVE_MAX} value={text} onChange={e => edit(lang, e.target.value)} />
      </label>
      {staleEdits ? <div className="space-y-2">
        <p role="alert" className="text-sm text-tone-danger-fg">{copy.saveConflict}</p>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" className="min-h-11" disabled={pending} onClick={() => resolveConflict(true)}>{copy.keepEdits}</Button>
          <Button type="button" variant="outline" className="min-h-11" disabled={pending} onClick={() => resolveConflict(false)}>{copy.useSavedDraft}</Button>
        </div>
      </div> : null}
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" className="min-h-11" disabled={pending || staleEdits} aria-busy={busy}>{copy.save}</Button>
        <Button type="button" variant="outline" className="min-h-11" disabled={pending || staleEdits || !versionId} aria-busy={drafting}
          title={versionId ? undefined : copy.aiDraftFirstSave} onClick={() => void draft()}>
          {drafting ? copy.aiDrafting : copy.aiDraft}
        </Button>
      </div>
      {draftNotice ? <p role="status" className="text-sm text-muted-foreground">{draftNotice}</p> : null}
      {error && !staleEdits ? <p role="alert" className="text-sm text-tone-danger-fg">{error}</p> : null}
    </form>
  )
}
