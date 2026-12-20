'use client'

import { CircleCheck, CircleDashed, CircleDot, CircleMinus, CircleX, PackageCheck, RotateCcw, Sparkles } from 'lucide-react'
import { useTranslations } from 'next-intl'
import type { WorkState } from '@/lib/operating-loop/contracts'
import { cn } from '@/lib/utils'

const STYLE: Record<WorkState, { icon: typeof CircleDot; tone: string }> = {
  suggested: { icon: Sparkles, tone: 'border-primary/30 bg-primary/5 text-primary-accessible' },
  drafting: { icon: CircleDashed, tone: 'border-border bg-neutral-3 text-foreground' },
  awaiting_review: { icon: CircleDot, tone: 'border-tone-info/30 bg-tone-info-soft text-tone-info-fg' },
  changes_requested: { icon: RotateCcw, tone: 'border-tone-warning/30 bg-tone-warning-soft text-tone-warning-fg' },
  approved: { icon: CircleCheck, tone: 'border-tone-success/30 bg-tone-success-soft text-tone-success-fg' },
  delivered: { icon: PackageCheck, tone: 'border-tone-success/30 bg-tone-success-soft text-tone-success-fg' },
  outcome_recorded: { icon: CircleMinus, tone: 'border-border bg-muted text-foreground' },
  dismissed: { icon: CircleX, tone: 'border-border bg-muted text-muted-foreground' },
}

export function WorkStatusPill({ state, className }: { state: WorkState; className?: string }) {
  const t = useTranslations('operatingLoop')
  const { icon: Icon, tone } = STYLE[state]
  return (
    <span
      data-work-state={state}
      className={cn('inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-semibold', tone, className)}
    >
      <Icon aria-hidden="true" className="size-3.5" />
      {t(`status.${state}`)}
    </span>
  )
}
