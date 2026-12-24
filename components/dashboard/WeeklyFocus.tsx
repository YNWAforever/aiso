'use client'

import Link from 'next/link'
import { useTranslations } from 'next-intl'
import type { ComponentProps } from 'react'
import { useWeeklyReminder } from '@/components/dashboard/weekly-focus-client'
import { ActionCard } from '@/components/operating/ActionCard'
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
