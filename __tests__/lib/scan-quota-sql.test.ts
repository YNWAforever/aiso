import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { consumeAuthenticatedScanQuota, readAuthenticatedScanQuota, releaseAuthenticatedScanQuota } from '@/lib/security/authenticated-scan-quota'

let pg: PGlite
vi.mock('@/lib/db', () => ({
  db: () => async (parts: TemplateStringsArray, ...values: unknown[]) => {
    const text = parts.reduce((query, part, index) => `${query}$${index}${part}`)
    return (await pg.query(text, values)).rows
  },
}))

const accountId = '20000000-0000-4000-8000-000000000001'
beforeAll(async () => {
  pg = await PGlite.create()
  await pg.exec("set time zone 'America/Los_Angeles'; create table accounts (id uuid primary key)")
  await pg.query('insert into accounts values ($1)', [accountId])
  await pg.exec(readFileSync('supabase/migrations/025_authenticated_scan_quotas.sql', 'utf8'))
})
beforeEach(async () => { await pg.exec('truncate authenticated_scan_monthly_usage') })
afterAll(async () => { await pg.close() })

it('restores the first reservation to an empty month', async () => {
  const reservation = await consumeAuthenticatedScanQuota(accountId)
  expect(reservation.remaining).toBe(2)
  expect(await releaseAuthenticatedScanQuota(accountId, reservation.resetAt)).toBe(3)
  expect(await readAuthenticatedScanQuota(accountId)).toEqual({ limit: 3, remaining: 3 })
  expect((await pg.query('select * from authenticated_scan_monthly_usage')).rows).toHaveLength(0)
})

it('rejects excess attempts and makes one refunded scan immediately available', async () => {
  const attempts = await Promise.all(Array.from({ length: 8 }, () => consumeAuthenticatedScanQuota(accountId)))
  expect(attempts.filter(({ allowed }) => allowed)).toHaveLength(3)
  const denied = attempts.find(({ allowed }) => !allowed)!
  expect(denied).toEqual({ allowed: false, remaining: 0, resetAt: attempts[0].resetAt })
  expect((await pg.query('select request_count from authenticated_scan_monthly_usage')).rows).toEqual([{ request_count: 3 }])
  expect(await releaseAuthenticatedScanQuota(accountId, attempts[0].resetAt)).toBe(1)
  expect(await consumeAuthenticatedScanQuota(accountId)).toEqual({ ...denied, allowed: true })
})

it('refunds the reserved UTC month and handles counts inflated by historical rejections', async () => {
  const resetAt = Date.parse('2026-01-01T00:00:00Z') / 1000
  await pg.query(`insert into authenticated_scan_monthly_usage values ($1, '2025-12-01', 9), ($1, '2026-01-01', 2)`, [accountId])
  expect(await releaseAuthenticatedScanQuota(accountId, resetAt)).toBe(1)
  const result = await pg.query('select month_start::text, request_count from authenticated_scan_monthly_usage order by month_start')
  expect(result.rows).toEqual([
    { month_start: '2025-12-01', request_count: 2 },
    { month_start: '2026-01-01', request_count: 2 },
  ])
})
