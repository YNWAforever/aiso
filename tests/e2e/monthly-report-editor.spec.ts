import { expect } from '@playwright/test'
import { mount, test } from '../fixtures/report-screen'
import en from '../../messages/en.json'

const t = en.monthlyReport
const saved = { kind: 'monthly-detail', versionId: 'v1', locale: 'en', narrative: 'The saved October summary.', shareUrl: '/en/r/live', shareVersion: 1, publishedVersionId: 'v0' } as const
const edited = 'This is my own summary of the work delivered this month.'
const generated = 'This wording reflects the figures in the saved monthly report.'

test('an unavailable AI draft preserves the unsaved summary', async ({ page, bundle }) => {
  await mount(page, bundle, saved)
  await page.getByLabel(t.narrative).fill(edited)
  await page.route('**/ai-narrative', route => route.fulfill({ json: { polished: false, code: 'ai_unavailable', narrative: saved.narrative } }))
  await page.getByRole('button', { name: t.ai_draft }).click()
  await expect(page.getByText(t.ai_draft_unavailable)).toBeVisible()
  await expect(page.getByLabel(t.narrative)).toHaveValue(edited)
})

for (const change of ['summary', 'language'] as const) {
  test(`changing the ${change} prevents a late AI draft from replacing the text`, async ({ page, bundle }) => {
    await mount(page, bundle, saved)
    const finish = Promise.withResolvers<void>()
    await page.route('**/ai-narrative', async route => {
      await finish.promise
      await route.fulfill({ json: { polished: true, code: 'ai_polished', narrative: generated, versionId: saved.versionId } })
    })
    const sent = page.waitForRequest('**/ai-narrative')
    await page.getByRole('button', { name: t.ai_draft }).click()
    await sent
    try {
      if (change === 'summary') await page.getByLabel(t.narrative).fill(edited)
      else await page.getByLabel(t.language).selectOption('zh-HK')
    } finally { finish.resolve() }
    await expect(page.getByRole('button', { name: t.ai_draft })).toBeEnabled()
    await expect(page.getByLabel(t.narrative)).toHaveValue(change === 'summary' ? edited : saved.narrative)
    await expect(page.getByRole('status')).toHaveText(t.ai_draft_superseded)
  })
}

test('a newer saved version updates the clean editor and supersedes a pending AI draft', async ({ page, bundle }) => {
  await mount(page, bundle, saved)
  const finish = Promise.withResolvers<void>()
  await page.route('**/ai-narrative', async route => {
    await finish.promise
    await route.fulfill({ json: { polished: true, code: 'ai_polished', narrative: generated, versionId: saved.versionId } })
  })
  const latest = { ...saved, versionId: 'v2', locale: 'zh-HK', narrative: '這是更新後的摘要。' }
  await page.route('**/list-data', route => route.fulfill({ json: latest }))
  const sent = page.waitForRequest('**/ai-narrative')
  await page.getByRole('button', { name: t.ai_draft }).click()
  await sent
  try {
    await page.getByRole('button', { name: 'Refresh rows' }).click()
    await expect(page.getByLabel(t.language)).toHaveValue(latest.locale)
  } finally { finish.resolve() }
  await expect(page.getByRole('status')).toHaveText(t.ai_draft_superseded)
  await expect(page.getByLabel(t.narrative)).toHaveValue(latest.narrative)
})

test('a stale AI request refreshes the saved draft and keeps the editor text', async ({ page, bundle }) => {
  await mount(page, bundle, saved)
  const drafts: unknown[] = []
  await page.route('**/ai-narrative', route => {
    drafts.push(route.request().postDataJSON())
    return route.fulfill({ status: 409, json: { error: 'STALE_VERSION' } })
  })
  await page.route('**/list-data', route => route.fulfill({ json: { ...saved, versionId: 'v2', narrative: 'Newly saved report.', shareUrl: null } }))
  await page.getByLabel(t.narrative).fill(edited)
  await page.getByRole('button', { name: t.ai_draft }).click()
  await expect(page.getByText(t.not_shared, { exact: true })).toBeVisible()
  await expect(page.getByText(t.ai_draft_superseded)).toBeVisible()
  await expect(page.getByLabel(t.narrative)).toHaveValue(edited)
  expect(drafts).toEqual([{ locale: 'en', versionId: 'v1' }])
})

test('ignores a successful receipt for a different version', async ({ page, bundle }) => {
  await mount(page, bundle, saved)
  await page.route('**/ai-narrative', route => route.fulfill({ json: { polished: true, code: 'ai_polished', narrative: generated, versionId: 'v2' } }))
  await page.getByLabel(t.narrative).fill(edited)
  await page.getByRole('button', { name: t.ai_draft }).click()
  await expect(page.getByRole('alert')).toHaveText(t.ai_draft_invalid)
  await expect(page.getByLabel(t.narrative)).toHaveValue(edited)
})

test('shows when an accepted AI draft was based on a prior saved version', async ({ page, bundle }) => {
  await mount(page, bundle, saved)
  await page.route('**/ai-narrative', route => route.fulfill({ json: { polished: true, code: 'ai_polished', narrative: generated, versionId: saved.versionId } }))
  await page.getByRole('button', { name: t.ai_draft }).click()
  await expect(page.getByLabel(t.narrative)).toHaveValue(generated)
  await page.route('**/list-data', route => route.fulfill({ json: { ...saved, versionId: 'v2', narrative: 'Newly saved report.' } }))
  await page.getByRole('button', { name: 'Refresh rows' }).click()
  await expect(page.getByText(t.ai_draft_superseded)).toBeVisible()
  await expect(page.getByLabel(t.narrative)).toHaveValue(generated)
})

test('the first save waits for the stored default before allowing another save', async ({ page, bundle }) => {
  await mount(page, bundle, { ...saved, versionId: null, narrative: null, shareUrl: null })
  const writes: unknown[] = []
  const refresh = Promise.withResolvers<void>()
  await page.route('**/report', route => {
    writes.push(route.request().postDataJSON())
    return route.fulfill({ status: 201, json: { reportId: 'r1', versionNumber: 1 } })
  })
  await page.route('**/list-data', async route => {
    await refresh.promise
    await route.fulfill({ json: saved })
  })
  const refreshing = page.waitForRequest('**/list-data')
  const save = page.getByRole('button', { name: t.save })
  await save.click()
  try {
    await refreshing
    await expect(save).toBeDisabled()
    await expect(page.getByLabel(t.narrative)).not.toBeEditable()
    await expect(page.getByLabel(t.language)).toBeDisabled()
    await page.locator('form').evaluate((form: HTMLFormElement) => form.requestSubmit())
  } finally { refresh.resolve() }
  await expect(page.getByLabel(t.narrative)).toHaveValue(saved.narrative)
  await expect(save).toBeEnabled()
  expect(writes).toEqual([{ locale: 'en', baseVersionId: null }])
})

test('a lost save response refreshes the version and keeps the local text for comparison', async ({ page, bundle }) => {
  await mount(page, bundle, saved)
  let writes = 0
  await page.route('**/report', route => { writes++; return route.abort('connectionreset') })
  await page.route('**/list-data', route => route.fulfill({ json: { ...saved, versionId: 'v3', narrative: 'A newer stored draft.', shareUrl: null } }))
  await page.getByLabel(t.narrative).fill(edited)
  await page.getByRole('button', { name: t.save }).click()
  await expect(page.getByText(t.not_shared, { exact: true })).toBeVisible()
  await expect(page.getByRole('alert')).toHaveText(t.save_conflict)
  await expect(page.getByLabel(t.narrative)).toHaveValue(edited)
  expect(writes).toBe(1)
})

test('a conflicting save keeps edits and requires an explicit choice before trying again', async ({ page, bundle }) => {
  await mount(page, bundle, saved)
  const submissions: unknown[] = []
  const latest = { ...saved, versionId: 'v2', narrative: 'Saved in another tab.', shareUrl: null }
  await page.route('**/list-data', route => route.fulfill({ json: latest }))
  await page.route('**/report', async route => {
    submissions.push(route.request().postDataJSON())
    if (submissions.length === 1) return route.fulfill({ status: 409, json: { error: 'STALE_VERSION' } })
    await page.route('**/list-data', refreshed => refreshed.fulfill({ json: { ...latest, versionId: 'v3', narrative: edited } }))
    return route.fulfill({ status: 201, json: { reportId: 'r1', versionNumber: 3 } })
  })
  const summary = page.getByLabel(t.narrative)
  const save = page.getByRole('button', { name: t.save, exact: true })
  await summary.fill(edited)
  await save.click()
  await expect(page.getByText(t.not_shared, { exact: true })).toBeVisible()
  await expect(summary).toHaveValue(edited)
  await expect(save).toBeDisabled()
  await page.locator('form').evaluate((form: HTMLFormElement) => form.requestSubmit())
  expect(submissions).toEqual([{ locale: 'en', narrative: edited, baseVersionId: 'v1' }])
  await page.getByRole('button', { name: t.keep_edits }).click()
  await expect(summary).toHaveValue(edited)
  await save.click()
  await expect(save).toBeEnabled()
  expect(submissions).toEqual([
    { locale: 'en', narrative: edited, baseVersionId: 'v1' },
    { locale: 'en', narrative: edited, baseVersionId: 'v2' },
  ])
})

test('a refresh detects stale edits and lets the editor load the saved summary', async ({ page, bundle }) => {
  await mount(page, bundle, saved)
  const latest = { ...saved, versionId: 'v2', narrative: 'Updated by another editor.', locale: 'zh-HK' }
  await page.route('**/list-data', route => route.fulfill({ json: latest }))
  const summary = page.getByLabel(t.narrative)
  await summary.fill(edited)
  await page.getByRole('button', { name: 'Refresh rows' }).click()
  await expect(summary).toHaveValue(edited)
  await expect(page.getByRole('button', { name: t.save, exact: true })).toBeDisabled()
  await page.getByRole('button', { name: t.use_saved_draft }).click()
  await expect(summary).toHaveValue(latest.narrative)
  await expect(page.getByLabel(t.language)).toHaveValue('zh-HK')
})

test('clearing a saved summary gives a validation error without creating a version', async ({ page, bundle }) => {
  await mount(page, bundle, saved)
  let writes = 0
  await page.route('**/report', route => { writes++; return route.fulfill({ status: 201, json: { reportId: 'r1', versionNumber: 2 } }) })
  await page.route('**/list-data', route => route.fulfill({ json: saved }))
  await page.getByLabel(t.narrative).fill('   ')
  await page.getByRole('button', { name: t.save }).click()
  await expect(page.getByRole('alert')).toHaveText(t.invalid_narrative)
  expect(writes).toBe(0)
})

test('a publish conflict refreshes the reviewed version and preserves the unsaved wording', async ({ page, bundle }) => {
  await mount(page, bundle, saved)
  const submissions: unknown[] = []
  await page.route('**/publish', route => {
    submissions.push(route.request().postDataJSON())
    return route.fulfill({ status: 409, json: { error: 'STALE_VERSION' } })
  })
  await page.route('**/list-data', route => route.fulfill({ json: { ...saved, versionId: 'v2', narrative: 'New from another editor.', shareUrl: null } }))
  await page.getByLabel(t.narrative).fill(edited)
  await page.getByRole('button', { name: t.publish_latest }).click()
  await expect(page.getByRole('alert').filter({ hasText: t.stale })).toBeVisible()
  await expect(page.getByRole('alert').filter({ hasText: t.save_conflict })).toBeVisible()
  await expect(page.getByText(t.not_shared, { exact: true })).toBeVisible()
  await expect(page.getByLabel(t.narrative)).toHaveValue(edited)
  expect(submissions).toEqual([{ versionId: 'v1', shareVersion: 1 }])
})

test('a sharing conflict on withdrawal shows the newly published link', async ({ page, bundle }) => {
  await mount(page, bundle, saved)
  const seen: unknown[] = []
  const latest = { ...saved, publishedVersionId: 'v1', shareVersion: 3, shareUrl: '/en/r/new-live' }
  await page.route('**/revoke', route => {
    seen.push(route.request().postDataJSON())
    return route.fulfill({ status: 409, json: { error: 'SHARING_CHANGED' } })
  })
  await page.route('**/list-data', route => route.fulfill({ json: latest }))
  await page.getByRole('button', { name: t.revoke }).click()
  await expect(page.getByRole('alert')).toHaveText(t.sharing_changed)
  await expect(page.getByRole('textbox', { name: t.share_link })).toHaveValue(latest.shareUrl)
  expect(seen).toEqual([{ publishedVersionId: 'v0', shareVersion: 1 }])
})

test('revoking a monthly report hides its share link until the refreshed page arrives', async ({ page, bundle }) => {
  await mount(page, bundle, saved)
  const refresh = Promise.withResolvers<void>()
  await page.route('**/revoke', route => route.fulfill({ json: { revoked: true } }))
  await page.route('**/list-data', async route => {
    await refresh.promise
    await route.fulfill({ json: { ...saved, shareUrl: null } })
  })
  const refreshing = page.waitForRequest('**/list-data')
  const revoke = page.getByRole('button', { name: t.revoke })
  await revoke.click()
  try {
    await refreshing
    await expect(revoke).toBeDisabled()
    await expect(page.getByRole('textbox', { name: t.share_link })).toHaveCount(0)
  } finally { refresh.resolve() }
  await expect(page.getByText(t.not_shared, { exact: true })).toBeVisible()
})
