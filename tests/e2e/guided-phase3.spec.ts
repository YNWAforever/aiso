import { test, expect, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import en from '../../messages/en.json'
import zh from '../../messages/zh-HK.json'

const directory = process.env.AISO_SHELL_HTML_DIR
const cssPath = process.env.AISO_SHELL_CSS_PATH ?? process.env.C8A_CSS_PATH
const fixtureReady = Boolean(directory && cssPath)
const origin = 'https://guided-phase3.fixture'
const brand = '00000000-0000-4000-8000-000000000001'
const brandName = '永安國際設計與建築顧問有限公司'

async function phase3Journey(page: Page, path: string, theme: 'light' | 'dark' = 'light') {
  test.skip(!fixtureReady, 'Set AISO_SHELL_HTML_DIR and AISO_SHELL_CSS_PATH with generated component fixtures')
  const lang = path.startsWith('/zh-HK/') ? 'zh-HK' : 'en'
  const js = readFileSync(join(directory!, 'journey.js'), 'utf8').replace(/<\/script/gi, '<\\/script')
  const css = readFileSync(cssPath!, 'utf8')
  await page.unroute('**/*')
  await page.route('**/*', route => {
    const url = new URL(route.request().url())
    if (url.origin !== origin) return route.abort('blockedbyclient')
    return route.fulfill({
      contentType: 'text/html',
      body: `<!doctype html><html lang="${lang}" class="${theme}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Guided phase 3 acceptance</title><style>${css}</style></head><body><div id="root"></div><script>${js}</script></body></html>`,
    })
  })
  await page.goto(`${origin}${path}`)
}

async function expectNoHorizontalOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
}

for (const [lang, copy] of [['en', en], ['zh-HK', zh]] as const) {
  for (const width of [1440, 390]) {
    test(`guided Reports library and four-step monthly wizard · ${lang} · ${width}px`, async ({ page }) => {
      const loop = copy.operatingLoop
      const reports = loop.reports
      await page.setViewportSize({ width, height: 960 })
      await phase3Journey(page, `/${lang}/dashboard/reports?brand=${brand}&guided=1`, width === 390 ? 'dark' : 'light')
      await expect(page.getByRole('heading', { level: 1, name: reports.title })).toBeVisible()
      await expect(page.getByTestId('reports-library')).toBeVisible()
      await expect(page.getByRole('link', { name: reports.create, exact: true })).toHaveAttribute('href', `/${lang}/dashboard/reports/new?brand=${brand}`)
      await expect(page.locator('select[name="brand"]')).toBeVisible()
      await expect(page.locator('select[name="type"]')).toBeVisible()
      await expectNoHorizontalOverflow(page)
      expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])

      await page.getByRole('link', { name: reports.create, exact: true }).click()
      await expect(page).toHaveURL(new RegExp(`/${lang}/dashboard/reports/new`))
      await expect(page.getByRole('heading', { level: 1, name: reports.wizard.title })).toBeVisible()
      await expect(page.getByRole('heading', { level: 2, name: reports.wizard.headings.type })).toBeVisible()

      await page.locator('input[type="radio"][value="monthly"]').check()
      await page.getByRole('button', { name: reports.wizard.continue, exact: true }).click()
      await expect(page.getByRole('heading', { level: 2, name: reports.wizard.headings.brand })).toBeVisible()
      await expect(page.locator('select[name="brand"]')).toHaveValue(brand)
      await page.getByRole('button', { name: reports.wizard.continue, exact: true }).click()
      await expect(page.getByRole('heading', { level: 2, name: reports.wizard.headings.sections })).toBeVisible()
      await page.locator('input[name="title"]').fill(lang === 'en' ? 'December review' : '十二月回顧')
      await page.getByRole('button', { name: reports.wizard.continue, exact: true }).click()
      await expect(page.getByRole('heading', { level: 2, name: reports.wizard.headings.preview })).toBeVisible()
      await expect(page.getByTestId('report-document')).toHaveAttribute('data-report-document', 'preview')
      await expectNoHorizontalOverflow(page)
      expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])

      await page.getByRole('button', { name: reports.wizard.create, exact: true }).click()
      await expect(page).toHaveURL(new RegExp(`/${lang}/dashboard/reports/monthly/${brand}\\?m=\\d{4}-\\d{2}&view=report`))
      const document = page.getByTestId('report-document')
      await expect(document).toHaveAttribute('data-report-document', 'preview')
      await expect(document).toContainText(brandName)
      await expect(document).toContainText(copy.reportPage.download_pdf)
      await expect(document.getByRole('link', { name: reports.backToReports, exact: true }))
        .toHaveAttribute('href', new RegExp(`/dashboard/reports/monthly/${brand}\\?m=`))
      await expectNoHorizontalOverflow(page)
      expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
    })
  }

  test(`guided combined report document and public sample · ${lang}`, async ({ page }) => {
    const loop = copy.operatingLoop
    await page.setViewportSize({ width: 1280, height: 900 })
    await phase3Journey(page, `/${lang}/dashboard/reports/combined/${brand}?guided=1`)
    const document = page.getByTestId('report-document')
    await expect(document).toHaveAttribute('data-report-document', 'print')
    await expect(document).toContainText(brandName)
    await expect(document).toContainText(loop.reports.sections.summary)
    await expect(document.getByRole('button', { name: copy.reportPage.download_pdf, exact: true })).toBeVisible()
    await expect(document.getByRole('link', { name: loop.reports.backToReports, exact: true }))
      .toHaveAttribute('href', `/${lang}/dashboard/reports?brand=${brand}`)
    await expectNoHorizontalOverflow(page)
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])

    await phase3Journey(page, `/${lang}/sample-report?guided=1`)
    const sample = page.getByTestId('report-document')
    await expect(sample).toHaveAttribute('data-report-document', 'public')
    await expect(sample).toContainText(loop.reports.sampleWatermark)
    await expect(page.getByRole('link', { name: copy.sampleReport.scan, exact: true })).toHaveAttribute('href', `/${lang}/scan`)
    await expect(page.getByRole('link', { name: loop.reports.create, exact: true })).toHaveCount(0)
    await expectNoHorizontalOverflow(page)
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
  })

  test(`guided Assistant dock opens contextually and hands off to full screen · ${lang}`, async ({ page }) => {
    const loop = copy.operatingLoop
    await page.setViewportSize({ width: 390, height: 820 })
    await phase3Journey(page, `/${lang}/dashboard/${brand}?guided=1`, 'dark')
    const trigger = page.getByRole('button', { name: loop.assistantDock.open.replace('{brand}', brandName), exact: true })
    await expect(trigger).toBeVisible()
    await trigger.click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    await expect(dialog).toContainText(brandName)
    await expect(dialog).toContainText(loop.assistantDock.surfaces.home)
    await expect(dialog).toContainText(loop.assistantDock.sideEffectNote)
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect(trigger).toBeFocused()

    await trigger.click()
    await page.getByRole('dialog').getByRole('link', { name: loop.assistantDock.start, exact: true }).click()
    await expect(page).toHaveURL(new RegExp(`/${lang}/dashboard/${brand}/assistant$`))
    await expect(page.getByTestId('assistant-view')).toBeVisible()
    await expect(page.getByRole('heading', { level: 1, name: loop.assistantDock.title, exact: true })).toBeVisible()
    const panelNav = page.getByRole('navigation', { name: loop.assistantDock.panelNavLabel, exact: true })
    await panelNav.getByRole('link', { name: loop.assistantDock.panels.history, exact: true }).click()
    await expect(page).toHaveURL(new RegExp('panel=history'))
    await expect(panelNav.getByRole('link', { name: loop.assistantDock.panels.history, exact: true })).toHaveAttribute('aria-current', 'page')
    await panelNav.getByRole('link', { name: loop.assistantDock.panels.connections, exact: true }).click()
    await expect(page).toHaveURL(new RegExp(`/${lang}/dashboard/${brand}/assistant/connections$`))
    await expect(page.getByRole('heading', { level: 1, name: loop.assistantDock.connections, exact: true })).toBeVisible()
    await expect(page.getByRole('link', { name: loop.assistantDock.backToAssistant, exact: true })).toBeVisible()
    await expectNoHorizontalOverflow(page)
  })
}
