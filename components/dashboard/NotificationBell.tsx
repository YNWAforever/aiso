'use client'
import { formatDisplayDate } from '@/lib/format/date'
import { useState, useEffect, useRef, useId } from 'react'
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { Bell, CircleCheck, TriangleAlert, TrendingDown, type LucideIcon } from 'lucide-react'
import type { Notification } from '@/lib/types'
import { observationsHref } from '@/lib/observations/links'
import { ReminderHistory } from '@/components/dashboard/ReminderHistory'

type BellNotification = Pick<Notification, 'id' | 'title' | 'message' | 'type' | 'read' | 'created_at'> &
  Partial<Pick<Notification, 'client_id' | 'scan_week'>>

function isBellNotification(value: unknown): value is BellNotification {
  if (typeof value !== 'object' || value === null) return false
  const item = value as Partial<BellNotification>
  return typeof item.id === 'string' && typeof item.title === 'string' && typeof item.message === 'string' &&
    typeof item.read === 'boolean' && typeof item.created_at === 'string' &&
    (item.client_id == null || typeof item.client_id === 'string') &&
    (item.scan_week == null || typeof item.scan_week === 'string')
}

const TYPE_ICON: Record<string, LucideIcon> = { sov_threshold: TrendingDown, sov_wow_drop: TriangleAlert, sov_recovery: CircleCheck }

export function NotificationBell({ initialCount, lang = 'en', weeklyFocusEnabled = false }: {
  initialCount: number | null
  lang?: string
  weeklyFocusEnabled?: boolean
}) {
  const t = useTranslations('notificationBell')
  const [open, setOpen] = useState(false)
  const [count, setCount] = useState(initialCount)
  const [notifications, setNotifs] = useState<BellNotification[]>([])
  const [loaded, setLoaded] = useState(false)
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState(false)
  const [writeError, setWriteError] = useState(false)
  const [saving, setSaving] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const panelId = useId()
  const router = useRouter()

  useEffect(() => {
    const outside = (event: MouseEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) setOpen(false)
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && ref.current?.contains(document.activeElement)) {
        setOpen(false)
        trigger.current?.focus()
      }
    }
    document.addEventListener('mousedown', outside)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('mousedown', outside)
      document.removeEventListener('keydown', escape)
    }
  }, [])

  const loadNotifications = async () => {
    if (loaded || loading) return
    setLoading(true)
    setLoadError(false)
    try {
      const response = await fetch('/api/notifications')
      if (!response.ok) throw new Error('Notification lookup failed')
      const data = await response.json()
      if (!Array.isArray(data.notifications) || !data.notifications.every(isBellNotification)) throw new Error('Invalid notification response')
      setNotifs(data.notifications)
      setLoaded(true)
      // This endpoint returns only the latest 20; refresh the authoritative server count.
      if (count === null) router.refresh()
    } catch {
      setLoadError(true)
    } finally {
      setLoading(false)
    }
  }

  const handleOpen = async () => {
    setOpen(!open)
    if (!open) await loadNotifications()
  }
  const markAllRead = async () => {
    if (saving || loading) return
    setSaving(true)
    setWriteError(false)
    try {
      const response = await fetch('/api/notifications/read-all', { method: 'PUT' })
      if (!response.ok) throw new Error('Notification update failed')
      setNotifs(items => items.map(item => ({ ...item, read: true })))
      setCount(0)
      router.refresh()
    } catch {
      setWriteError(true)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div ref={ref} className="sm:relative">
      <button ref={trigger} type="button" onClick={handleOpen} className="relative min-h-11 min-w-11 inline-flex items-center justify-center text-muted-foreground hover:text-foreground transition" aria-label={count === null ? `${t('title')}: ${t('unknown')}` : count > 0 ? t('titleWithCount', { count }) : t('title')} aria-expanded={open} aria-controls={panelId}>
        <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" /><path d="M13.73 21a2 2 0 0 1-3.46 0" /></svg>
        {count !== null && count > 0 && <span className="absolute top-0 right-0 bg-destructive text-destructive-foreground text-[10px] font-bold w-4 h-4 rounded-full flex items-center justify-center">{count > 9 ? '9+' : count}</span>}
        {count === null && <span aria-hidden="true" className="absolute top-0 right-0 text-xs">?</span>}
      </button>
      {open && (
        <section id={panelId} aria-label={t('title')} tabIndex={weeklyFocusEnabled ? 0 : undefined} className="absolute inset-x-3 top-full z-50 max-h-[70dvh] overflow-y-auto rounded-xl border border-border bg-popover shadow-e3 focus-visible:outline-2 focus-visible:outline-primary sm:right-0 sm:left-auto sm:mt-1 sm:w-80">
          <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-border">
            <h2 className="text-sm font-bold text-popover-foreground">{t('title')}</h2>
            {((count ?? 0) > 0 || notifications.some(item => !item.read)) && <button type="button" onClick={markAllRead} disabled={saving || loading} className="min-h-11 text-xs text-primary-accessible disabled:opacity-60">{t('mark')}</button>}
          </div>
          {count === null && <p className="px-4 pt-3 text-xs text-muted-foreground">{t('unknown')}</p>}
          {loadError ? <div className="px-4 py-4"><p role="status" className="text-sm text-muted-foreground">{t('failed')}</p><button type="button" onClick={loadNotifications} className="min-h-11 text-sm text-primary-accessible">{t('retry')}</button></div> : !loaded ? <p role="status" className="px-4 py-8 text-center text-sm text-muted-foreground">{t('loading')}</p> : notifications.length === 0 ? <p className="px-4 py-8 text-center text-sm text-muted-foreground">{t('empty')}</p> : (
            <div className="max-h-80 overflow-y-auto divide-y divide-border">
              {notifications.map(item => {
                const Icon = Object.hasOwn(TYPE_ICON, item.type) ? TYPE_ICON[item.type] : Bell
                return <div key={item.id} className={`px-4 py-3 flex gap-3 ${!item.read ? 'bg-primary/10' : ''}`}>
                  <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-primary-accessible" />
                  <div className="min-w-0 flex-1 break-words">
                    <p className="text-xs font-semibold text-popover-foreground">{item.title}</p>
                    <p className="text-xs text-muted-foreground mt-0.5">{item.message}</p>
                    <p className="text-xs text-muted-foreground mt-1">{formatDisplayDate(item.created_at, lang)}</p>
                    {item.client_id && item.scan_week && (
                      <a className="inline-flex min-h-11 items-center text-xs font-semibold text-primary-accessible underline" href={observationsHref(lang, item.client_id, { week: item.scan_week })}>{t('review')}</a>
                    )}
                  </div>
                </div>
              })}
            </div>
          )}
          {writeError && <p role="status" className="px-4 py-3 text-sm text-destructive">{t('writeFailed')}</p>}
          {weeklyFocusEnabled && <ReminderHistory key={lang} lang={lang} onOpenedAction={() => setOpen(false)} />}
        </section>
      )}
    </div>
  )
}
