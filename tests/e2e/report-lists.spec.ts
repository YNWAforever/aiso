import { expect } from '@playwright/test'
import { mount, test } from '../fixtures/report-screen'
import en from '../../messages/en.json'

const scan = { id: 'scan-report', status: 'published' as const, latestVersionNumber: 1, publishedVersionNumber: 1,
  publishedAt: null, firstViewedAt: null, lastViewedAt: null, viewCount: 2, ctaClickCount: 0, signedUrl: '/en/r/first' }
const revoked = { ...scan, status: 'revoked' as const, viewCount: 17, signedUrl: undefined }
const monthly = { reportId: 'monthly-report', status: 'published' as const, month: '2026-10', shareVersion: 1,
  publicSlug: 'example', locale: 'en' as const, publishedLocale: 'en' as const, versionId: 'v2', versionNumber: 2,
  publishedVersionId: 'v1', publishedVersionNumber: 1, publishedAt: null, signedUrl: '/en/r/first', canPublish: true }
const copy = en.reports
test('a refreshed scan list shows updated engagement and removes a revoked link', async ({ page, bundle }) => {
  await mount(page, bundle, { kind: 'scan', rows: [scan] })
  await page.route('**/list-data', route => route.fulfill({ json: { kind: 'scan', rows: [revoked] } }))
  await page.getByRole('button', { name: 'Refresh rows' }).click()
  await expect(page.getByText(copy.status_revoked, { exact: true })).toBeVisible()
  await expect(page.getByText('17', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: copy.open_report })).toHaveCount(0)
})

test('a rotation cannot restore a link withdrawn before the list refreshes', async ({ page, bundle }) => {
  await mount(page, bundle, { kind: 'scan', rows: [scan, { ...scan, id: 'other' }] })
  await page.route('**/rotate-link', route => route.fulfill({ json: { report: scan, signedUrl: '/en/r/rotated' } }))
  const refresh = Promise.withResolvers<void>()
  await page.route('**/list-data', async route => {
    await refresh.promise
    await route.fulfill({ json: { kind: 'scan', rows: [revoked, { ...scan, id: 'other' }] } })
  })
  const first = page.getByRole('listitem').first()
  const request = page.waitForRequest('**/list-data')
  await first.getByRole('button', { name: copy.rotate_link }).click()
  try {
    await request
    await expect(first.getByRole('button', { name: copy.rotate_link })).toBeDisabled()
    await expect(first.getByRole('button', { name: copy.copy_link })).toHaveCount(0)
    await expect(page.getByRole('listitem').last().getByRole('button', { name: copy.copy_link })).toBeEnabled()
  } finally { refresh.resolve() }
  await expect(first.getByText(copy.status_revoked, { exact: true })).toBeVisible()
  await expect(first.getByRole('button', { name: copy.open_report })).toHaveCount(0)
})

test('a lost revoke response recovers the current status without retrying the write', async ({ page, bundle }) => {
  await mount(page, bundle, { kind: 'scan', rows: [scan] })
  let writes = 0
  await page.route('**/revoke', route => { writes++; return route.abort('connectionreset') })
  await page.route('**/list-data', route => route.fulfill({ json: { kind: 'scan', rows: [revoked] } }))
  await page.getByRole('button', { name: copy.revoke_report }).click()
  await expect(page.getByText(copy.revoke_error)).toBeVisible()
  await expect(page.getByText(copy.status_revoked, { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: copy.copy_link })).toHaveCount(0)
  expect(writes).toBe(1)
})

test('monthly revoke stays pending until the refreshed status arrives', async ({ page, bundle }) => {
  await mount(page, bundle, { kind: 'monthly', rows: [monthly] })
  const refresh = Promise.withResolvers<void>()
  await page.route('**/revoke', route => route.fulfill({ json: { revoked: true } }))
  await page.route('**/list-data', async route => {
    await refresh.promise
    await route.fulfill({ json: { kind: 'monthly', rows: [{ ...monthly, status: 'revoked', signedUrl: null }] } })
  })
  const request = page.waitForRequest('**/list-data')
  await page.getByRole('button', { name: copy.monthly_revoke }).click()
  try {
    await request
    await expect(page.getByRole('button', { name: copy.monthly_revoking })).toBeDisabled()
    await expect(page.getByRole('button', { name: copy.monthly_publish })).toBeDisabled()
    await expect(page.getByRole('button', { name: copy.copy_link })).toHaveCount(0)
  } finally { refresh.resolve() }
  await expect(page.getByText(copy.status_revoked, { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: copy.monthly_publish })).toBeEnabled()
})

test('a stale monthly withdrawal refreshes the list and leaves the newer share available', async ({ page, bundle }) => {
  await mount(page, bundle, { kind: 'monthly', rows: [monthly] })
  const seen: unknown[] = []
  await page.route('**/revoke', route => {
    seen.push(route.request().postDataJSON())
    return route.fulfill({ status: 409, json: { error: 'SHARING_CHANGED' } })
  })
  await page.route('**/list-data', route => route.fulfill({ json: { kind: 'monthly', rows: [{ ...monthly, versionId: 'v3', versionNumber: 3, publishedVersionId: 'v3', publishedVersionNumber: 3, signedUrl: '/en/r/new' }] } }))
  await page.getByRole('button', { name: copy.monthly_revoke }).click()
  await expect(page.getByRole('alert')).toHaveText(copy.monthly_sharing_changed)
  await expect(page.getByText('Version 3', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: copy.copy_link })).toBeVisible()
  expect(seen).toEqual([{ publishedVersionId: 'v1', shareVersion: 1 }])
})

test('a stale monthly publish shows the latest version for review without resubmitting', async ({ page, bundle }) => {
  await mount(page, bundle, { kind: 'monthly', rows: [monthly] })
  const submissions: unknown[] = []
  await page.route('**/publish', route => {
    submissions.push(route.request().postDataJSON())
    return route.fulfill({ status: 409, json: { error: 'STALE_VERSION' } })
  })
  await page.route('**/list-data', route => route.fulfill({ json: { kind: 'monthly', rows: [{ ...monthly, versionId: 'v3', versionNumber: 3 }] } }))
  await page.getByRole('button', { name: copy.monthly_publish }).click()
  await expect(page.getByRole('alert')).toHaveText(copy.review_stale)
  await expect(page.getByText('Version 3', { exact: true })).toBeVisible()
  expect(submissions).toEqual([{ versionId: 'v2', shareVersion: 1 }])
})
