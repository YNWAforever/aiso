import { expect } from '@playwright/test'
import { mount, test } from '../fixtures/report-screen'
import en from '../../messages/en.json'
import zh from '../../messages/zh-HK.json'

const LINK = 'https://aiso.example/en/r/live?v=1&s=signature'
const base = (lang: 'en' | 'zh-HK') => ({
  kind: 'monthly-detail' as const, lang, versionId: 'v1', locale: lang,
  narrative: 'The saved October summary.', shareUrl: null as string | null,
  shareVersion: 1, publishedVersionId: null as string | null, latestIsPublished: false,
})

for (const lang of ['en', 'zh-HK'] as const) {
  const t = (lang === 'en' ? en : zh).monthlyReport

  test(`publishes the reviewed version and then offers stop sharing ${lang}`, async ({ page, bundle }) => {
    const data = base(lang)
    const posts: unknown[] = []
    await mount(page, bundle, data)
    await page.route('**/months/2026-10/report/publish', route => {
      posts.push(route.request().postDataJSON())
      return route.fulfill({ json: { shareUrl: LINK, versionNumber: 1 } })
    })
    await page.route('**/list-data', route => route.fulfill({ json: { ...data, shareUrl: LINK, publishedVersionId: 'v1', latestIsPublished: true } }))
    await page.getByRole('button', { name: t.publish_latest, exact: true }).click()
    await expect.poll(() => posts.length).toBe(1)
    expect(posts[0]).toEqual({ versionId: 'v1', shareVersion: 1 })
    await expect(page.getByText(t.shared, { exact: true })).toBeVisible()
    await expect(page.getByRole('textbox', { name: t.share_link })).toHaveValue(LINK)
    await expect(page.getByRole('button', { name: t.revoke, exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: t.publish_latest, exact: true })).toHaveCount(0)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  })

  test(`a stale version conflict refreshes the draft and keeps publishing available ${lang}`, async ({ page, bundle }) => {
    const data = base(lang)
    await mount(page, bundle, data)
    await page.route('**/months/2026-10/report/publish', route => route.fulfill({ status: 409, json: { error: 'STALE_VERSION' } }))
    await page.route('**/list-data', route => route.fulfill({ json: { ...data, versionId: 'v2', narrative: 'The newer saved draft.' } }))
    await page.getByRole('button', { name: t.publish_latest, exact: true }).click()
    await expect(page.getByRole('alert')).toHaveText(t.stale)
    await expect(page.getByLabel(t.narrative)).toHaveValue('The newer saved draft.')
    await expect(page.getByRole('button', { name: t.publish_latest, exact: true })).toBeEnabled()
  })

  test(`a changed sharing state is distinguished from a stale draft for publish and revoke ${lang}`, async ({ page, bundle }) => {
    const data = { ...base(lang), shareUrl: LINK, publishedVersionId: 'v1' }
    await mount(page, bundle, data)
    await page.route('**/months/2026-10/report/publish', route => route.fulfill({ status: 409, json: { error: 'SHARING_CHANGED' } }))
    await page.route('**/months/2026-10/report/revoke', route => route.fulfill({ status: 409, json: { error: 'SHARING_CHANGED' } }))
    await page.route('**/list-data', route => route.fulfill({ json: data }))
    await page.getByRole('button', { name: t.publish_latest, exact: true }).click()
    await expect(page.getByRole('alert')).toHaveText(t.sharing_changed)
    await page.getByRole('button', { name: t.revoke, exact: true }).click()
    await expect(page.getByRole('alert')).toHaveText(t.sharing_changed)
  })

  test(`stops sharing and says sharing stopped, never not shared ${lang}`, async ({ page, bundle }) => {
    const data = { ...base(lang), shareUrl: LINK, publishedVersionId: 'v1', latestIsPublished: true }
    const bodies: unknown[] = []
    await mount(page, bundle, data)
    await page.route('**/months/2026-10/report/revoke', route => {
      bodies.push(route.request().postDataJSON())
      return route.fulfill({ json: { revoked: true } })
    })
    await page.route('**/list-data', route => route.fulfill({ json: { ...data, shareUrl: null, latestIsPublished: false, revoked: true } }))
    await page.getByRole('button', { name: t.revoke, exact: true }).click()
    await expect.poll(() => bodies.length).toBe(1)
    expect(bodies[0]).toEqual({ publishedVersionId: 'v1', shareVersion: 1 })
    await expect(page.getByText(t.sharing_stopped, { exact: true })).toBeVisible()
    await expect(page.getByText(t.not_shared, { exact: true })).toHaveCount(0)
    await expect(page.getByRole('textbox', { name: t.share_link })).toHaveCount(0)
    // A stopped share can be published again from the same control.
    await expect(page.getByRole('button', { name: t.publish_latest, exact: true })).toBeVisible()
  })

  test(`publish and revoke controls stay reachable at 320 px and 200% text ${lang}`, async ({ page, bundle }) => {
    await page.setViewportSize({ width: 320, height: 900 })
    const data = { ...base(lang), shareUrl: LINK, publishedVersionId: 'v1' }
    await mount(page, bundle, data)
    await page.evaluate(() => { document.documentElement.style.fontSize = '200%' })
    await expect(page.getByRole('button', { name: t.publish_latest, exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: t.revoke, exact: true })).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  })
}
