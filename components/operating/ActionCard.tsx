'use client'

import { useState, type ReactNode } from 'react'
import Link from 'next/link'
import { ArrowRight } from 'lucide-react'
import { EvidenceBadge } from '@/components/ui/evidence-badge'
import { EvidenceDrawer } from '@/components/operating/EvidenceDrawer'
import { WorkStatusPill } from '@/components/operating/WorkStatusPill'
import type { EvidenceSource, WorkSummary } from '@/lib/operating-loop/contracts'
import { cn } from '@/lib/utils'

export function ActionCard({ item, variant = 'row', onPrimaryAction, onActionOpened, busy = false, className, evidenceDetails, weeklyFocus }: {
  item: WorkSummary
  variant?: 'hero' | 'row'
  onPrimaryAction?: () => void
  /** Optional beacon hook for link-based primary/secondary/title actions. */
  onActionOpened?: () => void
  busy?: boolean
  className?: string
  evidenceDetails?: { title: string; sources: readonly EvidenceSource[] }
  weeklyFocus?: { label: string; controls: ReactNode }
}) {
  const [evidenceOpen, setEvidenceOpen] = useState(false)
  const hero = variant === 'hero'
  const linkable = !item.href.startsWith('#') && !(weeklyFocus && item.href === item.primaryAction.href)
  const primary = onPrimaryAction ? (
    <button
      type="button"
      data-testid={weeklyFocus ? 'weekly-open' : undefined}
      disabled={busy}
      onClick={onPrimaryAction}
      className={cn(
        'inline-flex min-h-11 max-w-full items-center justify-center gap-2 rounded-xl px-4 text-center text-sm font-bold transition-colors disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary',
        hero ? 'bg-primary text-primary-foreground hover:bg-primary-accessible' : 'border border-border bg-card text-foreground hover:bg-secondary',
      )}
    >
      {item.primaryAction.label}
      <ArrowRight aria-hidden="true" className="size-4 shrink-0" />
    </button>
  ) : (
    <Link
      href={item.primaryAction.href}
      onClick={onActionOpened}
      className={cn(
        'inline-flex min-h-11 max-w-full items-center justify-center gap-2 rounded-xl px-4 text-center text-sm font-bold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary',
        hero ? 'bg-primary text-primary-foreground hover:bg-primary-accessible' : 'border border-border bg-card text-foreground hover:bg-secondary',
      )}
    >
      {item.primaryAction.label}
      <ArrowRight aria-hidden="true" className="size-4 shrink-0" />
    </Link>
  )

  return (
    <article
      data-testid={hero ? 'next-move-card' : 'work-card'}
      data-work-state={item.status}
      className={cn(
        'min-w-0 break-words',
        hero ? 'rounded-2xl border border-primary/30 bg-primary/5 p-5 shadow-e2 sm:p-6' : 'rounded-xl border border-border bg-card p-4',
        className,
      )}
    >
      <div className="flex flex-wrap items-center gap-2">
        {weeklyFocus && <span className="text-sm font-bold text-primary-accessible">{weeklyFocus.label}</span>}
        <WorkStatusPill state={item.status} />
        <EvidenceBadge evidence={item.evidence} onOpenDetail={evidenceDetails ? () => setEvidenceOpen(true) : undefined} />
        {evidenceDetails && (
          <EvidenceDrawer open={evidenceOpen} onOpenChange={setEvidenceOpen} title={evidenceDetails.title} evidence={item.evidence} sources={evidenceDetails.sources} />
        )}
      </div>
      <h3 className={cn('mt-3 font-bold text-foreground', hero ? 'text-xl sm:text-2xl' : 'text-base')}>
        {linkable
          ? <Link href={item.href} onClick={onActionOpened} className="underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">{item.title}</Link>
          : item.title}
      </h3>
      <p className={cn('mt-1.5 text-muted-foreground', hero ? 'text-sm leading-6' : 'text-sm')}>{item.whyItMatters}</p>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        {primary}
        {item.secondaryAction && (!weeklyFocus || item.secondaryAction.href !== item.primaryAction.href) && (
          <Link
            href={item.secondaryAction.href}
            onClick={onActionOpened}
            className="inline-flex min-h-11 items-center text-sm font-semibold text-foreground underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          >
            {item.secondaryAction.label}
          </Link>
        )}
      </div>
      {weeklyFocus?.controls}
    </article>
  )
}
