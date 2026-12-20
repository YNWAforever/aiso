'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { ArrowRight } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'
import { EvidenceBadge } from '@/components/ui/evidence-badge'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import type { ActionLink, EvidenceSource, EvidenceSummary } from '@/lib/operating-loop/contracts'

export function EvidenceDrawer({ open, onOpenChange, title, evidence, sources, primaryAction }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  evidence: EvidenceSummary
  sources: readonly EvidenceSource[]
  primaryAction?: ActionLink
}) {
  const t = useTranslations('operatingLoop')
  const locale = useLocale()
  const restoreRef = useRef<HTMLElement | null>(null)
  const wasOpen = useRef(false)
  useEffect(() => {
    if (open) {
      wasOpen.current = true
      const active = document.activeElement
      if (active instanceof HTMLElement && active !== document.body) restoreRef.current = active
    } else if (wasOpen.current) {
      wasOpen.current = false
      const target = restoreRef.current
      restoreRef.current = null
      requestAnimationFrame(() => target?.focus())
    }
  }, [open])
  const date = (value?: string) => {
    if (!value) return null
    const parsed = new Date(value)
    return Number.isFinite(parsed.getTime())
      ? new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' }).format(parsed)
      : null
  }
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent>
        <SheetHeader>
          <SheetTitle className="break-words pr-8 text-lg font-bold">{title}</SheetTitle>
          <SheetDescription>{t('evidence.drawerDescription')}</SheetDescription>
        </SheetHeader>
        <div className="space-y-4">
          <EvidenceBadge evidence={evidence} />
          {sources.length === 0
            ? <p className="text-sm text-muted-foreground">{t('evidence.noSources')}</p>
            : (
                <ul className="space-y-4">
                  {sources.map(source => {
                    const observed = date(source.observedAt)
                    return (
                      <li key={source.id} className="min-w-0 space-y-1.5 rounded-xl border border-border p-3">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="rounded-md bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">{t(`evidence.kind.${source.kind}`)}</span>
                          {observed && <time dateTime={source.observedAt} className="text-xs text-muted-foreground">{observed}</time>}
                        </div>
                        <p className="break-words text-sm font-semibold text-foreground">{source.title}</p>
                        <p className="break-words text-sm text-muted-foreground">{source.summary}</p>
                        {source.limitations?.length ? (
                          <div className="space-y-1">
                            <p className="text-xs font-semibold text-muted-foreground">{t('evidence.limitations')}</p>
                            <ul className="list-disc space-y-1 pl-4 text-xs text-muted-foreground">
                              {source.limitations.map((limitation, index) => <li key={index} className="break-words">{limitation}</li>)}
                            </ul>
                          </div>
                        ) : null}
                        {source.href && (
                          <Link href={source.href} className="inline-flex min-h-11 items-center text-sm font-semibold text-primary-accessible underline underline-offset-4">
                            {t('evidence.openRecord')}
                          </Link>
                        )}
                      </li>
                    )
                  })}
                </ul>
              )}
          {primaryAction && (
            <Link
              href={primaryAction.href}
              className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground"
            >
              {primaryAction.label}
              <ArrowRight aria-hidden="true" className="size-4" />
            </Link>
          )}
        </div>
      </SheetContent>
    </Sheet>
  )
}

export function EvidenceDrawerButton({ evidence, title, sources, primaryAction, className }: {
  evidence: EvidenceSummary
  title: string
  sources: readonly EvidenceSource[]
  primaryAction?: ActionLink
  className?: string
}) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <EvidenceBadge evidence={evidence} onOpenDetail={() => setOpen(true)} className={className} />
      <EvidenceDrawer open={open} onOpenChange={setOpen} title={title} evidence={evidence} sources={sources} primaryAction={primaryAction} />
    </>
  )
}
