import { expect, test } from '@playwright/test'

const ROUTES = ['', '/scan', '/methodology', '/guides/outcomes', '/admin/authority']

for (const locale of ['en', 'zh-HK'] as const) {
  for (const route of ROUTES) {
    test(`public page reflows at 320px and 200% text ${locale} ${route || '/'}`, async ({ page }) => {
      await page.route('**/api/**', route => route.abort('blockedbyclient'))
      await page.setViewportSize({ width: 320, height: 900 })
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await page.goto(`/${locale}${route}`, { waitUntil: 'networkidle' })
      await expect(page.getByRole('main').getByRole('heading', { level: 1 })).toBeVisible()
      await page.evaluate(() => { document.documentElement.style.fontSize = '200%' })
      await page.evaluate(() => document.fonts.ready)
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)
    })
  }
}
