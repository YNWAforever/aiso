import { test, expect } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { readFileSync } from 'node:fs'
import en from '../../messages/en.json'
import zh from '../../messages/zh-HK.json'

// Offline presentation acceptance for the Phase 4 app shell and task list,
// never an authenticated route bypass. Generate the HTML by running
// app-shell-fixture.test.tsx with AISO_SHELL_HTML_DIR set.
for (const lang of ['en', 'zh-HK'] as const) for (const width of [375, 1440]) for (const theme of ['light', 'dark'] as const) {
  test(`app shell ${lang} ${width} ${theme}`, async ({ page }) => {
    const dir = process.env.AISO_SHELL_HTML_DIR
    const cssPath = process.env.AISO_SHELL_CSS_PATH
    test.skip(!dir || !cssPath, 'Set AISO_SHELL_HTML_DIR using sanitized component artifacts')
    const css = readFileSync(cssPath!, 'utf8')
    const copy = (lang === 'en' ? en : zh).dashboard
    const operating = (lang === 'en' ? en : zh).operatingLoop
    await page.route('**/*', route => route.abort())
    await page.setViewportSize({ width, height: 900 })
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' })
    const load = async (state: string) => {
      await page.setContent(`<!doctype html><html lang="${lang}" class="${theme}"><head><meta charset="utf-8"><title>App shell acceptance</title><meta name="viewport" content="width=device-width, initial-scale=1"><style>${css}</style></head><body>${readFileSync(`${dir}/${lang}-${state}.html`, 'utf8')}</body></html>`)
    }

    for (const state of ['tasks', 'tasks-empty', 'tasks-unavailable', 'monitor', 'portfolio']) {
      await load(state)
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), state).toBe(true)
      expect((await new AxeBuilder({ page }).analyze()).violations, state).toEqual([])
    }

    await load('single-brand-today')
    const brandMenu = page.getByRole('button', { name: copy.shell.brand_menu.replace('{name}', 'Example Brand') })
    await expect(brandMenu).toBeVisible()
    const reportLink = page.locator('aside nav a').filter({ hasText: copy.operating.reports })
    await expect(reportLink).toHaveAttribute('href', `/${lang}/dashboard/reports?brand=11111111-1111-4111-8111-111111111111`)
    await expect(page.locator('aside nav a[aria-current="page"]')).toContainText(copy.operating.home)

    await load('tasks')
    const sidebar = page.getByRole('navigation', { name: copy.workspace_navigation })
    if (width < 768) {
      // The mobile sidebar is collapsed behind its toggle.
      await expect(page.getByRole('button', { name: copy.toggle_navigation })).toHaveAttribute('aria-expanded', 'false')
    } else {
      for (const label of [copy.operating.home, copy.operating.monitor, copy.operating.actions, copy.operating.reports, copy.operating.account]) await expect(sidebar.getByText(label, { exact: true })).toBeVisible()
      await expect(sidebar.locator('a[aria-current="page"]')).toHaveText(copy.operating.actions)
      const tabs = page.getByRole('navigation', { name: copy.operating.actions, exact: true })
      await expect(tabs.locator('a[aria-current="page"]')).toHaveText(copy.operating.work)
      const crumbs = page.getByRole('navigation', { name: (lang === 'en' ? en : zh).ui.breadcrumbs })
      await expect(crumbs.locator('[aria-current="page"]')).toHaveText(copy.operating.actions)
    }
    const cards = page.getByTestId('work-card')
    await expect(cards).toHaveCount(5)
    for (const status of ['drafting', 'awaiting_review', 'changes_requested', 'approved', 'delivered'] as const) {
      await expect(cards.filter({ hasText: operating.status[status] })).toHaveCount(1)
    }
    await expect(page.getByRole('group', { name: operating.actions.filters }).getByRole('button', { pressed: true })).toHaveCount(1)
    if (width === 1440 && theme === 'light') await page.screenshot({ path: `${dir}/${lang}-tasks-desktop.png`, fullPage: true })
    if (width === 375 && theme === 'light') await page.screenshot({ path: `${dir}/${lang}-tasks-mobile.png`, fullPage: true })
  })
}
