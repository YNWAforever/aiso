'use client'

import { useRef, useState } from 'react'
import { ChevronDown, History, Pin, Plus } from 'lucide-react'
import Link from 'next/link'
import { useLocale, useTranslations } from 'next-intl'
import { useStudioSession } from '@/components/dashboard/StudioSession'
import { relativeTime } from '@/lib/conversation-studio/thread-list'

/** Shared by the Studio shell and the chat inside the dashboard shell. */
export function StudioChatHistory({ base, activeId, onSelect, onNew, onNavigate }: {
  base?: string
  activeId: string | null
  onSelect: (id: string) => void
  /** Inside the dashboard this navigation also provides its own new-chat button. */
  onNew?: () => void
  onNavigate?: () => void
}) {
  const t = useTranslations('conversationStudio')
  const lang = useLocale()
  const { threads, hydrated, readFailed, retryHistory } = useStudioSession()
  // Pinned first, as on the Discussions page; a stable sort keeps the server's order within each group.
  const visible = threads.filter(thread => !thread.archived).sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)))
  const selected = visible.find(thread => thread.id === activeId)
  const recent = visible.slice(0, 8)
  if (selected && !recent.includes(selected)) recent[recent.length - 1] = selected
  const [expanded, setExpanded] = useState(false)
  const toggle = useRef<HTMLButtonElement>(null)
  function close() {
    if (expanded) { setExpanded(false); toggle.current?.focus({ preventScroll: true }) }
  }
  return <nav className={`as-recent${onNew ? ' as-chat-history' : ''}`} aria-label={t('recentThreadsTitle')} onKeyDown={event => {
    if (event.key === 'Escape' && expanded) { event.preventDefault(); close() }
  }}>
    {onNew && <div className="as-history-controls">
      <button type="button" className="as-button as-history-toggle" ref={toggle} aria-expanded={expanded} aria-controls="studio-history-list" onClick={() => setExpanded(open => !open)}><History aria-hidden="true" />{t('recentThreadsTitle')}<ChevronDown className="as-chevron" aria-hidden="true" /></button>
      <button type="button" className="as-button as-history-new" onClick={() => { close(); onNew() }}><Plus aria-hidden="true" />{t('newThread')}</button>
    </div>}
    <div id="studio-history-list" className={`as-history-list${expanded ? ' as-history-expanded' : ''}`}>
      <h2 id="studio-recent-title">{t('recentThreadsTitle')}</h2>
      {!hydrated && <p className="as-muted as-small" aria-busy="true">{t('loadingThreads')}</p>}
      {readFailed && <p className="as-muted as-small">{t('readUnavailable')} <button type="button" className="as-button px-3" onClick={retryHistory}>{t('retry')}</button></p>}
      {hydrated && !readFailed && !recent.length && <p className="as-muted as-small">{t('recentThreadsEmpty')}</p>}
      {!!recent.length && <ul>{recent.map(thread => <li key={thread.id}>
        <button type="button" className="as-thread as-history-item" title={thread.title} aria-current={thread.id === activeId ? 'true' : undefined} onClick={() => { close(); onSelect(thread.id) }}>
          <span className="as-history-title">{thread.title}</span>
          <span className="as-muted as-small">{thread.pinned && <><Pin className="as-history-pin" aria-hidden="true" />{t('pinnedLabel')} · </>}{thread.saveState === 'persisted' ? relativeTime(thread.updatedAt, new Date(), lang) : t('temporaryLabel')}</span>
        </button>
      </li>)}</ul>}
      {base && <Link className="as-all-threads" href={`${base}?panel=history${visible.length ? '#studio-thread-search' : ''}`} onClick={event => {
        close()
        onNavigate?.()
        if (event.currentTarget.pathname === window.location.pathname && event.currentTarget.hash) {
          document.getElementById('studio-thread-search')?.focus()
        }
      }}>{t(visible.length ? 'searchAllThreads' : 'allThreads')}</Link>}
    </div>
  </nav>
}
