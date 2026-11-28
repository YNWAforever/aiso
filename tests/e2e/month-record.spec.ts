import { expect } from '@playwright/test'
import { mount, test } from '../fixtures/report-screen'
import en from '../../messages/en.json'

const month = { kind: 'month-record', month: '2026-10', pending: true } as const

for (const outcome of ['recorded', 'already recorded', 'lost response', 'partial failure'] as const) {
  test(`recording figures reconciles a ${outcome} response before unlocking the action`, async ({ page, bundle }) => {
    await mount(page, bundle, month)
    let writes = 0
    await page.route('**/months/2026-10', route => {
      writes++
      switch (outcome) {
        case 'recorded': return route.fulfill({ status: 201, json: { recorded: ['closing'] } })
        case 'already recorded': return route.fulfill({ status: 200, json: { recorded: [] } })
        case 'lost response': return route.abort('connectionreset')
        case 'partial failure': return route.fulfill({ status: 503, json: { error: 'MONTH_UNAVAILABLE' } })
      }
    })
    const finish = Promise.withResolvers<void>()
    await page.route('**/list-data', async route => {
      await finish.promise
      await route.fulfill({ json: { ...month, pending: outcome === 'partial failure' } })
    })
    const button = page.getByRole('button', { name: en.month.record })
    const refreshing = page.waitForRequest('**/list-data', { timeout: 4000 })
    await button.click()
    try {
      await refreshing
      await expect(button).toBeDisabled({ timeout: 1500 })
    } finally { finish.resolve() }
    if (outcome === 'partial failure') {
      await expect(button).toBeEnabled()
      await expect(page.getByRole('alert')).toContainText(en.month.record_failed)
    } else {
      await expect(page.getByRole('status')).toHaveText('Figures recorded')
      await expect(button).toHaveCount(0)
    }
    expect(writes).toBe(1)
  })
}
