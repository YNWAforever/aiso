import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { writeAdminFixture } from './admin-fixture-writer'
import { Children, isValidElement, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { NextIntlClientProvider } from 'next-intl'
import { AdminDirectory } from '@/components/admin/AdminDirectory'
import { SchemaHealthPanel } from '@/components/admin/SchemaHealthPanel'
import { decodeActivationPage, type ActivationHealthRow, type ActivationPage } from '@/lib/admin/activation-health-model'
import { decodeActivationCohorts, type ActivationCohort, type ActivationCohortsResponse } from '@/lib/admin/activation-cohorts-model'
import type { DirectoryQuery } from '@/lib/admin/directory-schema'
import en from '@/messages/en.json'
import zh from '@/messages/zh-HK.json'

const hooks = vi.hoisted(() => ({ slots: [] as unknown[], cursor: 0, effects: [] as Array<() => void> }))
vi.mock('react', async original => {
  const actual = await original<typeof import('react')>()
  return {
    ...actual,
    useState(initial: unknown) {
      const index = hooks.cursor++
      if (!(index in hooks.slots)) hooks.slots[index] = typeof initial === 'function' ? (initial as () => unknown)() : initial
      return [hooks.slots[index], (next: unknown) => {
        hooks.slots[index] = typeof next === 'function' ? (next as (value: unknown) => unknown)(hooks.slots[index]) : next
      }]
    },
    useEffect(fn: () => unknown, deps?: unknown[]) {
      const index = hooks.cursor++
      const previous = hooks.slots[index] as { deps?: unknown[]; cleanup?: () => void } | undefined
      const changed = !previous || !deps || !previous.deps
        || deps.length !== previous.deps.length || deps.some((value, offset) => value !== previous.deps![offset])
      if (changed) {
        hooks.effects.push(() => {
          previous?.cleanup?.()
          const cleanup = fn()
          hooks.slots[index] = { deps, cleanup: typeof cleanup === 'function' ? cleanup : undefined }
        })
        hooks.slots[index] = { deps, cleanup: previous?.cleanup }
      }
    },
  }
})

afterAll(writeAdminFixture)

const ACCOUNT = '11111111-1111-4111-8111-111111111111'
const WEEK = '2026-12-14'
const FIRST = '2026-12-02T08:04:00.000Z'
const LATEST = '2026-12-16T09:10:00.000Z'
const ANSWER_AT = '2026-12-15T08:35:00.000Z'
const schema = { status: 'attention' as const, checkedAt: '2026-10-12T00:00:00Z', checks: [{ key: 'monitoring' as const, missing: ['pulse_runs.purpose'] }] }

function resetHooks() {
  hooks.slots = []
  hooks.cursor = 0
  hooks.effects = []
}

function encoded(text: string) {
  return renderToStaticMarkup(<>{text}</>)
}

function provider(lang: string, node: ReactNode) {
  return <NextIntlClientProvider locale={lang} messages={lang === 'en' ? en : zh} timeZone="UTC">{node}</NextIntlClientProvider>
}

function directoryTree(lang: string, query: DirectoryQuery, activationEnabled?: boolean, children?: ReactNode, cohortsEnabled?: boolean) {
  hooks.cursor = 0
  return provider(lang, <AdminDirectory lang={lang} query={query} activationEnabled={activationEnabled} cohortsEnabled={cohortsEnabled}>{children}</AdminDirectory>)
}

function html(lang: string, query: DirectoryQuery, activationEnabled?: boolean, children?: ReactNode) {
  resetHooks()
  return renderToStaticMarkup(directoryTree(lang, query, activationEnabled, children))
}

type Host = { props: { children?: ReactNode; onClick?: () => void; href?: string } }
function nodes(node: ReactNode): Array<ReactElement<Host['props']>> {
  return Children.toArray(node).flatMap(child => isValidElement(child)
    ? [child as ReactElement<Host['props']>, ...nodes((child as ReactElement<Host['props']>).props.children)]
    : [])
}

function mount(lang: string, query: DirectoryQuery, activationEnabled = true, cohortsEnabled = false) {
  let currentQuery = query
  let enabled = activationEnabled
  let cohorts = cohortsEnabled
  let currentLang = lang
  resetHooks()
  const render = () => directoryTree(currentLang, currentQuery, enabled, undefined, cohorts)
  return {
    setQuery(next: DirectoryQuery) { currentQuery = next },
    setEnabled(next: boolean) { enabled = next },
    setCohortsEnabled(next: boolean) { cohorts = next },
    setLang(next: string) { currentLang = next },
    html() { return renderToStaticMarkup(render()) },
    async settle() {
      renderToStaticMarkup(render())
      const queued = hooks.effects.splice(0)
      for (const run of queued) run()
      await new Promise(resolve => setTimeout(resolve, 0))
    },
    retry() {
      renderToStaticMarkup(render())
      const revision = hooks.slots[0]
      if (typeof revision === 'number') hooks.slots[0] = revision + 1
    },
    retryCohorts() {
      renderToStaticMarkup(render())
      const numeric = hooks.slots
        .map((value, index) => typeof value === 'number' ? index : -1)
        .filter(index => index >= 0)
      const slot = numeric.find(index => index !== 0)
      if (slot !== undefined && typeof hooks.slots[slot] === 'number') hooks.slots[slot] = (hooks.slots[slot] as number) + 1
    },
  }
}

function clientId(n: number) {
  return `22222222-2222-4222-8222-${String(n).padStart(12, '0')}`
}

type HealthFields = {
  reason?: ActivationHealthRow['reason']
  active?: number | null
  expected?: number | null
  saved?: number | null
  classified?: number | null
  unresolved?: number | null
  first_useful_at?: string | null
  last_useful_at?: string | null
}

function healthRow(
  id: string,
  brand: string,
  state: ActivationHealthRow['state'],
  fields: HealthFields = {},
): ActivationHealthRow {
  const unavailable = state === 'unavailable'
  const reason = unavailable ? 'unknown' : state === 'blocked' ? fields.reason ?? 'unknown' : null
  return {
    id,
    account_id: ACCOUNT,
    brand,
    state,
    reason,
    week: WEEK,
    active: unavailable ? null : fields.active ?? 2,
    expected: unavailable ? null : fields.expected ?? null,
    saved: unavailable ? null : fields.saved ?? null,
    classified: unavailable ? null : fields.classified ?? null,
    unresolved: unavailable ? null : fields.unresolved ?? null,
    first_useful_at: fields.first_useful_at ?? null,
    last_useful_at: fields.last_useful_at ?? null,
  }
}

function samplePage(): ActivationPage {
  const rows: ActivationHealthRow[] = [
    healthRow(clientId(1), 'Acme', 'configure', { active: 0 }),
    healthRow(clientId(2), 'Context', 'configure', { active: 51 }),
    healthRow(clientId(3), 'Harbour', 'incomplete', {
      active: 3, expected: 5, saved: 3, classified: 2, unresolved: 1, first_useful_at: FIRST, last_useful_at: LATEST,
    }),
    healthRow(clientId(4), 'Harbour', 'progress', {
      active: 3, expected: 5, saved: 3, classified: 2, unresolved: 1, first_useful_at: FIRST, last_useful_at: LATEST,
    }),
    healthRow(clientId(5), 'Orchid', 'absent', { expected: 2, saved: 0, classified: 0, unresolved: 0 }),
    healthRow(clientId(6), 'Northstar', 'answer', {
      expected: 4, saved: 4, classified: 4, unresolved: 0, first_useful_at: ANSWER_AT, last_useful_at: ANSWER_AT,
    }),
    healthRow(clientId(7), 'Resume Co', 'resume', { active: 0 }),
    healthRow(clientId(8), 'Classify Co', 'unclassified', { expected: 2, saved: 2, classified: 1, unresolved: 1 }),
    healthRow(clientId(9), 'Review Co', 'review', { expected: 2, saved: 2, classified: 2, unresolved: 0, first_useful_at: FIRST, last_useful_at: FIRST }),
    healthRow(clientId(10), 'Existing Co', 'existing', { expected: 0, saved: 0, classified: 0, unresolved: 0 }),
    healthRow(clientId(11), 'Ready Co', 'ready'),
    healthRow(clientId(12), 'Broken Co', 'unavailable'),
    healthRow(clientId(13), 'Paused Co', 'blocked', { reason: 'paused' }),
    healthRow(clientId(14), 'Models Co', 'blocked', { reason: 'no_models' }),
    healthRow(clientId(15), 'Quota Co', 'blocked', { reason: 'quota_exceeded' }),
    healthRow(clientId(16), 'Prompts Co', 'blocked', { reason: 'no_prompts' }),
    healthRow(clientId(17), 'Context Co', 'blocked', { reason: 'context_missing' }),
    healthRow(clientId(18), 'Unknown Co', 'blocked', { reason: 'unknown' }),
  ]
  return { view: 'activation', page: 1, hasMore: false, rows }
}

function weekLabel(lang: string) {
  return new Intl.DateTimeFormat(lang, { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(`${WEEK}T00:00:00.000Z`))
}

function stamp(lang: string, iso: string) {
  return `${new Intl.DateTimeFormat(lang, {
    timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false,
  }).format(new Date(iso))} UTC`
}

function jsonResponse(status: number, body: unknown) {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as Response
}

beforeEach(() => {
  resetHooks()
  vi.stubGlobal('fetch', vi.fn())
})

describe('platform administration UI', () => {
  it.each(['en', 'zh-HK'])('explains a missing schema separately from user data (%s)', lang => {
    const markup = renderToStaticMarkup(provider(lang, <SchemaHealthPanel health={schema} />))
    expect(markup).toContain('pulse_runs.purpose')
    expect(markup).toContain(lang === 'en' ? 'Monitoring and reruns' : '監測及重新執行')
    expect(markup).toContain(lang === 'en' ? 'This does not verify migrations' : '此檢查不代表 migration')
    expect(markup).not.toContain('<button')
  })

  it.each(['en', 'zh-HK'])('offers searchable business datasets and explicit loading (%s)', lang => {
    const markup = html(lang, { view: 'users', page: 1, q: '', accountId: null })
    expect(markup).toContain('name="q"')
    expect(markup).toContain('view=brands')
    expect(markup).toContain('view=observations')
    expect(markup).toContain('role="status"')
    expect(markup).toContain('/admin/billing')
    expect(markup).not.toContain('/en/admin')
  })

  it.each(['en', 'zh-HK'] as const)('offers activation only in authorized scope (%s)', lang => {
    const globalHtml = html(lang, { view: 'users', page: 1, q: '', accountId: null })
    expect(globalHtml).not.toContain('view=activation')
    const disabledScoped = html(lang, { view: 'brands', page: 2, q: 'Harbour', accountId: ACCOUNT })
    expect(disabledScoped).not.toContain('view=activation')
    const enabled = html(lang, { view: 'brands', page: 2, q: 'Harbour', accountId: ACCOUNT }, true, <SchemaHealthPanel health={schema} />)
    expect(enabled).toContain(`href="/admin?lang=${lang}&amp;view=activation&amp;page=1&amp;accountId=${ACCOUNT}"`)
    expect(enabled).not.toMatch(/view=activation[^"]*q=/)
    expect(enabled).toContain('view=brands')
    expect(enabled).toContain('view=observations')
    expect(enabled).toContain('pulse_runs.purpose')
    expect(enabled).toContain(lang === 'en' ? 'This does not verify migrations' : '此檢查不代表 migration')
    expect(enabled).toContain(lang === 'en' ? 'Activation' : '啟動狀況')

    const activationHtml = html(lang, { view: 'activation', page: 2, q: 'Harbour', accountId: ACCOUNT }, true)
    expect(activationHtml).toContain(`href="/admin?lang=${lang}&amp;view=accounts&amp;page=1">${lang === 'en' ? 'All accounts' : '所有帳戶'}`)
    expect(activationHtml).not.toMatch(/view=accounts[^"]*q=Harbour/)
    expect(activationHtml).toContain(`href="/admin?lang=${lang}&amp;view=runs&amp;page=1&amp;accountId=${ACCOUNT}"`)
    expect(activationHtml).not.toMatch(/view=runs[^"]*q=/)
    expect(activationHtml).toContain(lang === 'en' ? 'Account runs' : '帳戶監測工作')
    expect(activationHtml).toContain(lang === 'en' ? 'Search brands' : '搜尋品牌')
    expect(activationHtml).not.toContain(lang === 'en' ? 'Search names, email, domain or content in this dataset' : '搜尋此分類的名稱、電郵、網域或內容')
  })

  it.each(['en', 'zh-HK'] as const)('renders exact status and facts without action controls (%s)', async lang => {
    const { ActivationHealth } = await import('@/components/admin/ActivationHealth')
    const result = samplePage()
    expect(decodeActivationPage(result, ACCOUNT, 1)).toEqual(result)
    const markup = renderToStaticMarkup(provider(lang, <ActivationHealth result={result} />))
    const statuses = lang === 'en'
      ? ['Data unavailable', 'Setup unfinished', 'No questions configured', 'Review question settings', 'Collection in progress', 'Collection incomplete', 'Classification incomplete', 'No AI overview returned', 'Usable answer available', 'Review evidence', 'Check existing monitoring', 'Monitoring blocked', 'Ready to start']
      : ['資料暫時無法讀取', '尚未完成設定', '尚未設定問題', '檢查問題設定', '正在收集答案', '收集未完成', '分類未完成', '未有 AI 摘要', '已有可用答案', '檢查答案證據', '檢查現有監測', '監測受阻', '可開始監測']
    for (const status of statuses) expect(markup).toContain(encoded(status))
    const reasons = lang === 'en'
      ? ['Monitoring is paused', 'No monitoring models configured', 'Weekly answer allowance is exhausted', 'No monitoring questions', 'Question language or market is unconfirmed', 'Block reason is unknown']
      : ['監測已暫停', '未設定監測模型', '每週回答額度已用盡', '未有監測問題', '問題語言或市場尚未確認', '受阻原因不明']
    for (const reason of reasons) expect(markup).toContain(encoded(reason))
    expect(markup).toContain('0 / 2')
    expect(markup).toContain('3 / 5')
    expect(markup).toContain('4 / 4')
    expect(markup).toContain('—')
    expect(markup).toContain(lang === 'en' ? 'No recorded value' : '沒有記錄值')
    expect(markup).toContain(`<time dateTime="${LATEST}">${encoded(stamp(lang, LATEST))}</time>`)
    expect(markup).toContain(`<time dateTime="${FIRST}">${encoded(stamp(lang, FIRST))}</time>`)
    expect(markup).toContain(`<time dateTime="${ANSWER_AT}">`)
    expect(markup).toContain(weekLabel(lang))
    expect(markup).toContain(lang === 'en' ? `Week of ${weekLabel(lang)} UTC` : `${weekLabel(lang)} UTC 該週`)
    expect((markup.match(/<details/g) ?? []).length).toBeGreaterThanOrEqual(2)
    expect(markup).toContain(clientId(3))
    expect(markup).toContain(clientId(4))
    expect(markup).toContain('min-h-11')
    expect(markup).toContain('focus-visible:')
    expect(markup).not.toContain('quota_exceeded')
    expect(markup).not.toContain('no_models')
    const hints = lang === 'en'
      ? ['Verify the data source. This is not an empty success.', 'Check onboarding progress.', 'Check question count, language and market.', 'Check the run later.', "Check the account's monitoring runs for failed or blocked items.", 'Inspect unresolved classifications.', 'Check platform coverage. Zero saved answers is valid here.', 'Check the evidence date.', 'Check for unresolved evidence. Do not guess a cause.', 'Inspect existing work before considering another run.', 'The owner can review and confirm a run.']
      : ['請核實資料來源。這不代表沒有資料。', '請檢查開戶進度。', '請檢查問題數量、語言及市場。', '請稍後再查看此監測工作。', '請在帳戶的監測工作中檢查失敗或受阻項目。', '請檢查尚未完成的分類。', '請檢查平台覆蓋。此處沒有已保存回答是有效結果。', '請查看證據日期。', '請檢查尚未解決的證據，不要臆測原因。', '在考慮另一次監測前，請先檢查現有工作。', '帳戶持有人可以覆核並確認開始監測。']
    for (const hint of hints) expect(markup).toContain(encoded(hint))
    expect(markup).not.toContain('SECRET_ERROR')
    expect(markup).not.toContain('OpenRouter')
    expect(markup).not.toContain('<button')
    expect(markup).not.toContain('Start monitoring')
    expect(markup).not.toContain('Retry collection')
    expect(markup).not.toContain('重試收集')
    expect(markup).not.toContain('{"view"')
    expect(markup).not.toContain('<table')
    expect(markup).not.toContain(lang === 'en' ? 'Account runs' : '帳戶監測工作')

    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(200, {
      view: 'activation', page: 1, hasMore: false, rows: result.rows, secret: 'SECRET_ERROR',
    }))
    const view = mount(lang, { view: 'activation', page: 1, q: '', accountId: ACCOUNT }, true)
    await view.settle()
    expect(view.html()).not.toContain('SECRET_ERROR')
    expect(view.html()).not.toContain('Harbour')
    expect(view.html()).toContain('role="alert"')
  })

  it('hides invalid activation and ignores late results', async () => {
    const fetchMock = vi.mocked(fetch)
    const disabled = mount('en', { view: 'activation', page: 1, q: '', accountId: ACCOUNT }, false)
    await disabled.settle()
    expect(fetchMock).not.toHaveBeenCalled()
    expect(disabled.html()).not.toContain('view=activation')
    expect(disabled.html()).toContain('role="alert"')

    fetchMock.mockResolvedValueOnce(jsonResponse(401, { error: 'UNAUTHORIZED' }))
    const denied = mount('en', { view: 'activation', page: 1, q: '', accountId: ACCOUNT }, true)
    await denied.settle()
    expect(denied.html()).toContain(en.adminDirectory.denied)
    expect(denied.html()).toContain(en.adminDirectory.retry)

    fetchMock.mockResolvedValueOnce(jsonResponse(404, { error: 'NOT_FOUND' }))
    const unknown = mount('en', { view: 'activation', page: 1, q: '', accountId: ACCOUNT }, true)
    await unknown.settle()
    expect(unknown.html()).toContain(en.adminDirectory.activation.unknownSelection)
    expect(unknown.html()).toContain(`href="/admin?lang=en&amp;view=accounts&amp;page=1"`)
    expect(unknown.html()).not.toContain(en.adminDirectory.retry)

    fetchMock.mockResolvedValueOnce(jsonResponse(503, { error: 'DIRECTORY_UNAVAILABLE' }))
    const down = mount('en', { view: 'activation', page: 1, q: '', accountId: ACCOUNT }, true)
    await down.settle()
    expect(down.html()).toContain(en.adminDirectory.unavailable)
    expect(fetchMock).toHaveBeenCalledTimes(3)
    down.retry()
    await down.settle()
    expect(fetchMock).toHaveBeenCalledTimes(4)

    let resolveLate!: (value: Response) => void
    fetchMock.mockImplementationOnce(() => new Promise(resolve => { resolveLate = resolve }))
    const stale = mount('en', { view: 'activation', page: 1, q: '', accountId: ACCOUNT }, true)
    await stale.settle()
    stale.setQuery({ view: 'activation', page: 1, q: '', accountId: '33333333-3333-4333-8333-333333333333' })
    fetchMock.mockResolvedValueOnce(jsonResponse(200, samplePage()))
    await stale.settle()
    resolveLate(jsonResponse(200, { ...samplePage(), rows: [{ ...samplePage().rows[2], account_id: ACCOUNT, brand: 'LATE-HARBOUR' }] }))
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(stale.html()).not.toContain('LATE-HARBOUR')
  })

  it.each(['en', 'zh-HK'] as const)('keeps activation search and account runs in the toolbar (%s)', async lang => {
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(200, samplePage()))
    const view = mount(lang, { view: 'activation', page: 1, q: '', accountId: ACCOUNT }, true)
    await view.settle()
    const markup = view.html()
    expect(markup).toContain('Harbour')
    expect(markup).toContain(lang === 'en' ? 'Search brands' : '搜尋品牌')
    expect(markup).not.toContain(lang === 'en' ? 'Search names, email, domain or content in this dataset' : '搜尋此分類的名稱、電郵、網域或內容')
    expect((markup.match(new RegExp(lang === 'en' ? 'Account runs' : '帳戶監測工作', 'g')) ?? []).length).toBe(1)
    expect(markup).toContain(`href="/admin?lang=${lang}&amp;view=runs&amp;page=1&amp;accountId=${ACCOUNT}"`)
  })

  it('fetches cohorts only on the first unfiltered Activation success', async () => {
    const fetchMock = vi.mocked(fetch)
    const OBSERVED = '2026-12-14T00:00:00.000Z'
    const OTHER = '33333333-3333-4333-8333-333333333333'
    const copy = en.adminDirectory.activation.cohorts
    const zhCopy = zh.adminDirectory.activation.cohorts
    const cohort = (week: string, patch: Partial<ActivationCohort> = {}): ActivationCohort => ({
      week, brands: 4, usefulWithin7d: 2, medianHours: 2, noStart: 1, matureRuns: 2, maturingRuns: 1,
      completed: 1, allAbsent: 1, pending: 0, partial: 1, failed: 0, blocked: 0, unknown: 0, ...patch,
    })
    const cohortsFor = (week: string): ActivationCohortsResponse => ({
      view: 'activation-cohorts', observedAt: OBSERVED, rows: [cohort(week)],
    })
    const valid = cohortsFor('2026-11-30')
    expect(decodeActivationCohorts(valid)).toEqual(valid)
    const emptyActivation = { view: 'activation' as const, page: 1, hasMore: false, rows: [] }
    const scopedPage = (accountId: string): ActivationPage => ({
      view: 'activation', page: 1, hasMore: false,
      rows: [{ ...samplePage().rows[5], id: clientId(30), account_id: accountId, brand: 'Scoped Co' }],
    })
    const urls = () => fetchMock.mock.calls.map(call => String(call[0]))
    const cohortUrls = () => urls().filter(url => url.includes('/api/admin/activation-cohorts'))
    const optionsOf = (urlPart: string) => fetchMock.mock.calls.find(call => String(call[0]).includes(urlPart))?.[1] as { cache?: string; signal?: AbortSignal } | undefined
    const encodedAccount = encodeURIComponent(ACCOUNT)
    const directoryOk = (body: unknown = samplePage()) => jsonResponse(200, body)
    async function settleBoth(view: ReturnType<typeof mount>) {
      await view.settle()
      await view.settle()
    }

    fetchMock.mockImplementation(async url => String(url).includes('activation-cohorts') ? jsonResponse(200, valid) : directoryOk())
    const happy = mount('en', { view: 'activation', page: 1, q: '', accountId: ACCOUNT }, true, true)
    await happy.settle()
    expect(urls().filter(url => url.includes('/api/admin/directory'))).toHaveLength(1)
    expect(cohortUrls()).toEqual([])
    expect(happy.html()).toContain('Harbour')
    expect(happy.html()).toContain(copy.loading)
    expect(happy.html()).not.toContain('2026-11-30')
    await happy.settle()
    expect(cohortUrls()).toEqual([`/api/admin/activation-cohorts?accountId=${encodedAccount}`])
    expect(optionsOf('activation-cohorts')).toEqual(expect.objectContaining({ cache: 'no-store', signal: expect.any(AbortSignal) }))
    expect(happy.html()).toContain('Harbour')
    expect(happy.html()).toContain(copy.title)
    expect(happy.html()).toContain('2026-11-30')
    expect(happy.html()).toContain('2 / 4 (50%)')
    expect(happy.html()).not.toContain(copy.loading)
    expect(urls().every(url => !url.includes('/api/admin/activation-cohorts') || url.includes('accountId='))).toBe(true)
    expect(urls().some(url => url === '/api/admin/activation-cohorts' || url.endsWith('activation-cohorts?'))).toBe(false)

    const zhView = mount('zh-HK', { view: 'activation', page: 1, q: '', accountId: ACCOUNT }, true, true)
    await settleBoth(zhView)
    expect(zhView.html()).toContain(zhCopy.title)
    expect(zhView.html()).toContain('Harbour')

    fetchMock.mockClear()
    fetchMock.mockImplementation(async url => String(url).includes('activation-cohorts')
      ? jsonResponse(200, { view: 'activation-cohorts', observedAt: OBSERVED, rows: [] })
      : directoryOk(emptyActivation))
    const emptyRows = mount('en', { view: 'activation', page: 1, q: '', accountId: ACCOUNT }, true, true)
    await settleBoth(emptyRows)
    expect(emptyRows.html()).toContain(en.adminDirectory.empty)
    expect(emptyRows.html()).toContain(copy.title)
    expect(emptyRows.html()).toContain(copy.empty)
    expect(cohortUrls()).toEqual([`/api/admin/activation-cohorts?accountId=${encodedAccount}`])

    async function expectNoCohort(query: DirectoryQuery, activationEnabled = true, cohortsEnabled = true, directoryBody: unknown = samplePage()) {
      fetchMock.mockClear()
      fetchMock.mockImplementation(async url => {
        if (String(url).includes('activation-cohorts')) return jsonResponse(200, valid)
        if (query.view === 'activation') return directoryOk(directoryBody)
        return jsonResponse(200, { view: query.view, page: query.page, hasMore: false, rows: [] })
      })
      const view = mount('en', query, activationEnabled, cohortsEnabled)
      await settleBoth(view)
      expect(cohortUrls()).toEqual([])
      expect(view.html()).not.toContain(copy.title)
      return view
    }
    await expectNoCohort({ view: 'activation', page: 2, q: '', accountId: ACCOUNT })
    await expectNoCohort({ view: 'activation', page: 1, q: 'Harbour', accountId: ACCOUNT })
    await expectNoCohort({ view: 'brands', page: 1, q: '', accountId: ACCOUNT })
    await expectNoCohort({ view: 'activation', page: 1, q: '', accountId: ACCOUNT }, true, false)
    await expectNoCohort({ view: 'activation', page: 1, q: '', accountId: ACCOUNT }, false, true)

    fetchMock.mockClear()
    fetchMock.mockResolvedValueOnce(jsonResponse(503, { error: 'DIRECTORY_UNAVAILABLE' }))
    const failedStatus = mount('en', { view: 'activation', page: 1, q: '', accountId: ACCOUNT }, true, true)
    await settleBoth(failedStatus)
    expect(cohortUrls()).toEqual([])
    expect(failedStatus.html()).toContain(en.adminDirectory.unavailable)
    expect(failedStatus.html()).not.toContain(copy.title)

    for (const status of [401, 403, 404, 503]) {
      fetchMock.mockClear()
      fetchMock.mockImplementation(async url => String(url).includes('activation-cohorts') ? jsonResponse(status, { error: 'NOPE', stack: 'trace' }) : directoryOk())
      const view = mount('en', { view: 'activation', page: 1, q: '', accountId: ACCOUNT }, true, true)
      await settleBoth(view)
      expect(view.html()).toContain('Harbour')
      expect(view.html()).toContain(copy.unavailable)
      expect(view.html()).toContain(copy.retry)
      expect(view.html()).toContain('<button')
      expect(view.html()).not.toContain('NOPE')
      expect(view.html()).not.toContain('trace')
    }

    fetchMock.mockClear()
    fetchMock.mockImplementation(async url => String(url).includes('activation-cohorts')
      ? { ok: true, status: 200, json: async () => { throw new SyntaxError('Unexpected token') } } as unknown as Response
      : directoryOk())
    const malformed = mount('en', { view: 'activation', page: 1, q: '', accountId: ACCOUNT }, true, true)
    await settleBoth(malformed)
    expect(malformed.html()).toContain('Harbour')
    expect(malformed.html()).toContain(copy.unavailable)

    fetchMock.mockClear()
    fetchMock.mockImplementation(async url => String(url).includes('activation-cohorts')
      ? directoryOk({ ...valid, extra: true, secret: 'COHORT_SECRET' })
      : directoryOk())
    const extra = mount('en', { view: 'activation', page: 1, q: '', accountId: ACCOUNT }, true, true)
    await settleBoth(extra)
    expect(extra.html()).toContain('Harbour')
    expect(extra.html()).toContain(copy.unavailable)
    expect(extra.html()).not.toContain('COHORT_SECRET')

    fetchMock.mockClear()
    fetchMock.mockImplementation(async url => String(url).includes('activation-cohorts')
      ? directoryOk({ view: 'activation', observedAt: OBSERVED, rows: [] })
      : directoryOk())
    const invalid = mount('en', { view: 'activation', page: 1, q: '', accountId: ACCOUNT }, true, true)
    await settleBoth(invalid)
    expect(invalid.html()).toContain('Harbour')
    expect(invalid.html()).toContain(copy.unavailable)

    let attempts = 0
    fetchMock.mockClear()
    fetchMock.mockImplementation(async url => {
      if (String(url).includes('activation-cohorts')) {
        attempts += 1
        return attempts === 1 ? jsonResponse(503, { error: 'DIRECTORY_UNAVAILABLE' }) : jsonResponse(200, valid)
      }
      return directoryOk()
    })
    const retrying = mount('en', { view: 'activation', page: 1, q: '', accountId: ACCOUNT }, true, true)
    await settleBoth(retrying)
    expect(retrying.html()).toContain(copy.unavailable)
    expect(retrying.html()).toContain(copy.retry)
    const before = fetchMock.mock.calls.length
    await settleBoth(retrying)
    expect(fetchMock.mock.calls.length).toBe(before)
    retrying.retryCohorts()
    await retrying.settle()
    expect(cohortUrls()).toHaveLength(2)
    expect(retrying.html()).toContain('2026-11-30')
    expect(retrying.html()).toContain('Harbour')
    expect(retrying.html()).not.toContain(copy.unavailable)

    let resolveLate: ((value: Response) => void) | undefined
    fetchMock.mockClear()
    fetchMock.mockImplementation((url, init) => {
      const href = String(url)
      if (href.includes('activation-cohorts')) {
        if (href.includes(ACCOUNT) && !resolveLate) return new Promise(resolve => { resolveLate = resolve })
        return Promise.resolve(jsonResponse(200, cohortsFor('2026-11-23')))
      }
      if (href.includes(OTHER)) return Promise.resolve(directoryOk(scopedPage(OTHER)))
      return Promise.resolve(directoryOk())
    })
    const stale = mount('en', { view: 'activation', page: 1, q: '', accountId: ACCOUNT }, true, true)
    await settleBoth(stale)
    const lateSignal = optionsOf('/api/admin/activation-cohorts?accountId=' + encodedAccount)?.signal
    expect(stale.html()).toContain(copy.loading)
    stale.setQuery({ view: 'activation', page: 1, q: '', accountId: OTHER })
    expect(stale.html()).not.toContain(copy.title)
    expect(stale.html()).not.toContain('2026-11-30')
    await settleBoth(stale)
    expect(lateSignal?.aborted).toBe(true)
    expect(stale.html()).toContain('2026-11-23')
    expect(stale.html()).toContain('Scoped Co')
    expect(stale.html()).not.toContain('2026-11-30')
    resolveLate?.(jsonResponse(200, cohortsFor('2026-11-30')))
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(stale.html()).not.toContain('2026-11-30')
    expect(stale.html()).toContain('2026-11-23')
    expect(cohortUrls().every(url => url.includes('accountId='))).toBe(true)

    fetchMock.mockClear()
    fetchMock.mockImplementation(async url => String(url).includes('activation-cohorts') ? jsonResponse(200, valid) : directoryOk())
    const reentry = mount('en', { view: 'activation', page: 1, q: '', accountId: ACCOUNT }, true, true)
    await settleBoth(reentry)
    expect(reentry.html()).toContain('2026-11-30')
    reentry.setCohortsEnabled(false)
    expect(reentry.html()).not.toContain(copy.title)
    expect(reentry.html()).toContain('Harbour')
    reentry.setCohortsEnabled(true)
    expect(reentry.html()).toContain(copy.loading)
    expect(reentry.html()).not.toContain('2026-11-30')
    expect(reentry.html()).toContain('Harbour')
    await settleBoth(reentry)
    expect(reentry.html()).toContain('2026-11-30')

    reentry.setQuery({ view: 'activation', page: 2, q: '', accountId: ACCOUNT })
    await settleBoth(reentry)
    expect(reentry.html()).not.toContain(copy.title)
    reentry.setQuery({ view: 'activation', page: 1, q: '', accountId: ACCOUNT })
    await reentry.settle()
    expect(reentry.html()).toContain(copy.loading)
    expect(reentry.html()).not.toContain('2026-11-30')
    expect(reentry.html()).toContain('Harbour')
    await reentry.settle()
    expect(reentry.html()).toContain('2026-11-30')

    fetchMock.mockImplementation(async url => {
      const href = String(url)
      if (href.includes('activation-cohorts')) return jsonResponse(200, valid)
      if (href.includes('view=activation')) return directoryOk(emptyActivation)
      return jsonResponse(200, { view: 'users', page: 1, hasMore: false, rows: [] })
    })
    reentry.setQuery({ view: 'users', page: 1, q: '', accountId: ACCOUNT })
    await settleBoth(reentry)
    expect(reentry.html()).not.toContain(copy.title)
    reentry.setQuery({ view: 'activation', page: 1, q: '', accountId: ACCOUNT })
    await reentry.settle()
    expect(reentry.html()).toContain(en.adminDirectory.empty)
    expect(reentry.html()).toContain(copy.loading)
    expect(reentry.html()).not.toContain('2026-11-30')
    expect(reentry.html()).toContain(copy.title)
    await reentry.settle()
    expect(reentry.html()).toContain('2026-11-30')
    expect(reentry.html()).toContain(en.adminDirectory.empty)

    fetchMock.mockClear()
    fetchMock.mockImplementation(async url => String(url).includes('activation-cohorts') ? jsonResponse(200, valid) : directoryOk())
    const scoped = mount('en', { view: 'activation', page: 1, q: '', accountId: ACCOUNT }, true, true)
    await settleBoth(scoped)
    expect(scoped.html()).toContain(copy.title)
    scoped.setQuery({ view: 'activation', page: 2, q: '', accountId: ACCOUNT })
    await settleBoth(scoped)
    expect(scoped.html()).not.toContain(copy.title)
    scoped.setQuery({ view: 'activation', page: 1, q: 'Harbour', accountId: ACCOUNT })
    await settleBoth(scoped)
    expect(scoped.html()).not.toContain(copy.title)
    scoped.setQuery({ view: 'activation', page: 1, q: '', accountId: ACCOUNT })
    await settleBoth(scoped)
    scoped.setLang('zh-HK')
    expect(scoped.html()).not.toContain('2026-11-30')
    await settleBoth(scoped)
    expect(scoped.html()).toContain(zhCopy.title)
    scoped.setCohortsEnabled(false)
    await settleBoth(scoped)
    expect(scoped.html()).not.toContain(zhCopy.title)
    expect(scoped.html()).toContain('Harbour')
    scoped.setCohortsEnabled(true)
    expect(scoped.html()).toContain(zhCopy.loading)
    expect(scoped.html()).not.toContain('2026-11-30')
    expect(scoped.html()).toContain('Harbour')
    scoped.setEnabled(false)
    await settleBoth(scoped)
    expect(scoped.html()).not.toContain(zhCopy.title)

    const directorySrc = readFileSync(resolve(process.cwd(), 'components/admin/AdminDirectory.tsx'), 'utf8')
    expect(directorySrc).not.toMatch(/isFeatureEnabled|FEATURE_ADMIN_ACTIVATION_COHORTS|process\.env/)
    const componentSrc = readFileSync(resolve(process.cwd(), 'components/admin/ActivationCohorts.tsx'), 'utf8')
    expect(componentSrc).not.toMatch(/isFeatureEnabled|FEATURE_|process\.env/)
  })

})
