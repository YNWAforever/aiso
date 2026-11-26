import { expect, test as base, type Page } from '@playwright/test'
import { resolve } from 'node:path'
import type { ReportWorkspaceReport } from '@/lib/reports/client-dto'
import { sampleReportSnapshot } from '../../lib/reports/sample'
import en from '../../messages/en.json'
import zhHK from '../../messages/zh-HK.json'

const test = base.extend<object, { bundle: string }>({
  bundle: [async ({}, use) => {
    const { build } = await import('vite')
    const output = await build({ configFile: false, envDir: false, logLevel: 'error',
      resolve: { alias: { '@': resolve('.'), 'next/link': resolve('tests/fixtures/admin-link.tsx') } },
      define: { 'process.env.NODE_ENV': '"production"' },
      build: { write: false, lib: { entry: resolve('tests/fixtures/report-builder.tsx'), name: 'ReportBuilderFixture', formats: ['iife'] } },
    })
    const result = Array.isArray(output) ? output[0] : output
    if (!('output' in result) || result.output[0]?.type !== 'chunk') throw new Error('Missing report builder bundle')
    await use(result.output[0].code)
  }, { scope: 'worker' }],
})

const authorText = 'The client has approved this paragraph about the measured scan results.'
const polishedText = 'The latest scan records improved coverage across the measured checks.'
const savedReport: ReportWorkspaceReport = { id: 'report-1', latestVersionNumber: 1, publishedVersionNumber: null, status: 'draft' }
const liveReport = { ...savedReport, status: 'published', publishedVersionNumber: 1, signedUrl: '/en/r/old-link' } as const
const snapshot = sampleReportSnapshot('en', { agency: 'Agency', brand: 'Brand', method: 'Measured scan results.', summary: authorText })
const artifact = { snapshot, versionId: 'version-1', versionNumber: 1 }

async function mount(page: Page, bundle: string, report: ReportWorkspaceReport | null, lang: 'en' | 'zh-HK' = 'en', reportLocale = lang) {
  const initialSnapshot = { ...snapshot, locale: reportLocale }
  const { reports, reportPage, checks, visuals } = reportLocale === 'en' ? en : zhHK
  const props = { lang, clientId: 'client-1', scanId: 'scan-1', initialReport: report, initialSnapshot,
    previewMessages: reportLocale !== lang ? { reports, reportPage, checks, visuals } : undefined,
    initialReviewArtifact: report ? { versionId: `version-${report.latestVersionNumber}`, versionNumber: report.latestVersionNumber, snapshot: initialSnapshot } : null }
  await page.route('**/*', route => route.abort())
  await page.route('http://report.test/builder', route => route.fulfill({ contentType: 'text/html; charset=utf-8', body:
    `<!doctype html><html lang="${lang}"><main id="root"></main><script id="builder-props" type="application/json">${JSON.stringify(props)}</script></html>` }))
  await page.goto('http://report.test/builder')
  await page.addScriptTag({ content: bundle })
}

for (const lang of ['en', 'zh-HK'] as const) {
  test(`AI fallback preserves authored copy (${lang})`, async ({ page, bundle }) => {
    const copy = (lang === 'en' ? en : zhHK).reports
    await mount(page, bundle, savedReport, lang)
    await page.route('**/ai-summary', route => route.fulfill({ json: { polished: false, code: 'ai_unavailable', summary: polishedText } }))
    await page.getByRole('button', { name: copy.polish_ai }).click()
    await expect(page.getByRole('textbox')).toHaveValue(authorText)
    await expect(page.getByText(copy.ai_fallback)).toBeVisible()
  })
}

for (const lang of ['en', 'zh-HK'] as const) {
  test(`editing from the ${lang} dashboard preserves the saved report language`, async ({ page, bundle }) => {
    const reportLocale = lang === 'en' ? 'zh-HK' : 'en'
    const dashboardCopy = lang === 'en' ? en.reports : zhHK.reports
    const reportCopy = reportLocale === 'en' ? en.reports : zhHK.reports
    await mount(page, bundle, savedReport, lang, reportLocale)
    const edited = { ...snapshot, locale: reportLocale, executiveSummary: reportLocale === 'en' ? authorText + ' Updated.'
      : '這份報告整理了最近一次掃描的結果。我們已按最新的量度數據更新摘要，並列出了下一步建議。' }
    let postedLocale: string | undefined
    await page.route('**/versions', route => {
      postedLocale = route.request().postDataJSON().locale
      return route.fulfill({ json: { report: { ...savedReport, latestVersionNumber: 2 },
        reviewArtifact: { versionNumber: 2, versionId: 'version-2', snapshot: edited } } })
    })
    await page.getByRole('textbox').fill(edited.executiveSummary)
    await page.getByRole('button', { name: dashboardCopy.review_report }).click()
    const preview = page.getByRole('article')
    await expect(preview).toBeVisible()
    expect(postedLocale).toBe(reportLocale)
    await expect(preview).toHaveAttribute('lang', reportLocale)
    await expect(preview.getByRole('heading', { name: reportCopy.current_score })).toBeVisible()
    await expect(page.getByRole('button', { name: dashboardCopy.continue_publish })).toBeVisible()
  })
}

test('server whitespace normalization still allows AI polish', async ({ page, bundle }) => {
  await mount(page, bundle, savedReport)
  const saved = { ...snapshot, executiveSummary: authorText + ' Additional detail.' }
  await page.route('**/versions', route => route.fulfill({ json: { report: { ...savedReport, latestVersionNumber: 2 }, reviewArtifact: { snapshot: saved, versionId: 'version-2', versionNumber: 2 } } }))
  await page.route('**/ai-summary', route => route.fulfill({ json: { polished: true, code: 'ai_polished', summary: polishedText } }))
  await page.getByRole('textbox').fill(`  ${saved.executiveSummary}  `)
  await page.getByRole('button', { name: en.reports.polish_ai }).click()
  await expect(page.getByRole('textbox')).toHaveValue(polishedText)
})

test('an edit made during AI polish survives even if the author types the original text again', async ({ page, bundle }) => {
  await mount(page, bundle, savedReport)
  const requested = page.waitForRequest('**/ai-summary')
  const { promise, resolve: finish } = Promise.withResolvers<void>()
  await page.route('**/ai-summary', async route => {
    await promise
    await route.fulfill({ json: { polished: true, code: 'ai_polished', summary: polishedText } })
  })
  await page.getByRole('button', { name: en.reports.polish_ai }).click()
  await requested
  const summary = page.getByRole('textbox')
  await summary.fill(authorText + ' A correction.')
  await summary.fill(authorText)
  finish()
  await expect(page.getByText(en.reports.ai_preserved)).toBeVisible()
  await expect(summary).toHaveValue(authorText)
})

test('the workflow navigation cannot start a second draft while the first save is pending', async ({ page, bundle }) => {
  await mount(page, bundle, null)
  const requested = page.waitForRequest('**/api/clients/client-1/reports')
  const { promise: saved, resolve: finish } = Promise.withResolvers<void>()
  let saves = 0
  await page.route('**/api/clients/client-1/reports', async route => {
    saves++
    await saved
    await route.fulfill({ json: { report: savedReport, reviewArtifact: artifact } })
  })
  await page.getByRole('button', { name: en.reports.review_report }).click()
  await requested
  const reviewStep = page.getByRole('navigation').getByRole('button', { name: /Review/ })
  const disabledWhileSaving = await reviewStep.isDisabled()
  try {
    await reviewStep.evaluate((button: HTMLButtonElement) => button.click())
  } finally {
    finish()
  }
  await expect(page.getByRole('button', { name: en.reports.continue_publish })).toBeVisible()
  expect(saves).toBe(1)
  expect(disabledWhileSaving).toBe(true)
})

for (const first of [true, false]) {
  test(`publishing a ${first ? 'first version' : 'draft update'} confirms and sends the reviewed version`, async ({ page, bundle }) => {
    const report = first ? savedReport : { ...liveReport, latestVersionNumber: 2 }
    await mount(page, bundle, report)
    await page.getByRole('button', { name: en.reports.review_report }).click()
    await page.getByRole('button', { name: en.reports.continue_publish }).click()
    const publish = page.getByRole('button', { name: first ? en.reports.publish_first : en.reports.publish_update, exact: true })
    const prompts: string[] = []
    page.on('dialog', async dialog => {
      prompts.push(dialog.message())
      if (prompts.length === 1) await dialog.dismiss()
      else await dialog.accept()
    })
    const bodies: unknown[] = []
    await page.route('**/publish', route => {
      bodies.push(route.request().postDataJSON())
      return route.fulfill({ json: { report: { ...report, status: 'published', publishedVersionNumber: report.latestVersionNumber }, signedUrl: '/en/r/published' } })
    })
    await publish.click()
    await publish.click()
    await expect(page.getByText('/en/r/published', { exact: true })).toBeVisible()
    const confirmation = first ? en.reports.confirm_first_publish : en.reports.confirm_publish_update
    expect(prompts).toEqual([confirmation, confirmation])
    expect(bodies).toEqual([{ reviewedVersionId: `version-${report.latestVersionNumber}` }])
    await expect(publish).toHaveCount(0)
  })
}

test('a publication conflict leads back to the saved report to review the latest version', async ({ page, bundle }) => {
  await mount(page, bundle, savedReport)
  await page.getByRole('button', { name: en.reports.review_report }).click()
  await page.getByRole('button', { name: en.reports.continue_publish }).click()
  await page.route('**/publish', route => route.fulfill({ status: 409, json: { error: 'conflict' } }))
  page.once('dialog', dialog => dialog.accept())
  await page.getByRole('button', { name: en.reports.publish_first, exact: true }).click()
  const path = '/en/dashboard/client-1/reports/report-1'
  const latestVersion = page.locator(`a[href="${path}"]`)
  await expect(latestVersion).toBeVisible()
  await expect(page.getByRole('button', { name: en.reports.publish_first, exact: true })).toHaveCount(0)
  await page.route(`**${path}`, route => route.fulfill({ contentType: 'text/html', body: '<main>Latest report</main>' }))
  await latestVersion.click()
  await expect(page).toHaveURL(`http://report.test${path}`)
})

test('a published version opens for sharing without offering to publish it again', async ({ page, bundle }) => {
  await mount(page, bundle, liveReport)
  await page.getByRole('button', { name: en.reports.review_report }).click()
  await page.getByRole('button', { name: en.reports.continue_publish }).click()
  await expect(page.getByRole('button', { name: en.reports.open_link })).toBeVisible()
  await expect(page.getByRole('button', { name: en.reports.publish_update })).toHaveCount(0)
})

test('a save that discovers revocation discards the old link and republishing issues the new one', async ({ page, bundle }) => {
  await mount(page, bundle, liveReport)
  const summary = authorText + ' More measured changes.'
  const revoked = { ...savedReport, latestVersionNumber: 2, publishedVersionNumber: 1, status: 'revoked' }
  await page.route('**/versions', route => route.fulfill({ json: { report: revoked, reviewArtifact: {
    snapshot: { ...snapshot, executiveSummary: summary }, versionId: 'version-2', versionNumber: 2,
  } } }))
  await page.getByRole('textbox').fill(summary)
  await page.getByRole('button', { name: en.reports.review_report }).click()
  await page.getByRole('button', { name: en.reports.continue_publish }).click()
  await expect(page.getByRole('button', { name: en.reports.open_link })).toHaveCount(0)
  await page.route('**/publish', route => route.fulfill({ json: { report: { ...liveReport, latestVersionNumber: 2, publishedVersionNumber: 2 }, signedUrl: '/en/r/new-link' } }))
  page.once('dialog', dialog => dialog.accept())
  await page.getByRole('button', { name: en.reports.republish, exact: true }).click()
  await expect(page.getByText('/en/r/new-link', { exact: true })).toBeVisible()
})
