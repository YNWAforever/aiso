import { expect, test, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import en from '../../messages/en.json'
import zh from '../../messages/zh-HK.json'

const TARGET_ID = '11111111-1111-4111-8111-111111111111'
const SOURCE_ID = '22222222-2222-4222-8222-222222222222'
const UPDATED = {
  id: TARGET_ID, name: 'Morgan Stanley', aliases: ['MS', '摩根士丹利', '大摩'],
  domains: ['morganstanley.com', 'morganstanley.com.cn'],
  created_at: '2026-10-10T00:00:00Z', updated_at: '2026-12-22T00:00:00Z',
}

async function openFixture(page: Page, lang: 'en' | 'zh-HK') {
  const directory = process.env.AISO_SHELL_HTML_DIR ?? '.next/component-fixtures/AISO_SHELL'
  const cssPath = process.env.AISO_SHELL_CSS_PATH ?? '.next/component-fixtures/build.css'
  const js = readFileSync(`${directory}/competitors-merge.js`, 'utf8')
  const css = readFileSync(cssPath, 'utf8')
  await page.route('**/*', route => route.abort())
  await page.route('https://competitors.fixture/', route => route.fulfill({
    contentType: 'text/html; charset=utf-8',
    body: `<!doctype html><html lang="${lang}"><head><title>Competitor merge acceptance</title><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style></head><body><div id="root"></div><script>${js}</script></body></html>`,
  }))
  const requests: { url: string; body: unknown }[] = []
  let failure: { status: number; error: string } | null = null
  await page.route('**/api/dashboard/clients/*/competitors/*/merge', route => {
    requests.push({ url: route.request().url(), body: route.request().postDataJSON() })
    if (failure) return route.fulfill({ status: failure.status, json: { error: failure.error } })
    return route.fulfill({ json: { competitor: UPDATED, archivedId: SOURCE_ID } })
  })
  await page.goto('https://competitors.fixture/')
  await page.waitForFunction(() => Boolean((window as Window & { competitorMergeFixtureReady?: boolean }).competitorMergeFixtureReady))
  return { requests, setFailure: (value: { status: number; error: string } | null) => { failure = value } }
}

for (const lang of ['en', 'zh-HK'] as const) {
  const copy = (lang === 'en' ? en : zh).competitors
  const sourceLabel = '摩根士丹利'
  const targetLabel = 'Morgan Stanley'
  const sourceMergeLabel = copy.merge_label.replace('{name}', sourceLabel)

  test(`reviewed merge updates the canonical competitor in ${lang}`, async ({ page }) => {
    const { requests } = await openFixture(page, lang)
    const select = page.getByLabel(sourceMergeLabel)
    const review = page.getByRole('button', { name: copy.merge_review_label.replace('{name}', sourceLabel) })
    await expect(review).toBeDisabled()
    await expect(select).toBeVisible()
    const selectBox = await select.boundingBox()
    expect(selectBox?.height ?? 0).toBeGreaterThanOrEqual(44)

    await select.selectOption(TARGET_ID)
    await expect(review).toBeEnabled()
    await review.click()
    await expect(page.getByText(copy.merge_preview
      .replace('{target}', targetLabel)
      .replace('{aliases}', 'MS, 摩根士丹利, 大摩')
      .replace('{source}', sourceLabel))).toBeVisible()
    expect(requests).toHaveLength(0)

    const confirm = page.getByRole('button', { name: copy.merge_confirm_label.replace('{name}', sourceLabel) })
    const confirmBox = await confirm.boundingBox()
    expect(confirmBox?.height ?? 0).toBeGreaterThanOrEqual(44)
    await confirm.click()
    await expect.poll(() => requests.length).toBe(1)
    expect(requests[0]).toEqual({
      url: `https://competitors.fixture/api/dashboard/clients/client-1/competitors/${SOURCE_ID}/merge`,
      body: { into: TARGET_ID },
    })
    await expect(page.getByText(copy.merged, { exact: true })).toBeVisible()
    await expect(page.getByLabel(sourceMergeLabel)).toHaveCount(0)
    const targetGroup = page.getByRole('group', { name: targetLabel })
    await expect(targetGroup.getByLabel(copy.aliases_label, { exact: true })).toHaveValue('MS, 摩根士丹利, 大摩')
    await expect(targetGroup.getByLabel(copy.domains_label, { exact: true })).toHaveValue('morganstanley.com, morganstanley.com.cn')
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  })

  test(`merge limit errors stay honest in ${lang}`, async ({ page }) => {
    const { requests, setFailure } = await openFixture(page, lang)
    setFailure({ status: 409, error: 'too_many_aliases' })
    await page.getByLabel(sourceMergeLabel).selectOption(TARGET_ID)
    await page.getByRole('button', { name: copy.merge_review_label.replace('{name}', sourceLabel) }).click()
    await page.getByRole('button', { name: copy.merge_confirm_label.replace('{name}', sourceLabel) }).click()
    await expect.poll(() => requests.length).toBe(1)
    await expect(page.getByRole('alert')).toHaveText(copy.err_too_many_aliases)
    await expect(page.getByLabel(sourceMergeLabel)).toBeVisible()
  })
}
