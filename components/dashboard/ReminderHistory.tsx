'use client'

import { useTranslations } from 'next-intl'
import { useReminderHistory } from '@/components/dashboard/reminder-client'
import { formatDisplayDate } from '@/lib/format/date'
import type { LifecycleLocale } from '@/lib/lifecycle/contract'
import type { ReminderHistoryItem } from '@/lib/lifecycle/nudges'

const control = 'inline-flex min-h-11 min-w-11 items-center justify-center rounded-md px-2 text-start text-sm font-semibold underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-60'

function headingFor(item: ReminderHistoryItem, locale: LifecycleLocale): string {
  if (item.touchpoint === 'monthly_close') {
    const date = new Date(`${item.periodKey}-01T00:00:00Z`)
    const month = Number.isFinite(date.getTime())
      ? new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'long', timeZone: 'UTC' }).format(date)
      : item.periodKey
    return `${item.brandName} · ${month}`
  }
  return item.title ? `${item.brandName} · ${item.title}` : item.brandName
}

export function ReminderHistory({ lang, onOpenedAction }: { lang: string; onOpenedAction: () => void }) {
  const locale: LifecycleLocale = lang === 'zh-HK' ? 'zh-HK' : 'en'
  const translate = useTranslations('weeklyFocus')
  const bell = useTranslations('notificationBell')
  const { history, loading, loadFailed, hidden, busy, notice, settle, retry } = useReminderHistory(locale)
  if (hidden) return null
  if (!history && !loading && !loadFailed && !notice) return null
  return (
    <section data-testid="weekly-history" aria-label={translate('history')}
      className="min-w-0 border-t border-border px-4 py-3 text-sm text-popover-foreground [overflow-wrap:anywhere]">
      <h3 className="font-bold">{translate('history')}</h3>
      {loading && <p role="status" className="mt-2 text-muted-foreground">{bell('loading')}</p>}
      {loadFailed && <>
        <p role="status" className="mt-2 text-muted-foreground">{translate('loadFailed')}</p>
        <button type="button" className={`${control} text-primary-accessible`} onClick={retry}>{bell('retry')}</button>
      </>}
      {notice && <p role="alert" className="mt-2 text-destructive">{translate(notice)}</p>}
      {history?.length === 0 && !loading && <p className="mt-2 text-muted-foreground">{translate('empty')}</p>}
      {history && history.length > 0 && (
        <ul className="divide-y divide-border">
          {history.map(item => (
            <li key={item.id} className="min-w-0 py-3">
              <p className="min-w-0 break-words font-semibold">{headingFor(item, locale)}</p>
              <p className="mt-1 text-xs text-muted-foreground">
                <time dateTime={item.deliveredAt}>{formatDisplayDate(item.deliveredAt, locale)}</time>
                {' · '}{translate(`state.${item.state}`)}
              </p>
              {item.actionable ? (
                <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-3">
                  <button type="button" data-testid="weekly-open" disabled={busy}
                    className={`${control} text-primary-accessible`}
                    onClick={() => void settle(item, 'open', onOpenedAction)}>
                    {translate(`action.${item.actionKind}`)}
                  </button>
                  <button type="button" data-testid="weekly-dismiss" disabled={busy}
                    className={`${control} text-muted-foreground`}
                    onClick={() => void settle(item, 'dismiss')}>
                    {translate('dismissReminder')}
                  </button>
                </div>
              ) : <p className="mt-1 text-sm">{translate(`action.${item.actionKind}`)}</p>}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
