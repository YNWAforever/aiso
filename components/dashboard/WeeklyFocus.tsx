'use client'

import Link from 'next/link'
import { useTranslations } from 'next-intl'
import type { ComponentProps } from 'react'
import { useWeeklyReminder } from '@/components/dashboard/weekly-focus-client'
import { ActionCard } from '@/components/operating/ActionCard'
import { formatDisplayDate } from '@/lib/format/date'
import { lifecyclePreferencesHref } from '@/lib/lifecycle/contract'

const control = 'inline-flex min-h-11 min-w-11 max-w-full items-center justify-center rounded-md text-start text-sm font-semibold underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-60'
type Hero = Pick<ComponentProps<typeof ActionCard>, 'item' | 'onActionOpened' | 'evidenceDetails'>

export function WeeklyFocus({ lang, hero }: { lang: string; hero?: Hero }) {
  const locale = lang === 'zh-HK' ? 'zh-HK' : 'en'
  const translate = useTranslations('weeklyFocus')
  const { focus, busy, notice, settle } = useWeeklyReminder('visit', locale)
  const sameBrand = hero && focus?.brandId === hero.item.brandId
  const matches = sameBrand && focus?.href === hero.item.primaryAction.href
  const controls = focus && (
    <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-4 text-muted-foreground">
      <button type="button" data-testid="weekly-dismiss" disabled={busy} className={control}
        onClick={() => settle(focus.id, 'dismiss')}>
        {translate('dismiss')}
      </button>
      <Link href={`${lifecyclePreferencesHref(locale)}#reminders`} className={control}>
        {translate('manage')}
      </Link>
      {notice && <p role="alert" className="w-full text-sm text-destructive">{translate(notice)}</p>}
    </div>
  )
  return (
    <>
      {hero && (
        <div data-testid={matches ? 'weekly-focus' : undefined}>
          <ActionCard
            {...hero}
            variant="hero"
            busy={matches && busy}
            weeklyFocus={matches ? { label: translate('title'), controls } : undefined}
            onPrimaryAction={matches && focus ? () => settle(focus.id, 'open', hero.onActionOpened) : undefined}
          />
        </div>
      )}
      {focus && !sameBrand && (
        <section data-testid="weekly-focus" aria-label={translate('title')}
          className="min-w-0 rounded-xl border border-border bg-card px-4 py-3 [overflow-wrap:anywhere] [&:not(:first-child)]:mt-3">
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 text-sm">
            <span className="font-bold text-primary-accessible">{translate('title')}</span>
            <strong className="min-w-0 text-foreground">{focus.brandName}</strong>
            <button type="button" data-testid="weekly-open" disabled={busy} className={`${control} text-primary-accessible`}
              onClick={() => settle(focus.id, 'open')}>
              {translate(`action.${focus.actionKind}`)}
            </button>
          </div>
          {controls}
        </section>
      )}
      {!focus && notice === 'stale' && <p role="status" className="mt-2 text-sm text-muted-foreground">{translate(notice)}</p>}
    </>
  )
}

export function WeeklyHistory({ lang, onOpenedAction }: { lang: string; onOpenedAction: () => void }) {
  const locale = lang === 'zh-HK' ? 'zh-HK' : 'en'
  const translate = useTranslations('weeklyFocus')
  const bell = useTranslations('notificationBell')
  const { history, busy, notice, settle, loading, loadFailed, retry } = useWeeklyReminder('history', locale)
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
      {history?.length === 0 && <p className="mt-2 text-muted-foreground">{translate('empty')}</p>}
      {history && history.length > 0 && (
        <ul className="divide-y divide-border">
          {history.map(item => (
            <li key={item.id} className="min-w-0 py-3">
              <p className="font-semibold">{item.brandName}</p>
              <p className="mt-1 text-xs text-muted-foreground">
                <time dateTime={item.deliveredAt}>{formatDisplayDate(item.deliveredAt, locale)}</time>
                {' · '}{translate(`state.${item.state}`)}
              </p>
              {item.actionable ? (
                <div className="flex flex-wrap gap-x-4">
                  <button type="button" data-testid="weekly-open" disabled={busy} className={`${control} text-primary-accessible`}
                    onClick={() => settle(item.id, 'open', onOpenedAction)}>
                    {translate(`action.${item.actionKind}`)}
                  </button>
                  <button type="button" data-testid="weekly-dismiss" disabled={busy} className={`${control} text-muted-foreground`}
                    onClick={() => settle(item.id, 'dismiss')}>
                    {translate('dismiss')}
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
