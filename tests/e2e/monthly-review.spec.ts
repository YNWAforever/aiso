import { expect } from '@playwright/test'
import { mount, test } from '../fixtures/report-screen'
import en from '../../messages/en.json'

const t = en.monthlyReview
const open = { kind: 'review', versionId: 'v2', existing: null } as const
const decision = { decision: 'changes_requested', reviewerName: 'Mei $& Co.', comment: 'Please update the chart.', decidedAt: '2026-11-14T22:00:00.000Z' } as const

test('a refreshed decision is shown and a different version starts its own review', async ({ page, bundle }) => {
  await mount(page, bundle, open)
  await page.getByRole('button', { name: t.approve, exact: true }).click()
  await page.getByLabel(t.name_label).fill('Old reviewer')
  await page.route('**/list-data', route => route.fulfill({ json: { ...open, existing: decision } }))
  await page.getByRole('button', { name: 'Refresh rows' }).click()
  await expect(page.getByRole('status')).toContainText('Changes requested by Mei $& Co. on')
  await expect(page.getByText(decision.comment)).toBeVisible()
  await page.route('**/list-data', route => route.fulfill({ json: { ...open, versionId: 'v3' } }))
  await page.getByRole('button', { name: 'Refresh rows' }).click()
  await expect(page.getByRole('button', { name: t.submit })).toBeDisabled()
  await expect(page.getByLabel(t.name_label)).toHaveValue('')
})

test('a valid receipt confirms the submitted name, comment and decision date', async ({ page, bundle }) => {
  await mount(page, bundle, open)
  await page.route('**/monthly-reports/review', route => route.fulfill({ status: 201, json: { decision: decision.decision, decidedAt: decision.decidedAt } }))
  await page.getByRole('button', { name: t.request_changes }).click()
  await expect(page.getByRole('button', { name: t.submit })).toBeDisabled()
  await page.getByLabel(t.name_label).fill(decision.reviewerName)
  await page.getByLabel(t.comment_label).fill(decision.comment)
  await page.getByRole('button', { name: t.submit }).click()
  await expect(page.getByRole('status')).toHaveText('Changes requested by Mei $& Co. on Nov 15, 2026.')
  await expect(page.getByText(decision.comment)).toBeVisible()
  await expect(page.locator('form')).toHaveCount(0)
})

test('keeps the reviewer’s input if a lost response is followed by an undecided version', async ({ page, bundle }) => {
  await mount(page, bundle, open)
  await page.route('**/monthly-reports/review', route => route.abort('connectionreset'))
  await page.route('**/list-data', route => route.fulfill({ json: open }))
  await page.getByRole('button', { name: t.request_changes }).click()
  await page.getByLabel(t.comment_label).fill(decision.comment)
  await page.getByRole('button', { name: t.submit }).click()
  await expect(page.getByRole('alert')).toContainText(t.failed)
  await expect(page.getByRole('button', { name: t.submit })).toBeEnabled()
  await expect(page.getByLabel(t.comment_label)).toHaveValue(decision.comment)
})

test('a closed link preserves the unsent feedback and stops further submissions', async ({ page, bundle }) => {
  await mount(page, bundle, open)
  let writes = 0
  let refreshes = 0
  await page.route('**/monthly-reports/review', route => {
    writes++
    return route.fulfill({ status: 404, json: { error: 'NOT_FOUND' } })
  })
  await page.route('**/list-data', route => {
    refreshes++
    return route.fulfill({ json: open })
  })
  await page.getByRole('button', { name: t.request_changes }).click()
  await page.getByLabel(t.name_label).fill(decision.reviewerName)
  await page.getByLabel(t.comment_label).fill(decision.comment)
  await page.getByRole('button', { name: t.submit }).click()
  await expect(page.getByRole('alert')).toHaveText(t.link_unavailable)
  await expect(page.getByLabel(t.name_label)).toHaveValue(decision.reviewerName)
  await expect(page.getByLabel(t.comment_label)).toHaveValue(decision.comment)
  await expect(page.getByLabel(t.comment_label)).not.toBeEditable()
  await expect(page.getByRole('button', { name: t.submit })).toHaveCount(0)
  expect(writes).toBe(1)
  expect(refreshes).toBe(0)

  // A renewed link can target the same version. It should start with a fresh form.
  await page.route('**/list-data', route => route.fulfill({ json: { ...open, token: 'renewed-token' } }))
  await page.getByRole('button', { name: 'Refresh rows' }).click()
  await expect(page.getByRole('alert')).toHaveCount(0)
  await expect(page.getByLabel(t.comment_label)).toBeEditable()
  await expect(page.getByLabel(t.comment_label)).toHaveValue('')
  await expect(page.getByRole('button', { name: t.submit })).toBeDisabled()
})

for (const outcome of ['conflict', 'lost response', 'malformed receipt'] as const) {
  test(`a ${outcome} recovers the recorded decision without resubmitting`, async ({ page, bundle }) => {
    await mount(page, bundle, open)
    const writes: unknown[] = []
    await page.route('**/monthly-reports/review', route => {
      writes.push(route.request().postDataJSON())
      if (outcome === 'lost response') return route.abort('connectionreset')
      if (outcome === 'conflict') return route.fulfill({ status: 409, json: { error: 'DECISION_RECORDED' } })
      return route.fulfill({ status: 201, json: { decidedAt: 'unusable' } })
    })
    const refreshed = Promise.withResolvers<void>()
    await page.route('**/list-data', async route => {
      await refreshed.promise
      await route.fulfill({ json: { ...open, existing: decision } })
    })
    await page.getByRole('button', { name: t.approve, exact: true }).click()
    const submit = page.getByRole('button', { name: t.submit, exact: true })
    const refresh = page.waitForRequest('**/list-data', { timeout: 3000 })
    await submit.click()
    try {
      await refresh
      await expect(page.getByRole('button', { name: t.approve, exact: true })).toBeDisabled()
      await expect(page.getByLabel(t.name_label)).not.toBeEditable()
    } finally { refreshed.resolve() }
    await expect(page.getByText(decision.comment)).toBeVisible()
    await expect(page.getByRole('status')).toContainText('Changes requested')
    expect(writes).toHaveLength(1)
  })
}
