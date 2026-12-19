import Link from 'next/link'
import { ArrowRight, CircleAlert, Clock3, Minus } from 'lucide-react'
import { formatScanDate } from '@/components/dashboard/RecentScans'
import { industryLabel } from '@/lib/onboarding/industry'
import type { Portfolio, portfolioSignal } from '@/lib/view-models/portfolio'
import { cn } from '@/lib/utils'
import en from '@/messages/en.json'
import zhHK from '@/messages/zh-HK.json'

type Props = {
  client: Portfolio['clients'][number]
  signal: ReturnType<typeof portfolioSignal>
  lang: string
  compact: boolean
  href?: string
}

export function BrandCard({ client, signal, lang, compact, href }: Props) {
  const copy = (lang === 'zh-HK' ? zhHK : en).portfolio
  const { group, status, result } = signal
  const week = client.visibility.observedAt
  const Icon = group === 'review' ? CircleAlert : group === 'progress' ? Clock3 : Minus
  const sample = result && copy.sample
    .replace('{mentions}', String(result.brandMentions))
    .replace('{answers}', String(result.totalQueries))

  return <Link
    href={href ?? `/${lang}/dashboard/${encodeURIComponent(client.id)}`}
    prefetch={false}
    className={cn(
      'group flex h-full min-w-0 flex-col gap-4 bg-card p-5 transition-colors hover:bg-neutral-2 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary',
      compact ? 'lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] lg:items-center lg:gap-6 lg:py-4' : 'rounded-2xl border border-border shadow-e1 hover:border-primary/40',
    )}
  >
    <div className="min-w-0 [overflow-wrap:anywhere]">
      <h3 className="text-base font-bold text-foreground">{client.brand_name}</h3>
      {client.domain && <p className="mt-0.5 text-sm text-muted-foreground">{client.domain}</p>}
      {!compact && client.industry && <p className="mt-2 text-xs text-muted-foreground">{industryLabel(client.industry, lang)}</p>}
    </div>
    <div className="min-w-0 flex-1">
      {result ? <>
        <div className="flex flex-wrap items-center gap-2">
          <span className={cn('font-bold tracking-tight text-foreground tabular-nums', compact ? 'text-xl' : 'text-3xl')}>
            <span className="sr-only">{copy.visibility} </span>{Number(result.sovScore.toFixed(1))}%
          </span>
          {status === 'partial' && <span className="rounded-md bg-tone-warning-soft px-2 py-1 text-xs font-semibold text-tone-warning-fg">{copy.visibilityPartial}</span>}
        </div>
        <p className="mt-0.5 text-sm text-muted-foreground">{sample}</p>
      </> : <p className={cn(
        'inline-flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-sm font-medium',
        group === 'review' ? 'bg-tone-warning-soft text-tone-warning-fg' : group === 'progress' ? 'bg-tone-info-soft text-tone-info-fg' : 'bg-secondary text-muted-foreground',
      )}>
        <Icon aria-hidden="true" className="size-4 shrink-0" />
        {status === 'error' ? copy.visibilityError : status === 'empty' ? copy.visibilityEmpty : copy.status[status]}
      </p>}
    </div>
    <div className={cn('flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3', compact && 'lg:min-w-32 lg:flex-col lg:items-end lg:border-0 lg:pt-0')}>
      {week && status !== 'error' && <time dateTime={week} className="text-xs text-muted-foreground">
        <span className="sr-only">{copy.observedAt} </span>{formatScanDate(week, lang)}
      </time>}
      <span className="ml-auto inline-flex items-center gap-1 text-sm font-semibold text-primary-accessible group-hover:underline">
        {copy.openBrand}<ArrowRight aria-hidden="true" className="size-4" />
      </span>
    </div>
  </Link>
}
