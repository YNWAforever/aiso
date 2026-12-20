'use client'

import { studioDate } from '@/lib/conversation-studio/format-date'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useLocale, useTranslations } from 'next-intl'
import { ArrowRight } from 'lucide-react'
import { useStudioSession } from '@/components/dashboard/StudioSession'
import { monitoringHref } from '@/lib/observations/links'
import { StudioSectionHeader } from '@/components/dashboard/StudioSectionHeader'
import { guidedAssistantConnectionsHref, guidedAssistantHref, guidedReportsHref } from '@/lib/operating-loop/links'
import type { StudioHomeTemplate } from '@/lib/conversation-studio/home'
import type { StudioOverview, StudioWeek } from '@/lib/conversation-studio/overview'
import { areConsecutiveWeeks, summarizeStudioWeeks, weekPercent } from '@/lib/conversation-studio/weekly-view'

type Section = { status: string }

/** Starts a fresh thread from a skill: the same seeding a skill card on Start work does. */
function useStartSkill(clientId: string) {
  const t = useTranslations('conversationStudio')
  const session = useStudioSession()
  const router = useRouter()
  const lang = useLocale()
  return (skill: StudioHomeTemplate, prompt?: string) => {
    session.setActiveId(null)
    session.setHomeDraft(prompt ?? t(`templates.${skill}.prompt`), skill)
    router.push(guidedAssistantHref(lang, clientId))
  }
}

function StateLine({ section, clientId }: { section: Section; clientId: string }) {
  const t = useTranslations('conversationStudio.overview')
  const lang = useLocale()
  if (section.status === 'unbound') return <p className="as-muted">{t('unbound')} · <Link className="underline" href={guidedAssistantConnectionsHref(lang, clientId)}>{t('connect')}</Link></p>
  return <p className="as-muted">{t(section.status === 'not_entitled' ? 'notEntitled' : section.status === 'unavailable' ? 'unavailable' : 'empty')}</p>
}

const percent = (value: number) => `${Math.round(value * 10) / 10}%`

/** Weekly bars, oldest to newest. The list beside it carries the same numbers for screen readers. */
function WeekBars({ weeks }: { weeks: StudioWeek[] }) {
  const ordered = [...weeks].reverse()
  return <div className="as-bars" aria-hidden="true">{ordered.map(week => {
    const rate = weekPercent(week)
    return <span key={week.week} style={{ height: `${rate ?? 0}%` }} />
  })}</div>
}

function Card({ title, children, skill, onStart }: { title: string; children: React.ReactNode; skill: StudioHomeTemplate; onStart: (skill: StudioHomeTemplate) => void }) {
  const t = useTranslations('conversationStudio.overview')
  return <section className="as-card space-y-3" aria-label={title}>
    <h2 className="font-semibold">{title}</h2>
    <div className="space-y-2">{children}</div>
    <button type="button" className="as-link inline-flex min-h-11 items-center gap-1" onClick={() => onStart(skill)}>{t('openThread')}<ArrowRight className="size-4" aria-hidden="true" /></button>
  </section>
}

export function StudioOverviewView({ clientId, brandName, overview }: { clientId: string; brandName: string; overview: StudioOverview }) {
  const t = useTranslations('conversationStudio.overview')
  const start = useStartSkill(clientId)
  // Locale-pinned so the server render and the browser agree.
  const number = new Intl.NumberFormat(useLocale())
  const { visibility, weeks, scan, searchConsole, opportunities } = overview
  return <main className="as-page space-y-6">
    <header className="space-y-1"><h1>{brandName}</h1><p className="as-muted">{t('subtitle')}</p></header>
    <div className="as-card-grid">
      <Card title={t('visibility')} skill="pulse" onStart={start}>
        {visibility.status === 'ok' ? <>
          <p className="as-metric">{percent(visibility.data.sovScore)}</p>
          <p className="as-muted as-small">{t('visibilityDetail', { mentions: visibility.data.brandMentions, total: visibility.data.totalQueries, platforms: visibility.data.platformCount, week: visibility.data.week })}</p>
        </> : <StateLine section={visibility} clientId={clientId} />}
        {weeks.status === 'ok' && weeks.data.length > 1 && <WeekBars weeks={weeks.data} />}
      </Card>
      <Card title={t('scan')} skill="improve" onStart={start}>
        {scan.status === 'ok' ? <>
          <p className="as-metric">{scan.data.score === null ? t(`scanState.${scan.data.state}`) : `${scan.data.score}${scan.data.grade ? ` · ${scan.data.grade}` : ''}`}</p>
          <p className="as-muted as-small">{t('scanDetail', { date: scan.data.recordedAt.slice(0, 10) })}{scan.data.state === 'limited' ? ` · ${t('scanState.limited')}` : ''}</p>
        </> : <StateLine section={scan} clientId={clientId} />}
      </Card>
      <Card title={t('searchConsole')} skill="report" onStart={start}>
        {searchConsole.status === 'ok' ? <>
          <p className="as-metric">{number.format(searchConsole.data.clicks)}</p>
          <p className="as-muted as-small">{t('searchConsoleDetail', { impressions: number.format(searchConsole.data.impressions), through: searchConsole.data.dataThrough ?? t('empty') })}</p>
        </> : <StateLine section={searchConsole} clientId={clientId} />}
      </Card>
      <Card title={t('opportunities')} skill="opportunity" onStart={start}>
        {opportunities.status === 'ok' ? <>
          <p className="as-metric">{opportunities.data.count}</p>
          {opportunities.data.week && <p className="as-muted as-small">{t('opportunitiesDetail', { week: opportunities.data.week })}</p>}
        </> : <StateLine section={opportunities} clientId={clientId} />}
      </Card>
    </div>
  </main>
}

function WeeklyReport({ summary, selectedWeek, onStart }: { summary: NonNullable<ReturnType<typeof summarizeStudioWeeks>>; selectedWeek: string | null; onStart: (skill: StudioHomeTemplate, prompt?: string) => void }) {
  const t = useTranslations('conversationStudio.weekly')
  const lang = useLocale()
  const day = (week: string) => studioDate(week, lang)
  // The rate is over classified answers; say so on the line itself when that is not every answer.
  const counts = (week: StudioWeek) => week.classifiedQueries === undefined
    ? t('mentionsValue', { mentions: week.brandMentions, total: week.totalQueries })
    : t('mentionsClassified', { mentions: week.brandMentions, classified: week.classifiedQueries, total: week.totalQueries })
  const latestPercent = weekPercent(summary.latest)
  const { delta, latest, previous } = summary
  function comparison() {
    if (latestPercent === null) return t(latest.totalQueries === 0 ? 'noAnswers' : 'rateUnavailable')
    if (!previous) return t('noPrevious')
    if (!areConsecutiveWeeks(latest, previous)) return t('gap', { week: day(previous.week) })
    if (delta === null) return t('noComparison')
    if (delta === 0) return t('deltaFlat')
    return t(delta > 0 ? 'deltaUp' : 'deltaDown', { points: Math.abs(delta).toFixed(1) })
  }
  return <section className="as-card space-y-5" aria-labelledby="studio-weekly-summary">
    <div className="flex flex-wrap items-start justify-between gap-4">
      <div className="space-y-1">
        <h2 id="studio-weekly-summary" className="as-small as-muted font-semibold">{t(selectedWeek ? 'selectedLabel' : 'latestLabel', { week: day(latest.week) })}</h2>
        <p className="as-metric">{latestPercent === null ? t(latest.totalQueries === 0 ? 'noAnswersValue' : 'rateUnavailableValue') : `${latestPercent}%`}</p>
        <p className="as-small as-muted">{counts(summary.latest)}</p>
        {latest.partial && <p className="as-small as-muted max-w-[52ch]"><span className="as-badge mr-2">{t('partial')}</span>{t('partialNote')}</p>}
      </div>
      <p className="as-small as-muted max-w-[34ch]">{comparison()}</p>
    </div>
    <div className="space-y-2">
      <h2 className="as-small as-muted font-semibold">{t('trendTitle')}</h2>
      <ol className="space-y-2">
        {summary.weeks.map((week, index) => {
          const value = weekPercent(week)
          return <li key={week.week} className="space-y-1 rounded-md px-2 py-2">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
              <span className="as-small font-semibold"><time dateTime={week.week}>{day(week.week)}</time>{index === 0 && !selectedWeek && <span className="as-badge ml-2">{t('latest')}</span>}{week.partial && <span className="as-badge ml-2">{t('partial')}</span>}</span>
              <span className="as-small as-muted">{counts(week)}</span>
              <span className="as-small font-semibold tabular-nums">{value === null ? t(week.totalQueries === 0 ? 'noAnswersValue' : 'rateUnavailableValue') : `${value}%`}</span>
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-muted" aria-hidden="true">
              <div className="h-full rounded-full bg-primary" style={{ width: `${value ?? 0}%` }} />
            </div>
          </li>
        })}
      </ol>
    </div>
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
      <p className="as-small as-muted max-w-[52ch]">{t('scopeNote')}</p>
      <button type="button" className="as-button as-primary inline-flex items-center gap-2 px-4" onClick={() => onStart('pulse', t('openThreadPrompt', { week: latest.week }))}>{t('openThread')}<ArrowRight className="size-4" aria-hidden="true" /></button>
    </div>
  </section>
}

export function StudioWeeklyView({ clientId, weeks, selectedWeek = null, staffView = false, reportsRequirePro = false, showTabs = false }: { clientId: string; weeks: StudioOverview['weeks']; selectedWeek?: string | null; staffView?: boolean; reportsRequirePro?: boolean; showTabs?: boolean }) {
  const t = useTranslations('conversationStudio.weekly')
  const lang = useLocale()
  const start = useStartSkill(clientId)
  const { activeId } = useStudioSession()
  const summary = weeks.status === 'ok' ? summarizeStudioWeeks(weeks.data) : null
  const missingWeek = selectedWeek !== null && summary?.latest.week !== selectedWeek
  return <main className="as-page space-y-6">
    <StudioSectionHeader clientId={clientId} active="weekly" backThreadId={activeId && !activeId.startsWith('local-') ? activeId : null} showTabs={showTabs} title={t('title')} description={t('subtitle')} action={!staffView && <Link className="as-button inline-flex items-center px-3" href={guidedReportsHref(lang, { brand: clientId })}>{t(reportsRequirePro ? 'clientReportsPro' : 'clientReports')}</Link>} />
    {weeks.status === 'unavailable'
      ? <p className="as-muted">{t('unavailable')}</p>
      : missingWeek
        ? <div className="as-empty space-y-2"><h2>{t('missingWeek', { week: studioDate(selectedWeek, lang) })}</h2><Link className="as-button inline-flex items-center px-3" href={guidedAssistantHref(lang, clientId, { panel: 'weekly' })}>{t('viewLatest')}</Link></div>
        : summary ? <WeeklyReport summary={summary} selectedWeek={selectedWeek} onStart={start} />
          : <div className="as-empty space-y-2"><h2>{t('emptyTitle')}</h2><p className="as-muted">{t('empty')}</p>{!staffView && <Link className="as-button inline-flex items-center px-3" href={monitoringHref(lang, clientId)}>{t('monitoringStatus')}</Link>}</div>}
  </main>
}
