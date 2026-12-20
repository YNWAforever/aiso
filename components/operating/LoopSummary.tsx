'use client'

import Link from 'next/link'
import { Activity, ChevronDown, CircleAlert, CircleCheck, CircleDashed, Lightbulb, LineChart, Send, Wrench } from 'lucide-react'
import { useTranslations } from 'next-intl'
import type { LoopStage, LoopStageView } from '@/lib/operating-loop/contracts'
import { cn } from '@/lib/utils'

const ICONS: Record<LoopStage, typeof Activity> = {
  monitor: Activity,
  decide: Lightbulb,
  act: Wrench,
  deliver: Send,
  measure: LineChart,
}

const TONE: Record<LoopStageView['state'], string> = {
  active: 'border-primary bg-primary/5 text-foreground',
  complete: 'border-tone-success/30 bg-tone-success-soft text-tone-success-fg',
  idle: 'border-border bg-card text-muted-foreground',
  blocked: 'border-tone-warning/30 bg-tone-warning-soft text-tone-warning-fg',
  unavailable: 'border-tone-danger/30 bg-tone-danger-soft text-tone-danger-fg',
}

function StageList({ stages }: { stages: readonly LoopStageView[] }) {
  const t = useTranslations('operatingLoop')
  return (
    <ol className="grid grid-cols-1 gap-2 sm:grid-cols-5">
      {stages.map(stage => {
        const Icon = ICONS[stage.key]
        return (
          <li key={stage.key} className="min-w-0">
            <Link
              href={stage.href}
              aria-current={stage.state === 'active' ? 'step' : undefined}
              className={cn(
                'flex min-h-11 min-w-0 items-center gap-2.5 rounded-xl border px-3 py-2 text-sm transition-colors hover:border-primary/50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary',
                TONE[stage.state],
              )}
            >
              <span
                aria-hidden="true"
                className={cn(
                  'flex size-8 shrink-0 items-center justify-center rounded-full',
                  stage.state === 'active' ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground',
                )}
              >
                <Icon className="size-4" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-semibold">{t(`loop.stages.${stage.key}`)}</span>
                <span className="flex items-center gap-1 text-xs">
                  {stage.state === 'complete' ? <CircleCheck aria-hidden="true" className="size-3" />
                    : stage.state === 'blocked' ? <CircleAlert aria-hidden="true" className="size-3" />
                      : stage.state === 'idle' ? <CircleDashed aria-hidden="true" className="size-3" /> : null}
                  {stage.statusLabel}
                </span>
              </span>
            </Link>
          </li>
        )
      })}
    </ol>
  )
}

export function LoopSummary({ activeStage, stages, compact = false, className }: {
  activeStage: LoopStage
  stages: readonly LoopStageView[]
  compact?: boolean
  className?: string
}) {
  const t = useTranslations('operatingLoop')
  const active = stages.find(stage => stage.key === activeStage) ?? stages[0]
  if (compact) {
    return (
      <nav aria-label={t('loop.label')} className={cn('min-w-0', className)}>
        <StageList stages={stages} />
      </nav>
    )
  }
  return (
    <nav aria-label={t('loop.label')} className={cn('min-w-0', className)}>
      {active && (
        <details className="group rounded-xl border border-border bg-card sm:hidden">
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 px-3 py-2 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary [&::-webkit-details-marker]:hidden">
            <span className="min-w-0 truncate">
              {t('loop.stages.' + active.key)} · <span className="font-normal text-muted-foreground">{active.statusLabel}</span>
            </span>
            <span className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-primary-accessible">
              {t('loop.allStages')}
              <ChevronDown aria-hidden="true" className="size-4 transition-transform group-open:rotate-180" />
            </span>
          </summary>
          <div className="border-t border-border p-2">
            <StageList stages={stages} />
          </div>
        </details>
      )}
      <div className="hidden sm:block">
        <StageList stages={stages} />
      </div>
    </nav>
  )
}
