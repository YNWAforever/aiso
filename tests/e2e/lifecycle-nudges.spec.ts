import { expect, test, type Locator, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { InAppNudge, ReminderHistoryItem } from '../../lib/lifecycle/nudges'
import en from '../../messages/en.json'
import zh from '../../messages/zh-HK.json'

const directory = process.env.AISO_SHELL_HTML_DIR
const cssPath = process.env.AISO_SHELL_CSS_PATH
const fixtureReady = Boolean(directory && cssPath)
const origin = 'https://lifecycle-nudges.fixture'
const brandId = '00000000-0000-4000-8000-000000000001'
const brandName = '永安國際設計與建築顧問有限公司'
const workId = '44444444-4444-4444-8444-444444444444'
const monthlyId = 'aaaa0000-0000-4000-8000-000000000001'
const approvalId = 'aaaa0000-0000-4000-8000-000000000002'
const deliveryId = 'aaaa0000-0000-4000-8000-000000000003'
const sharedAlert = {
  id: 'bbbb0000-0000-4000-8000-000000000001', type: 'sov_threshold',
  title: 'Shared account alert', message: 'Visibility changed.', read: false,
  created_at: '2026-12-22T09:00:00.000Z',
}

function monthlyNudge(locale: 'en' | 'zh-HK'): InAppNudge {
  return {
    id: monthlyId, touchpoint: 'monthly_close', reason: 'monthly_close_draft',
    clientId: brandId, brandName, title: null, periodKey: '2026-12',
    actionKind: 'open_monthly_close',
    href: `/${locale}/dashboard/reports/monthly/${brandId}?m=2026-12&view=report`,
  }
}
function approvalNudge(locale: 'en' | 'zh-HK'): InAppNudge {
  return {
    id: approvalId, touchpoint: 'approval_nudge', reason: 'work_awaiting_review',
    clientId: brandId, brandName, title: 'Answer the top buyer question', periodKey: 'v2',
    actionKind: 'review_submitted_work',
    href: `/${locale}/dashboard/${brandId}/actions/${workId}?view=review`,
  }
}
function deliveryNudge(locale: 'en' | 'zh-HK'): InAppNudge {
  return {
    id: deliveryId, touchpoint: 'delivery_nudge', reason: 'work_approved_not_delivered',
    clientId: brandId, brandName, title: 'Answer the top buyer question', periodKey: 'v2',
    actionKind: 'open_work_delivery',
    href: `/${locale}/dashboard/${brandId}/actions/${workId}?view=delivery`,
  }
}

type NudgeState = {
  nudges: Partial<Record<InAppNudge['touchpoint'], InAppNudge | null>>
  hrefs: Record<string, string>
  history: ReminderHistoryItem[]
  visits: Array<Record<string, unknown>>
  writes: Array<{ intent: string; id: string; locale: string }>
  historyReads: number
  sharedWrites: number
  historyUnavailable: boolean
  openStatus: number
}

function freshState(): NudgeState {
  return {
    nudges: {}, hrefs: {}, history: [], visits: [], writes: [],
    historyReads: 0, sharedWrites: 0, historyUnavailable: false, openStatus: 200,
  }
}

async function installRoutes(page: Page, locale: 'en' | 'zh-HK', state: NudgeState) {
  await page.clock.setFixedTime(new Date('2026-12-24T12:00:00.000Z'))
  await page.context().route('**/*', route => {
    const request = route.request()
    const url = new URL(request.url())
    if (url.origin !== origin) return route.abort('blockedbyclient')
    if (url.pathname === '/api/account/nudges') {
      if (request.method() === 'GET') {
        expect(url.search).toBe('')
        state.historyReads++
        if (state.historyUnavailable) return route.fulfill({ status: 503, json: { error: 'Unavailable' } })
        return route.fulfill({ json: { history: state.history } })
      }
      if (request.method() === 'POST') {
        const body = request.postDataJSON() as Record<string, unknown>
        state.visits.push(body)
        const touchpoint = body.touchpoint as InAppNudge['touchpoint']
        expect(body.locale).toBe(locale)
        expect(body.intent).toBe('visit')
        if (touchpoint === 'monthly_close') {
          expect(Object.keys(body).sort()).toEqual(['clientId', 'intent', 'locale', 'touchpoint'])
          expect(body.clientId).toBe(brandId)
        } else {
          expect(Object.keys(body).sort()).toEqual(['clientId', 'intent', 'locale', 'touchpoint', 'workId'])
          expect(body.clientId).toBe(brandId)
          expect(body.workId).toBe(workId)
        }
        return route.fulfill({ json: { nudge: state.nudges[touchpoint] ?? null } })
      }
      expect(request.method()).toBe('PUT')
      const body = request.postDataJSON() as { intent: string; id: string; locale: string }
      expect(Object.keys(body).sort()).toEqual(['id', 'intent', 'locale'])
      expect(body.locale).toBe(locale)
      state.writes.push(body)
      if (body.intent === 'open' && state.openStatus !== 200) {
        return route.fulfill({ status: state.openStatus, json: { error: 'Unavailable' } })
      }
      for (const [touchpoint, nudge] of Object.entries(state.nudges)) {
        if (nudge?.id === body.id) state.nudges[touchpoint as InAppNudge['touchpoint']] = null
      }
      return route.fulfill({ json: { href: body.intent === 'open' ? state.hrefs[body.id] ?? null : null } })
    }
    if (url.pathname === '/api/notifications' && request.method() === 'GET') {
      return route.fulfill({ json: { notifications: [{ ...sharedAlert, read: state.sharedWrites > 0 }] } })
    }
    if (url.pathname === '/api/notifications/read-all' && request.method() === 'PUT') {
      state.sharedWrites++
      return route.fulfill({ json: { ok: true } })
    }
    if (url.pathname === '/api/funnel-events') return route.fulfill({ status: 204 })
    if (url.pathname.startsWith('/api/')) {
      expect(request.method(), `Unexpected API write ${url.pathname}`).toBe('GET')
      return route.fulfill({ status: 404, json: { error: 'FIXTURE' } })
    }
    return route.fulfill({
      contentType: 'text/html',
      body: `<!doctype html><html lang="${locale}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Lifecycle reminders</title><style>${readFileSync(cssPath!, 'utf8')}</style></head><body><div id="root"></div><script>${readFileSync(join(directory!, 'journey.js'), 'utf8').replace(/<\/script/gi, '<\\/script')}</script></body></html>`,
    })
  })
}

const monthlyPath = (locale: 'en' | 'zh-HK', nudges = true) =>
  `/${locale}/dashboard/reports/monthly/${brandId}?m=2026-12${nudges ? '&fixtureNudges=1' : ''}`
const workPath = (locale: 'en' | 'zh-HK', view: 'review' | 'delivery', nudges = true) =>
  `/${locale}/dashboard/${brandId}/actions/${workId}?view=${view}${nudges ? '&fixtureNudges=1' : ''}`

async function expectTargets(page: Page, ...controls: Locator[]) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  for (const control of controls) {
    await expect(control).toBeVisible()
    const bounds = await control.boundingBox()
    expect(bounds!.height).toBeGreaterThanOrEqual(44)
    expect(bounds!.width).toBeGreaterThanOrEqual(44)
    expect(bounds!.x).toBeGreaterThanOrEqual(0)
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(page.viewportSize()!.width)
  }
}

for (const [locale, copy] of [['en', en], ['zh-HK', zh]] as const) {
  test(`disabled flag never fetches or renders reminder UI · ${locale}`, async ({ page }) => {
    test.skip(!fixtureReady, 'Requires prepared component fixtures')
    const state = freshState()
    await installRoutes(page, locale, state)
    await page.goto(`${origin}${monthlyPath(locale, false)}`)
    await expect(page.getByTestId('lifecycle-nudge')).toHaveCount(0)
    await page.goto(`${origin}${workPath(locale, 'review', false)}`)
    await expect(page.getByTestId('lifecycle-nudge')).toHaveCount(0)
    await page.getByRole('button', { name: copy.notificationBell.title, exact: true }).click()
    await expect(page.getByText(sharedAlert.title)).toBeVisible()
    await expect(page.getByTestId('weekly-history')).toHaveCount(0)
    expect(state.visits).toEqual([])
    expect(state.historyReads).toBe(0)
    expect(state.writes).toEqual([])
  })

  test(`hidden monthly close waits for visibility and shows accessible controls · ${locale}`, async ({ page, isMobile }) => {
    test.skip(!fixtureReady, 'Requires prepared component fixtures')
    const state = freshState()
    state.nudges.monthly_close = monthlyNudge(locale)
    await installRoutes(page, locale, state)
    if (isMobile) await page.setViewportSize({ width: 320, height: 740 })
    await page.addInitScript(() => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' })
      Object.defineProperty(document, 'hidden', { configurable: true, value: true })
    })
    await page.goto(`${origin}${monthlyPath(locale)}`)
    await expect(page.getByTestId('lifecycle-nudge')).toHaveCount(0)
    expect(state.visits).toEqual([])
    await page.evaluate(() => {
      Reflect.deleteProperty(document, 'visibilityState')
      Reflect.deleteProperty(document, 'hidden')
      document.dispatchEvent(new Event('visibilitychange'))
    })
    const prompt = page.getByTestId('lifecycle-nudge')
    await expect(prompt).toContainText(copy.weeklyFocus.nudge.monthly_close)
    await expect(prompt).toContainText(brandName)
    const open = page.getByTestId('nudge-open')
    const dismiss = page.getByTestId('nudge-dismiss')
    const manage = prompt.getByRole('link', { name: copy.weeklyFocus.manage, exact: true })
    await expect(open).toHaveAccessibleName(copy.weeklyFocus.action.open_monthly_close)
    await expect(manage).toHaveAttribute('href', `/${locale}/dashboard/settings#reminders`)
    await expectTargets(page, open, dismiss, manage)
    expect(state.visits).toHaveLength(1)
  })

  test(`monthly close reminder opens its validated destination · ${locale}`, async ({ page }) => {
    test.skip(!fixtureReady, 'Requires prepared component fixtures')
    const state = freshState()
    const nudge = monthlyNudge(locale)
    state.nudges.monthly_close = nudge
    state.hrefs[nudge.id] = nudge.href
    await installRoutes(page, locale, state)
    await page.goto(`${origin}${monthlyPath(locale)}`)
    await page.getByTestId('nudge-open').click()
    await expect(page).toHaveURL(origin + nudge.href)
    expect(state.writes).toEqual([{ intent: 'open', id: nudge.id, locale }])
  })

  test(`dismissing a monthly close reminder keeps the route and replay quiet · ${locale}`, async ({ page }) => {
    test.skip(!fixtureReady, 'Requires prepared component fixtures')
    const state = freshState()
    state.nudges.monthly_close = monthlyNudge(locale)
    await installRoutes(page, locale, state)
    const path = monthlyPath(locale)
    await page.goto(origin + path)
    const prompt = page.getByTestId('lifecycle-nudge')
    await expect(prompt).toBeVisible()
    await page.getByTestId('nudge-dismiss').click()
    await expect(prompt).toHaveCount(0)
    await expect(page).toHaveURL(origin + path)
    expect(state.writes).toEqual([{ intent: 'dismiss', id: monthlyId, locale }])
    await page.reload()
    await expect(page.getByTestId('lifecycle-nudge')).toHaveCount(0)
    expect(state.visits).toHaveLength(2)
  })

  test(`unavailable and stale nudges stay on page without navigating · ${locale}`, async ({ page }) => {
    test.skip(!fixtureReady, 'Requires prepared component fixtures')
    const state = freshState()
    state.nudges.monthly_close = monthlyNudge(locale)
    state.hrefs[monthlyId] = monthlyNudge(locale).href
    state.openStatus = 503
    await installRoutes(page, locale, state)
    const path = monthlyPath(locale)
    await page.goto(origin + path)
    const open = page.getByTestId('nudge-open')
    await open.click()
    await expect(page.getByRole('alert')).toContainText(copy.weeklyFocus.openFailed)
    await expect(page).toHaveURL(origin + path)
    await expect(open).toBeEnabled()
    state.openStatus = 409
    await open.click()
    await expect(page.getByText(copy.weeklyFocus.stale, { exact: true })).toBeVisible()
    await expect(page.getByTestId('lifecycle-nudge')).toHaveCount(0)
    await expect(page).toHaveURL(origin + path)
    expect(state.writes).toEqual([
      { intent: 'open', id: monthlyId, locale }, { intent: 'open', id: monthlyId, locale },
    ])
  })

  test(`Work review and delivery prompts use their own touchpoints · ${locale}`, async ({ page, isMobile }) => {
    test.skip(!fixtureReady, 'Requires prepared component fixtures')
    const state = freshState()
    const approval = approvalNudge(locale)
    const delivery = deliveryNudge(locale)
    state.nudges = { approval_nudge: approval, delivery_nudge: delivery }
    state.hrefs[delivery.id] = delivery.href
    await installRoutes(page, locale, state)
    if (isMobile) await page.setViewportSize({ width: 320, height: 740 })
    await page.goto(`${origin}${workPath(locale, 'review')}`)
    let prompt = page.getByTestId('lifecycle-nudge')
    await expect(prompt).toContainText(copy.weeklyFocus.nudge.approval_nudge)
    await expect(prompt).toContainText(approval.title!)
    await expect(page.getByTestId('nudge-open')).toHaveAccessibleName(copy.weeklyFocus.action.review_submitted_work)
    await expectTargets(page, page.getByTestId('nudge-open'), page.getByTestId('nudge-dismiss'))
    await page.getByTestId('nudge-dismiss').click()
    await expect(prompt).toHaveCount(0)
    expect(state.visits.at(-1)).toMatchObject({ touchpoint: 'approval_nudge', workId, clientId: brandId, locale })
    expect(state.writes).toEqual([{ intent: 'dismiss', id: approval.id, locale }])
    await page.goto(`${origin}${workPath(locale, 'delivery')}`)
    prompt = page.getByTestId('lifecycle-nudge')
    await expect(prompt).toContainText(copy.weeklyFocus.nudge.delivery_nudge)
    await expect(page.getByTestId('nudge-open')).toHaveAccessibleName(copy.weeklyFocus.action.open_work_delivery)
    expect(state.visits.at(-1)).toMatchObject({ touchpoint: 'delivery_nudge', workId, clientId: brandId, locale })
    await page.getByTestId('nudge-open').click()
    await expect(page).toHaveURL(origin + delivery.href)
    expect(state.writes.at(-1)).toEqual({ intent: 'open', id: delivery.id, locale })
  })

  test(`unified history shows every touchpoint while Mark all read stays shared-only · ${locale}`, async ({ page }) => {
    test.skip(!fixtureReady, 'Requires prepared component fixtures')
    const state = freshState()
    const monthly = monthlyNudge(locale)
    const approval = approvalNudge(locale)
    const monthLabel = new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'long', timeZone: 'UTC' })
      .format(new Date('2026-12-01T00:00:00Z'))
    state.history = [
      {
        id: monthly.id, touchpoint: 'monthly_close', state: 'delivered', brandName, title: null,
        periodKey: '2026-12', actionKind: 'open_monthly_close',
        deliveredAt: '2026-12-23T09:00:00.000Z', actionable: true,
      },
      {
        id: approval.id, touchpoint: 'approval_nudge', state: 'delivered', brandName,
        title: 'Answer the top buyer question', periodKey: 'v2', actionKind: 'review_submitted_work',
        deliveredAt: '2026-12-22T09:00:00.000Z', actionable: true,
      },
      {
        id: 'aaaa0000-0000-4000-8000-000000000004', touchpoint: 'weekly_next_move',
        state: 'dismissed', brandName: 'Northside Bakery', title: null,
        periodKey: '2026-W51', actionKind: 'review_work',
        deliveredAt: '2026-12-21T09:00:00.000Z', actionable: false,
      },
    ]
    state.hrefs[monthly.id] = monthly.href
    await installRoutes(page, locale, state)
    await page.goto(`${origin}/${locale}/dashboard/${brandId}/entities?fixtureNudges=1`)
    await page.getByRole('button', { name: copy.notificationBell.title, exact: true }).click()
    const history = page.getByTestId('weekly-history')
    await expect(history).toContainText(`${brandName} · ${monthLabel}`)
    await expect(history).toContainText(copy.weeklyFocus.action.open_monthly_close)
    await expect(history).toContainText('Answer the top buyer question')
    await expect(history).toContainText(copy.weeklyFocus.action.review_submitted_work)
    await expect(history).toContainText(copy.weeklyFocus.state.dismissed)
    await expect(history.getByTestId('weekly-open')).toHaveCount(2)
    const mark = page.getByRole('button', { name: copy.notificationBell.mark, exact: true })
    await mark.click()
    expect(state.sharedWrites).toBe(1)
    const bell = page.getByRole('button', { name: copy.notificationBell.title, exact: true })
    await expect(bell).toHaveAttribute('aria-expanded', 'false')
    await bell.click()
    await expect(history.getByTestId('weekly-open')).toHaveCount(2)
    await history.getByTestId('weekly-open').first().click()
    await expect(page).toHaveURL(origin + monthly.href)
    expect(state.writes).toEqual([{ intent: 'open', id: monthly.id, locale }])
    expect(state.sharedWrites).toBe(1)
  })

  test(`failed personal history keeps shared alerts usable and recovers on reopen · ${locale}`, async ({ page }) => {
    test.skip(!fixtureReady, 'Requires prepared component fixtures')
    const state = freshState()
    state.historyUnavailable = true
    state.history = [{
      id: monthlyId, touchpoint: 'monthly_close', state: 'delivered', brandName, title: null,
      periodKey: '2026-12', actionKind: 'open_monthly_close',
      deliveredAt: '2026-12-23T09:00:00.000Z', actionable: true,
    }]
    await installRoutes(page, locale, state)
    await page.goto(`${origin}/${locale}/dashboard/${brandId}/entities?fixtureNudges=1`)
    const bell = page.getByRole('button', { name: copy.notificationBell.title, exact: true })
    await bell.click()
    await expect(page.getByText(copy.weeklyFocus.loadFailed, { exact: true })).toBeVisible()
    await expect(page.getByText(sharedAlert.title)).toBeVisible()
    await expect(page.getByRole('button', { name: copy.notificationBell.mark, exact: true })).toBeEnabled()
    await page.keyboard.press('Escape')
    await expect(bell).toHaveAttribute('aria-expanded', 'false')
    state.historyUnavailable = false
    await bell.click()
    await expect(page.getByTestId('weekly-history')).toContainText(brandName)
    expect(state.historyReads).toBe(2)
    expect(state.visits).toEqual([])
    expect(state.writes).toEqual([])
  })
}
