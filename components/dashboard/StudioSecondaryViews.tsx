'use client'

import { plainWorkTitle } from '@/lib/conversation-studio/plain-title'
import { closeThreadMenu, dismissThreadMenu } from './studio-thread-menu'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { studioDate } from '@/lib/conversation-studio/format-date'
import { ArrowUpRight, Ellipsis, FileText, Lock, MessageSquare } from 'lucide-react'
import { threadFromRecord, useStudioSession, type StudioThread } from '@/components/dashboard/StudioSession'
import { StudioArchiveUndo } from '@/components/dashboard/StudioArchiveUndo'
import { groupThreads, matchesThread, relativeTime, THREAD_SEARCH_LIMIT, threadSkillLabelKey } from '@/lib/conversation-studio/thread-list'
import type { StudioInspectorReads } from '@/lib/conversation-studio/types'
import type { StudioConnection, StudioDriveConnection, StudioOutputs } from '@/lib/conversation-studio/secondary'
import type { StudioDfsBrandSettings } from '@/lib/conversation-studio/dfs-query'
import type { StudioFirecrawlBrandSettings } from '@/lib/conversation-studio/firecrawl-query'
import { buildStudioTools } from '@/lib/conversation-studio/navigation'
import { gscConnectionStatus, type ConnectionTone } from '@/lib/conversation-studio/connection-view'
import { fetchStudioThreads } from '@/lib/conversation-studio/threads-client'
import { StudioConnectAssistant } from '@/components/dashboard/StudioConnectAssistant'
import { StudioSectionHeader } from '@/components/dashboard/StudioSectionHeader'
import type { NavFeatures } from '@/lib/operating-nav'

// The list may hydrate after Next.js has already tried to focus the fragment.
function focusLinkedSearch(input: HTMLInputElement | null) {
  if (input && window.location.hash === `#${input.id}`) input.focus()
}

function focusActions(id: string) {
  const target = document.getElementById(`studio-thread-actions-${id}`) ?? document.getElementById('studio-thread-search')
  target?.focus()
}

function focusWhenReady(selector: string, remaining = 30): void {
  const target = document.querySelector<HTMLElement>(selector)
  if (target) { target.focus(); return }
  if (remaining > 0) requestAnimationFrame(() => focusWhenReady(selector, remaining - 1))
}

export function StudioThreads({ clientId, showTabs = false }: { clientId: string; showTabs?: boolean }) {
  const t = useTranslations('conversationStudio')
  const lang = useLocale()
  const router = useRouter()
  const session = useStudioSession()
  const [query, setQuery] = useState('')
  const [restore, setRestore] = useState<{ pages: number; returnTo: string; actions?: boolean } | null>(null)
  const [announcement, setAnnouncement] = useState('')
  const { historyScope } = session
  // Persist only the controls on this history entry. Every restored page is read
  // again under the active principal, including after reloading the linked answer.
  useLayoutEffect(() => {
    const entry = window.history.state?.studioHistory
    if (!historyScope || entry?.scope !== historyScope || entry.locale !== lang || typeof entry.query !== 'string' ||
      entry.query.length > THREAD_SEARCH_LIMIT || !Number.isSafeInteger(entry.pages) || entry.pages < 1 || typeof entry.returnTo !== 'string') return
    // eslint-disable-next-line react-hooks/set-state-in-effect -- browser history is available only after hydration
    setQuery(entry.query)
    setRestore({ pages: entry.pages, returnTo: entry.returnTo })
  }, [historyScope, lang])
  function rememberSearch(value: string, pages = 1, returnTo = '') {
    if (historyScope) window.history.replaceState({ ...window.history.state, studioHistory: { scope: historyScope, locale: lang, query: value, pages, returnTo } }, '')
  }
  const base = `/${lang}/dashboard/${clientId}/assistant`
  const search = query.trim()
  return <main className="as-page space-y-6"><StudioSectionHeader clientId={clientId} active="threads" showTabs={showTabs} title={t('threadsTitle')} />
    <div className="flex flex-wrap items-end gap-3">
      <button type="button" className="as-button as-primary px-4" onClick={() => { session.setActiveId(null); session.setHomeDraft(''); router.push(base) }}>{t('newThread')}</button>
      <div className="min-w-0 flex-1 space-y-1">
        <label htmlFor="studio-thread-search" className="as-muted as-small block font-semibold">{t('threadSearch.label')}</label>
        <input ref={focusLinkedSearch} id="studio-thread-search" type="search" maxLength={THREAD_SEARCH_LIMIT} value={query} onChange={event => { setQuery(event.target.value); setRestore(null); setAnnouncement(''); rememberSearch(event.target.value) }} className="as-search block w-full min-w-0" />
      </div>
    </div>
    <StudioArchiveUndo />
    <span role="status" className="sr-only">{announcement}</span>
    <HistoryResults key={JSON.stringify([clientId, lang, search, session.historyRevision])} base={base} query={search} restore={restore} onAction={(id, pages, message) => {
      setRestore({ pages, returnTo: id, actions: true })
      setAnnouncement(message)
    }}
      onOpen={(id, pages) => rememberSearch(query, pages, id)} />
    {session.hydrated && <ArchivedDiscussions onRestored={id => setRestore({ pages: 1, returnTo: id })} />}
  </main>
}

function HistoryResults({ base, query, restore, onAction, onOpen }: { onAction: (id: string, pages: number, message: string) => void; base: string; query: string; restore: { pages: number; returnTo: string; actions?: boolean } | null; onOpen: (id: string, pages: number) => void }) {
  const t = useTranslations('conversationStudio')
  const lang = useLocale()
  const router = useRouter()
  const session = useStudioSession()
  const clientId = session.historyClientId
  const requestedPages = restore?.pages ?? 1
  const [page, setPage] = useState({ cursor: null as string | null, number: 1, attempt: 0 })
  const [result, setResult] = useState({ rows: [] as StudioThread[], nextCursor: null as string | null, status: clientId ? 'loading' : 'ready' })
  useEffect(() => {
    if (!clientId) return
    const controller = new AbortController()
    const timer = setTimeout(async () => {
      const response = await fetchStudioThreads(clientId, controller.signal, { query, locale: lang, cursor: page.cursor })
      if (controller.signal.aborted) return
      if (!response.ok) {
        if (response.status === 401 || response.status === 404) setResult({ rows: [], nextCursor: null, status: 'failed' })
        else setResult(previous => ({ ...previous, status: 'failed' }))
        return
      }
      const rows = response.data.threads.map(threadFromRecord)
      setResult(previous => {
        const existing = new Set(previous.rows.map(row => row.id))
        const nextCursor = response.data.nextCursor ?? null
        return { rows: [...previous.rows, ...rows.filter(row => !existing.has(row.id))], nextCursor, status: nextCursor && page.number < requestedPages ? 'loading' : 'ready' }
      })
      if (response.data.nextCursor && page.number < requestedPages) {
        setPage({ cursor: response.data.nextCursor, number: page.number + 1, attempt: 0 })
      }
    }, query && !page.cursor && !page.attempt ? 250 : 0)
    return () => { clearTimeout(timer); controller.abort() }
  }, [clientId, lang, query, page, requestedPages])
  function fetchPage(cursor: string | null, number: number) {
    setResult(previous => ({ ...previous, status: 'loading' }))
    setPage(previous => ({ cursor, number, attempt: previous.attempt + 1 }))
  }
  const returnLink = useRef<HTMLAnchorElement>(null)
  const restoredFocus = useRef(false)
  useEffect(() => {
    if (!restoredFocus.current && restore && result.status === 'ready' && (restore.actions || returnLink.current)) {
      restoredFocus.current = true
      if (restore.actions) focusActions(restore.returnTo)
      else returnLink.current?.focus()
    }
  }, [restore, result.status])
  const skillLabel = (skill: StudioThread['skill']) => {
    const key = threadSkillLabelKey(skill)
    return key ? t(key) : null
  }
  const local = session.threads.filter(thread => (!clientId || thread.id.startsWith('local-')) && !thread.archived && matchesThread(thread, query, skillLabel(thread.skill)))
  const visible = [...local, ...result.rows.map(row => {
    const cached = session.threads.find(thread => thread.id === row.id)
    return cached?.saveState === 'failed' ? { ...row, saveState: cached.saveState } : row
  })]
  const now = new Date()
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [renameDraft, setRenameDraft] = useState('')
  const [actionFailed, setActionFailed] = useState(false)
  const [renameEmpty, setRenameEmpty] = useState(false)
  async function act(id: string, patch: { title?: string; pinned?: boolean; archived?: boolean; visibility?: 'private' | 'shared' }) {
    setActionFailed(false)
    const result = await session.updateThread(id, patch)
    if (result.ok) {
      const message = patch.pinned !== undefined ? t(patch.pinned ? 'pinnedLabel' : 'threadActions.unpinnedNotice')
        : patch.visibility ? t(patch.visibility === 'shared' ? 'sharedLabel' : 'threadActions.privateNotice')
        : patch.title ? t('threadActions.renamed', { title: patch.title }) : ''
      onAction(id, page.number, message)
    } else setActionFailed(true)
    return result.ok
  }
  function startRename(thread: StudioThread) { setRenamingId(thread.id); setRenameDraft(thread.title); setActionFailed(false); setRenameEmpty(false) }
  function cancelRename(id: string) {
    setRenamingId(null)
    setRenameEmpty(false)
    focusActions(id)
  }
  async function saveRename(id: string) {
    const title = renameDraft.trim()
    // An empty name is refused out loud, not silently ignored.
    if (!title) { setRenameEmpty(true); document.getElementById(`studio-rename-${id}`)?.focus(); return }
    if (await act(id, { title })) { setRenamingId(null); setRenameEmpty(false) }
  }
  async function archive(id: string, title: string) {
    setActionFailed(false)
    // Archive is reversible, so it happens at once; the Undo above the list is where focus goes.
    if (await session.archiveThread(id, title)) requestAnimationFrame(() => focusWhenReady('[data-archive-undo]'))
    else setActionFailed(true)
  }
  return <>
    {visible.length > 0 && <p className="as-small as-muted">{t('threadSearch.loaded', { count: visible.length })}</p>}
    {actionFailed && <p role="alert" className="as-note">{t('threadActions.failed')}</p>}
    {result.status === 'failed' && <p role="alert" className="as-note">{t('readUnavailable')} <button type="button" className="as-button px-3" onClick={() => fetchPage(result.rows.length ? page.cursor : null, result.rows.length ? page.number : 1)}>{t('retry')}</button></p>}
    {result.status === 'loading' && <p role="status" className="as-muted" aria-busy="true">{t('loadingThreads')}</p>}
    {result.status === 'ready' && !visible.length && (query
      ? <p className="as-muted" role="status">{t('threadSearch.noMatch', { query })}</p>
      : <div className="as-empty space-y-2"><MessageSquare aria-hidden="true" className="as-blue mx-auto" /><h2>{t('recentThreadsEmpty')}</h2><p className="as-muted">{t('views.threads.empty')}</p></div>)}
    {groupThreads(visible, now).map(group => <section key={group.key} aria-labelledby={`studio-threads-${group.key}`} className="space-y-2">
        <h2 id={`studio-threads-${group.key}`} className="as-muted as-small font-semibold">{t(`threadGroups.${group.key}`)}</h2>
        <ul className="as-record-list">{group.threads.map(thread => {
          const skill = skillLabel(thread.skill)
          const when = relativeTime(thread.updatedAt, now, lang)
          const localThread = thread.id.startsWith('local-')
          const params = new URLSearchParams({ thread: thread.id })
          if (thread.matchedTurn) params.set('turn', thread.matchedTurn.id)
          return <li key={thread.id}>
            <div className="flex flex-wrap items-start gap-2">
              <Link href={localThread ? base : `${base}?${params}`} prefetch={false} scroll={false} ref={restore?.returnTo === thread.id ? returnLink : undefined}
                className="as-thread flex min-w-0 flex-1 items-center gap-3 text-left" onClick={event => {
                  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return
                  onOpen(thread.id, page.number)
                  if (localThread) { event.preventDefault(); router.push(base) }
                  session.selectThread(thread.id, thread.matchedTurn?.id)
                }}>
                <MessageSquare className="size-5 shrink-0 as-blue" aria-hidden="true" />
                <span className="min-w-0 flex-1"><span className="block truncate font-semibold">{thread.title}</span>{thread.matchedTurn
                    ? <span className="as-small block [overflow-wrap:anywhere]">{t('threadSearch.matchedQuestion', { question: thread.matchedTurn.excerpt })}</span>
                    : <span className="as-muted as-small block truncate">{thread.goal}</span>}{thread.saveState === 'failed' && <span className="as-muted as-small block">{t('saveFailed')}</span>}</span>
                {/* A skill-started thread is titled with the skill; repeating it as a tag adds nothing. */}
                {skill && skill !== thread.title && <span className="as-badge">{skill}</span>}
                {thread.mine && thread.pinned && <span className="as-badge">{t('pinnedLabel')}</span>}
                {when && <span className="as-muted as-small shrink-0">{when}</span>}
                {thread.saveState === 'unsaved' && <span className="as-badge">{t('temporaryLabel')}</span>}
                {thread.visibility === 'shared' && <span className="as-badge">{t('sharedLabel')}</span>}
                <ArrowUpRight className="size-4 shrink-0" aria-hidden="true" />
              </Link>
              {thread.mine
                ? <details className="relative shrink-0" onKeyDown={dismissThreadMenu}>
                  <summary id={`studio-thread-actions-${thread.id}`} aria-label={t('threadActions.menu', { title: thread.title })} className="as-button inline-flex min-h-11 min-w-11 cursor-pointer list-none items-center justify-center px-2 text-sm [&::-webkit-details-marker]:hidden"><Ellipsis className="size-4" aria-hidden="true" /></summary>
                  <div className="absolute right-0 top-full z-20 mt-1 w-48 space-y-1 rounded-lg border border-border bg-background p-1 shadow-e2">
                    <button type="button" className="as-button flex min-h-11 w-full items-center justify-start px-3 text-left text-sm" aria-pressed={thread.pinned} onClick={event => { closeThreadMenu(event.currentTarget); void act(thread.id, { pinned: !thread.pinned }) }}>{t(thread.pinned ? 'threadActions.unpin' : 'threadActions.pin')}</button>
                    <button type="button" className="as-button flex min-h-11 w-full items-center justify-start px-3 text-left text-sm" aria-pressed={thread.visibility === 'shared'} onClick={event => { closeThreadMenu(event.currentTarget); void act(thread.id, { visibility: thread.visibility === 'shared' ? 'private' : 'shared' }) }}>{t(thread.visibility === 'shared' ? 'threadActions.unshare' : 'threadActions.share')}</button>
                    <button type="button" className="as-button flex min-h-11 w-full items-center justify-start px-3 text-left text-sm" onClick={event => { closeThreadMenu(event.currentTarget); startRename(thread) }}>{t('threadActions.rename')}</button>
                    <button type="button" className="as-button flex min-h-11 w-full items-center justify-start px-3 text-left text-sm" onClick={event => { closeThreadMenu(event.currentTarget); void archive(thread.id, thread.title) }}>{t('threadActions.archive')}</button>
                  </div>
                </details>
                : null}
            </div>
            {renamingId === thread.id && <form className="mt-2 flex flex-wrap items-end gap-2" onKeyDown={event => {
              if (event.key === 'Escape' && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229) {
                event.preventDefault()
                cancelRename(thread.id)
              }
            }} onSubmit={event => { event.preventDefault(); void saveRename(thread.id) }}>
              <label className="min-w-0 flex-1 space-y-1 text-sm"><span className="as-muted as-small block font-semibold">{t('threadActions.renameLabel')}</span>
                <input id={`studio-rename-${thread.id}`} className="as-search block w-full min-w-0" value={renameDraft} maxLength={200} aria-invalid={renameEmpty || undefined} aria-describedby={renameEmpty ? `studio-rename-error-${thread.id}` : undefined} onChange={event => { setRenameDraft(event.target.value); if (event.target.value.trim()) setRenameEmpty(false) }} autoFocus />
              </label>
              <button type="submit" className="as-button as-primary inline-flex min-h-11 min-w-11 items-center justify-center px-3 text-sm">{t('threadActions.save')}</button>
              <button type="button" className="as-button inline-flex min-h-11 min-w-11 items-center justify-center px-3 text-sm" onClick={() => cancelRename(thread.id)}>{t('threadActions.cancel')}</button>
              {renameEmpty && <p id={`studio-rename-error-${thread.id}`} className="as-small w-full font-semibold">{t('threadActions.renameEmpty')}</p>}
            </form>}
          </li>
        })}</ul>
      </section>)}
    {result.nextCursor && result.status !== 'failed' && <button type="button" className="as-button px-4" disabled={result.status === 'loading'} onClick={() => fetchPage(result.nextCursor, page.number + 1)}>{t('threadSearch.loadMore')}</button>}
  </>
}

/**
 * The viewer's own archived discussions, read only when the section is opened.
 * Restore is the same owner-only update as Undo; the restored row rejoins the lists.
 */
function ArchivedDiscussions({ onRestored }: { onRestored: (id: string) => void }) {
  const disclosure = useRef<HTMLElement>(null)
  const t = useTranslations('conversationStudio.threadActions')
  const session = useStudioSession()
  const [state, setState] = useState<'idle' | 'loading' | 'ready' | 'failed'>('idle')
  const [rows, setRows] = useState<{ id: string; title: string }[]>([])
  const [notice, setNotice] = useState<{ title: string; ok: boolean } | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  async function load() {
    setState('loading')
    const records = await session.loadArchived()
    if (records === null) { setState('failed'); return }
    setRows(records.map(record => ({ id: record.id, title: record.title })))
    setState('ready')
  }
  async function restore(row: { id: string; title: string }) {
    setBusy(row.id)
    const ok = await session.restoreArchived(row.id)
    setBusy(null)
    setNotice({ title: row.title, ok })
    if (ok) {
      disclosure.current?.focus()
      setRows(previous => previous.filter(item => item.id !== row.id))
      onRestored(row.id)
    }
  }
  return <details className="as-disclosure space-y-3 pb-3" onToggle={event => { if (event.currentTarget.open && state !== 'loading') void load() }}>
    <summary ref={disclosure}>{t('archivedTitle')}</summary>
    <p className="as-small as-muted">{t('archivedHelp')}</p>
    <div aria-live="polite">{notice && <p className={notice.ok ? 'as-small' : 'as-note'}>{t(notice.ok ? 'restored' : 'restoreFailed', { title: notice.title })}</p>}</div>
    {state === 'loading' ? <p className="as-muted" aria-busy="true">{t('archivedLoading')}</p>
      : state === 'failed' ? <p className="as-note">{t('archivedUnavailable')} <button type="button" className="as-button inline-flex min-h-11 items-center px-3 text-sm" onClick={() => void load()}>{t('retry')}</button></p>
      : state === 'ready' && !rows.length ? <p className="as-muted">{t('archivedEmpty')}</p>
      : <ul className="as-record-list">{rows.map(row => <li key={row.id} className="flex flex-wrap items-center gap-2 px-4 py-2">
        <span className="min-w-0 flex-1 truncate">{row.title}</span>
        <button type="button" className="as-button inline-flex min-h-11 min-w-11 items-center justify-center px-3 text-sm" disabled={busy === row.id} aria-label={t('restoreLabel', { title: row.title })} onClick={() => void restore(row)}>{t('restore')}</button>
      </li>)}</ul>}
  </details>
}

export function StudioDocuments({ clientId, documents, outputs, showTabs = false }: { clientId: string; documents: StudioInspectorReads['documents']; outputs: StudioOutputs | null; showTabs?: boolean }) {
  const t = useTranslations('conversationStudio')
  const lang = useLocale()
  const base = `/${lang}/dashboard/${clientId}`
  return <main className="as-page space-y-6"><StudioSectionHeader clientId={clientId} active="documents" showTabs={showTabs} title={t('nav.documents')} description={t('views.documents.description')} />
    <section className="space-y-3" aria-labelledby="studio-brand-documents"><div className="as-section-heading"><div className="flex flex-wrap items-baseline gap-2"><h2 id="studio-brand-documents">{t('views.documents.inputs')}</h2>{documents && <span className="as-small as-muted">{t('views.documents.inputCount', { count: documents.items.length })}</span>}</div><Link className="underline" href={`${base}/sources`}>{t('views.documents.sourceFlow')}</Link></div>
      <p className="as-muted as-small">{t('views.documents.readScope')}</p>
      {documents === null ? <p className="as-note">{t('readUnavailable')}</p> : !documents.items.length ? <p className="as-muted">{t('views.documents.emptyInputs')}</p> : <ul className="as-record-list">{documents.items.map(doc => <li key={doc.id}><Link className="as-record-link" href={`${base}/sources`}>
        <FileText className="size-5 shrink-0 as-blue" aria-hidden="true" /><span className="min-w-0"><span className="block font-semibold">{doc.label}</span><span className="as-small as-muted block">{t('evidence.approvedVersion', { version: doc.versionNumber })} · {t('views.documents.approvedAt', { date: studioDate(doc.approvedAt, lang) })}</span><span className="as-small as-muted block">{t('views.documents.importedAt', { date: studioDate(doc.importedAt, lang) })}</span></span><ArrowUpRight className="size-4 shrink-0 ml-auto" aria-hidden="true" />
      </Link></li>)}</ul>}
      {documents?.truncated && <p className="as-note">{t('evidence.documentsTruncated')}</p>}
    </section>
    <section className="space-y-3" aria-labelledby="studio-work-outputs"><div className="as-section-heading"><div className="flex flex-wrap items-baseline gap-2"><h2 id="studio-work-outputs">{t('views.documents.outputs')}</h2>{outputs && <span className="as-small as-muted">{t('views.documents.outputCount', { count: outputs.items.length })}</span>}</div><Link className="underline" href={`${base}/actions`}>{t('views.documents.outputFlow')}</Link></div>
      {outputs === null ? <p className="as-note">{t('readUnavailable')}</p> : !outputs.items.length ? <p className="as-muted">{t('views.documents.emptyOutputs')}</p> : <ul className="as-record-list">{outputs.items.map(item => <li key={item.id}><Link className="as-record-link" href={`${base}/actions/${encodeURIComponent(item.id)}?view=review`}>
        <FileText className="size-5 shrink-0 as-blue" aria-hidden="true" /><span className="min-w-0"><span className="block font-semibold">{plainWorkTitle(item.title, lang)}</span><span className="as-small as-muted block">{t('views.documents.draftRevision', { revision: item.revision })} · {t('views.documents.updatedAt', { date: studioDate(item.updatedAt, lang) })}</span></span><ArrowUpRight className="size-4 shrink-0 ml-auto" aria-hidden="true" />
      </Link></li>)}</ul>}
      {outputs?.truncated && <p className="as-note">{t('views.documents.outputsTruncated')}</p>}
    </section>
  </main>
}

function ConnectionRow({ id, title, status, tone, tag, action, children }: {
  id: string
  title: string
  status: string
  tone: ConnectionTone
  tag?: string
  action?: ReactNode
  children?: ReactNode
}) {
  return <li className="grid gap-3 p-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-start">
    <div className="min-w-0 space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <h2 id={id} className="font-semibold">{title}</h2>
        <span className={tone === 'ok' ? 'as-badge as-badge-blue' : tone === 'neutral' ? 'as-badge' : 'as-badge as-badge-amber'}>{status}</span>
        {tag && <span className="as-badge">{tag}</span>}
      </div>
      {children}
    </div>
    {action && <div className="flex flex-wrap gap-2 sm:justify-end">{action}</div>}
  </li>
}

function DfsSettings({ clientId, settings }: { clientId: string; settings: StudioDfsBrandSettings }) {
  const t = useTranslations('conversationStudio')
  const [enabled, setEnabled] = useState(settings.enabled)
  const [state, setState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')
  async function toggle() {
    if (state === 'saving') return
    setState('saving')
    try {
      const response = await fetch(`/api/dashboard/clients/${encodeURIComponent(clientId)}/studio/dataforseo/settings`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, cache: 'no-store',
        body: JSON.stringify({ enabled: !enabled }),
      })
      if (!response.ok) { setState('error'); return }
      setEnabled(!enabled)
      setState('saved')
    } catch { setState('error') }
  }
  return <ConnectionRow id="studio-dfs-title" title={t('evidence.dataForSeo')} status={t(!settings.credentialsConfigured ? 'connections.notConfigured' : enabled ? 'connections.dfsEnabled' : 'connections.dfsDisabled')} tone={settings.credentialsConfigured && enabled ? 'ok' : 'neutral'} tag={settings.credentialsConfigured ? undefined : t('connections.planned')}
    action={<button type="button" className="as-button px-3" disabled={state === 'saving'} onClick={toggle}>{t(enabled ? 'connections.dfsDisable' : 'connections.dfsEnable')}</button>}>
    <p className="as-small as-muted">{t('connections.dfsSettingsNote')}</p>
    <p className="as-small as-muted">{t('connections.dfsSerpPending')}</p>
    <p className="as-small as-muted">{t('honesty.mentionsCoverage')}</p>
    {state === 'saved' && <p className="as-note">{t('connections.dfsSettingsSaved')}</p>}
    {state === 'error' && <p role="alert" className="as-note">{t('connections.dfsSettingsError')}</p>}
  </ConnectionRow>
}

function FirecrawlSettings({ clientId, settings }: { clientId: string; settings: StudioFirecrawlBrandSettings }) {
  const t = useTranslations('conversationStudio')
  const [enabled, setEnabled] = useState(settings.enabled)
  const [state, setState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')
  async function toggle() {
    if (state === 'saving') return
    setState('saving')
    try {
      const response = await fetch(`/api/dashboard/clients/${encodeURIComponent(clientId)}/studio/firecrawl/settings`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, cache: 'no-store',
        body: JSON.stringify({ enabled: !enabled }),
      })
      if (!response.ok) { setState('error'); return }
      setEnabled(!enabled)
      setState('saved')
    } catch { setState('error') }
  }
  return <ConnectionRow id="studio-firecrawl-title" title={t('evidence.firecrawl')} status={t(!settings.keyConfigured ? 'connections.notConfigured' : enabled ? 'connections.firecrawlEnabled' : 'connections.firecrawlDisabled')} tone={settings.keyConfigured && enabled ? 'ok' : 'neutral'}
    action={<button type="button" className="as-button px-3" disabled={state === 'saving'} onClick={toggle}>{t(enabled ? 'connections.firecrawlDisable' : 'connections.firecrawlEnable')}</button>}>
    <p className="as-small as-muted">{t('connections.firecrawlSettingsNote')}</p>
    {state === 'saved' && <p className="as-note">{t('connections.firecrawlSettingsSaved')}</p>}
    {state === 'error' && <p role="alert" className="as-note">{t('connections.firecrawlSettingsError')}</p>}
  </ConnectionRow>
}

export type StudioDriveNotice = 'connected' | 'failed' | 'scope'

/** The member's own Drive for the act/edit path. Connecting is their own account, not a vendor purchase. */
function DriveConnectionCard({ clientId, drive, notice }: { clientId: string; drive: StudioDriveConnection; notice?: StudioDriveNotice }) {
  const t = useTranslations('conversationStudio')
  const lang = useLocale()
  const [status, setStatus] = useState(drive.status)
  const [state, setState] = useState<'idle' | 'saving' | 'error' | 'removeInGoogle'>('idle')
  const returnPath = `/${lang}/dashboard/${clientId}/assistant/connections`
  const connectHref = `/api/integrations/google/drive/start?return=${encodeURIComponent(returnPath)}`
  async function disconnect() {
    if (state === 'saving') return
    setState('saving')
    try {
      const response = await fetch('/api/account/integrations/google-drive', { method: 'DELETE', cache: 'no-store' })
      const data = await response.json().catch(() => null) as { googleRevoked?: boolean } | null
      if (!response.ok) { setState('error'); return }
      setStatus('disconnected')
      setState(data?.googleRevoked === false ? 'removeInGoogle' : 'idle')
    } catch { setState('error') }
  }
  const action = status === 'active'
    ? <button type="button" className="as-button px-3" disabled={state === 'saving'} onClick={disconnect}>{t('connections.driveDisconnect')}</button>
    : <a href={connectHref} className="as-button inline-flex items-center gap-2 px-3">{t(status === 'needs_reconnect' ? 'connections.driveReconnect' : 'connections.driveConnect')}</a>
  return <ConnectionRow id="studio-drive-title" title={t('connections.driveTitle')} status={status === 'active' ? t('connections.driveConnected') : status === 'needs_reconnect' ? t('connections.driveReconnectNeeded') : t('connections.disconnected')} tone={status === 'active' ? 'ok' : status === 'needs_reconnect' ? 'pending' : 'neutral'} action={action}>
    {notice === 'connected' && <p role="status" className="as-note">{t('connections.driveNoticeConnected')}</p>}
    {(notice === 'failed' || notice === 'scope') && <p role="alert" className="as-note">{t(notice === 'scope' ? 'connections.driveNoticeScope' : 'connections.driveNoticeFailed')}</p>}
    {status === 'active' && drive.googleEmail && <p className="as-small as-muted">{t('connections.driveConnectedAs', { email: drive.googleEmail })}</p>}
    <p className="as-small as-muted">{t('connections.driveScope')}</p>
    {state === 'error' && <p role="alert" className="as-note">{t('connections.driveDisconnectError')}</p>}
    {state === 'removeInGoogle' && <p role="status" className="as-note">{t('connections.driveRemoveInGoogle')}</p>}
  </ConnectionRow>
}

export function StudioConnections({ clientId, connection, driveNotice, gscAccess = 'available', showTabs = false, embedded = false }: { clientId: string; gscAccess?: 'available' | 'plan' | 'disabled'; connection: StudioConnection; driveNotice?: StudioDriveNotice; showTabs?: boolean; embedded?: boolean }) {
  const t = useTranslations('conversationStudio')
  const lang = useLocale()
  const gsc = gscConnectionStatus(connection)
  const gscStatus = gscAccess === 'available' ? t(gsc.labelKey) : t(gscAccess === 'plan' ? 'connections.gscPlan' : 'connections.gscDisabled')
  const content = <>
    <ul className="as-record-list">
      <ConnectionRow id="studio-gsc-title" title={t('connections.searchConsoleTitle')} status={gscStatus} tone={gsc.tone} action={gscAccess === 'available' ? <Link href={`/${lang}/dashboard/${clientId}/assets#search-console`} className="as-button inline-flex items-center gap-2 px-3">{t('connections.viewScope')}<ArrowUpRight className="size-4" aria-hidden="true" /></Link> : <details className="as-disclosure">
          <summary>{t('connections.viewScope')}</summary>
          <p>{t('connections.gscScope')}</p>
        </details>}>
        {/* Disabled is a workspace setting a member cannot change here; say who can. */}
        {gscAccess === 'disabled' && <p className="as-small">{t('connections.gscDisabledHelp')}</p>}
        <p className="as-small as-muted">{t('sources.notQueried')}</p>
        {(connection.sourceStatus === 'unavailable' || gsc.labelKey === 'connections.statusSyncUnavailable' || gsc.labelKey === 'evidence.sync.temporarily_unavailable') &&
          <button type="button" className="as-button px-3" onClick={() => window.location.reload()}>{t('connections.retryGsc')}</button>}
        {gsc.dataThrough && <p className="as-small as-muted">{t('evidence.dataThrough')}: {gsc.dataThrough}</p>}
        {gsc.showCompleteness && <p className="as-small as-muted">{t('connections.completenessPending')}</p>}
      </ConnectionRow>
      {connection.dfs
        ? <DfsSettings clientId={clientId} settings={connection.dfs} />
        : <ConnectionRow id="studio-dfs-title" title={t('evidence.dataForSeo')} status={t('connections.settingsUnavailable')} tone="neutral" tag={t('connections.planned')}>
          <p className="as-small as-muted">{t('readUnavailable')}</p>
        </ConnectionRow>}
      {connection.firecrawl
        ? <FirecrawlSettings clientId={clientId} settings={connection.firecrawl} />
        : <ConnectionRow id="studio-firecrawl-title" title={t('evidence.firecrawl')} status={t('connections.settingsUnavailable')} tone="neutral">
          <p className="as-small as-muted">{t('readUnavailable')}</p>
        </ConnectionRow>}
      {connection.drive && <DriveConnectionCard clientId={clientId} drive={connection.drive} notice={driveNotice} />}
    </ul>
    <p className="as-small as-muted">{t('connections.readScopeNote')}</p>
  </>
  if (embedded) return <div className="space-y-6">{content}</div>
  return <main className="as-page space-y-6"><StudioSectionHeader clientId={clientId} active="connections" showTabs={showTabs} title={t('nav.connections')} description={t('views.connections.description')} />{content}</main>
}

const STUDIO_TOOL_GROUPS = [
  { key: 'audit', items: ['overview', 'scan', 'results', 'improve', 'opportunities'] },
  { key: 'monitor', items: ['monitor', 'roi', 'observations', 'prompts', 'competitors', 'citations'] },
  { key: 'library', items: ['entities', 'sources', 'reports', 'account'] },
  { key: 'admin', items: ['admin'] },
] as const

const TOOL_NAV_DESCRIPTIONS: Record<string, string> = {
  overview: 'nav_overview_desc', scan: 'nav_scan_desc', results: 'nav_results_desc', improve: 'nav_improve_desc',
  monitor: 'nav_monitor_desc', roi: 'nav_roi_desc', reports: 'nav_reports_desc', account: 'nav_account_desc',
}

export function StudioTools({ clientId, features, admin, mcpEnabled = false, showTabs = false }: { clientId: string; features: NavFeatures; admin: boolean; mcpEnabled?: boolean; showTabs?: boolean }) {
  const t = useTranslations('conversationStudio')
  const dashboard = useTranslations('dashboard')
  const lang = useLocale()
  const tools = buildStudioTools({ lang, clientId, features, admin })
  return <main className="as-page space-y-6"><StudioSectionHeader clientId={clientId} active="tools" showTabs={showTabs} title={t('nav.tools')} description={t('views.tools.description')} />
    <div className="space-y-6">{STUDIO_TOOL_GROUPS.map(group => {
      const items = tools.filter(tool => (group.items as readonly string[]).includes(tool.key))
      if (!items.length) return null
      return <section key={group.key} aria-labelledby={`studio-tools-${group.key}`} className="space-y-3">
        <div className="space-y-1"><h2 id={`studio-tools-${group.key}`}>{t(`tools.groups.${group.key}`)}</h2><p className="as-small as-muted">{t(`tools.groups.${group.key}Body`)}</p></div>
        <div className="as-tool-grid">{items.map(tool => {
          const navKey = TOOL_NAV_DESCRIPTIONS[tool.key]
          return <Link key={tool.key} href={tool.href} className="as-card as-tool flex items-start gap-3">
            <span className="min-w-0 flex-1"><span className="block font-semibold">{dashboard(tool.labelKey)}</span><span className="as-small as-muted mt-1 block">{navKey ? dashboard(navKey) : t(`tools.${tool.key}`)}</span></span>
            {tool.locked && <Lock className="size-4 shrink-0" aria-label={t('planRequired')} />}
            {tool.badge && <span className="as-badge">{tool.badge}</span>}
            <ArrowUpRight className="size-4 shrink-0 as-blue" aria-hidden="true" />
          </Link>
        })}</div>
      </section>
    })}</div>
    {mcpEnabled && <StudioConnectAssistant clientId={clientId} />}
  </main>
}
