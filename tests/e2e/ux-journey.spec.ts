import { test, expect, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import en from '../../messages/en.json'
import zh from '../../messages/zh-HK.json'

const directory = process.env.AISO_SHELL_HTML_DIR
const cssPath = process.env.AISO_SHELL_CSS_PATH ?? process.env.C8A_CSS_PATH
const fixtureReady = Boolean(directory && cssPath)
const origin = 'https://ux-journey.fixture'
const brand = '00000000-0000-4000-8000-000000000001'
const longName = '永安國際設計與建築顧問有限公司'
const seedName = 'Harbour Books • 海港書店'

async function journey(page: Page, path: string, theme: 'light' | 'dark' = 'light') {
  test.skip(!fixtureReady, 'Set AISO_SHELL_HTML_DIR and AISO_SHELL_CSS_PATH with generated component fixtures')
  const lang = path.startsWith('/zh-HK/') ? 'zh-HK' : 'en'
  const js = readFileSync(join(directory!, 'journey.js'), 'utf8')
  const css = readFileSync(cssPath!, 'utf8')
  const safeJs = js.replace(/<\/script/gi, '<\\/script')
  await page.unroute('**/*')
  await page.route('**/*', route => {
    if (new URL(route.request().url()).origin !== origin) return route.abort('blockedbyclient')
    return route.fulfill({
      contentType: 'text/html',
      body: `<!doctype html><html lang="${lang}" class="${theme}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Journey component acceptance</title><style>${css}</style></head><body><div id="root"></div><script>${safeJs}</script></body></html>`,
    })
  })
  await page.goto(`${origin}${path}`)
}

async function expectNoHorizontalOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
}

async function expectTouchTargets(page: Page) {
  const undersized = await page.locator('header button, header a, [role="dialog"] button, [role="dialog"] a, [role="dialog"] summary').evaluateAll(elements =>
    elements.flatMap(element => {
      const rect = element.getBoundingClientRect()
      if (rect.width === 0 || rect.height === 0 || getComputedStyle(element).visibility === 'hidden') return []
      return rect.height < 43.5 || rect.width < 43.5 ? [`${element.getAttribute('aria-label') ?? element.textContent?.trim()}: ${Math.round(rect.width)}×${Math.round(rect.height)}`] : []
    }),
  )
  expect(undersized).toEqual([])
}

for (const [lang, copy] of [['en', en], ['zh-HK', zh]] as const) {
  for (const width of [390, 1440]) {
    test(`portfolio search, filters and accessibility · ${lang} · ${width}px`, async ({ page }) => {
      const labels = copy.portfolio
      for (const theme of ['light', 'dark'] as const) {
        await page.setViewportSize({ width, height: 960 })
        await journey(page, `/${lang}/dashboard#portfolio-brands`, theme)
        await expect(page.getByRole('heading', { level: 1, name: labels.title })).toBeVisible()
        await expect(page.locator('main ul li h3')).toHaveCount(14)
        await expectNoHorizontalOverflow(page)
        expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])

        for (const name of [seedName, longName]) {
          const heading = page.getByRole('heading', { name, exact: true })
          await expect(heading).toBeVisible()
          expect(await heading.evaluate(element => element.scrollWidth <= element.clientWidth + 1), name).toBe(true)
        }
        const layout = await page.locator('main ul li h3').first().evaluate(element => getComputedStyle(element.parentElement!.parentElement!).display)
        if (width === 1440) expect(layout).toBe('grid')
        else expect(layout).toBe('flex')

        const search = page.getByRole('searchbox', { name: labels.searchLabel })
        await search.fill('海港')
        await expect(page.locator('main ul li h3')).toHaveCount(1)
        await expect(page.locator('main ul li h3')).toHaveText(seedName)
        await expect(page.getByRole('status').filter({ hasText: labels.showing.replace('{shown}', '1').replace('{total}', '14') })).toBeVisible()
        await page.getByRole('button', { name: labels.clearSearch }).click()
        await expect(search).toBeFocused()
        await expect(search).toHaveValue('')
        await expect(page.locator('main ul li h3')).toHaveCount(14)

        await search.fill('NOT-A-BRAND')
        await expect(page.getByText(labels.noMatches.replace('{query}', 'NOT-A-BRAND'))).toBeVisible()
        await page.getByRole('button', { name: labels.resetFilters }).click()
        await expect(page.locator('main ul li h3')).toHaveCount(14)

        const filter = page.getByLabel(labels.filterLabel)
        await filter.selectOption('progress')
        await expect(page.locator('main ul li h3')).toHaveText(['Northside Bakery', 'Juniper Travel'])
        await expect(page.getByText(labels.status.pending, { exact: true })).toBeVisible()
        await expect(page.getByText(labels.status.running, { exact: true })).toBeVisible()
        await filter.selectOption('review')
        await expect(page.locator('main ul li h3')).toHaveCount(3)
        await expect(page.getByText(labels.status.classifying, { exact: true })).toHaveCount(0)
        await search.fill('north')
        await expect(page.getByText(labels.noResults)).toBeVisible()
        await page.getByRole('button', { name: labels.resetFilters }).click()
        await expect(page.locator('main ul li h3')).toHaveCount(14)
        await expect(search).toHaveValue('')
        await filter.selectOption('results')
        await expect(page.locator('main ul li h3')).toHaveCount(7)
        await expect(page.locator('main ul li h3').filter({ hasText: longName })).toHaveCount(1)
        await expect(page.getByText(labels.visibilityPartial, { exact: true })).toBeVisible()
        await filter.selectOption('all')
        await expect(page.locator('main ul li h3')).toHaveCount(14)
        await expectNoHorizontalOverflow(page)
      }
    })
  }

  test(`mobile drawer, brand switcher and compact scan links · ${lang}`, async ({ page }) => {
    const labels = copy.dashboard
    await page.setViewportSize({ width: 320, height: 740 })
    await journey(page, `/${lang}/dashboard`)
    const toggle = page.getByRole('button', { name: labels.toggle_navigation })
    await expect(toggle).toBeVisible()
    expect(await page.locator('header').filter({ has: page.locator('#dashboard-mobile-nav-toggle') }).evaluate(element => element.getBoundingClientRect().height)).toBeLessThan(76)
    await expectTouchTargets(page)
    await toggle.focus()
    await page.keyboard.press('Enter')
    const drawer = page.getByRole('dialog')
    await expect(drawer).toBeVisible()
    await expect(page.getByRole('button', { name: labels.shell.close_navigation })).toBeFocused()
    await expectTouchTargets(page)
    for (let index = 0; index < 12; index++) {
      await page.keyboard.press('Tab')
      expect(await drawer.evaluate(element => element.contains(document.activeElement))).toBe(true)
    }
    await page.keyboard.press('Escape')
    await expect(drawer).toHaveCount(0)
    await expect(toggle).toBeFocused()
    await toggle.click()
    await expect(drawer).toBeVisible()
    await page.mouse.click(312, 700)
    await expect(drawer).toHaveCount(0)
    await expect(toggle).toBeFocused()
    await toggle.click()
    await expect(drawer).toBeVisible()
    await drawer.getByRole('link', { name: labels.nav_reports, exact: true }).click()
    await expect(drawer).toHaveCount(0)
  })

  test(`today-style brand header and scan history stay usable at 320px · ${lang}`, async ({ page }) => {
    const labels = copy.dashboard
    await page.setViewportSize({ width: 320, height: 740 })
    await journey(page, `/${lang}/dashboard/${brand}?step=scan`, 'dark')
    await expect(page.getByRole('button', { name: labels.shell.brand_menu.replace('{name}', longName) })).toBeVisible()
    await expectNoHorizontalOverflow(page)
    await expectTouchTargets(page)
    await expect(page.getByText(labels.run_new_scan_body, { exact: true })).toBeVisible()
    const field = page.getByLabel(labels.scan_url)
    await expect(field).toHaveAttribute('type', 'text')
    expect(await field.evaluate(element => element.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44)
    const previous = page.locator(`main a[href="/${lang}/dashboard/${brand}?step=results&scanId=scan-a"]`)
    await expect(previous).toBeVisible()
    await expect(previous).toContainText('62')
    expect(await page.getByRole('button', { name: labels.run_scan, exact: true }).count()).toBe(1)
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])

    await journey(page, `/${lang}/dashboard/${brand}/reports?scanId=scan-a`, 'light')
    const reportsTabs = page.getByRole('navigation', { name: copy.smeTabs.reports, exact: true })
    await expect(reportsTabs.getByRole('link', { name: copy.smeTabs.shareableReports, exact: true })).toHaveAttribute('aria-current', 'page')
    const monthly = reportsTabs.getByRole('link', { name: copy.smeTabs.monthlyReport, exact: true })
    await expect(monthly).toHaveAttribute('href', `/${lang}/dashboard/${brand}/reports?kind=monthly&scanId=scan-a`)
    await monthly.click()
    await expect(page).toHaveURL(`${origin}/${lang}/dashboard/${brand}/reports?kind=monthly&scanId=scan-a`)
    const switched = page.getByRole('navigation', { name: copy.smeTabs.reports, exact: true })
    await expect(switched.getByRole('link', { name: copy.smeTabs.monthlyReport, exact: true })).toHaveAttribute('aria-current', 'page')
    await expect(switched.getByRole('link', { name: copy.smeTabs.shareableReports, exact: true })).toHaveAttribute('href', `/${lang}/dashboard/${brand}/reports?scanId=scan-a`)
    await expectNoHorizontalOverflow(page)
  })
}

test('desktop sidebar stays visible and names long brands without clipping', async ({ page }) => {
  const labels = en.dashboard
  await page.setViewportSize({ width: 1440, height: 960 })
  await journey(page, `/en/dashboard/${brand}?step=scan`, 'dark')
  const navigation = page.getByRole('navigation', { name: labels.workspace_navigation, exact: true })
  await expect(navigation).toBeVisible()
  const brandSwitcher = page.getByRole('button', { name: labels.shell.brand_menu.replace('{name}', longName) })
  await brandSwitcher.click()
  await expect(page.getByRole('link', { name: new RegExp(seedName) })).toBeVisible()
  await expect(page.getByRole('link', { name: labels.shell.all_brands, exact: true })).toHaveAttribute('href', '/en/dashboard?view=brands#portfolio-brands')
  await expectTouchTargets(page)
})

for (const [lang, copy] of [['en', en], ['zh-HK', zh]] as const) {
  for (const width of [320, 1440]) {
    test(`guided shell Account and Brand profile navigation · ${lang} · ${width}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 })
      await journey(page, `/${lang}/dashboard/${brand}/entities?guided=1`, width === 320 ? 'dark' : 'light')
      const labels = copy.dashboard
      const expected = ['home', 'monitor', 'actions', 'reports', 'account'].map(key => labels.operating[key as 'home' | 'monitor' | 'actions' | 'reports' | 'account'])
      const navigation = page.getByRole('navigation', { name: labels.workspace_navigation, exact: true })
      if (width === 320) await page.getByRole('button', { name: labels.toggle_navigation }).click()
      await expect(navigation.getByRole('link')).toHaveText(expected)
      if (width === 320) await page.keyboard.press('Escape')
      await expect(page.getByRole('heading', { level: 1, name: labels.nav_brand_profile })).toBeVisible()
      await expect(page.getByRole('button', { name: copy.operatingLoop.assistantDock.open.replace('{brand}', longName), exact: true })).toBeVisible()
      await expect(page.getByRole('navigation', { name: labels.operating.account, exact: true }).getByRole('link', { name: labels.nav_brand_profile })).toHaveAttribute('aria-current', 'page')
      await expectNoHorizontalOverflow(page)
      expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
      const account = page.getByRole('navigation', { name: labels.operating.account, exact: true }).getByRole('link', { name: labels.operating.accountOverview, exact: true })
      await account.click()
      await expect(page).toHaveURL(`${origin}/${lang}/dashboard/settings?view=overview&brand=${brand}`)
      await expect(page.getByRole('heading', { level: 1, name: labels.operating.account, exact: true })).toBeVisible()
      await expect(page.getByRole('button', { name: labels.shell.brand_menu.replace('{name}', longName) })).toBeVisible()
      await expectNoHorizontalOverflow(page)
      expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
      await page.getByRole('navigation', { name: labels.operating.account, exact: true }).getByRole('link', { name: labels.operating.team, exact: true }).click()
      await expect(page.getByRole('heading', { level: 1, name: labels.operating.team, exact: true })).toBeVisible()
      await page.getByRole('navigation', { name: labels.operating.account, exact: true }).getByRole('link', { name: labels.operating.integrations, exact: true }).click()
      await expect(page.getByRole('heading', { level: 1, name: labels.operating.integrations, exact: true })).toBeVisible()
      await expectNoHorizontalOverflow(page)
    })
  }

  test(`guided shell brand selection preserves the chosen destination · ${lang}`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await journey(page, `/${lang}/dashboard?guided=1`)
    const labels = copy.dashboard
    const navigation = page.getByRole('navigation', { name: labels.workspace_navigation, exact: true })
    await navigation.getByRole('link', { name: labels.operating.monitor, exact: true }).click()
    await expect(page).toHaveURL(`${origin}/${lang}/dashboard?view=brands&destination=monitor#portfolio-brands`)
    await expect(navigation.getByRole('link', { name: labels.operating.monitor, exact: true })).toHaveAttribute('aria-current', 'page')
    const selected = page.getByRole('link', { name: new RegExp(longName) })
    await expect(selected).toHaveAttribute('href', `/${lang}/dashboard/${brand}/monitor`)
    await selected.click()
    await expect(page).toHaveURL(`${origin}/${lang}/dashboard/${brand}/monitor`)
  })
}
