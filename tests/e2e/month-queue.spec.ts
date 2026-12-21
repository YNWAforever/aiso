import { expect } from '@playwright/test'
import { mount, test } from '../fixtures/report-screen'
import en from '../../messages/en.json'
import zh from '../../messages/zh-HK.json'
import type { MonthCloseState, QueueRow } from '../../lib/brand-month/queue-rules'

const row = (over: Partial<QueueRow> & Pick<QueueRow, 'clientId' | 'brandName' | 'monthlyClose'>): QueueRow => ({
  approvalsWaiting: 0, editsUnverified: 0, monthSends: 0, nearCap: false, activeQuestions: 0,
  lastPulseWeek: null, pulseOverdue: false, searchConsole: 'not_connected', lastSync: null, snapshotsPending: false,
  reportMonth: '2026-11', ...over,
})

const rows: QueueRow[] = [
  row({ clientId: 'brand-a', brandName: 'Alpha Bakery', monthlyClose: 'published' }),
  row({ clientId: 'brand-b', brandName: 'Beta Clinic', monthlyClose: 'draft' }),
  row({ clientId: 'brand-c', brandName: 'Cafe Corner', monthlyClose: 'awaiting_review' }),
  row({ clientId: 'brand-d', brandName: 'Delta Ltd', monthlyClose: 'changes_requested' }),
  row({ clientId: 'brand-e', brandName: 'Echo Studio', monthlyClose: 'not_started' }),
  row({ clientId: 'brand-f', brandName: 'Foxtrot Books', monthlyClose: 'approved' }),
  row({ clientId: 'brand-g', brandName: 'Golf Cafe', monthlyClose: 'revoked' }),
]
const byState = (state: MonthCloseState) => rows.find(item => item.monthlyClose === state)!
const WIDTHS = [{ name: 'desktop', width: 1440 }, { name: 'mobile', width: 390 }, { name: 'narrow', width: 320 }] as const

for (const lang of ['en', 'zh-HK'] as const) {
  const m = lang === 'en' ? en : zh
  for (const { name, width } of WIDTHS) {
    test(`monthly close queue names every state and one next action ${lang} ${name}`, async ({ page, bundle }) => {
      const errors: string[] = []
      page.on('pageerror', error => errors.push(error.message))
      await page.setViewportSize({ width, height: 900 })
      await mount(page, bundle, { kind: 'month-queue', lang, rows })
      await expect(page.getByRole('heading', { level: 1, name: m.monthQueue.title })).toBeVisible()
      const table = page.getByRole('table', { name: m.monthQueue.title })
      await expect(table).toBeVisible()

      for (const state of ['not_started', 'draft', 'changes_requested', 'awaiting_review', 'approved', 'published', 'revoked'] as const) {
        const item = byState(state)
        await expect(page.getByText(m.monthlyClose.states[state], { exact: true })).toBeVisible()
        const action = page.getByRole('link', { name: `${m.monthlyClose.actions[state]} · ${item.brandName}`, exact: true })
        await expect(action).toBeVisible()
        await expect(action).toHaveAttribute('href', `/${lang}/dashboard/reports/monthly/${item.clientId}?m=2026-11&view=report`)
        await expect(page.getByRole('link', { name: item.brandName, exact: true })).toHaveAttribute('href', `/${lang}/dashboard/reports/monthly/${item.clientId}?m=2026-11`)
      }

      // Attention-first ordering: operator moves before waiting/closed states.
      const order = await table.locator('tbody tr').evaluateAll(items => items.map(item => item.querySelector('a')?.textContent ?? ''))
      expect(order).toEqual(['Beta Clinic', 'Delta Ltd', 'Echo Studio', 'Foxtrot Books', 'Alpha Bakery', 'Cafe Corner', 'Golf Cafe'])

      // The responsive single table hides its header row below 640 px and stacks cells.
      const headerPosition = await table.locator('thead').evaluate(element => getComputedStyle(element).position)
      if (width < 640) expect(headerPosition).toBe('absolute')
      else expect(headerPosition).not.toBe('absolute')

      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
      if (width === 320) {
        await page.evaluate(() => { document.documentElement.style.fontSize = '200%' })
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
        await expect(page.getByRole('link', { name: `${m.monthlyClose.actions.changes_requested} · Delta Ltd`, exact: true })).toBeVisible()
      }
      const action = page.getByRole('link', { name: `${m.monthlyClose.actions.approved} · Foxtrot Books`, exact: true })
      await action.focus()
      expect(await action.evaluate(element => element === document.activeElement)).toBe(true)
      expect(errors).toEqual([])
    })
  }

  test(`monthly close queue states all-clear and no-brand cases honestly ${lang}`, async ({ page, bundle }) => {
    const m = lang === 'en' ? en : zh
    await mount(page, bundle, { kind: 'month-queue', lang, rows: [
      row({ clientId: 'brand-a', brandName: 'Alpha Bakery', monthlyClose: 'published' }),
      row({ clientId: 'brand-c', brandName: 'Cafe Corner', monthlyClose: 'awaiting_review' }),
    ] })
    await expect(page.getByRole('status')).toHaveText(m.monthQueue.all_clear)
    await mount(page, bundle, { kind: 'month-queue', lang, rows: [] })
    await expect(page.getByText(m.monthQueue.empty)).toBeVisible()
    await expect(page.getByRole('table')).toHaveCount(0)
  })
}
