'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { ArrowUpRight, History, Plug, Sparkles } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import type { AssistantContext } from '@/lib/operating-loop/assistant'
import { guidedAssistantConnectionsHref, guidedAssistantHref } from '@/lib/operating-loop/links'
import { trackGuidedEvent } from '@/lib/funnel-client'
import { cn } from '@/lib/utils'

export function AssistantDock({ lang, context, brandName, className }: {
  lang: string
  context: AssistantContext
  brandName?: string
  className?: string
}) {
  const t = useTranslations('operatingLoop')
  const [open, setOpen] = useState(false)
  const restoreRef = useRef<HTMLElement | null>(null)
  const wasOpen = useRef(false)

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.altKey && event.shiftKey && event.key.toLowerCase() === 'a') {
        event.preventDefault()
        setOpen(current => !current)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  useEffect(() => {
    if (open) {
      const alreadyOpen = wasOpen.current
      wasOpen.current = true
      if (!alreadyOpen) {
        trackGuidedEvent({
          name: 'guided_assistant_dock_opened',
          locale: lang === 'zh-HK' ? 'zh-HK' : 'en',
          surface: context.surface,
        })
      }
      const active = document.activeElement
      if (active instanceof HTMLElement && active !== document.body) restoreRef.current = active
    } else if (wasOpen.current) {
      wasOpen.current = false
      const target = restoreRef.current
      restoreRef.current = null
      requestAnimationFrame(() => target?.focus())
    }
  }, [open, lang, context.surface])

  const selectionLabels = [
    context.workId ? t('assistantDock.context.work') : null,
    context.reportId ? t('assistantDock.context.report') : null,
    context.scanId ? t('assistantDock.context.scan') : null,
  ].filter((label): label is string => Boolean(label))

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={t('assistantDock.open', { brand: brandName ?? '' })}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-keyshortcuts="Alt+Shift+A"
        title={t('assistantDock.shortcut')}
        className={cn(
          'inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-2 rounded-lg px-2 text-sm font-semibold text-foreground hover:bg-secondary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary',
          className,
        )}
      >
        <Sparkles aria-hidden="true" className="size-4" />
        <span className="hidden xl:inline">{t('assistantDock.trigger')}</span>
      </button>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent>
          <SheetHeader>
            <SheetTitle className="pr-8">{t('assistantDock.title')}</SheetTitle>
            <SheetDescription>{t('assistantDock.description')}</SheetDescription>
          </SheetHeader>
          <div className="space-y-4">
            <div className="space-y-2 rounded-xl border border-border bg-background p-3">
              <p className="text-sm font-semibold text-foreground">{brandName ?? context.brandId}</p>
              <div className="flex flex-wrap gap-1.5">
                <span className="rounded-full bg-primary/5 px-2.5 py-1 text-xs font-semibold text-primary-accessible">
                  {t(`assistantDock.surfaces.${context.surface}`)}
                </span>
                {selectionLabels.map(label => (
                  <span key={label} className="rounded-full bg-muted px-2.5 py-1 text-xs font-medium text-muted-foreground">{label}</span>
                ))}
              </div>
              {context.selectionSummary && <p className="break-words text-xs text-muted-foreground">{context.selectionSummary}</p>}
            </div>
            <Link
              href={guidedAssistantHref(lang, context.brandId)}
              onClick={() => setOpen(false)}
              className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-lg bg-primary px-4 text-sm font-bold text-primary-foreground hover:bg-primary-accessible"
            >
              {t('assistantDock.start')}
              <ArrowUpRight aria-hidden="true" className="size-4" />
            </Link>
            <nav aria-label={t('assistantDock.linksLabel')} className="flex flex-col gap-1">
              <Link
                href={guidedAssistantHref(lang, context.brandId, { panel: 'history' })}
                onClick={() => setOpen(false)}
                className="inline-flex min-h-11 items-center gap-2 rounded-lg px-3 text-sm font-semibold text-foreground hover:bg-secondary"
              >
                <History aria-hidden="true" className="size-4 text-muted-foreground" />
                {t('assistantDock.history')}
              </Link>
              <Link
                href={guidedAssistantConnectionsHref(lang, context.brandId)}
                onClick={() => setOpen(false)}
                className="inline-flex min-h-11 items-center gap-2 rounded-lg px-3 text-sm font-semibold text-foreground hover:bg-secondary"
              >
                <Plug aria-hidden="true" className="size-4 text-muted-foreground" />
                {t('assistantDock.connections')}
              </Link>
            </nav>
            <p className="text-xs leading-5 text-muted-foreground">{t('assistantDock.sideEffectNote')}</p>
          </div>
        </SheetContent>
      </Sheet>
    </>
  )
}
