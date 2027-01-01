import { afterEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_INVOICE_DAYS_UNTIL_DUE, invoiceDaysUntilDue } from '@/lib/stripe'

afterEach(() => vi.unstubAllEnvs())

describe('invoiceDaysUntilDue', () => {
  it.each([['1', 1], ['90', 90], [' 21 ', 21]])('accepts %j as %i days', (value, days) => {
    vi.stubEnv('STRIPE_INVOICE_DAYS_UNTIL_DUE', value)
    expect(invoiceDaysUntilDue()).toBe(days)
  })

  it.each([undefined, '', '0', '91', '-21', '21days', '21.5', '2e1', '+21'])(
    'uses the default for an unset or invalid value (%j)',
    value => {
      vi.stubEnv('STRIPE_INVOICE_DAYS_UNTIL_DUE', value)
      expect(invoiceDaysUntilDue()).toBe(DEFAULT_INVOICE_DAYS_UNTIL_DUE)
    },
  )
})
