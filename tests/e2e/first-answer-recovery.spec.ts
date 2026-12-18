import { expect, test } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { mkdirSync, readFileSync } from 'node:fs'
import en from '../../messages/en.json'
import zh from '../../messages/zh-HK.json'

const run = '22222222-2222-4222-8222-222222222222'
const observation = '33333333-3333-4333-8333-333333333333'
const progress = `?step=monitor&run=${run}#first-monitoring`
const status = '?step=monitor#first-monitoring'
const scope = `/observations?run=${run}&week=2026-11-09`
const destinations = {
  'first-answer': ['savedAnswer', `${scope}&observation=${observation}`],
  'first-progress': ['progress', progress],
  'first-incomplete': ['reviewChecks', `${scope}&runStatus=failed#run-status`],
  'first-absent': ['reviewChecks', `${scope}&result=no_overview`],
  'first-blocked': ['status', status],
  'first-unavailable': ['status', status],
  'first-work-secondary': ['progress', progress],
  'first-sitefix-suppressed': ['progress', progress],
} as const

for (const lang of ['en', 'zh-HK']) for (const width of [320, 390, 768, 1440]) for (const theme of ['light', 'dark'] as const) {
  test(`first-answer Today ${lang} ${width} ${theme}`, async ({ page }, testInfo) => {
    const directory = process.env.C8A_HTML_DIR
    const cssPath = process.env.C8A_CSS_PATH
    if (!directory || !cssPath) throw new Error('Generate Today fixtures and production CSS first')
    const css = readFileSync(cssPath, 'utf8')
    const { workspaceHome: { nextStep }, runProgress } = lang === 'en' ? en : zh
    const base = `/${lang}/dashboard/c1`
    await page.route('**/*', route => route.abort())
    await page.setViewportSize({ width, height: 900 })
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' })
    for (const [state, [label, path]] of Object.entries(destinations)) {
      const html = readFileSync(`${directory}/${lang}-today-${state}.html`, 'utf8')
      await page.setContent(`<!doctype html><html lang="${lang}" class="${theme}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Today</title><style>${css}</style></head><body>${html}</body></html>`)
      const hero = page.locator('section[aria-labelledby="today-action-heading"]')
      const links = hero.getByRole('link')
      await expect(hero.locator('a.bg-primary')).toHaveCount(1)
      await expect(links.first()).toHaveText(nextStep[label])
      await expect(links.first()).toHaveAttribute('href', base + path)
      await expect(links).toHaveCount(state === 'first-work-secondary' ? 3 : 1)
      if (state === 'first-work-secondary') {
        await expect(links.nth(1)).toHaveText(nextStep.savedAnswer)
        await expect(links.nth(1)).toHaveAttribute('href', `${base}/observations?week=2026-11-02&observation=${observation}`)
        await expect(links.nth(2)).toHaveText(nextStep.work)
        await expect(links.nth(2)).toHaveAttribute('href', `${base}/sources?source=source1&version=v1#source-review`)
      }
      if (state === 'first-absent') await expect(hero).not.toContainText('%')
      if (state === 'first-unavailable') await expect(hero).not.toContainText(nextStep.start)
      if (state === 'first-blocked') await expect(hero).toContainText(runProgress.availabilityReasons.quota_exceeded)
      if (state === 'first-sitefix-suppressed') await expect(hero.locator('a[href*="step=results"]')).toHaveCount(0)
      for (const link of await links.all()) {
        await page.keyboard.press('Tab')
        await expect(link).toBeFocused()
        expect(await link.evaluate(element => element.matches(':focus-visible') && getComputedStyle(element).outlineStyle !== 'none')).toBe(true)
        const bounds = await link.boundingBox()
        expect(bounds?.height).toBeGreaterThanOrEqual(44)
        expect(bounds?.width).toBeGreaterThanOrEqual(44)
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
      const result = await new AxeBuilder({ page }).analyze()
      expect(result.violations.filter(issue => ['serious', 'critical'].includes(issue.impact ?? '')), state).toEqual([])
      if (testInfo.project.name === 'chromium' && (
        (state === 'first-work-secondary' && lang === 'zh-HK' && width === 390 && theme === 'dark') ||
        (state === 'first-answer' && lang === 'en' && width === 1440 && theme === 'light')
      )) {
        mkdirSync('artifacts/ux', { recursive: true })
        await page.screenshot({ path: `artifacts/ux/${state}-${lang}-${width}-${theme}.png`, fullPage: true })
      }
    }
  })
}
