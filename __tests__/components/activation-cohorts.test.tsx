import { Children, isValidElement, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { NextIntlClientProvider } from 'next-intl'
import { describe, expect, it, vi } from 'vitest'
import { ActivationCohorts, type ActivationCohortsState } from '@/components/admin/ActivationCohorts'
import { cohortRates, decodeActivationCohorts, type ActivationCohort, type ActivationCohortsResponse } from '@/lib/admin/activation-cohorts-model'
import en from '@/messages/en.json'
import zh from '@/messages/zh-HK.json'

const OBSERVED = '2026-12-14T00:00:00.000Z'

function cohort(week: string, patch: Partial<ActivationCohort> = {}): ActivationCohort {
  return {
    week,
    brands: 4,
    usefulWithin7d: 2,
    medianHours: 2,
    noStart: 1,
    matureRuns: 2,
    maturingRuns: 1,
    completed: 1,
    allAbsent: 1,
    pending: 0,
    partial: 1,
    failed: 0,
    blocked: 0,
    unknown: 0,
    ...patch,
  }
}

const normal = cohort('2026-11-30')
const unknownRow = cohort('2026-11-23', {
  usefulWithin7d: 1,
  medianHours: 3,
  noStart: 0,
  matureRuns: 4,
  maturingRuns: 0,
  completed: 3,
  allAbsent: 1,
  pending: 0,
  partial: 0,
  failed: 0,
  blocked: 0,
  unknown: 1,
})
const noDenom = cohort('2026-11-16', {
  usefulWithin7d: 0,
  medianHours: null,
  noStart: 4,
  matureRuns: 0,
  maturingRuns: 0,
  completed: 0,
  allAbsent: 0,
  pending: 0,
  partial: 0,
  failed: 0,
  blocked: 0,
  unknown: 0,
})
const statuses = cohort('2026-11-09', {
  brands: 6,
  usefulWithin7d: 1,
  medianHours: 4,
  noStart: 1,
  matureRuns: 5,
  maturingRuns: 0,
  completed: 1,
  allAbsent: 0,
  pending: 1,
  partial: 1,
  failed: 1,
  blocked: 1,
  unknown: 0,
})
const ready: ActivationCohortsResponse = {
  view: 'activation-cohorts',
  observedAt: OBSERVED,
  rows: [normal, unknownRow, noDenom, statuses],
}

function catalogue(lang: 'en' | 'zh-HK') {
  return (lang === 'en' ? en : zh).adminDirectory.activation.cohorts
}

function encoded(text: string) {
  return renderToStaticMarkup(<>{text}</>)
}

function provider(lang: string, node: ReactNode) {
  return <NextIntlClientProvider locale={lang} messages={lang === 'en' ? en : zh} timeZone="UTC">{node}</NextIntlClientProvider>
}

function timestamp(lang: string, iso: string) {
  return new Intl.DateTimeFormat(lang, {
    timeZone: 'UTC',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(new Date(iso))
}

function weekDate(lang: string, week: string) {
  return new Intl.DateTimeFormat(lang, { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(`${week}T00:00:00.000Z`))
}

function rate(count: number, total: number, value: number | null) {
  if (value === null) return `${count} / ${total}`
  return `${count} / ${total} (${Math.round(value * 100)}%)`
}

type Host = { children?: ReactNode; onClick?: () => void }
function nodes(node: ReactNode): Array<ReactElement<Host>> {
  return Children.toArray(node).flatMap(child => isValidElement(child)
    ? [child as ReactElement<Host>, ...nodes((child as ReactElement<Host>).props.children)]
    : [])
}

function renderState(lang: 'en' | 'zh-HK', state: ActivationCohortsState, onRetry = () => {}) {
  let host: ReactElement | null = null
  function Capture() {
    host = ActivationCohorts({ state, onRetry }) as ReactElement
    return host
  }
  return { markup: renderToStaticMarkup(provider(lang, <Capture />)), host: host! }
}

describe('activation cohorts disclosure', () => {
  it.each(['en', 'zh-HK'] as const)('renders every cohort state without misleading rates (%s)', lang => {
    const t = catalogue(lang)
    expect(decodeActivationCohorts(ready)).toEqual(ready)

    const loading = renderState(lang, { status: 'loading' }).markup
    expect(loading).toContain('<details')
    expect(loading).toContain('<summary')
    expect(loading).toContain(encoded(t.title))
    expect(loading).toContain(encoded(t.range))
    expect(loading).toContain('role="status"')
    expect(loading).toContain(encoded(t.loading))
    expect(loading).toContain(encoded(t.limitation))
    expect(loading).toContain('min-h-11')
    expect(loading).toContain('focus-visible:')
    expect(loading).not.toContain('<button')
    expect(loading).not.toContain('%')
    expect(loading).not.toContain('{"view"')
    expect(loading).not.toContain('activation-cohorts')
    expect(loading).not.toContain('11111111')
    expect(loading).not.toContain('SECRET')

    const onRetry = vi.fn()
    const unavailable = renderState(lang, { status: 'unavailable' }, onRetry)
    expect(unavailable.markup).toContain('<details')
    expect(unavailable.markup).toContain('role="alert"')
    expect(unavailable.markup).toContain(encoded(t.unavailable))
    expect(unavailable.markup).toContain(encoded(t.retry))
    expect(unavailable.markup).toContain(encoded(t.limitation))
    expect(unavailable.markup).toContain('type="button"')
    expect(unavailable.markup).toContain('min-h-11')
    expect(unavailable.markup).toContain('min-w-11')
    expect(unavailable.markup).toContain('focus-visible:')
    expect((unavailable.markup.match(/<button/g) ?? []).length).toBe(1)
    expect(unavailable.markup).not.toContain('{"view"')
    expect(unavailable.markup).not.toContain('DIRECTORY_UNAVAILABLE')
    const retryButton = nodes(unavailable.host).find(el => el.type === 'button')
    expect(retryButton).toBeTruthy()
    retryButton?.props.onClick?.()
    expect(onRetry).toHaveBeenCalledTimes(1)

    const readyView = renderState(lang, { status: 'ready', result: ready }).markup
    expect(readyView).toContain(`<time dateTime="${OBSERVED}">`)
    expect(readyView).toContain(encoded(t.observedAt.replace('{time}', timestamp(lang, OBSERVED))))
    for (const row of ready.rows) {
      expect(readyView).toContain(`<time dateTime="${row.week}">`)
      expect(readyView).toContain(encoded(weekDate(lang, row.week)))
    }
    const normalRates = cohortRates(normal)
    expect(readyView).toContain('—')
    expect(readyView).toContain('—')
    expect(readyView).toContain(rate(normal.completed, normal.matureRuns, normalRates.completion))
    expect(readyView).toContain('—')
    expect(readyView).toContain('—')
    expect(readyView).not.toContain('3 / 4 (75%)')
    expect(readyView).not.toContain('0 / 0')
    expect(readyView).toContain(encoded(t.unknownRate))
    expect(readyView).toContain(encoded(t.brands))
    expect(readyView).toContain(encoded(t.firstUseful))
    expect(readyView).toContain(encoded(t.noStart))
    expect(readyView).toContain(encoded(t.median))
    expect(readyView).toContain(encoded(t.matureRuns))
    expect(readyView).toContain(encoded(t.stillMaturing))
    expect(readyView).toContain(encoded(t.completed))
    expect(readyView).toContain(encoded(t.allAbsent))
    expect(readyView).toContain(encoded(t.pending))
    expect(readyView).toContain(encoded(t.partial))
    expect(readyView).toContain(encoded(t.failed))
    expect(readyView).toContain(encoded(t.blocked))
    expect(readyView).toContain(encoded(t.unknown))
    expect(readyView).toContain('—')
    expect(readyView).toContain(encoded(t.missing))
    expect(readyView).toContain('sr-only')
    expect(readyView).toContain(encoded(t.limitation))
    expect(readyView).not.toContain('<button')
    expect(readyView).not.toContain('{"view"')
    expect(readyView).not.toContain('activation-cohorts')
    expect(readyView).not.toContain('11111111')
    expect(readyView).not.toContain('SECRET')
    expect(readyView).not.toContain('Harbour')
    expect(readyView).not.toContain('Acme')
    expect(readyView.indexOf(encoded(t.completed))).toBeLessThan(readyView.indexOf(encoded(t.allAbsent)))

    const empty = renderState(lang, { status: 'ready', result: { view: 'activation-cohorts', observedAt: OBSERVED, rows: [] } }).markup
    expect(empty).toContain(encoded(t.empty))
    expect(empty).toContain(encoded(t.limitation))
    expect(empty).toContain(`<time dateTime="${OBSERVED}">`)
    expect(empty).not.toContain('%')
    expect(empty).not.toContain('<button')
    expect(empty).not.toContain('{"view"')
  })
})
