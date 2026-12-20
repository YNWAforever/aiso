import { CheckCircle2, CircleAlert, CircleDashed, CircleMinus } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'
import type { EvidenceState, EvidenceSummary } from '@/lib/operating-loop/contracts'
import { cn } from '@/lib/utils'

const styles = {
  measured: { icon: CheckCircle2, tone: 'border-tone-success/30 bg-tone-success-soft text-tone-success-fg' },
  partial: { icon: CircleMinus, tone: 'border-tone-warning/30 bg-tone-warning-soft text-tone-warning-fg' },
  not_measured: { icon: CircleDashed, tone: 'border-border bg-muted text-muted-foreground' },
  unavailable: { icon: CircleAlert, tone: 'border-tone-danger/30 bg-tone-danger-soft text-tone-danger-fg' },
} satisfies Record<EvidenceState, { icon: typeof CheckCircle2; tone: string }>

export function EvidenceBadge({ evidence, className, onOpenDetail }: { evidence: EvidenceSummary; className?: string; onOpenDetail?: () => void }) {
  const t = useTranslations('dashboard.operating.evidence')
  const locale = useLocale()
  const { icon: Icon, tone } = styles[evidence.state]
  const date = evidence.state === 'not_measured' || !evidence.asOf ? null : new Date(evidence.asOf)
  const asOf = date && Number.isFinite(date.getTime()) ? new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(date) : null
  const content = <>
    <Icon aria-hidden="true" className="size-3.5 shrink-0" />
    <span>{t(evidence.state)}</span>
    {asOf && <time dateTime={evidence.asOf}>{t('asOf', { date: asOf })}</time>}
  </>
  const classes = cn('inline-flex max-w-full flex-wrap items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold', tone, onOpenDetail && 'min-h-11 cursor-pointer text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary', className)
  return onOpenDetail
    ? <button type="button" data-evidence-state={evidence.state} onClick={onOpenDetail} className={classes}>{content}</button>
    : <span data-evidence-state={evidence.state} className={classes}>{content}</span>
}
