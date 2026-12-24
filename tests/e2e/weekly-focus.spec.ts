import { expect, test, type Locator, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { WeeklyFocus, WeeklyHistoryItem, WeeklyIntent } from '@/lib/lifecycle/weekly-focus'
import type { ReminderHistoryItem } from '@/lib/lifecycle/nudges'
import en from '../../messages/en.json'
import zh from '../../messages/zh-HK.json'

const directory = process.env.AISO_SHELL_HTML_DIR
const cssPath = process.env.AISO_SHELL_CSS_PATH
const origin = 'https://weekly-focus.fixture'
const endpoint = '/api/account/weekly-focus'
const historyEndpoint = '/api/account/nudges'
const enabled = '?fixtureWeeklyFocus=1'
const brandId = '00000000-0000-4000-8000-000000000001'
const otherBrandId = '00000000-0000-4000-8000-000000000000'
const workId = '44444444-4444-4444-8444-444444444444'
const current = {
  id: '88888888-8888-4888-8888-888888888888',
  brandName: '永安國際設計與建築顧問有限公司',
  actionKind: 'review_work',
  periodKey: '2026-W52',
} as const
const past: ReminderHistoryItem[] = [
  { id: '88888888-8888-4888-8888-888888888887', touchpoint: 'weekly_next_move', state: 'delivered', brandName: 'Northside Bakery', title: null, actionKind: 'review_results', periodKey: '2026-W51', deliveredAt: '2026-12-14T09:00:00.000Z', actionable: false },
  { id: '88888888-8888-4888-8888-888888888886', touchpoint: 'weekly_next_move', state: 'actioned', brandName: 'South Street Market', title: null, actionKind: 'review_work', periodKey: '2026-W50', deliveredAt: '2026-12-07T09:00:00.000Z', actionable: false },
  { id: '88888888-8888-4888-8888-888888888885', touchpoint: 'weekly_next_move', state: 'cancelled', brandName: 'Cliffside Cycles', title: null, actionKind: 'review_run', periodKey: '2026-W49', deliveredAt: '2026-11-30T09:00:00.000Z', actionable: false },
]
const sharedAlert = {
  id: '99999999-9999-4999-8999-999999999999', type: 'sov_recovery',
  title: 'Shared account alert', message: 'Visibility recovered.', created_at: '2026-12-22T09:00:00.000Z',
}

test.use({ serviceWorkers: 'block' })

async function weeklyJourney(page: Page, locale: WeeklyIntent['locale']) {
  test.skip(!directory || !cssPath, 'Set AISO_SHELL_HTML_DIR and AISO_SHELL_CSS_PATH with generated component fixtures')
  const js = readFileSync(join(directory!, 'journey.js'), 'utf8').replace(/<\/script/gi, '<\\/script')
  const css = readFileSync(cssPath!, 'utf8')
  const home = `/${locale}/dashboard/${brandId}`
  const focus: WeeklyFocus = { ...current, brandId, href: `${home}/actions/${workId}?view=review` }
  const state = {
    visits: 0, historyReads: 0, personalWrites: [] as WeeklyIntent['intent'][], sharedWrites: 0,
    reminder: 'delivered' as WeeklyHistoryItem['state'] | null,
    openStatus: 200, historyUnavailable: false,
  }
  await page.clock.setFixedTime(new Date('2026-12-24T12:00:00.000Z'))
  await page.context().route('**/*', route => {
    const request = route.request()
    const url = new URL(request.url())
    if (url.origin !== origin) return route.abort('blockedbyclient')
    if (url.pathname === endpoint) {
      expect(url.search).toBe('')
      if (request.method() === 'POST') {
        expect(request.postDataJSON()).toEqual({ intent: 'visit', locale })
        state.visits++
        return route.fulfill({ json: { focus: state.reminder === 'delivered' ? focus : null } })
      }
      expect(request.method()).toBe('PUT')
      const body = request.postDataJSON()
      expect(body).toEqual({ id: current.id, intent: expect.stringMatching(/^(open|dismiss)$/), locale })
      state.personalWrites.push(body.intent)
      if (body.intent === 'open' && state.openStatus !== 200) {
        if (state.openStatus === 409) state.reminder = 'cancelled'
        return route.fulfill({ status: state.openStatus, json: { error: 'Unavailable' } })
      }
      state.reminder = body.intent === 'open' ? 'actioned' : 'dismissed'
      return route.fulfill({ json: { href: body.intent === 'open' ? focus.href : null } })
    }
    if (url.pathname === historyEndpoint && request.method() === 'GET') {
      expect(url.search).toBe('')
      state.historyReads++
      if (state.historyUnavailable) return route.fulfill({ status: 503, json: { error: 'Unavailable' } })
      const history = state.reminder ? [{
        ...current, touchpoint: 'weekly_next_move', title: null,
        deliveredAt: '2026-12-21T09:00:00.000Z',
        state: state.reminder, actionable: state.reminder === 'delivered',
      }, ...past] : []
      return route.fulfill({ json: { history } })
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
      expect(request.method(), `Unexpected write to ${url.pathname}`).toBe('GET')
      return route.fulfill({ status: 404, json: { error: 'FIXTURE' } })
    }
    return route.fulfill({
      contentType: 'text/html',
      body: `<!doctype html><html lang="${locale}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Weekly focus</title><style>${css}</style></head><body><div id="root"></div><script>${js}</script></body></html>`,
    })
  })
  return { state, focus }
}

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

async function activateByKeyboard(page: Page, control: Locator) {
  await control.press('Shift+Tab')
  await page.keyboard.press('Tab')
  await expect(control).toBeFocused()
  expect(await control.evaluate(element => element.matches(':focus-visible'))).toBe(true)
  await expect(control).not.toHaveCSS('outline-style', 'none')
  await page.keyboard.press('Enter')
}

for (const [locale, copy] of [['en', en], ['zh-HK', zh]] as const) {
  const portfolio = `${origin}/${locale}/dashboard`
  const home = `${portfolio}/${brandId}`
  const otherHome = `${portfolio}/${otherBrandId}`
  const reviewLabel = copy.operatingLoop.taskAction.changes_requested
  const bellLabel = copy.notificationBell.title

  test(`weekly focus stays off on Home, portfolio and the bell by default · ${locale}`, async ({ page }) => {
    const { state } = await weeklyJourney(page, locale)
    await page.goto(home)
    await expect(page.getByTestId('next-move-card').getByRole('link', { name: copy.workspaceHome.nextAction.fixCta })).toBeVisible()
    await expect(page.getByTestId('weekly-focus')).toHaveCount(0)
    await page.goto(`${portfolio}?fixtureWeeklyFocus=0`)
    await expect(page.getByRole('heading', { level: 1, name: copy.portfolio.title })).toBeVisible()
    await page.getByRole('button', { name: bellLabel, exact: true }).click()
    await expect(page.getByText(sharedAlert.title)).toBeVisible()
    await expect(page.getByTestId('weekly-history')).toHaveCount(0)
    await expect(page.getByTestId('weekly-focus')).toHaveCount(0)
    expect(state.visits).toBe(0)
    expect(state.historyReads).toBe(0)
    expect(state.personalWrites).toEqual([])
  })

  test(`a hidden Home waits for visibility and an empty visit preserves the ordinary action · ${locale}`, async ({ page }) => {
    const { state, focus } = await weeklyJourney(page, locale)
    state.reminder = null
    await page.addInitScript(() => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' })
      Object.defineProperty(document, 'hidden', { configurable: true, value: true })
    })
    await page.goto(home + enabled)
    const ordinary = page.getByTestId('next-move-card').getByRole('link', { name: reviewLabel })
    await expect(ordinary).toHaveAttribute('href', focus.href)
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
    expect(state.visits).toBe(0)
    const visit = page.waitForResponse(origin + endpoint)
    await page.evaluate(() => {
      Reflect.deleteProperty(document, 'visibilityState')
      Reflect.deleteProperty(document, 'hidden')
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await visit
    expect(state.visits).toBe(1)
    await expect(page.getByTestId('weekly-focus')).toHaveCount(0)
    await expect(ordinary).toHaveAttribute('href', focus.href)
  })

  test(`weekly focus reuses the matching hero action and opens Work by keyboard · ${locale}`, async ({ page, isMobile }) => {
    const { state, focus } = await weeklyJourney(page, locale)
    await page.setViewportSize({ width: isMobile ? 320 : 1440, height: 850 })
    await page.goto(home + enabled)
    const hero = page.getByTestId('next-move-card')
    const open = hero.getByTestId('weekly-open')
    const dismiss = page.getByTestId('weekly-dismiss')
    const manage = page.getByRole('link', { name: copy.weeklyFocus.manage, exact: true })
    await expect(page.getByTestId('weekly-focus')).toContainText(copy.weeklyFocus.title)
    await expect(hero).toHaveCount(1)
    await expect(page.getByTestId('weekly-open')).toHaveCount(1)
    await expect(open).toHaveAccessibleName(reviewLabel)
    await expect(open.or(hero.locator(`a[href="${focus.href}"]`))).toHaveCount(1)
    await expect(dismiss).toHaveAccessibleName(copy.weeklyFocus.dismiss)
    await expect(manage).toHaveAttribute('href', `/${locale}/dashboard/settings#reminders`)
    await expectTargets(page, open, dismiss, manage)
    expect(state.visits).toBe(1)
    expect(state.historyReads).toBe(0)
    await activateByKeyboard(page, open)
    await expect(page).toHaveURL(origin + focus.href)
    await expect(page.getByTestId('review-decision-panel')).toBeVisible()
    expect(state.personalWrites).toEqual(['open'])
  })

  test(`dismissing the portfolio focus keeps it settled on a Home replay · ${locale}`, async ({ page, isMobile }) => {
    const { state, focus } = await weeklyJourney(page, locale)
    if (isMobile) await page.setViewportSize({ width: 320, height: 740 })
    await page.goto(portfolio + enabled)
    const weekly = page.getByTestId('weekly-focus')
    const dismiss = page.getByTestId('weekly-dismiss')
    await expect(weekly).toContainText(current.brandName)
    await expect(page.getByTestId('weekly-open')).toHaveAccessibleName(copy.weeklyFocus.action.review_work)
    await expectTargets(page, page.getByTestId('weekly-open'), dismiss)
    await activateByKeyboard(page, dismiss)
    await expect(weekly).toHaveCount(0)
    await expect(page).toHaveURL(portfolio + enabled)
    const replay = page.waitForResponse(origin + endpoint)
    await page.goto(home + enabled)
    await replay
    await expect(page.getByTestId('next-move-card').getByRole('link', { name: reviewLabel })).toHaveAttribute('href', focus.href)
    await expect(weekly).toHaveCount(0)
    await page.getByRole('button', { name: bellLabel, exact: true }).click()
    const history = page.getByTestId('weekly-history')
    await expect(history).toContainText(current.brandName)
    await expect(history).toContainText(copy.weeklyFocus.state.dismissed)
    await expect(history.getByTestId('weekly-open')).toHaveCount(0)
    expect(state.visits).toBe(2)
    expect(state.personalWrites).toEqual(['dismiss'])
  })

  test(`stale focus cannot navigate or replace another brand’s hero · ${locale}`, async ({ page }) => {
    const { state } = await weeklyJourney(page, locale)
    state.openStatus = 409
    await page.goto(otherHome + enabled)
    const hero = page.getByTestId('next-move-card')
    const primary = hero.getByRole('link', { name: copy.workspaceHome.nextAction.fixCta })
    await expect(page.getByTestId('weekly-focus')).toContainText(current.brandName)
    await expect(hero.getByTestId('weekly-open')).toHaveCount(0)
    await expect(primary).toBeVisible()
    const original = await primary.getAttribute('href')
    await page.getByTestId('weekly-open').click()
    await expect(page.getByText(copy.weeklyFocus.stale, { exact: true })).toBeVisible()
    await expect(page.getByTestId('weekly-open')).toHaveCount(0)
    await expect(page).toHaveURL(otherHome + enabled)
    await expect(primary).toHaveAttribute('href', original!)
    expect(state.personalWrites).toEqual(['open'])
  })

  test(`a changed destination cannot redirect the matching hero to different Work · ${locale}`, async ({ page }) => {
    const { state, focus } = await weeklyJourney(page, locale)
    await page.goto(home + enabled)
    const hero = page.getByTestId('next-move-card')
    const open = hero.getByTestId('weekly-open')
    await expect(open).toBeVisible()
    const original = focus.href
    focus.href = `/${locale}/dashboard/${brandId}/actions/55555555-5555-4555-8555-555555555555?view=review`
    await open.click()
    await expect(page.getByText(copy.weeklyFocus.stale, { exact: true })).toBeVisible()
    await expect(page).toHaveURL(home + enabled)
    await expect(hero.getByRole('link', { name: reviewLabel })).toHaveAttribute('href', original)
    expect(state.personalWrites).toEqual(['open'])
  })

  test(`an unavailable open leaves the weekly action retryable · ${locale}`, async ({ page }) => {
    const { state, focus } = await weeklyJourney(page, locale)
    state.openStatus = 503
    await page.goto(home + enabled)
    const open = page.getByTestId('weekly-open')
    await open.click()
    await expect(page.getByRole('alert')).toHaveText(copy.weeklyFocus.openFailed)
    await expect(page).toHaveURL(home + enabled)
    await expect(open).toBeEnabled()
    state.openStatus = 200
    await open.click()
    await expect(page).toHaveURL(origin + focus.href)
    expect(state.personalWrites).toEqual(['open', 'open'])
  })

  test(`Mark all read leaves only the current personal history item actionable · ${locale}`, async ({ page, isMobile }) => {
    const { state, focus } = await weeklyJourney(page, locale)
    if (isMobile) await page.setViewportSize({ width: 320, height: 740 })
    await page.goto(`${home}/entities${enabled}`)
    const bell = page.getByRole('button', { name: bellLabel, exact: true })
    const history = page.getByTestId('weekly-history')
    const mark = page.getByRole('button', { name: copy.notificationBell.mark, exact: true })
    await expect(bell).toBeVisible()
    expect(state.historyReads).toBe(0)
    await bell.press('Enter')
    await expect(history).toContainText(current.brandName)
    await expect(history).toContainText(copy.weeklyFocus.history)
    for (const item of past) {
      const row = history.getByRole('listitem').filter({ hasText: item.brandName })
      await expect(row).toContainText(copy.weeklyFocus.state[item.state])
      await expect(row.locator('button, a')).toHaveCount(0)
    }
    await expect(bell).toHaveAttribute('aria-expanded', 'true')
    await expect(page.getByText(sharedAlert.title)).toBeVisible()
    const open = history.getByTestId('weekly-open')
    await expectTargets(page, open, history.getByTestId('weekly-dismiss'), mark)
    await mark.click()
    await expect(bell).toHaveAttribute('aria-expanded', 'false')
    expect(state.sharedWrites).toBe(1)
    await bell.press('Enter')
    await expect(page.getByText(sharedAlert.title)).toBeVisible()
    await expect(mark).toHaveCount(0)
    await expect(open).toHaveCount(1)
    expect(state.historyReads).toBe(2)
    expect(state.visits).toBe(0)
    expect(state.personalWrites).toEqual([])
    await open.click()
    await expect(page).toHaveURL(origin + focus.href)
    expect(state.personalWrites).toEqual(['open'])
  })

  test(`dismissing from personal history clears Home without marking shared alerts read · ${locale}`, async ({ page }) => {
    const { state, focus } = await weeklyJourney(page, locale)
    await page.goto(home + enabled)
    const hero = page.getByTestId('next-move-card')
    await expect(hero.getByTestId('weekly-open')).toBeVisible()
    await page.getByRole('button', { name: bellLabel, exact: true }).press('Enter')
    const history = page.getByTestId('weekly-history')
    const mark = page.getByRole('button', { name: copy.notificationBell.mark, exact: true })
    await expect(mark).toBeEnabled()
    await activateByKeyboard(page, history.getByTestId('weekly-dismiss'))
    await expect(history).toContainText(copy.weeklyFocus.state.dismissed)
    await expect(history.locator('button, a')).toHaveCount(0)
    await expect(page.getByTestId('weekly-focus')).toHaveCount(0)
    await expect(hero.getByRole('link', { name: reviewLabel })).toHaveAttribute('href', focus.href)
    await expect(mark).toBeEnabled()
    expect(state.personalWrites).toEqual(['dismiss'])
    expect(state.sharedWrites).toBe(0)
  })

  test(`a failed personal lookup leaves shared alerts usable and retries on reopen · ${locale}`, async ({ page }) => {
    const { state } = await weeklyJourney(page, locale)
    state.historyUnavailable = true
    await page.goto(`${home}/entities${enabled}`)
    const bell = page.getByRole('button', { name: bellLabel, exact: true })
    await bell.press('Enter')
    await expect(page.getByText(copy.weeklyFocus.loadFailed, { exact: true })).toBeVisible()
    await expect(page.getByText(sharedAlert.title)).toBeVisible()
    await expect(page.getByRole('button', { name: copy.notificationBell.mark, exact: true })).toBeEnabled()
    await page.keyboard.press('Escape')
    await expect(bell).toHaveAttribute('aria-expanded', 'false')
    await expect(bell).toBeFocused()
    state.historyUnavailable = false
    await bell.press('Enter')
    await expect(page.getByTestId('weekly-history')).toContainText(current.brandName)
    expect(state.historyReads).toBe(2)
    expect(state.visits).toBe(0)
    expect(state.personalWrites).toEqual([])
  })
}
