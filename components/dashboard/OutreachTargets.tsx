'use client'

import { useCallback, useEffect, useState } from 'react'
import { useTranslations } from 'next-intl'

import { EmptyState } from '@/components/ui/empty-state'
import type { OutreachTarget, OutreachTargetGroup } from '@/lib/outreach/targets'
import { platformLabel } from '@/lib/view-models/monitor-signals'

export type OutreachTargetsPayload = {
  targets: OutreachTarget[]
  state: 'ready' | 'no_questions' | 'no_runs' | 'nothing_cited'
  weeks: string[]
  activeQuestions: number
  total: number
  page: number
  pageSize: number
}

/** Fixed display order; the server ranks inside each group. */
const GROUPS: readonly OutreachTargetGroup[] = ['gap', 'neither', 'unread', 'listed']
const LINK = 'inline-flex min-h-11 items-center rounded-lg border border-border px-4 text-sm font-semibold text-primary-accessible underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary'
const PAGE_TYPE_LABELLED = new Set(['listicle', 'review', 'comparison', 'guide', 'news', 'directory', 'other'])

type Translate = ReturnType<typeof useTranslations>

/** Brand status as a tone plus words; colour never carries it alone. */
function brandStatus(row: OutreachTarget, t: Translate): { label: string; reason?: string; tone: string } {
  if (row.outcome === 'unchecked') return { label: t('status_unchecked'), tone: 'border-border bg-neutral-3 text-foreground' }
  if (row.outcome === 'disallowed') return { label: t('status_disallowed'), tone: 'border-tone-warning/40 bg-tone-warning-soft text-tone-warning-fg' }
  if (row.outcome !== 'read' || row.brandNamed === null) {
    return { label: t('status_unread'), reason: t(`reason_${row.outcome}`), tone: 'border-tone-warning/40 bg-tone-warning-soft text-tone-warning-fg' }
  }
  return row.brandNamed
    ? { label: t('status_listed'), tone: 'border-tone-success/40 bg-tone-success-soft text-tone-success-fg' }
    : { label: t('status_missing'), tone: 'border-tone-danger/40 bg-tone-danger-soft text-tone-danger-fg' }
}

function TargetRow({ row, t }: { row: OutreachTarget; t: Translate }) {
  const status = brandStatus(row, t)
  const read = row.outcome === 'read'
  return (
    <tr className="border-b align-top last:border-0">
      <th scope="row" className="py-3 pr-4 text-left font-normal">
        {/* Third-party page the AI cited: never followed with our referrer or ranking. */}
        <a href={row.url} target="_blank" rel="noopener noreferrer" className="break-all font-medium text-primary-accessible underline">
          {row.title ?? row.url}<span className="sr-only"> {t('opens_new_tab')}</span>
        </a>
        <span className="block break-all text-xs text-muted-foreground">
          {row.domain}{row.pageType && PAGE_TYPE_LABELLED.has(row.pageType) ? ` · ${t(`page_type_${row.pageType}`)}` : ''}
        </span>
        {read && row.excerpt && <span className="mt-1 block text-xs text-muted-foreground">{row.excerpt}</span>}
      </th>
      <td className="py-3 pr-4">
        <details>
          <summary className="min-h-11 cursor-pointer py-2 tabular-nums">
            {row.activeQuestions > 0
              ? t('cited_by', { count: row.questions.length, total: row.activeQuestions })
              : t('cited_by_count', { count: row.questions.length })}
          </summary>
          <ul className="list-disc space-y-1 pl-4 text-xs text-muted-foreground">
            {row.questions.map(q => <li key={q.id}>{q.question}</li>)}
          </ul>
          <p className="mt-1 text-xs text-muted-foreground">{row.platforms.map(platformLabel).join(', ')}</p>
        </details>
      </td>
      <td className="py-3 pr-4">
        {row.competitorsNamed.length > 0 ? row.competitorsNamed.join(', ') : <span className="text-muted-foreground">{read ? t('competitors_none') : t('competitors_unknown')}</span>}
      </td>
      <td className="py-3">
        <span className={`inline-block rounded-full border px-3 py-1 text-xs font-semibold ${status.tone}`}>{status.label}</span>
        {status.reason && <span className="mt-1 block text-xs text-muted-foreground">{status.reason}</span>}
      </td>
    </tr>
  )
}

/** The ranked list or its empty state. Pure: the data is already loaded. */
export function OutreachTargetsView({ data, clientId, lang, onMore, loadingMore = false }: {
  data: OutreachTargetsPayload; clientId: string; lang: string; onMore: () => void; loadingMore?: boolean
}) {
  const t = useTranslations('citations.outreach')
  const bankHref = `/${lang}/dashboard/${encodeURIComponent(clientId)}/prompts#buying-questions`

  // Earned targets show whatever the state says; empty states only when there are none.
  if (data.targets.length === 0) {
    const key = data.state === 'no_runs' ? 'no_runs' : data.state === 'nothing_cited' ? 'nothing_cited' : 'no_questions'
    return (
      <EmptyState
        illustration="monitor"
        title={t(`empty_${key}_title`)}
        description={t(`empty_${key}_body`)}
        action={<a href={bankHref} className={LINK}>{t(`empty_${key}_cta`)}</a>}
      />
    )
  }

  const shown = data.targets.length
  return (
    <div className="space-y-6">
      <p className="text-sm text-muted-foreground">
        {data.total > shown ? t('shown', { shown, total: data.total }) : t('total_only', { total: Math.max(data.total, shown) })}
      </p>
      {GROUPS.map(group => {
        const rows = data.targets.filter(row => row.group === group)
        if (rows.length === 0) return null
        const titleId = `outreach-group-${group}`
        return (
          <section key={group} aria-labelledby={titleId} className="space-y-2">
            <h3 id={titleId} className="text-base font-bold">{t(`group_${group}`)} <span className="font-normal text-muted-foreground">({rows.length})</span></h3>
            <p className="text-sm text-muted-foreground">{t(`group_${group}_note`)}</p>
            <div className="relative overflow-x-auto" tabIndex={0} aria-label={t(`group_${group}`)}>
              <table className="w-full min-w-[40rem] text-sm">
                <thead>
                  <tr className="border-b text-left text-muted-foreground">
                    <th scope="col" className="py-2 pr-4 font-medium">{t('col_page')}</th>
                    <th scope="col" className="py-2 pr-4 font-medium">{t('col_cited_by')}</th>
                    <th scope="col" className="py-2 pr-4 font-medium">{t('col_competitors')}</th>
                    <th scope="col" className="py-2 font-medium">{t('col_brand')}</th>
                  </tr>
                </thead>
                <tbody>{rows.map(row => <TargetRow key={row.url} row={row} t={t} />)}</tbody>
              </table>
            </div>
          </section>
        )
      })}
      {data.total > shown && (
        <button type="button" onClick={onMore} disabled={loadingMore} className="min-h-11 rounded-lg border border-border px-4 text-sm font-semibold disabled:opacity-60">
          {t('show_more')}
        </button>
      )}
    </div>
  )
}

type Load =
  | { status: 'loading' }
  | { status: 'error' | 'unavailable' }
  | { status: 'ready'; data: OutreachTargetsPayload }

/**
 * The Outreach targets tab: pages AI cited for this brand's buying questions,
 * ranked. Fetches only when entitled; the route re-checks the plan and flag.
 */
export function OutreachTargets({ clientId, lang, entitled }: { clientId: string; lang: string; entitled: boolean }) {
  const t = useTranslations('citations.outreach')
  const [load, setLoad] = useState<Load>({ status: 'loading' })
  const [loadingMore, setLoadingMore] = useState(false)
  const [attempt, setAttempt] = useState(0)

  const fetchPage = useCallback(async (page: number, signal?: AbortSignal): Promise<OutreachTargetsPayload | 'unavailable'> => {
    const res = await fetch(`/api/dashboard/clients/${encodeURIComponent(clientId)}/citations/outreach-targets?page=${page}`, { cache: 'no-store', signal })
    if (res.status === 403) return 'unavailable'
    if (!res.ok) throw new Error('outreach-targets')
    return await res.json() as OutreachTargetsPayload
  }, [clientId])

  useEffect(() => {
    if (!entitled) return
    const controller = new AbortController()
    fetchPage(1, controller.signal)
      .then(result => setLoad(result === 'unavailable' ? { status: 'unavailable' } : { status: 'ready', data: result }))
      .catch(() => { if (!controller.signal.aborted) setLoad({ status: 'error' }) })
    return () => controller.abort()
  }, [entitled, fetchPage, attempt])

  const more = async () => {
    if (load.status !== 'ready') return
    setLoadingMore(true)
    try {
      const next = await fetchPage(load.data.page + 1)
      if (next === 'unavailable') { setLoad({ status: 'unavailable' }); return }
      const seen = new Set(load.data.targets.map(row => row.url))
      setLoad({ status: 'ready', data: { ...next, targets: [...load.data.targets, ...next.targets.filter(row => !seen.has(row.url))] } })
    } catch { setLoad({ status: 'error' }) } finally { setLoadingMore(false) }
  }

  if (!entitled) {
    return (
      <EmptyState
        illustration="monitor"
        title={t('upgrade_title')}
        description={t('upgrade_body')}
        action={<a href={`/${lang}/pricing`} className={LINK}>{t('upgrade_cta')}</a>}
      />
    )
  }

  return (
    <div className="space-y-4">
      <h2 className="text-lg font-bold">{t('title')}</h2>
      <p className="text-sm text-muted-foreground">{t('intro')}</p>
      {load.status === 'loading' && <p role="status" className="text-sm text-muted-foreground">{t('loading')}</p>}
      {load.status === 'unavailable' && <p role="alert" className="text-sm">{t('unavailable')}</p>}
      {load.status === 'error' && (
        <div role="alert" className="flex flex-wrap items-center gap-3 rounded-xl border border-tone-danger/40 bg-tone-danger-soft p-4 text-sm text-tone-danger-fg">
          <span>{t('error')}</span>
          <button type="button" onClick={() => { setLoad({ status: 'loading' }); setAttempt(n => n + 1) }} className="min-h-11 rounded-lg border border-border bg-background px-4 font-semibold text-foreground">{t('retry')}</button>
        </div>
      )}
      {load.status === 'ready' && <OutreachTargetsView data={load.data} clientId={clientId} lang={lang} onMore={more} loadingMore={loadingMore} />}
    </div>
  )
}
