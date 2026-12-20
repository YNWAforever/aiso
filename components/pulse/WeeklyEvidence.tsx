import { createTranslator } from 'next-intl'
import { observationsHref } from '@/lib/observations/links'
import type { PulseView } from '@/lib/view-models/pulse'
import en from '@/messages/en.json'
import zhHK from '@/messages/zh-HK.json'

export function WeeklyEvidence({ view, lang, guided = false }: { view: PulseView; lang: string; guided?: boolean }) {
  const weekly = view.weekly
  if (!weekly) return null

  const { latest, previous, verdict } = weekly
  const evidence = latest?.evidence
  const locale = lang === 'zh-HK' ? 'zh-HK' : 'en'
  const t = createTranslator({ locale, messages: (locale === 'en' ? en : zhHK).pulseView.signals.evidence })
  const percent = new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 1 })
  const delta = verdict.comparison?.comparable && latest?.score != null && previous?.score != null
    ? latest.score - previous.score : null
  const settings = view.alerts?.state === 'ready' ? view.alerts.data : null

  return (
    <section className="min-w-0 rounded-2xl border border-border bg-card p-5 shadow-sm sm:p-6" aria-labelledby="weekly-evidence-heading">
      <h2 id="weekly-evidence-heading" className="text-lg font-bold text-foreground">{t('title')}</h2>
      {latest && <p className="mt-1 text-sm text-muted-foreground">{t(previous ? 'week' : 'firstWeek', { week: latest.week })}</p>}
      {evidence && !evidence.ledgerMismatch && (
        <div className="mt-3 space-y-1 text-sm">
          <p className="font-semibold text-foreground">{t('sample', {
            mentioned: evidence.mentioned, classified: evidence.classified, brand: view.client.brand_name,
            rate: evidence.classified > 0 ? percent.format(evidence.mentioned / evidence.classified) : '',
          })}</p>
          <p>{evidence.expected === null
            ? t('legacyAnswers', { answered: evidence.answered })
            : t('answers', { answered: evidence.answered, expected: evidence.expected,
                coverage: evidence.expected > 0 ? percent.format(evidence.answered / evidence.expected) : '' })}</p>
          <p>{t('noOverview', { count: evidence.noOverview })}</p>
        </div>
      )}
      <div className="mt-3 space-y-1 text-sm text-muted-foreground">
        {delta !== null && previous && <p>{t(delta > 0 ? 'compareUp' : delta < 0 ? 'compareDown' : 'compareFlat', {
          points: Math.abs(delta), week: previous.week,
        })}</p>}
        {!verdict.week.usable && verdict.week.reason !== 'stale' && <p>{t('alertSuppressed', { reason: t(`reasons.${verdict.week.reason}`) })}</p>}
        {verdict.comparison && !verdict.comparison.comparable && <p>{t(`reasons.${verdict.comparison.reason}`)}</p>}
        {settings?.enabledSov && <p>{t('alertOn', { rule: 'sov', threshold: settings.sovThreshold })}</p>}
        {settings?.enabledWow && <p>{t('alertOn', { rule: 'wow', threshold: settings.wowThreshold })}</p>}
        {settings && !settings.enabled && <p>{t('alertOff')}</p>}
      </div>
      {latest && <a className="mt-2 inline-flex min-h-11 items-center text-sm font-semibold text-primary-accessible underline" href={guided
        ? `/${lang}/dashboard/${encodeURIComponent(view.client.id)}/monitor/answers?week=${encodeURIComponent(latest.week)}`
        : observationsHref(lang, view.client.id, { week: latest.week })}>{t('review')}</a>}
    </section>
  )
}
