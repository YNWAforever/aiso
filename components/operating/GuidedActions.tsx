'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { ArrowRight, RefreshCw, ScanSearch } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'
import { ActionQueue } from '@/components/operating/ActionQueue'
import { EmptyState } from '@/components/ui/empty-state'
import { scanOpportunityCopy } from '@/lib/opportunities/presentation'
import type { TaskRow } from '@/lib/tasks/status'
import {
  guidedActionsHref, guidedScanHref, guidedScanResultHref, guidedWorkHref,
} from '@/lib/operating-loop/links'
import {
  buildWorkSummaries, workGroupForState, type ActionStatusFilter, type GuidedTranslate, type SuggestionItem,
} from '@/lib/operating-loop/work'
import { cn } from '@/lib/utils'
import { trackGuidedEvent } from '@/lib/funnel-client'
import type { WorkSummary } from '@/lib/operating-loop/contracts'

export interface GuidedScanRow {
  id: string
  domain: string
  score: number | null
  createdAt: string | null
}

const FILTERS: readonly ActionStatusFilter[] = ['attention', 'progress', 'review', 'approved', 'delivered', 'results', 'all']

export function GuidedActions({
  lang, clientId, tasks, tasksUnavailable, suggestions, suggestionsUnavailable, scans,
  view = 'queue', initialStatus = 'attention', telemetry = true,
}: {
  lang: string
  clientId: string
  tasks: TaskRow[] | null
  tasksUnavailable: boolean
  suggestions: SuggestionItem[]
  suggestionsUnavailable: boolean
  scans: GuidedScanRow[]
  view?: 'queue' | 'opportunities'
  initialStatus?: ActionStatusFilter
  /** False when the legacy text of this route is shown with the guided flag off. */
  telemetry?: boolean
}) {
  const t = useTranslations('operatingLoop')
  const opportunitiesT = useTranslations('opportunities')
  const locale = useLocale() === 'zh-HK' ? 'zh-HK' : 'en'
  const router = useRouter()
  const [status, setStatus] = useState<ActionStatusFilter>(initialStatus)
  const [savingId, setSavingId] = useState<string | null>(null)
  const [error, setError] = useState<'save' | 'conflict' | null>(null)

  const translate: GuidedTranslate = (key, values) => t(key, values)
  const describe = (suggestion: SuggestionItem) => {
    const copy = suggestion.evidence.kind === 'scan-check' ? scanOpportunityCopy(suggestion.evidence, locale) : null
    const args = copy ? { ...suggestion.args, checkTitle: copy.title, checkAction: copy.action } : suggestion.args
    return {
      title: opportunitiesT(`rules.${suggestion.titleKey}.title`, args),
      why: opportunitiesT(`rules.${suggestion.actionKey}.action`, args),
    }
  }
  const items = buildWorkSummaries(tasks ?? [], suggestions, { lang, clientId, translate, describe })
  const counts: Record<ActionStatusFilter, number> = { all: items.length, attention: 0, progress: 0, review: 0, approved: 0, delivered: 0, results: 0 }
  for (const item of items) {
    const group = workGroupForState(item.status)
    if (group) counts[group]++
  }
  const filtered = view === 'opportunities'
    ? items.filter(item => item.status === 'suggested' || item.status === 'drafting')
    : status === 'all' ? items : items.filter(item => workGroupForState(item.status) === status)

  function changeFilter(next: ActionStatusFilter) {
    setStatus(next)
    setError(null)
    if (typeof window === 'undefined') return
    const url = new URL(window.location.href)
    if (next === 'attention') url.searchParams.delete('status')
    else url.searchParams.set('status', next)
    window.history.replaceState(window.history.state, '', url)
  }

  async function saveSuggestion(item: { id: string }) {
    if (savingId) return
    const suggestion = suggestions.find(row => `suggestion:${row.key}` === item.id)
    if (!suggestion) return
    setSavingId(item.id)
    setError(null)
    try {
      const response = await fetch(`/api/clients/${encodeURIComponent(clientId)}/work-items`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          source: suggestion.source,
          ruleVersion: suggestion.ruleVersion,
          fingerprint: suggestion.fingerprint,
          locale,
        }),
      })
      if (response.status === 409) {
        setError('conflict')
        return
      }
      if (!response.ok) {
        setError('save')
        return
      }
      const result = await response.json() as { item?: { id?: string; clientId?: string } }
      if (!result.item || typeof result.item.id !== 'string' || result.item.clientId !== clientId) {
        setError('save')
        return
      }
      router.push(guidedWorkHref(lang, clientId, result.item.id, 'draft'))
    } catch {
      setError('save')
    } finally {
      setSavingId(null)
    }
  }
  function openPrimary(item: WorkSummary) {
    if (telemetry) {
      trackGuidedEvent({
        name: 'guided_next_move_opened',
        locale,
        actionKind: 'suggestion',
        evidenceState: item.evidence.state,
      })
    }
    void saveSuggestion(item)
  }

  const emptyTitle = view === 'opportunities' ? t('actions.emptyOpportunitiesTitle') : t('actions.emptyTitle')
  const emptyBody = view === 'opportunities' ? t('actions.emptyOpportunitiesBody') : t('actions.emptyBody')
  const hasWork = items.length > 0

  return (
    <div className="min-w-0 space-y-6">
      {tasksUnavailable && (
        <p role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-tone-danger/40 bg-tone-danger-soft p-3 text-sm text-tone-danger-fg">
          {t('actions.unavailable')}
          <Link href={`/${lang}/dashboard/${clientId}/actions`} className="inline-flex min-h-11 items-center font-semibold underline">
            {t('actions.retry')}
          </Link>
        </p>
      )}
      {suggestionsUnavailable && (
        <p role="alert" className="rounded-xl border border-tone-warning/40 bg-tone-warning-soft p-3 text-sm text-tone-warning-fg">
          {t('actions.suggestionsUnavailable')}
        </p>
      )}
      {error && (
        <p role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-tone-danger/40 bg-tone-danger-soft p-3 text-sm text-tone-danger-fg">
          {t(error === 'conflict' ? 'actions.saveConflict' : 'actions.saveError')}
          <button type="button" onClick={() => window.location.reload()} className="inline-flex min-h-11 items-center gap-1.5 font-semibold underline">
            <RefreshCw aria-hidden="true" className="size-4" />{t('actions.refresh')}
          </button>
        </p>
      )}
      {view === 'queue' && (
        <div role="group" aria-label={t('actions.filters')} className="flex flex-wrap gap-2">
          {FILTERS.map(filter => (
            <button
              key={filter}
              type="button"
              aria-pressed={status === filter}
              onClick={() => changeFilter(filter)}
              className={cn(
                'inline-flex min-h-11 items-center rounded-full border px-3 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary',
                status === filter ? 'border-foreground bg-foreground text-background' : 'border-border bg-card text-foreground hover:bg-secondary',
              )}
            >
              {t(`filters.${filter}`)} ({counts[filter]})
            </button>
          ))}
        </div>
      )}
      {filtered.length === 0 ? (
        view === 'queue' && status !== 'all' && hasWork
          ? (
              <EmptyState
                illustration="tasks"
                title={t('actions.emptyFilterTitle')}
                description={t('actions.emptyFilterBody')}
                action={(
                  <Link
                    href={guidedActionsHref(lang, clientId, { status: 'all' })}
                    className="inline-flex min-h-11 items-center rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground"
                  >
                    {t('filters.all')}
                  </Link>
                )}
              />
            )
          : (
              <ActionQueue
                items={filtered}
                view={view}
                onPrimaryAction={openPrimary}
                savingId={savingId}
                emptyTitle={emptyTitle}
                emptyBody={emptyBody}
                emptyAction={{ label: t('actions.emptyAction'), href: guidedScanHref(lang, clientId) }}
              />
            )
      ) : (
        <ActionQueue
          items={filtered}
          view={view}
          onPrimaryAction={openPrimary}
          savingId={savingId}
          emptyTitle={emptyTitle}
          emptyBody={emptyBody}
        />
      )}

      {view === 'queue' && (
        <section aria-labelledby="actions-scans-heading" className="min-w-0 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="actions-scans-heading" className="text-lg font-bold text-foreground">{t('actions.scansTitle')}</h2>
            <Link href={guidedScanHref(lang, clientId)} className="inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-primary-accessible underline underline-offset-4">
              <ScanSearch aria-hidden="true" className="size-4" />
              {t('actions.startScan')}
            </Link>
          </div>
          {scans.length === 0 ? (
            <p className="rounded-xl border border-dashed border-border bg-card p-4 text-sm text-muted-foreground">{t('actions.noScans')}</p>
          ) : (
            <ul className="divide-y divide-border rounded-2xl border border-border bg-card">
              {scans.map(scan => (
                <li key={scan.id} className="min-w-0">
                  <Link
                    href={guidedScanResultHref(lang, clientId, scan.id)}
                    className="flex min-h-14 flex-wrap items-center gap-3 px-4 py-3 hover:bg-neutral-2 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary"
                  >
                    <span className="min-w-0 flex-1 break-words text-sm font-semibold text-foreground">{scan.domain}</span>
                    <span className="text-sm font-bold tabular-nums text-foreground">{scan.score != null ? `${scan.score} / 100` : t('actions.scanUnknown')}</span>
                    <ArrowRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  )
}

