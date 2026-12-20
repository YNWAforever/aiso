import { describe, expect, it, vi } from 'vitest'
import { renderToString } from 'react-dom/server'
import { NextIntlClientProvider } from 'next-intl'
import en from '@/messages/en.json'
import zh from '@/messages/zh-HK.json'
import type { StudioOverview } from '@/lib/conversation-studio/overview'
import { studioDate } from '@/lib/conversation-studio/format-date'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }))
vi.mock('@/components/dashboard/StudioSession', () => ({ useOptionalStudioSession: () => null, useStudioSession: () => ({ setActiveId: vi.fn(), setHomeDraft: vi.fn() }) }))
const { StudioOverviewView, StudioWeeklyView } = await import('@/components/dashboard/StudioOverviewViews')

const clientId = '11111111-1111-4111-8111-111111111111'
const render = (lang: 'en' | 'zh-HK', node: React.ReactNode) => renderToString(<NextIntlClientProvider locale={lang} messages={lang === 'en' ? en : zh} timeZone="UTC">{node}</NextIntlClientProvider>)
const nothing: StudioOverview = { visibility: { status: 'empty' }, weeks: { status: 'empty' }, scan: { status: 'unavailable' }, searchConsole: { status: 'not_entitled' }, opportunities: { status: 'unavailable' } }

describe.each(['en', 'zh-HK'] as const)('Studio overview in %s', lang => {
  const copy = (lang === 'en' ? en : zh).conversationStudio.overview
  it('never shows a number for a section it could not read, and names each state honestly', () => {
    const html = render(lang, <StudioOverviewView clientId={clientId} brandName="Example" overview={nothing} />)
    expect(html).toContain(copy.empty)
    expect(html).toContain(copy.unavailable)
    expect(html).toContain(copy.notEntitled)
    expect(html).not.toMatch(/as-metric/)
    expect(html).not.toMatch(/\b0%/)
  })

  it('shows saved numbers with their scope, and links an unbound Search Console to Connections', () => {
    const html = render(lang, <StudioOverviewView clientId={clientId} brandName="Example" overview={{
      ...nothing,
      visibility: { status: 'ok', data: { sovScore: 37.5, brandMentions: 15, totalQueries: 40, platformCount: 3, week: '2026-10-26' } },
      scan: { status: 'ok', data: { state: 'limited', score: 61, grade: 'C', recordedAt: '2026-10-30T08:00:00.000Z' } },
      searchConsole: { status: 'unbound' },
    }} />)
    expect(html).toContain('37.5%')
    expect(html).toContain('2026-10-26')
    expect(html).toContain('61 · C')
    expect(html).toContain(copy.scanState.limited)
    expect(html).toContain(`/${lang}/dashboard/${clientId}/assistant/connections`)
  })

  it('renders weekly rows, an honest single-week state, and the existing client reports link', () => {
    const weekly = (lang === 'en' ? en : zh).conversationStudio.weekly
    const html = render(lang, <StudioWeeklyView clientId={clientId} weeks={{ status: 'ok', data: [{ week: '2026-10-26', sovScore: 37.5, brandMentions: 15, totalQueries: 40 }] }} />)
    expect(html).toContain('2026-10-26')
    expect(html).toContain('37.5%')
    expect(html).toContain(`/${lang}/dashboard/reports?brand=${clientId}`)
    expect(html).toContain(weekly.title)
    expect(html).toContain(weekly.noPrevious)
    expect(html).not.toContain(weekly.deltaUp.replace('{points}', '7.5'))
    expect(render(lang, <StudioWeeklyView clientId={clientId} weeks={{ status: 'unavailable' }} />)).toContain(weekly.unavailable)
    expect(render(lang, <StudioWeeklyView clientId={clientId} weeks={{ status: 'ok', data: [] }} />)).toContain(weekly.emptyTitle)
  })

  it('shows readable dates and names the classified answers a rate is computed over', () => {
    const html = render(lang, <StudioWeeklyView clientId={clientId} weeks={{ status: 'ok', data: [{ week: '2026-12-07', sovScore: 9.7, brandMentions: 3, totalQueries: 40, classifiedQueries: 31 }] }} />)
    expect(html).toContain(studioDate('2026-12-07', lang))
    expect(html).not.toMatch(/>2026-12-07</)
    expect(html).toContain(lang === 'en' ? '3 brand mentions in 31 classified answers · 40 recorded' : '31 個已分類回答中有 3 次品牌提及 · 共 40 個已記錄')
  })

  it('distinguishes absent reports, gaps, missing rates, empty collection and a measured zero', () => {
    const weekly = (lang === 'en' ? en : zh).conversationStudio.weekly
    const latest = { week: '2026-10-19', totalQueries: 20, brandMentions: 0, sovScore: 0 }
    const earlier = { ...latest, week: '2026-10-05', sovScore: 20, brandMentions: 4 }
    const report = (rows: NonNullable<Extract<StudioOverview['weeks'], { status: 'ok' }>['data']>, week = latest.week) => render(lang,
      <StudioWeeklyView clientId={clientId} selectedWeek={week} weeks={{ status: 'ok', data: rows }} />)
    const html = report([latest, earlier])
    expect(html).toContain(weekly.selectedLabel.replace('{week}', studioDate(latest.week, lang)))
    expect(html).toContain(weekly.gap.replace('{week}', studioDate(earlier.week, lang)))
    expect(html).toContain('0%')
    expect(html).toContain('width:0%')
    expect(report([{ ...latest, sovScore: null }])).toContain(weekly.rateUnavailable)
    expect(report([{ ...latest, totalQueries: 0 }])).toContain(weekly.noAnswers)
    expect(report([earlier])).toContain(weekly.missingWeek.replace('{week}', studioDate(latest.week, lang)))
    expect(report([earlier])).not.toContain('20%')
  })

  it('compares the two newest saved weeks and seeds this week’s prompt', () => {
    const weekly = (lang === 'en' ? en : zh).conversationStudio.weekly
    const html = render(lang, <StudioWeeklyView clientId={clientId} weeks={{ status: 'ok', data: [
      { week: '2026-10-19', sovScore: 30, brandMentions: 12, totalQueries: 40 },
      { week: '2026-10-26', sovScore: 37.5, brandMentions: 15, totalQueries: 40 },
    ] }} />)
    expect(html).toContain(weekly.deltaUp.replace('{points}', '7.5'))
    expect(html.indexOf('2026-10-26')).toBeLessThan(html.indexOf('2026-10-19'))
    expect(html).toContain(weekly.openThread)
  })
})
