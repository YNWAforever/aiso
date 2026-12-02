import { test, expect } from '@playwright/test'
import { HomePage } from './pages/HomePage'
import { TEST_SCAN_ID } from '../constants.js'
import { E2E_FIXTURE_SCAN } from '@/lib/e2e-fixtures'
import en from '@/messages/en.json'

const STUB_SCAN_ID = TEST_SCAN_ID

test.describe('Scan to result journey', () => {
  let home: HomePage

  test.beforeEach(async ({ page }) => {
    home = new HomePage(page)
    await page.route('**/api/scan', route => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ id: STUB_SCAN_ID }),
    }))
  })

  test('homepage loads with a URL input and scan button', async ({ page }) => {
    await home.goto()
    await expect(home.heading).toBeVisible()
    await expect(home.urlInput).toBeVisible()
    await expect(home.scanButton).toBeVisible()
    await expect(page).toHaveTitle(/AISO|AEO|GEO|Fimmick/i)
  })

  test('scan form requires a URL before submitting', async () => {
    await home.goto()
    await home.scanButton.click()
    await expect(home.urlInput).toBeVisible()
  })

  test('both homepage forms share one pending scan and unlock on failure', async ({ page }) => {
    let release!: () => void
    const held = new Promise<void>(resolve => { release = resolve })
    let requests = 0
    await page.route('**/api/scan', async route => {
      requests++
      await held
      await route.fulfill({ status: 502, json: { error: 'SCAN_PAGE_UNAVAILABLE' } })
    })
    await home.goto()
    const inputs = page.getByRole('textbox', { name: en.home.website_url })
    await inputs.first().fill('example.com')
    await inputs.last().fill('another.example')
    await page.locator('form').filter({ has: page.locator('input[name="url"]') }).evaluateAll(forms => {
      for (const form of forms) (form as HTMLFormElement).requestSubmit()
    })
    await expect(home.scanStatus).toHaveText(en.home.scan_loading)
    await expect(inputs.first()).toBeDisabled()
    await expect(inputs.last()).toBeDisabled()
    release()
    await expect(home.scanStatus).toHaveText(en.home.scan_page_unavailable)
    await expect(inputs.last()).toBeEnabled()
    expect(requests).toBe(1)
  })

  test('after scan completes, page navigates to the fixture result', async ({ page }) => {
    await home.goto()
    await home.scan('https://example.com')
    await home.waitForNavToResult()
    expect(page.url()).toContain(`/result/${STUB_SCAN_ID}`)
  })

  test('fixture result page loads and shows a numeric score', async ({ page }) => {
    await home.goto()
    await home.scan('https://example.com')
    await home.waitForNavToResult()
    await expect(page.locator('body')).not.toContainText('This page could not be found')
    // The "Your score" line. The ring also reads 63.5/100 (number and suffix side by
    // side), so take the last match rather than relying on a count-up mid-frame.
    await expect(page.getByTestId('result-score').getByText('63.5/100', { exact: true }).last()).toBeVisible()
    // The exact stored score, once the count-up settles. The old /^\d{1,3}$/
    // matched nothing at rest (the ring shows 63.5) and passed only by
    // catching an intermediate frame of the animation.
    await expect(page.getByTestId('score-reveal')).toContainText(`${E2E_FIXTURE_SCAN.score}/100`)

  })

  test('fixture result page shows the email capture gate', async ({ page }) => {
    await home.goto()
    await home.scan('https://example.com')
    await home.waitForNavToResult()
    await expect(page.locator('input[type="email"]')).toBeVisible({ timeout: 8_000 })
  })

  test('personalise panel reveals industry and region selects', async () => {
    await home.goto()
    await home.personalizeButton.click()
    await expect(home.industrySelect).toBeVisible()
    await expect(home.regionSelect).toBeVisible()
  })
})

test.describe('375px pricing containment', () => {
  test.use({ viewport: { width: 375, height: 812 } })

  test('pricing comparison stays inside the page and scrolls within its narrow region', async ({ page }) => {
    await page.goto('/en/pricing', { waitUntil: 'networkidle' })
    const pageWidth = await page.evaluate(() => ({
      client: document.documentElement.clientWidth,
      scroll: document.documentElement.scrollWidth,
    }))
    expect(pageWidth.scroll).toBeLessThanOrEqual(pageWidth.client)

    const comparison = page.getByRole('region', { name: 'Compare paid plan features' })
    await expect(comparison).toBeVisible()
    const widths = await comparison.evaluate(element => ({
      client: element.clientWidth,
      scroll: element.scrollWidth,
    }))
    expect(widths.scroll).toBeGreaterThan(widths.client)
  })
})
