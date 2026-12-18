import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type Locator, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import en from '../../messages/en.json'
import zh from '../../messages/zh-HK.json'

const WEEK = '2026-10-12'
const LOCALES = ['en', 'zh-HK'] as const
const WIDTHS = [320, 390, 768, 1440] as const
const THEMES = ['light', 'dark'] as const

async function tabToFocus(page: Page, target: Locator) {
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
  })
  let reached = false
  for (let step = 0; step < 100 && !reached; step += 1) {
    await page.keyboard.press('Tab')
    reached = await target.evaluate(element => document.activeElement === element)
  }
  expect(reached).toBe(true)
  await expect(target).toBeFocused()
  const outline = await target.evaluate(element => {
    const style = window.getComputedStyle(element)
    return { style: style.outlineStyle, width: Number.parseFloat(style.outlineWidth) }
  })
  expect(outline.style).not.toBe('none')
  expect(outline.width).toBeGreaterThan(0)
}

async function expectTargetSize(target: Locator) {
  const box = await target.boundingBox()
  expect(box).not.toBeNull()
  expect(box?.height ?? 0).toBeGreaterThanOrEqual(44)
  expect(box?.width ?? 0).toBeGreaterThanOrEqual(44)
}

for (const lang of LOCALES) for (const width of WIDTHS) for (const theme of THEMES) {
  test(`competitor trust ${lang} ${width} ${theme}`, async ({ page }) => {
    const directory = process.env.AISO_SHELL_HTML_DIR
    const cssPath = process.env.AISO_SHELL_CSS_PATH
    if (!directory || !cssPath) {
      test.skip(true, 'Set AISO_SHELL_HTML_DIR and AISO_SHELL_CSS_PATH using sanitized component artifacts')
      return
    }
    const css = readFileSync(cssPath, 'utf8')
    const copy = lang === 'en' ? en : zh
    const pageErrors: string[] = []
    page.on('pageerror', error => { pageErrors.push(error.message) })

    await page.route('**/*', route => route.abort())
    await page.setViewportSize({ width, height: 900 })
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' })

    const load = async (state: string) => {
      const html = readFileSync(join(directory, `${lang}-${state}.html`), 'utf8')
      await page.setContent(`<!doctype html><html lang="${lang}" class="${theme}"><head><meta charset="utf-8"><title>Competitor trust acceptance</title><meta name="viewport" content="width=device-width, initial-scale=1"><style>${css}</style></head><body>${html}</body></html>`)
    }

    await load('competitor-trust')

    await expect(page.getByRole('banner')).toBeVisible()
    if (width < 768) {
      await expect(page.getByRole('complementary')).toHaveCount(0)
      await expect(page.locator('#dashboard-mobile-nav-toggle')).toBeVisible()
    } else {
      await expect(page.getByRole('complementary')).toBeVisible()
    }
    const main = page.getByRole('main')
    await expect(main).toBeVisible()
    await expect(main.getByRole('heading', { level: 1 })).toHaveCount(1)
    await expect(main.getByRole('heading', { level: 1 })).toHaveText(copy.dashboard.step_monitor_title)
    await expect(page.getByRole('heading', { level: 2, name: copy.pulseView.signals.competitors.title, exact: true })).toBeVisible()
    await expect(page.getByRole('heading', { level: 2, name: copy.shareOfVoice.title, exact: true })).toBeVisible()

    const monitorComparison = page.getByRole('region', { name: copy.pulseView.signals.competitors.title })
    await expect(monitorComparison).toBeVisible()
    const scope = copy.pulseView.signals.competitors.scope
      .replace('{answers}', '3').replace('{from}', WEEK).replace('{to}', WEEK)
    await expect(monitorComparison.getByText(scope, { exact: true })).toBeVisible()
    const bars = monitorComparison.getByTestId('competitor-bars')
    await expect(bars).toBeVisible()
    await expect(bars.getByText('Morgan Stanley', { exact: true })).toHaveCount(1)
    await expect(bars).not.toContainText('HSBC')
    await expect(bars.getByText('Citi', { exact: true })).toHaveCount(1)
    await expect(bars.getByText(copy.shareOfVoice.other, { exact: true })).toHaveCount(1)
    await expect(monitorComparison.getByText(copy.shareOfVoice.ambiguous, { exact: true })).toBeVisible()

    const reviewLink = monitorComparison.getByRole('link', { name: copy.shareOfVoice.manage, exact: true })
    await expect(reviewLink).toHaveCount(1)
    await expect(reviewLink).toBeVisible()
    await expect(reviewLink).toHaveAttribute('href', `/${lang}/dashboard/client-a/competitors`)
    await expectTargetSize(reviewLink)

    const benchmark = page.getByRole('region', { name: copy.shareOfVoice.title })
    await expect(benchmark).toBeVisible()
    await expect(benchmark.getByText(copy.shareOfVoice.ambiguous, { exact: true })).toHaveCount(1)
    const benchmarkManageLink = benchmark.getByRole('link', { name: copy.shareOfVoice.manage, exact: true })
    await expect(benchmarkManageLink).toHaveCount(1)
    await expect(benchmarkManageLink).toHaveAttribute('href', `/${lang}/dashboard/client-a/competitors`)
    await expectTargetSize(benchmarkManageLink)
    const comparisonTable = benchmark.getByRole('table').first()
    const weekCaption = copy.shareOfVoice.week.replace('{week}', WEEK)
    await expect(comparisonTable).toBeVisible()
    await expect(comparisonTable.locator('caption')).toHaveText(weekCaption)

    const morganHeader = comparisonTable.getByRole('rowheader', { name: 'Morgan Stanley', exact: true })
    await expect(morganHeader).toHaveCount(1)
    const morganRow = morganHeader.locator('..')
    await expect(morganRow).toContainText(copy.shareOfVoice.mentions_value.replace('{mentions}', '2').replace('{answers}', '3'))
    await expect(morganRow).toContainText(copy.shareOfVoice.share_value.replace('{value}', '66.7'))

    const hsbcHeader = comparisonTable.getByRole('rowheader', { name: 'HSBC', exact: true })
    await expect(hsbcHeader).toHaveCount(1)
    const hsbcRow = hsbcHeader.locator('..')
    await expect(hsbcRow).toContainText(copy.shareOfVoice.mentions_value.replace('{mentions}', '0').replace('{answers}', '3'))
    await expect(hsbcRow).toContainText(copy.shareOfVoice.share_value.replace('{value}', '0'))

    const otherRow = comparisonTable.locator('tbody tr').filter({ hasText: 'Citi' })
    await expect(otherRow).toHaveCount(1)
    await expect(otherRow).toContainText(copy.shareOfVoice.other)
    await expect(otherRow).toContainText(copy.shareOfVoice.mentions_value.replace('{mentions}', '1').replace('{answers}', '3'))

    await tabToFocus(page, reviewLink)

    const scrollers = [
      page.getByRole('region', { name: weekCaption, exact: true }),
      page.getByRole('region', { name: copy.shareOfVoice.by_platform, exact: true }),
      page.getByRole('region', { name: copy.shareOfVoice.by_question, exact: true }),
    ]
    for (const scroller of scrollers) {
      await expect(scroller).toHaveCount(1)
      await expect(scroller).toHaveAttribute('tabindex', '0')
    }
    let keyboardScrollVerified = false
    for (const scroller of scrollers) {
      let reachedScroller = false
      for (let step = 0; step < 50 && !reachedScroller; step += 1) {
        await page.keyboard.press('Tab')
        reachedScroller = await scroller.evaluate(element => document.activeElement === element)
      }
      expect(reachedScroller).toBe(true)
      await expect(scroller).toBeFocused()
      const scrollerOutline = await scroller.evaluate(element => {
        const style = window.getComputedStyle(element)
        return { style: style.outlineStyle, width: Number.parseFloat(style.outlineWidth) }
      })
      expect(scrollerOutline.style).not.toBe('none')
      expect(scrollerOutline.width).toBeGreaterThan(0)
      if (await scroller.evaluate(element => element.scrollWidth > element.clientWidth)) {
        const before = await scroller.evaluate(element => element.scrollLeft)
        await page.keyboard.press('ArrowRight')
        await expect.poll(() => scroller.evaluate(element => element.scrollLeft)).toBeGreaterThan(before)
        keyboardScrollVerified = true
      }
    }
    if (width < 1440) expect(keyboardScrollVerified).toBe(true)

    await tabToFocus(page, benchmarkManageLink)

    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    const axe = await new AxeBuilder({ page }).analyze()
    const blocking = axe.violations
      .filter(violation => violation.impact === 'serious' || violation.impact === 'critical')
      .map(violation => ({ id: violation.id, impact: violation.impact, nodes: violation.nodes.length }))
    expect(blocking).toEqual([])

    await load('monitor')
    await expect(page.getByText(copy.pulseView.signals.competitors.caption, { exact: true })).toBeVisible()
    await expect(page.getByText(copy.shareOfVoice.ambiguous, { exact: true })).toHaveCount(0)
    await expect(page.getByText(copy.shareOfVoice.other, { exact: true })).toHaveCount(0)
    await expect(page.getByRole('link', { name: copy.shareOfVoice.manage, exact: true })).toHaveCount(0)
    expect(pageErrors).toEqual([])
  })
}
