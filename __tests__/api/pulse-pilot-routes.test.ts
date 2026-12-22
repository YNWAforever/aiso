import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextResponse } from 'next/server'

vi.mock('server-only', () => ({}))
const internals = vi.hoisted(() => ({
  db: vi.fn(() => { throw new Error('database must not be touched') }),
  ledgerCron: vi.fn(),
  startCronRun: vi.fn(),
  finishCronRun: vi.fn(),
}))
vi.mock('@/lib/db', () => ({ db: internals.db }))
vi.mock('@/lib/pulse/runs/cron', () => ({ runLedgerCron: internals.ledgerCron }))
vi.mock('@/lib/cron/recordRun', () => ({ startCronRun: internals.startCronRun, finishCronRun: internals.finishCronRun }))

import { GET as cronGet } from '@/app/api/cron/pulse/route'
import { POST as pulseRun } from '@/app/api/pulse/run/route'

const BRAND_A = '20000000-0000-4000-8000-000000000001'
const BRAND_B = '20000000-0000-4000-8000-000000000002'
const OTHER = '20000000-0000-4000-8000-000000000003'
const SECRET = 'synthetic-cron-secret-1234567890'

function activePilotEnv(now = Date.now()) {
  const start = new Date(now - 60_000).toISOString()
  vi.stubEnv('PULSE_PILOT_ENABLED', '1')
  vi.stubEnv('PULSE_PILOT_CLIENT_IDS', `${BRAND_A},${BRAND_B}`)
  vi.stubEnv('PULSE_PILOT_START_AT', start)
  vi.stubEnv('PULSE_PILOT_OPENROUTER_API_KEY', 'pilot-key')
  vi.stubEnv('OPENROUTER_API_KEY', 'prod-key')
  vi.stubEnv('FEATURE_PULSE_ATTEMPTS', '1')
  vi.stubEnv('CRON_SECRET', SECRET)
}

function cronRequest(query = '', authorization = `Bearer ${SECRET}`) {
  return new Request(`http://localhost/api/cron/pulse${query}`, { headers: { authorization } })
}

function runRequest(body: unknown, secret = SECRET) {
  return new Request('http://localhost/api/pulse/run', {
    method: 'POST', headers: { 'x-cron-secret': secret, 'content-type': 'application/json' }, body: JSON.stringify(body),
  })
}

beforeEach(() => {
  vi.stubEnv('CRON_SECRET', SECRET)
  internals.db.mockClear()
  internals.ledgerCron.mockReset()
  internals.startCronRun.mockReset()
  internals.finishCronRun.mockReset()
})
afterEach(() => vi.unstubAllEnvs())

describe('Phase 8 route short-circuits', () => {
  it('cron route returns blocked without DB or cron work when paused or partially configured', async () => {
    vi.stubEnv('PULSE_COLLECTION_PAUSED', '1')
    const paused = await cronGet(cronRequest() as never)
    expect(paused.status).toBe(200)
    expect(await paused.json()).toMatchObject({ skipped: 'PULSE_COLLECTION_PAUSED', outcome: 'blocked', done: false })
    expect(internals.ledgerCron).not.toHaveBeenCalled()
    expect(internals.db).not.toHaveBeenCalled()

    vi.stubEnv('PULSE_COLLECTION_PAUSED', '0')
    vi.stubEnv('PULSE_PILOT_ENABLED', '1')
    vi.stubEnv('PULSE_PILOT_CLIENT_IDS', BRAND_A)
    const invalid = await cronGet(cronRequest() as never)
    expect(invalid.status).toBe(200)
    expect(await invalid.json()).toMatchObject({ skipped: 'PULSE_PILOT_CONFIG_INVALID', outcome: 'blocked', done: false })
    expect(internals.ledgerCron).not.toHaveBeenCalled()
  })

  it('cron route forwards only the guarded ledger path for an active pilot and never the legacy producer', async () => {
    activePilotEnv()
    internals.ledgerCron.mockResolvedValue(NextResponse.json({ ok: true, mode: 'weekly' }))
    const response = await cronGet(cronRequest() as never)
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ ok: true, mode: 'weekly' })
    expect(internals.ledgerCron).toHaveBeenCalledTimes(1)
    expect(internals.startCronRun).not.toHaveBeenCalled()
  })

  it('producer route is blocked while paused before reading the database', async () => {
    vi.stubEnv('PULSE_COLLECTION_PAUSED', '1')
    const response = await pulseRun(runRequest({ clientId: BRAND_A }) as never)
    expect(response.status).toBe(503)
    expect(await response.json()).toEqual({ error: 'PULSE_COLLECTION_PAUSED' })
    expect(internals.db).not.toHaveBeenCalled()
  })

  it('producer route denies a non-cohort client during an active pilot before any DB lookup', async () => {
    activePilotEnv()
    const response = await pulseRun(runRequest({ clientId: OTHER }) as never)
    expect(response.status).toBe(403)
    expect(await response.json()).toEqual({ error: 'PULSE_PILOT_SCOPE_DENIED' })
    expect(internals.db).not.toHaveBeenCalled()
  })

  it('keeps authentication ahead of the gate', async () => {
    vi.stubEnv('PULSE_COLLECTION_PAUSED', '1')
    const response = await pulseRun(runRequest({ clientId: BRAND_A }, 'wrong-secret') as never)
    expect(response.status).toBe(401)
    const cron = await cronGet(cronRequest('', 'Bearer wrong') as never)
    expect(cron.status).toBe(401)
  })
})
