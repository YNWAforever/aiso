import {industryLabel} from '@/lib/onboarding/industry'
import {PulseCoverage} from '@/components/pulse/PulseCoverage'
import Link from 'next/link'
import { ArrowRight } from 'lucide-react'
import type { Portfolio } from '@/lib/view-models/portfolio'
import { formatScanDate } from '@/components/dashboard/RecentScans'
import en from '@/messages/en.json'
import zhHK from '@/messages/zh-HK.json'

type Props = { client: Portfolio['clients'][number]; lang: string }
export function BrandCard({client,lang}: Props) {
  const copy = (lang === 'zh-HK' ? zhHK : en).portfolio
  const visibility = client.visibility
  const coverage = visibility.coverage
  const hasCoverage = Boolean(coverage && (coverage.expected === null || coverage.expected > 0 || coverage.collected > 0))
  return <Link href={`/${lang}/dashboard/${client.id}`} className="group flex h-full min-w-0 flex-col rounded-2xl border border-border bg-card p-5 shadow-e1 card-interactive">
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <h3 className="break-words text-base font-bold text-foreground">{client.brand_name}</h3>
        {client.domain && <p className="mt-0.5 break-all text-xs text-muted-foreground">{client.domain}</p>}
      </div>
      {client.industry && <span className="shrink-0 rounded-full bg-secondary px-2.5 py-1 text-xs font-medium text-muted-foreground">{industryLabel(client.industry, lang)}</span>}
    </div>
    <div className="mt-5 flex-1">
      <p className="text-xs font-medium text-muted-foreground">{copy.visibility}</p>
      {visibility.state !== 'error' && visibility.data
        ? <div className="mt-1 flex flex-wrap items-baseline gap-2">
            <p className="text-3xl font-black tracking-tight tabular-nums text-foreground">{Number(visibility.data.sovScore.toFixed(1))}%</p>
            {visibility.state === 'partial' && <span className="rounded-full bg-tone-warning-soft px-2 py-0.5 text-xs font-semibold text-tone-warning-fg">{copy.visibilityPartial}</span>}
          </div>
        : <p className="mt-1 text-sm leading-6 text-muted-foreground">{visibility.state === 'error' ? copy.visibilityError : copy.visibilityEmpty}</p>}
      {hasCoverage && <PulseCoverage coverage={coverage} lang={lang}/>}
    </div>
    <div className="mt-5 flex items-center justify-between gap-3 border-t border-border pt-3">
      <p className="min-w-0 truncate text-xs text-muted-foreground">
        {visibility.observedAt ? <>{copy.observedAt}: <time dateTime={visibility.observedAt}>{formatScanDate(visibility.observedAt, lang)}</time></> : copy.dateUnknown}
      </p>
      <span className="inline-flex shrink-0 items-center gap-1 text-xs font-semibold text-primary-accessible">
        {copy.openBrand}<ArrowRight aria-hidden="true" className="size-3.5 transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none" />
      </span>
    </div>
  </Link>
}
