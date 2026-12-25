import { beforeEach, describe, expect, it, vi } from 'vitest'

const queries: string[] = []
let nextResults: unknown[][] = []

const sqlMock = vi.fn((strings: TemplateStringsArray) => {
  queries.push(strings.join('?'))
  const result = nextResults.shift()
  if (result instanceof Error) return Promise.reject(result)
  return Promise.resolve(result ?? [])
})

vi.mock('@/lib/db', () => ({ db: () => sqlMock }))

const stripeMock = vi.hoisted(() => ({
  create: vi.fn(),
}))
const meterConfig = vi.hoisted(() => ({ priceId: 'price_metered', eventName: 'fix_pack_generated' }))

vi.mock('@/lib/stripe', () => ({
  stripe: { v2: { billing: { meterEvents: { create: stripeMock.create } } } },
  fixPackMeterConfig: () => meterConfig,
}))

import {
  FIX_METER_IDENTIFIER_PREFIX,
  fixMeterIdentifier,
  reportFixPackUsage,
  retryFixPackUsage,
} from '@/lib/billing/usage'

const LEDGER_ROW = {
  id: 'ev-1',
  state: 'pending',
  attempts: 0,
  identifier: `${FIX_METER_IDENTIFIER_PREFIX}fp-1`,
  customer_id: 'cus_1',
  created_at: '2026-05-31T23:58:00.000Z',
}

beforeEach(() => {
  vi.clearAllMocks()
  queries.length = 0
  nextResults = []
  meterConfig.priceId = 'price_metered'
  meterConfig.eventName = 'fix_pack_generated'
  stripeMock.create.mockResolvedValue({ identifier: 'stripe-evt' })
})

describe('fixMeterIdentifier', () => {
  it('mints a stable identifier from the fix pack id', () => {
    expect(fixMeterIdentifier('fp-1')).toBe('fixbilling:fp-1')
    expect(fixMeterIdentifier('fp-1')).toBe(fixMeterIdentifier('fp-1'))
  })
})

describe('reportFixPackUsage', () => {
  it('sends the meter event and marks the row reported', async () => {
    nextResults = [[LEDGER_ROW], [{ id: 'ev-1' }]]
    await expect(reportFixPackUsage('ev-1')).resolves.toBe('reported')

    expect(stripeMock.create).toHaveBeenCalledWith({
      event_name: 'fix_pack_generated',
      identifier: 'fixbilling:fp-1',
      timestamp: LEDGER_ROW.created_at,
      payload: { stripe_customer_id: 'cus_1', value: '1' },
    })
    const update = queries[1]!
    expect(update).toMatch(/update fix_billing_events/i)
    expect(update).toMatch(/state = 'reported'/i)
  })

  it('fails closed when the Stripe meter is not configured, without charging', async () => {
    meterConfig.priceId = ''
    nextResults = [[LEDGER_ROW], []]
    await expect(reportFixPackUsage('ev-1')).resolves.toBe('failed')

    expect(stripeMock.create).not.toHaveBeenCalled()
    const [, ...params] = sqlMock.mock.calls[1]!
    expect(params).toContain('STRIPE_CONFIG_MISSING')
  })

  it('records a failed meter event instead of throwing at the caller', async () => {
    stripeMock.create.mockRejectedValue(new Error('network down'))
    nextResults = [[LEDGER_ROW], []]
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)

    await expect(reportFixPackUsage('ev-1')).resolves.toBe('failed')
    expect(stripeMock.create).toHaveBeenCalledTimes(1)
    expect(queries[1]).toMatch(/state = 'failed'/i)
    consoleError.mockRestore()
  })

  it('is idempotent: a reported row is never sent again', async () => {
    nextResults = [[{ ...LEDGER_ROW, state: 'reported' }]]
    await expect(reportFixPackUsage('ev-1')).resolves.toBe('skipped')
    expect(stripeMock.create).not.toHaveBeenCalled()
    expect(queries).toHaveLength(1)
  })

  it('skips a missing row rather than inventing a charge', async () => {
    nextResults = [[]]
    await expect(reportFixPackUsage('ev-missing')).resolves.toBe('skipped')
    expect(stripeMock.create).not.toHaveBeenCalled()
  })
})

describe('retryFixPackUsage', () => {
  it('returns not_found for an unknown row', async () => {
    nextResults = [[]]
    await expect(retryFixPackUsage('ev-missing')).resolves.toEqual({ status: 'not_found' })
  })

  it('acknowledges a row that already reached Stripe', async () => {
    nextResults = [[{ id: 'ev-1', state: 'reported', attempts: 1, created_at: new Date().toISOString() }]]
    await expect(retryFixPackUsage('ev-1')).resolves.toEqual({ status: 'reported' })
    expect(stripeMock.create).not.toHaveBeenCalled()
  })

  it.each(['reported', 'failed'])('returns the persisted %s result after a competing update', async state => {
    const row = { ...LEDGER_ROW, state: 'pending', created_at: new Date().toISOString() }
    nextResults = [[row], [row], [], [{ state }]]
    if (state === 'failed') stripeMock.create.mockRejectedValueOnce(new Error('provider unavailable'))
    await expect(retryFixPackUsage('ev-1')).resolves.toEqual({ status: state })
  })

  it('refuses a row older than the 24-hour identifier window', async () => {
    const old = new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString()
    nextResults = [[{ id: 'ev-1', state: 'failed', attempts: 1, created_at: old }]]
    await expect(retryFixPackUsage('ev-1')).resolves.toEqual({ status: 'retry_window_elapsed' })
    expect(stripeMock.create).not.toHaveBeenCalled()
  })

  it('refuses a row that exhausted its attempts', async () => {
    nextResults = [[{ id: 'ev-1', state: 'failed', attempts: 10, created_at: new Date().toISOString() }]]
    await expect(retryFixPackUsage('ev-1')).resolves.toEqual({ status: 'attempts_exhausted' })
  })

  it('reports May usage at its original timestamp when retried in June', async () => {
    vi.spyOn(Date, 'now').mockReturnValueOnce(Date.parse('2026-06-01T00:02:00Z'))
    nextResults = [
      [{ ...LEDGER_ROW, state: 'failed', attempts: 1 }],
      [LEDGER_ROW],
      [{ id: 'ev-1' }],
    ]
    await expect(retryFixPackUsage('ev-1')).resolves.toEqual({ status: 'reported' })
    expect(stripeMock.create).toHaveBeenCalledWith(expect.objectContaining({ timestamp: LEDGER_ROW.created_at, identifier: LEDGER_ROW.identifier }))
    vi.restoreAllMocks()
  })
})
