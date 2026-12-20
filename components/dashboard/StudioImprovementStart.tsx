'use client'

import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { observationsHref } from '@/lib/observations/links'
import type { ImprovementHome, ImprovementOrigin } from '@/lib/conversation-studio/improvement-starts'
import { platformName } from '@/lib/brand-month/labels'

export function ImprovementSource({
  origin,
  lang,
  clientId,
}: {
  origin: ImprovementOrigin
  lang: string
  clientId: string
}) {
  const t = useTranslations('studioImprovements.start')
  if (origin.kind === 'search')
    return (
      <div className="as-muted space-y-1 text-sm">
        <p className="break-all">{origin.page}</p>
        <p>
          {t('search', {
            start: origin.start,
            end: origin.end,
            impressions: origin.impressions,
            clicks: origin.clicks,
          })}
        </p>
      </div>
    )
  return (
    <div className="as-muted space-y-1 text-sm">
      <p>{t('pulse', { platform: platformName(origin.platform), date: origin.observed })}</p>
      <Link
        className="underline"
        href={observationsHref(lang, clientId, {
          week: origin.week,
          platform: origin.platform,
          question: origin.question,
          observation: origin.observation,
        })}
      >
        {t('observation')}
      </Link>
    </div>
  )
}

export function StudioImprovementStart({
  home,
  lang,
  clientId,
}: {
  home?: ImprovementHome
  lang: string
  clientId: string
}) {
  const t = useTranslations('studioImprovements.start')
  const base = `/${lang}/dashboard/${clientId}/assistant/improvements`
  const { next, suggestions = [], partial } = home ?? {}
  const suggestion = suggestions[0]
  const others = next ? suggestions : suggestions.slice(1)
  const href = next
    ? `${base}?id=${next.id}${next.action === 'results' ? '#results' : ''}`
    : suggestion
      ? `${base}?from=${suggestion.key}#start`
      : `${base}#start`
  return (
    <section className="as-template space-y-3 p-4 sm:p-5">
      <h2 className="font-semibold">{t(next?.action ?? 'new')}</h2>
      {next || suggestion ? <p className="break-words">{next?.question ?? suggestion?.question}</p> : null}
      {!next && suggestion && <ImprovementSource origin={suggestion} lang={lang} clientId={clientId} />}
      {others.length > 0 && (
        <details>
          <summary className="cursor-pointer font-medium">{t('moreQuestions')}</summary>
          <ul className="mt-2 space-y-2">
            {others.map((candidate) => (
              <li key={candidate.key}>
                <Link className="underline" href={`${base}?from=${candidate.key}#start`}>
                  {candidate.question}
                </Link>
                <ImprovementSource origin={candidate} lang={lang} clientId={clientId} />
              </li>
            ))}
          </ul>
        </details>
      )}
      {partial && <p className="as-muted text-sm">{t('partial')}</p>}
      <div className="flex flex-wrap items-center gap-4">
        <Link
          href={href}
          className="as-button as-primary inline-flex min-h-11 items-center px-4 font-semibold"
        >
          {t(next ? 'open' : 'choose')}
        </Link>
        {(suggestion || next) && (
          <Link href={base} className="underline">
            {t('all')}
          </Link>
        )}
      </div>
    </section>
  )
}
