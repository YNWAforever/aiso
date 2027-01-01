'use client'

import { useEffect, useId, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react'
import { pageSize, type AnswerGroup, type Answers, type Release, type Review } from '@/lib/integrations/weekly-review/types'

type Active = Extract<Review, { hold: null }>
type Props = { clientId: string; release: Release; review: Active }

function AnswerPage({ clientId, release, review, group, page, change }: Props & {
  group: AnswerGroup; page: number; change: (number: number) => void
}) {
  const t = useTranslations('weeklyReview'), lang = useLocale()
  const [data, setData] = useState<Answers | null>()
  const [attempt,retry]=useState(0)
  useEffect(() => {
    const controller = new AbortController()
    const params = new URLSearchParams({ ...release, group, page: String(page), revision: String(review.revision) })
    void fetch('/api/dashboard/clients/' + encodeURIComponent(clientId) + '/weekly-review?' + params,
      { cache: 'no-store', redirect: 'error', signal: controller.signal })
      .then(async res => {
        const body = res.ok ? await res.json() as Answers : null
        if (!controller.signal.aborted) setData(body)
      })
      .catch(() => { if (!controller.signal.aborted) setData(null) })
    return () => controller.abort()
  }, [clientId, release, group, page, review, attempt])
  if (data===null) return <div className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
    <p role="alert">{t('answerLoadFailed')}</p>
    <button type="button" className="min-h-11 rounded-lg border border-border px-3 font-semibold"
      onClick={()=>{setData(undefined);retry(n=>n+1)}}>{t('retryAnswers')}</button>
  </div>
  if (!data) return <p className="py-4 text-sm" role="status">{t('loading')}</p>
  const dates = new Intl.DateTimeFormat(lang, { dateStyle: 'medium', timeStyle: 'long', timeZone: 'UTC' })
  const control = 'inline-flex min-h-11 items-center gap-1 px-2 font-semibold text-primary-accessible disabled:text-muted-foreground'
  return <>
    <ul className="divide-y divide-border" aria-label={t('answers')}>
      {data.rows.map((row, index) => <li key={index} className="space-y-1 py-4 text-sm">
        {row ? <>
          <p className="text-xs text-muted-foreground">{row.platform} · {dates.format(new Date(row.observedAt))}</p>
          <p className="font-semibold" dir="auto">{row.question}</p>
          <blockquote dir="auto" className="whitespace-pre-wrap break-words border-l-2 border-border pl-3 text-muted-foreground">
            {row.excerpt}
          </blockquote>
        </> : <p>{t('answerUnavailable')}</p>}
      </li>)}
    </ul>
    {data.total > pageSize && <div className="grid grid-cols-2 items-center justify-between gap-2 border-t border-border pt-2 text-sm sm:flex">
      <button disabled={page === 0} className={control} onClick={() => change(page - 1)}>
        <ChevronLeft size={16} aria-hidden />{t('previous')}
      </button>
      <span role="status" className="col-span-2 row-start-1 text-center">{t('page', { page: page + 1, total: Math.ceil(data.total / pageSize) })}</span>
      <button disabled={(page + 1) * pageSize >= data.total} className={control+' justify-end'} onClick={() => change(page + 1)}>
        {t('next')}<ChevronRight size={16} aria-hidden />
      </button>
    </div>}
  </>
}

export function WeeklyAnswers(props: Props) {
  const t = useTranslations('weeklyReview')
  const v = props.review.facts.visibility
  const groups = { absent: v.classified - (v.present ?? 0), unknown: v.unknown, mentioned: v.present ?? 0 }
  const [open, setOpen] = useState(false)
  const panelId=useId()
  const [group, select] = useState<AnswerGroup>(groups.absent ? 'absent' : groups.unknown ? 'unknown' : 'mentioned')
  const [page, change] = useState(0)
  return <section className="rounded-xl border border-border px-4 py-1" data-testid="weekly-answers">
    <button className="flex min-h-12 w-full items-center justify-between gap-2 text-left font-semibold"
      aria-expanded={open} aria-controls={open?panelId:undefined} onClick={() => setOpen(!open)}>
      {t('answers')}<ChevronDown aria-hidden size={18} className={open ? 'rotate-180' : ''} />
    </button>
    {open && <div id={panelId}>
      <div className="flex flex-wrap gap-1 border-b border-border pb-2">
        {(Object.keys(groups) as AnswerGroup[]).map(key => groups[key] > 0 &&
          <button key={key} aria-pressed={key === group}
            className="min-h-11 rounded-lg px-3 text-sm font-semibold hover:bg-muted aria-pressed:bg-tone-info-soft aria-pressed:text-tone-info-fg"
            onClick={() => { select(key); change(0) }}>
            {t(key === 'unknown' ? 'unknownLabel' : key)} · {groups[key]}
          </button>)}
      </div>
      <AnswerPage key={group + page} {...props} group={group} page={page} change={change} />
    </div>}
  </section>
}
