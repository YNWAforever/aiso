'use client'

import Link from 'next/link'
import {
  CheckCircle2, FilePenLine, LineChart, MessageSquare, PackageCheck, RotateCcw, Send, ShieldCheck, Sparkles, type LucideIcon,
} from 'lucide-react'
import { useFormatter, useTranslations } from 'next-intl'
import type { LoopStage, ViewState, WorkEvent, WorkEventKind } from '@/lib/operating-loop/contracts'
import { cn } from '@/lib/utils'

const ICONS: Record<WorkEventKind, LucideIcon> = {
  suggested: Sparkles,
  draft_saved: FilePenLine,
  submitted: Send,
  changes_requested: RotateCcw,
  approved: CheckCircle2,
  delivered: PackageCheck,
  verification: ShieldCheck,
  outcome_recorded: LineChart,
  note: MessageSquare,
}

export function WorkTimeline({ currentStage, events, state, emptyMessage }: {
  currentStage: LoopStage
  events: readonly WorkEvent[]
  state: ViewState
  emptyMessage?: string
}) {
  const t = useTranslations('operatingLoop')
  const format = useFormatter()
  if (state === 'loading') {
    return <p className="text-sm text-muted-foreground">{t('timeline.loading')}</p>
  }
  if (state === 'error') {
    return <p role="alert" className="rounded-xl border border-tone-danger/40 bg-tone-danger-soft p-3 text-sm text-tone-danger-fg">{t('timeline.unavailable')}</p>
  }
  if (state === 'empty' || events.length === 0) {
    return <p className="rounded-xl border border-dashed border-border bg-muted/30 p-4 text-sm text-muted-foreground">{emptyMessage ?? t('timeline.empty')}</p>
  }
  const ordered = [...events].sort((left, right) => Date.parse(right.at) - Date.parse(left.at))
  const date = (value: string) => {
    const parsed = new Date(value)
    return Number.isFinite(parsed.getTime())
      ? format.dateTime(parsed, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' })
      : value
  }
  return (
    <section aria-label={t('timeline.label')} data-current-stage={currentStage}>
      <ol className="relative space-y-4 border-l border-border pl-5">
        {ordered.map(event => {
          const Icon = ICONS[event.kind]
          const stageKey = event.stage
          return (
            <li key={event.id} className="min-w-0">
              <span
                aria-hidden="true"
                className={cn(
                  'absolute -left-[1.0625rem] flex size-8 items-center justify-center rounded-full border bg-card',
                  event.tone === 'success' ? 'border-tone-success/40 text-tone-success-fg'
                    : event.tone === 'attention' ? 'border-tone-warning/40 text-tone-warning-fg'
                      : 'border-border text-muted-foreground',
                )}
              >
                <Icon className="size-4" />
              </span>
              <div className="min-w-0 space-y-1">
                <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-semibold text-foreground">
                  <span className="break-words">{event.title}</span>
                  <span className="rounded-md bg-muted px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground">{t(`loop.stages.${stageKey}`)}</span>
                </p>
                {event.detail && <p className="whitespace-pre-wrap break-words text-sm text-muted-foreground">{event.detail}</p>}
                <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
                  <time dateTime={event.at}>{date(event.at)}</time>
                  {event.actor?.displayName && <span>· {event.actor.displayName}</span>}
                </p>
                {event.href && (
                  <Link href={event.href} className="inline-flex min-h-11 items-center text-sm font-semibold text-primary-accessible underline underline-offset-4">
                    {t('timeline.open')}
                  </Link>
                )}
              </div>
            </li>
          )
        })}
      </ol>
    </section>
  )
}
