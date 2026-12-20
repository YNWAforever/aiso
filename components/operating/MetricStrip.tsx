'use client'

import Link from 'next/link'
import { EvidenceBadge } from '@/components/ui/evidence-badge'
import { EvidenceDrawerButton } from '@/components/operating/EvidenceDrawer'
import type { EvidenceSource, EvidenceSummary } from '@/lib/operating-loop/contracts'
import { cn } from '@/lib/utils'

export interface MetricItem {
  id: string
  label: string
  value: string | number | null
  evidence: EvidenceSummary
  detailHref?: string
  hint?: string
}

export function MetricStrip({ items, label, className, evidenceDetails }: {
  items: readonly MetricItem[]
  label: string
  locale: string
  className?: string
  evidenceDetails?: Record<string, { title: string; sources: readonly EvidenceSource[] }>
}) {
  const content = (item: MetricItem) => {
    const details = evidenceDetails?.[item.id]
    return (
    <>
      <span className="block text-xs font-medium text-muted-foreground">{item.label}</span>
      {item.value !== null
        ? <span className="mt-1 block break-words text-2xl font-black tabular-nums text-foreground">{item.value}</span>
        : <span aria-hidden="true" className="mt-1 block text-2xl font-black text-muted-foreground">—</span>}
      {item.hint && <span className="mt-0.5 block text-xs text-muted-foreground">{item.hint}</span>}
      <span className="mt-2 block">
        {details
          ? <EvidenceDrawerButton evidence={item.evidence} title={details.title} sources={details.sources} />
          : <EvidenceBadge evidence={item.evidence} />}
      </span>
    </>
    )
  }
  return (
    <section aria-label={label} className={cn('grid min-w-0 gap-3 sm:grid-cols-3', className)} data-testid="metric-strip">
      {items.map(item => item.detailHref
        ? (
            <Link
              key={item.id}
              href={item.detailHref}
              className="min-w-0 rounded-2xl border border-border bg-card p-4 shadow-e1 transition-colors hover:border-primary/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
            >
              {content(item)}
            </Link>
          )
        : (
            <div key={item.id} className="min-w-0 rounded-2xl border border-border bg-card p-4 shadow-e1">
              {content(item)}
            </div>
          ))}
    </section>
  )
}
