import { test, expect, type Page } from '@playwright/test'
import { readFileSync, existsSync } from 'node:fs'
import en from '@/messages/en.json'
import zh from '@/messages/zh-HK.json'

const clientId = '11111111-1111-4111-8111-111111111111'
const runId = '22222222-2222-4222-8222-222222222222'
const coverage = (classified = 0, succeeded = 0) => ({
  expected: 5,
  succeeded,
  classified,
  failed: 0,
  pending: 5 - succeeded,
  blocked: 0,
  mentioned: 0,
  status: classified === 5 ? 'completed' : succeeded ? 'partial' : 'queued',
  coverage: succeeded / 5,
  mentionRate: classified ? 0 : null,
})
const copyFor = (lang: string) => (lang === 'zh-HK' ? zh : en).runProgress
const panel = (page: Page) => page.locator('#first-monitoring')

async function openDetails(page: Page) {
  const details = panel(page).locator('details').first()
  await expect(details).toBeVisible()
  if (!(await details.evaluate(element => (element as HTMLDetailsElement).open))) {
    await details.locator('summary').click()
  }
}

async function startMonitoring(page: Page, lang: string) {
  const copy = copyFor(lang), card = panel(page)
  await card.getByRole('button', { name: copy.sme.start, exact: true }).click()
  await expect(card.getByRole('heading', { name: copy.sme.confirmTitle, exact: true })).toBeVisible()
  await card.getByRole('button', { name: copy.sme.confirm, exact: true }).click()
}

async function resumeSaved(page: Page, lang: string) {
  const copy = copyFor(lang), card = panel(page)
  await openDetails(page)
  await card.getByRole('button', { name: copy.repair, exact: true }).click()
  await expect(card.getByRole('heading', { name: copy.sme.confirmTitle, exact: true })).toBeVisible()
  await card.getByRole('button', { name: copy.sme.confirm, exact: true }).click()
}

async function fixture(page: Page, lang: string) {
  const dir = process.env.AISO_FIRST_PULSE_HTML_DIR
  if (!dir) throw new Error('Generate the real first-pulse component fixture first')
  const css = existsSync(`${dir}/build.css`) ? readFileSync(`${dir}/build.css`, 'utf8') : ''
  const js = readFileSync(`${dir}/fixture.js`, 'utf8')
  await page.route('**/*', route => route.abort())
  await page.route(`https://first-pulse.fixture/${lang}`, route => route.fulfill({
    contentType: 'text/html',
    body: `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>First monitoring fixture</title><style>${css}</style></head><body><div id="root"></div><script>${js}</script></body></html>`,
  }))
}

for (const storage of ['available', 'unavailable']) {
  test(`repair reuses a lost intent and permits a later balance refusal with storage ${storage}`, async ({ page }) => {
    await fixture(page, 'en')
    if (storage === 'unavailable') await page.addInitScript(() => { Storage.prototype.getItem = () => { throw Error('disabled') } })
    let observedAt = '2026-11-23T08:00:00.000Z'
    const keys: string[] = []
    const run = () => ({
      id: runId, week: '2026-11-23', observedAt, purpose: 'canonical', reasons: ['provider_balance_low'], retryable: true,
      coverage: { expected: 1, succeeded: 0, classified: 0, failed: 0, pending: 0, blocked: 1, mentioned: 0, status: 'blocked' },
    })
    await page.route(`**/api/dashboard/clients/${clientId}/pulse-runs`, route => {
      if (route.request().method() === 'GET') return route.fulfill({
        json: {
          prompts: 1, variants: 1, expected: 1, remaining: 10, contextConfirmed: true, week: '2026-11-23',
          latest: run(), currentCanonicalId: runId, legacyObservationIds: [], search: { requested: 'off' }, enabled: true,
        },
      })
      keys.push(route.request().postDataJSON().intentKey)
      return keys.length === 1 ? route.abort('failed') : route.fulfill({ status: 202, json: { run: run() } })
    })
    await page.goto('https://first-pulse.fixture/en')
    await resumeSaved(page, 'en')
    await expect(panel(page).getByRole('alert')).toContainText(copyFor('en').unavailable)
    await page.reload()
    await resumeSaved(page, 'en')
    await expect.poll(() => keys.length).toBe(2)
    observedAt = '2026-11-23T08:05:00.000Z'
    await page.reload()
    await resumeSaved(page, 'en')
    await expect.poll(() => keys.length).toBe(3)
    expect(keys[1]).toBe(keys[0])
    expect(keys[2]).not.toBe(keys[1])
    expect(keys[2]).toMatch(/^[a-zA-Z0-9:_-]{8,128}$/)
  })
}

for (const lang of ['en', 'zh-HK']) {
  test(`monitoring links reflect the evidence saved for the run in ${lang}`, async ({ page }) => {
    const copy = copyFor(lang)
    await fixture(page, lang)
    for (const [status, counts, label, filter] of [
      ['queued', {}, copy.sme.viewRunStatus, '&runStatus=pending#run-status'],
      ['failed', { failed: 5 }, copy.sme.viewRunStatus, '&runStatus=failed#run-status'],
      ['blocked', { blocked: 5 }, copy.sme.viewRunStatus, '&runStatus=failed#run-status'],
      ['completed', { absent: 5 }, copy.legacyLink, '&result=no_overview'],
      ['completed', { succeeded: 5, classified: 5 }, copy.sme.viewAnswers, ''],
    ] as const) {
      const saved = { ...coverage(), ...counts, pending: status === 'queued' ? 5 : 0, status }
      const latest = { id: runId, week: '2026-10-05', purpose: 'canonical', coverage: saved, reasons: [], retryable: false }
      const endpoint = `**/api/dashboard/clients/${clientId}/pulse-runs`
      await page.route(endpoint, route => route.fulfill({
        json: {
          prompts: 1, variants: 5, expected: 5, remaining: 0, contextConfirmed: true, week: latest.week, latest,
          legacyObservationIds: [], search: { requested: 'off' }, enabled: true,
        },
      }))
      await page.goto(`https://first-pulse.fixture/${lang}`)
      await expect(page.getByRole('link', { name: label, exact: true }))
        .toHaveAttribute('href', `/${lang}/dashboard/${clientId}/observations?run=${runId}&week=${latest.week}${filter}`)
      if (label !== copy.sme.viewAnswers) {
        await expect(page.getByRole('link', { name: copy.sme.viewAnswers, exact: true })).toHaveCount(0)
      }
      await page.unroute(endpoint)
    }
  })

  test(`lost response keeps intent, partial run recovers and classification controls completion in ${lang}`, async ({ page }) => {
    const copy = copyFor(lang)
    await fixture(page, lang)
    let run: Record<string, unknown> | null = null
    const intents: string[] = []
    let loseFirst = true
    const options = () => ({
      prompts: 1, variants: 5, expected: 5, remaining: 10, contextConfirmed: true, week: '2026-10-05', latest: run,
      legacyCurrentWeek: false, legacyObservationIds: [], search: { requested: 'off' }, enabled: true, nextDueAt: null,
    })
    await page.route(`**/api/dashboard/clients/${clientId}/pulse-runs`, async route => {
      if (route.request().method() === 'GET') return route.fulfill({ json: options() })
      const body = route.request().postDataJSON()
      intents.push(body.intentKey)
      if (loseFirst) { loseFirst = false; return route.abort('failed') }
      run = { id: runId, week: '2026-10-05', purpose: 'canonical', coverage: coverage(1, 1), reasons: ['classification_pending'], retryable: true }
      return route.fulfill({ status: 202, json: { run, coverage: run.coverage } })
    })
    await page.route(`**/api/dashboard/clients/${clientId}/pulse-runs/${runId}`, route => route.fulfill({ json: run }))
    await page.goto(`https://first-pulse.fixture/${lang}`)
    await startMonitoring(page, lang)
    await expect(panel(page).getByRole('alert')).toBeVisible()
    await page.reload()
    await startMonitoring(page, lang)
    await expect.poll(() => intents.length).toBe(2)
    await openDetails(page)
    await expect(panel(page).getByRole('button', { name: copy.repair, exact: true })).toBeVisible()
    expect(intents[0]).toBe(intents[1])
    run = { ...(run ?? {}), coverage: coverage(4, 5), reasons: ['classification_pending'], retryable: true }
    await page.reload()
    await expect(panel(page).getByText(copy.sme.states.partial, { exact: true })).toBeVisible()
    await expect(panel(page).getByRole('button', { name: copy.retest, exact: true })).toHaveCount(0)
    run = { ...(run ?? {}), coverage: coverage(5, 5), reasons: [], retryable: false }
    await page.reload()
    await openDetails(page)
    await expect(panel(page).getByRole('button', { name: copy.retest, exact: true })).toBeVisible()
    await expect(panel(page).getByRole('link', { name: copy.sme.viewAnswers, exact: true }))
      .toHaveAttribute('href', `/${lang}/dashboard/${clientId}/observations?run=${runId}&week=2026-10-05`)
    await page.setViewportSize({ width: 375, height: 812 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  })

  test(`leaving the page stops pending polling in ${lang}`, async ({ page }) => {
    const copy = copyFor(lang)
    await fixture(page, lang)
    let reads = 0
    await page.route(`**/api/dashboard/clients/${clientId}/pulse-runs`, route => {
      reads++
      return route.fulfill({
        json: {
          prompts: 1, variants: 5, expected: 5, remaining: 5, contextConfirmed: true, week: '2026-10-05',
          latest: { id: runId, week: '2026-10-05', purpose: 'canonical', coverage: coverage(), reasons: [], retryable: true },
          legacyObservationIds: [], search: { requested: 'off' }, enabled: true,
        },
      })
    })
    await page.goto(`https://first-pulse.fixture/${lang}`)
    await expect(panel(page).getByText(copy.sme.states.queued, { exact: true })).toBeVisible()
    await page.goto('about:blank')
    const count = reads
    await page.waitForTimeout(2300)
    expect(reads).toBe(count)
  })
}

for (const lang of ['en', 'zh-HK']) {
  test(`prior-week completion still permits current canonical monitoring ${lang}`, async ({ page }) => {
    const copy = copyFor(lang)
    await fixture(page, lang)
    const previous = { id: runId, week: '2026-09-28', purpose: 'canonical', coverage: coverage(5, 5), reasons: [], retryable: false }
    await page.route(`**/api/dashboard/clients/${clientId}/pulse-runs`, route => route.fulfill({
      json: {
        prompts: 1, variants: 5, expected: 5, remaining: 10, contextConfirmed: true, week: '2026-10-05',
        currentCanonicalId: null, latest: previous, legacyCurrentWeek: false, legacyObservationIds: [], search: { requested: 'off' }, enabled: true,
      },
    }))
    await page.goto(`https://first-pulse.fixture/${lang}`)
    await expect(panel(page).getByRole('button', { name: copy.sme.start, exact: true })).toBeEnabled()
  })
}

for (const lang of ['en', 'zh-HK']) {
  for (const state of ['quota', 'models', 'paused'] as const) {
    test(`T31 availability ${state} ${lang}`, async ({ page }) => {
      const copy = copyFor(lang)
      await fixture(page, lang)
      const data = {
        prompts: 2, variants: state === 'models' ? 0 : 5, expected: state === 'models' ? 0 : 10,
        remaining: state === 'quota' ? 9 : 20, contextConfirmed: state !== 'paused', week: '2026-10-05',
        currentCanonicalId: null, latest: null, legacyCurrentWeek: false, legacyObservationIds: [],
        search: { requested: 'off' }, enabled: state !== 'paused',
      }
      let posts = 0
      await page.route(`**/api/dashboard/clients/${clientId}/pulse-runs`, route => {
        if (route.request().method() === 'POST') posts++
        return route.fulfill({ json: data })
      })
      await page.goto(`https://first-pulse.fixture/${lang}`)
      await expect(panel(page).getByRole('button', { name: copy.sme.start, exact: true })).toHaveCount(0)
      if (state === 'paused') {
        await expect(panel(page).getByText(copy.sme.paused, { exact: true }).first()).toBeVisible()
        await expect(panel(page).getByRole('link', { name: copy.setup, exact: true })).toHaveAttribute('href', /prompts$/)
      } else {
        const blocker = state === 'quota' ? copy.sme.blockers.quota_exceeded : copy.sme.blockers.no_models
        await expect(panel(page).getByRole('list', { name: copy.availabilityTitle, exact: true })).toContainText(blocker)
      }
      expect(posts).toBe(0)
    })
  }
}

for (const lang of ['en', 'zh-HK']) {
  for (const state of ['quota', 'models', 'paused'] as const) {
    test(`configured monitoring blocked by ${state} refreshes status rather than sending the owner back to questions ${lang}`, async ({ page }) => {
      const copy = copyFor(lang)
      await fixture(page, lang)
      const data = {
        prompts: 2, variants: state === 'models' ? 0 : 5, expected: state === 'models' ? 0 : 10,
        remaining: state === 'quota' ? 9 : 20, contextConfirmed: true, week: '2026-10-05',
        currentCanonicalId: null, latest: null, legacyCurrentWeek: false, legacyObservationIds: [],
        search: { requested: 'off' }, enabled: state !== 'paused',
      }
      let posts = 0, reads = 0
      await page.route(`**/api/dashboard/clients/${clientId}/pulse-runs`, route => {
        if (route.request().method() === 'POST') posts++
        else reads++
        return route.fulfill({ json: data })
      })
      await page.goto(`https://first-pulse.fixture/${lang}`)
      if (state === 'paused') {
        await expect(panel(page).getByText(copy.sme.paused, { exact: true }).first()).toBeVisible()
      } else {
        const blocker = state === 'quota' ? copy.sme.blockers.quota_exceeded : copy.sme.blockers.no_models
        await expect(panel(page).getByRole('list', { name: copy.availabilityTitle, exact: true })).toContainText(blocker)
      }
      await expect(panel(page).locator('a[href$="/prompts"]:visible')).toHaveCount(0)
      const refresh = panel(page).getByRole('button', { name: copy.refresh, exact: true })
      await refresh.click()
      await expect.poll(() => reads).toBe(2)
      expect(posts).toBe(0)
    })
  }

  test(`T31 current canonical and legacy lead to saved evidence without collection ${lang}`, async ({ page }) => {
    const copy = copyFor(lang)
    await fixture(page, lang)
    const latest = { id: runId, week: '2026-10-05', purpose: 'canonical', coverage: coverage(5, 5), reasons: [], retryable: false }
    const data = {
      prompts: 2, variants: 5, expected: 10, remaining: 0, contextConfirmed: true, week: '2026-10-05',
      currentCanonicalId: runId, latest: null, legacyCurrentWeek: true, legacyObservationIds: [],
      search: { requested: 'off' }, enabled: false,
    }
    let posts = 0
    await page.route(`**/api/dashboard/clients/${clientId}/pulse-runs/${runId}`, route => route.fulfill({ json: latest }))
    await page.route(`**/api/dashboard/clients/${clientId}/pulse-runs`, route => {
      if (route.request().method() === 'POST') posts++
      return route.fulfill({ json: data })
    })
    await page.goto(`https://first-pulse.fixture/${lang}`)
    await expect(panel(page).getByRole('link', { name: copy.sme.viewAnswers, exact: true }))
      .toHaveAttribute('href', `/${lang}/dashboard/${clientId}/observations?run=${runId}&week=2026-10-05`)
    const list = panel(page).getByRole('list', { name: copy.availabilityTitle, exact: true })
    await expect(list).toContainText(copy.sme.blockers.quota_exceeded)
    await expect(list).toContainText(copy.sme.blockers.legacy_review_required)
    await expect(panel(page).getByRole('button', { name: copy.sme.start, exact: true })).toHaveCount(0)
    expect(posts).toBe(0)
  })

  test(`T31 failed or unknown options never become zero workload ${lang}`, async ({ page }) => {
    const copy = copyFor(lang)
    await fixture(page, lang)
    await page.route(`**/api/dashboard/clients/${clientId}/pulse-runs`, route => route.fulfill({
      json: { prompts: null, variants: null, remaining: null, expected: null },
    }))
    await page.goto(`https://first-pulse.fixture/${lang}`)
    await expect(page.getByRole('alert')).toBeVisible()
    await expect(panel(page).getByRole('button', { name: copy.sme.start, exact: true })).toHaveCount(0)
    await expect(page.getByText(/0.*×.*0/)).toHaveCount(0)
  })
}
