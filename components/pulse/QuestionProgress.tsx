import Link from 'next/link'
import { observationsHref } from '@/lib/observations/links'
import { AIO_MODEL, LEGACY_AIO_MODEL } from '@/lib/pulse/aio-keys'
import { hasSavedAnswer } from '@/lib/pulse/runs/question-progress'
import type { UserPulseRun } from '@/lib/pulse/runs/user-dispatch'
import en from '@/messages/en.json'
import zh from '@/messages/zh-HK.json'

export function QuestionProgress({ lang, clientId, run, needsReview = false }: { lang: string; clientId: string; run: UserPulseRun; needsReview?: boolean }) {
  if (!run.questions?.length) return null
  const copy = (lang === 'zh-HK' ? zh : en).runProgress
  const text = copy.questions
  const updated = run.observedAt ? new Date(run.observedAt) : null
  return <section className="space-y-2" aria-label={text.title}>
    <h3 className="font-semibold">{text.title}</h3>
    {updated && Number.isFinite(updated.getTime()) && <p className="text-sm text-muted-foreground">{text.updated} <time dateTime={updated.toISOString()}>{new Intl.DateTimeFormat(lang, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Hong_Kong' }).format(updated)}</time></p>}
    {run.questions.map(q => {
      const saved = q.models.filter(m => hasSavedAnswer(m.state)).length
      const assessed = q.models.filter(m => m.state === 'mentioned' || m.state === 'absent').length
      const mentioned = q.models.filter(m => m.state === 'mentioned').length
      return <details key={q.id} className="rounded-lg border px-3">
        <summary className="cursor-pointer py-3"><span className="font-medium">{q.question}</span><span className="block text-sm text-muted-foreground">{text.saved.replace('{saved}', String(saved)).replace('{total}', String(q.models.length))}</span></summary>
        {!needsReview && assessed > 0 && <p className="text-sm">{text.assessed.replace('{mentioned}',String(mentioned)).replace('{assessed}',String(assessed))}</p>}
        <ul className="divide-y">{q.models.map(m => <li key={m.model} className="flex flex-wrap items-center justify-between gap-x-3 py-2 text-sm">
          <span className="break-words">{m.model === AIO_MODEL || m.model === LEGACY_AIO_MODEL ? text.aiOverviewProviders[m.model] : m.model} · {text.states[needsReview && hasSavedAnswer(m.state) ? 'unknown' : m.state]}</span>
          {m.reason && <span>{copy.reasons[m.reason]}</span>}
          {m.observationId && <Link className="inline-flex min-h-11 items-center underline" href={observationsHref(lang,clientId,{run:run.id,week:run.week,observation:m.observationId})}>{m.state === 'no_overview' ? text.openObservation : text.open}</Link>}
        </li>)}</ul>
      </details>
    })}
  </section>
}
