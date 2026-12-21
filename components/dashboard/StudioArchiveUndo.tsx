'use client'

import { useTranslations } from 'next-intl'
import { useOptionalStudioSession } from '@/components/dashboard/StudioSession'

function focusWhenReady(selector: string, remaining = 30): void {
  const target = document.querySelector<HTMLElement>(selector)
  if (target) { target.focus(); return }
  if (remaining > 0) requestAnimationFrame(() => focusWhenReady(selector, remaining - 1))
}

/**
 * Undo for recent archives, newest first. Archived discussions leave every list, so this is
 * the only quick way back; each entry stays until dismissed. A restore is confirmed in place
 * and focus moves to its Open button, so it is announced and focus does not fall to the page.
 */
export function StudioArchiveUndo() {
  const t = useTranslations('conversationStudio.threadActions')
  const session = useOptionalStudioSession()
  const entries = session?.archivedUndos ?? []
  async function undo(threadId: string) {
    if (await session!.undoArchive(threadId)) requestAnimationFrame(() => focusWhenReady(`[data-archive-open="${threadId}"]`))
  }
  return <div role="status" aria-live="polite" className="space-y-2 empty:hidden">
    {entries.map(entry => <div key={entry.threadId} className="as-note flex flex-wrap items-center gap-3">
      <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{t(entry.state === 'failed' ? 'undoFailed' : entry.state === 'restored' ? 'restored' : 'archivedNotice', { title: entry.title })}</span>
      {entry.state === 'restored'
        ? <button type="button" data-archive-open={entry.threadId} className="as-button px-3 font-semibold" onClick={() => { session!.dismissArchivedUndo(entry.threadId); session!.selectThread(entry.threadId) }}>{t('openRestored')}</button>
        : <button type="button" data-archive-undo className="as-button px-3 font-semibold" aria-label={t('undoLabel', { title: entry.title })} onClick={() => void undo(entry.threadId)}>{t('undo')}</button>}
      <button type="button" className="as-button px-3" aria-label={t('dismissLabel', { title: entry.title })} onClick={() => session!.dismissArchivedUndo(entry.threadId)}>{t('dismiss')}</button>
    </div>)}
  </div>
}
