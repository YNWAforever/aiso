import { test, expect } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { readFileSync } from 'node:fs'

for (const lang of ['en', 'zh-HK']) for (const type of ['scan', 'monthly', 'combined', 'executive']) {
  test(`${type} ReportDocument print layout in ${lang}`, async ({ page }, testInfo) => {
    const directory = process.env.AISO_REPORT_HTML_DIR
    const cssPath = process.env.AISO_REPORT_CSS_PATH
    if (!directory || !cssPath) throw new Error('Run the report component fixtures before print acceptance')
    const content = readFileSync(`${directory}/${lang}-document-${type}.html`, 'utf8')
    await page.route('**/*', route => route.abort())
    await page.setViewportSize({ width: 794, height: 1123 })
    await page.setContent(`<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><title>${type}</title>
      <style>${readFileSync(cssPath, 'utf8')}</style></head><body><main>${content}</main></body></html>`)
    const report = page.getByTestId('report-document')
    await expect(report).toHaveAttribute('data-report-document', 'print')
    await expect(report.getByRole('heading', { level: 1 })).toHaveCount(1)
    await expect(report.getByRole('button')).toHaveCount(1)
    await page.emulateMedia({ media: 'print' })
    await expect(report.getByRole('button')).toHaveCount(0)
    await expect(report.locator('h1')).toBeVisible()
    expect(await report.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true)
    await page.screenshot({ fullPage: true, path: testInfo.outputPath(`${lang}-${type}.png`) })
    const pdf = await page.pdf({ format: 'A4', printBackground: true, preferCSSPageSize: true, path: testInfo.outputPath(`${lang}-${type}.pdf`) })
    const pages = pdf.toString('latin1').match(/\/Type\s*\/Page\b/g)?.length ?? 0
    expect(pages).toBeGreaterThan(0)
    if (type === 'scan') expect(pages).toBe(1)
  })
}

// Offline acceptance for the one-page report's PDF, never an authenticated
// route bypass. Generate the HTML by running report-print-fixture.test.tsx
// with AISO_REPORT_HTML_DIR set. "Download PDF" is the browser's print, so
// every state, including the longest text a report accepts, must print to
// exactly one A4 page.
for (const lang of ['en', 'zh-HK'] as const) for (const state of ['sample', 'medium', 'longest', 'legacy']) {
  test(`report ${state} ${lang} prints to one A4 page`, async ({ page, browserName }) => {
    const dir = process.env.AISO_REPORT_HTML_DIR
    const cssPath = process.env.AISO_REPORT_CSS_PATH
    test.skip(!dir || !cssPath, 'Set AISO_REPORT_HTML_DIR using sanitized component artifacts')
    test.skip(browserName !== 'chromium', 'page.pdf is Chromium-only')
    await page.route('**/*', route => route.abort())
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.setContent(`<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><title>Report print acceptance</title><meta name="viewport" content="width=device-width, initial-scale=1"><style>${readFileSync(cssPath!, 'utf8')}</style></head><body><main>${readFileSync(`${dir}/${lang}-${state}.html`, 'utf8')}</main></body></html>`)
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
    const pdf = (await page.pdf({ format: 'A4', printBackground: true, preferCSSPageSize: true })).toString('latin1')
    expect(pdf.match(/\/Type\s*\/Page(?!s)/g)?.length).toBe(1)
    if (state === 'longest') await page.pdf({ path: `${dir}/${lang}-${state}.pdf`, format: 'A4', printBackground: true, preferCSSPageSize: true })
  })
}
