import { test, expect, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import en from '../../messages/en.json'
import zh from '../../messages/zh-HK.json'
import { outcome } from '../../__tests__/components/c9f-fixtures'

const directory = process.env.AISO_SHELL_HTML_DIR
const cssPath = process.env.AISO_SHELL_CSS_PATH ?? process.env.C8A_CSS_PATH
const fixtureReady = Boolean(directory && cssPath)
const origin = 'https://guided-core.fixture'
const brand = '00000000-0000-4000-8000-000000000001'
const workId = '44444444-4444-4444-8444-444444444444'
const savedDraftId = '99999999-9999-4999-8999-999999999999'
const brandName = '永安國際設計與建築顧問有限公司'

async function guidedJourney(page: Page, path: string, theme: 'light' | 'dark' = 'light') {
  test.skip(!fixtureReady, 'Set AISO_SHELL_HTML_DIR and AISO_SHELL_CSS_PATH with generated component fixtures')
  const lang = path.startsWith('/zh-HK/') ? 'zh-HK' : 'en'
  const js = readFileSync(join(directory!, 'journey.js'), 'utf8')
  const css = readFileSync(cssPath!, 'utf8')
  const safeJs = js.replace(/<\/script/gi, '<\\/script')
  await page.unroute('**/*')
  await page.route('**/*', route => {
    const url = new URL(route.request().url())
    if (url.origin !== origin) return route.abort('blockedbyclient')
    if (url.pathname.startsWith('/api/')) {
      if (url.pathname.endsWith('/work-items') && route.request().method() === 'POST') {
        return route.fulfill({ json: { item: { id: savedDraftId, clientId: brand } } })
      }
      if (/\/versions\/[^/]+\/delivery$/.test(url.pathname)) {
        return route.fulfill({ json: { events: [], activeAttestationId: null, nextCursor: null, capabilities: { canExport: false, canAttest: false, canWithdraw: false, attestReason: 'not_approved', withdrawReason: 'no_active_attestation' } } })
      }
      if (/\/versions\/[^/]+\/outcomes$/.test(url.pathname)) {
        const parts = url.pathname.split('/')
        return route.fulfill({ json: outcome({ clientId: parts[3]!, itemId: parts[5]!, versionId: parts[7]!, contentHash: 'a'.repeat(64), anchorState: 'no-delivery', anchor: null }) })
      }
      return route.fulfill({ status: 404, json: { error: 'FIXTURE' } })
    }
    return route.fulfill({
      contentType: 'text/html',
      body: `<!doctype html><html lang="${lang}" class="${theme}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Guided core loop acceptance</title><style>${css}</style></head><body><div id="root"></div><script>${safeJs}</script></body></html>`,
    })
  })
  await page.goto(`${origin}${path}`)
}

async function expectNoHorizontalOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
}

for (const [lang, copy] of [['en', en], ['zh-HK', zh]] as const) {
  for (const width of [1440, 390]) {
    test(`guided core loop Home → Monitor → Actions → Work → Review · ${lang} · ${width}px`, async ({ page }) => {
      const loop = copy.operatingLoop
      const dashboard = copy.dashboard
      await page.setViewportSize({ width, height: 960 })
      await guidedJourney(page, `/${lang}/dashboard/${brand}?guided=1`, width === 390 ? 'dark' : 'light')

      // Home: one next move, compact loop, honest evidence, no Ask composer.
      await expect(page.getByRole('heading', { level: 1, name: brandName })).toBeVisible()
      await expect(page.getByTestId('next-move-card')).toHaveCount(1)
      await expect(page.getByTestId('metric-strip')).toBeVisible()
      await expect(page.getByText(loop.home.recentTitle, { exact: true })).toBeVisible()
      await expect(page.locator('[data-evidence-state]').first()).toBeVisible()
      await expect(page.getByPlaceholder(copy.today.askPlaceholder)).toHaveCount(0)
      await expectNoHorizontalOverflow(page)
      expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])

      // Loop stage link to canonical Monitor.
      if (width === 390) {
        await page.locator('summary').filter({ hasText: loop.loop.allStages }).click()
      }
      const monitorLink = page.locator('a[href$="/monitor"]:visible').first()
      await expect(monitorLink).toBeVisible()
      await monitorLink.click()
      await expect(page).toHaveURL(`${origin}/${lang}/dashboard/${brand}/monitor`)
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
      await expect(page.locator('[data-evidence-state]').first()).toBeVisible()
      await expect(page.getByTestId('platform-dots')).toBeVisible()
      await expect(page.getByTestId('competitor-bars')).toBeVisible()
      await expect(page.locator(`a[href^="/${lang}/dashboard/${brand}/monitor/answers"]`).first()).toBeVisible()
      await expectNoHorizontalOverflow(page)
      expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])

      // Primary navigation to Actions: queue grouped by state.
      if (width === 390) {
        await page.getByRole('button', { name: dashboard.toggle_navigation }).click()
        await page.getByRole('dialog').getByRole('link', { name: dashboard.operating.actions, exact: true }).click()
      } else {
        await page.getByRole('navigation', { name: dashboard.workspace_navigation, exact: true })
          .getByRole('link', { name: dashboard.operating.actions, exact: true }).click()
      }
      await expect(page).toHaveURL(`${origin}/${lang}/dashboard/${brand}/actions`)
      await expect(page.getByRole('heading', { level: 1, name: loop.actions.title })).toBeVisible()
      const actionsNav = page.getByRole('navigation', { name: dashboard.operating.actions, exact: true })
      await expect(actionsNav.getByRole('link', { name: dashboard.operating.work, exact: true })).toHaveAttribute('aria-current', 'page')
      await expect(page.getByTestId('work-card').first()).toBeVisible()
      await expect(page.locator(`a[href*="/actions/${workId}"]`).first()).toBeVisible()
      await expect(page.locator(`a[href="/${lang}/dashboard/${brand}/actions/scans/scan-a"]`)).toBeVisible()
      await expectNoHorizontalOverflow(page)

      // URL-backed state filter.
      await page.getByRole('button', { name: new RegExp(`^${loop.filters.all}`) }).click()
      await expect(page).toHaveURL(new RegExp('status=all'))
      await expect(page.getByTestId('work-card')).toHaveCount(5)
      await expectNoHorizontalOverflow(page)

      // Open one Work record and switch to Review without a second tab layer.
      await page.locator(`a[href="/${lang}/dashboard/${brand}/actions/${workId}"]`).first().click()
      await expect(page).toHaveURL(`${origin}/${lang}/dashboard/${brand}/actions/${workId}`)
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
      const workNav = page.getByRole('navigation', { name: loop.work.viewLabel, exact: true })
      await expect(workNav.getByRole('button')).toHaveCount(6)
      await expect(page.getByRole('heading', { name: loop.work.timelineTitle, exact: true })).toBeVisible()
      await expect(page.getByTestId('next-move-card')).toHaveCount(1)
      await expectNoHorizontalOverflow(page)
      expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])

      await workNav.getByRole('button', { name: loop.work.views.review, exact: true }).click()
      await expect(page).toHaveURL(new RegExp('view=review'))
      await expect(workNav.getByRole('button', { name: loop.work.views.review, exact: true })).toHaveAttribute('aria-current', 'page')
      const panel = page.getByTestId('review-decision-panel')
      await expect(panel).toBeVisible()
      await expect(panel.getByRole('combobox')).toBeVisible()
      const record = panel.getByRole('button', { name: copy.changeSets.recordDecision, exact: true })
      await expect(record).toBeDisabled()
      await panel.getByRole('combobox').selectOption('changes_requested')
      await panel.getByRole('textbox').fill(lang === 'en' ? 'Add a source citation.' : '請加入來源引用。')
      await expect(record).toBeEnabled()
      await expectNoHorizontalOverflow(page)

      // Evidence view keeps the Work context and shows the frozen source.
      await workNav.getByRole('button', { name: loop.work.views.evidence, exact: true }).click()
      await expect(page).toHaveURL(new RegExp('view=evidence'))
      await expect(page.getByText(copy.changeSets.sme.frozenSources, { exact: true })).toBeVisible()
      await expectNoHorizontalOverflow(page)
    })
  }

  test(`guided Actions opportunities save into one Work record · ${lang}`, async ({ page }) => {
    const loop = copy.operatingLoop
    await page.setViewportSize({ width: 1440, height: 960 })
    await guidedJourney(page, `/${lang}/dashboard/${brand}/actions?view=opportunities&guided=1`)
    await expect(page.getByRole('heading', { level: 1, name: loop.actions.title })).toBeVisible()
    const cards = page.getByTestId('work-card')
    await expect(cards).toHaveCount(2)
    await cards.first().getByRole('button', { name: loop.taskAction.saveDraft, exact: true }).click()
    await expect(page).toHaveURL(`${origin}/${lang}/dashboard/${brand}/actions/${savedDraftId}?view=draft`)
    const workNav = page.getByRole('navigation', { name: loop.work.viewLabel, exact: true })
    await expect(workNav.getByRole('button', { name: loop.work.views.draft, exact: true })).toHaveAttribute('aria-current', 'page')
    await expect(page.getByRole('button', { name: copy.opportunities.saveChanges, exact: true })).toBeVisible()
    await expectNoHorizontalOverflow(page)
  })

  test(`guided Home evidence drawer and scan entry stay usable at 320px · ${lang}`, async ({ page }) => {
    const loop = copy.operatingLoop
    const dashboard = copy.dashboard
    await page.setViewportSize({ width: 320, height: 740 })
    await guidedJourney(page, `/${lang}/dashboard/${brand}?guided=1`, 'dark')
    const badge = page.locator('[data-testid="next-move-card"] [data-evidence-state]').first()
    await expect(badge).toHaveAttribute('data-evidence-state', 'measured')
    await badge.click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    await expect(dialog.getByText(loop.evidence.drawerDescription, { exact: true })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect(badge).toBeFocused()
    await expectNoHorizontalOverflow(page)
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])

    await guidedJourney(page, `/${lang}/dashboard/${brand}/actions/scan?guided=1`)
    await expect(page.getByRole('heading', { level: 1, name: dashboard.step_scan_title, exact: true })).toBeVisible()
    await expect(page.getByLabel(dashboard.scan_url)).toBeVisible()
    expect(await page.getByLabel(dashboard.scan_url).evaluate(element => element.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44)
    await expectNoHorizontalOverflow(page)
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
  })
}
