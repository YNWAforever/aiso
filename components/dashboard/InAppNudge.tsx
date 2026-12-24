'use client'

import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { useNudgePrompt } from '@/components/dashboard/reminder-client'
import { lifecyclePreferencesHref, type LifecycleLocale } from '@/lib/lifecycle/contract'
import type { NudgeTouchpoint } from '@/lib/lifecycle/nudges'
import type { GuidedWorkView } from '@/lib/operating-loop/contracts'

const control = 'inline-flex min-h-11 min-w-11 items-center justify-center rounded-md px-2 text-sm font-semibold underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-60'
const action = 'inline-flex min-h-11 min-w-11 max-w-full items-center justify-center rounded-lg border border-border bg-card px-3 py-2 text-center text-sm font-semibold text-foreground hover:bg-secondary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-60'

function localeOf(lang: string): LifecycleLocale {
  return lang === 'zh-HK' ? 'zh-HK' : 'en'
}

function monthLabel(periodKey: string, locale: LifecycleLocale): string {
  const value = new Date(`${periodKey}-01T00:00:00Z`)
  return Number.isFinite(value.getTime())
    ? new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'long', timeZone: 'UTC' }).format(value)
    : periodKey
}

function Prompt({ lang, touchpoint, clientId, workId }: {
  lang: string
  touchpoint: NudgeTouchpoint
  clientId: string
  workId?: string
}) {
  const locale = localeOf(lang)
  const translate = useTranslations('weeklyFocus')
  const { nudge, busy, notice, settle } = useNudgePrompt({
    touchpoint, clientId, ...(workId ? { workId } : {}), locale,
  })
  if (!nudge) {
    return notice === 'stale'
      ? <p role="status" className="text-sm text-muted-foreground">{translate('stale')}</p>
      : null
  }
  const heading = nudge
    ? touchpoint === 'monthly_close'
      ? `${nudge.brandName} · ${monthLabel(nudge.periodKey, locale)}`
      : nudge.title ?? nudge.brandName
    : ''
  return (
    <aside data-testid="lifecycle-nudge" aria-label={translate(`nudge.${touchpoint}`)}
      className="min-w-0 rounded-xl border border-border bg-card px-3 py-2 [overflow-wrap:anywhere]">
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
          <div className="flex min-w-0 flex-wrap items-baseline gap-x-2">
            <span className="text-xs font-bold uppercase tracking-wide text-primary-accessible">{translate(`nudge.${touchpoint}`)}</span>
            <strong className="min-w-0 text-sm text-foreground">{heading}</strong>
          </div>
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
            <button type="button" data-testid="nudge-open" disabled={busy} className={action}
              onClick={() => void settle(nudge.id, 'open')}>
              {translate(`action.${nudge.actionKind}`)}
            </button>
            <button type="button" data-testid="nudge-dismiss" disabled={busy} className={`${control} text-muted-foreground`}
              onClick={() => void settle(nudge.id, 'dismiss')}>
              {translate('dismissReminder')}
            </button>
            <Link href={`${lifecyclePreferencesHref(locale)}#reminders`} className={`${control} text-foreground`}>
              {translate('manage')}
            </Link>
          </div>
      </div>
      {notice && <p role="alert" className="mt-1 text-sm text-destructive">{translate(notice)}</p>}
    </aside>
  )
}

export function MonthlyCloseNudge({ lang, clientId, enabled }: {
  lang: string; clientId: string; enabled: boolean
}) {
  if (!enabled) return null
  return <Prompt lang={lang} touchpoint="monthly_close" clientId={clientId} />
}

export function WorkNudge({ lang, clientId, workId, view, enabled }: {
  lang: string; clientId: string; workId: string; view: GuidedWorkView; enabled: boolean
}) {
  if (!enabled || (view !== 'review' && view !== 'delivery')) return null
  const touchpoint = view === 'review' ? 'approval_nudge' : 'delivery_nudge'
  return <Prompt key={touchpoint} lang={lang} touchpoint={touchpoint} clientId={clientId} workId={workId} />
}
