import { describe, expect, it } from 'vitest'
import {
  EMAIL_DAY1, EMAIL_DAY5, EMAIL_DAY7, EMAIL_DAY10,
  daysSinceTrialStart, pendingTrialEmails,
} from '@/lib/trial-emails'

// A little past the exact N-day mark, so the floor in daysSinceTrialStart
// cannot land one short due to the few milliseconds the test itself takes.
function daysAgo(n: number): Date {
  return new Date(Date.now() - n * 24 * 60 * 60 * 1000 - 60_000)
}

describe('daysSinceTrialStart', () => {
  it('accepts a Date, as the Neon driver returns for a timestamptz', () => {
    expect(daysSinceTrialStart(daysAgo(5))).toBe(5)
  })

  it('accepts an ISO string, as Supabase-era rows and test fixtures carry', () => {
    expect(daysSinceTrialStart(daysAgo(7).toISOString())).toBe(7)
  })

  it('is 0 on the day the trial starts', () => {
    expect(daysSinceTrialStart(new Date())).toBe(0)
  })
})

describe('pendingTrialEmails', () => {
  const appUrl = 'https://app.example.com'

  it.each([
    [0, 7, null], [1, 6, EMAIL_DAY1], [5, 2, EMAIL_DAY5], [6, 1, EMAIL_DAY7],
    [7, 0, null], [8, -1, null], [11, -4, EMAIL_DAY10], [11, 1, EMAIL_DAY7],
  ])('uses the recorded expiry at age %s with %s days remaining', (age, remaining, bit) => {
    const due = pendingTrialEmails(age!, 0, appUrl, remaining!, null)
    expect(due.map(email => email.bit)).toEqual(bit ? [bit] : [])
    if (bit) {
      expect(due[0].text).toContain(appUrl)
      expect(pendingTrialEmails(age!, bit, appUrl, remaining!, null)).toEqual([])
    }
  })
  it('offers a saved pack only when its result is accessible', () => {
    const path = '/en/dashboard/brand/result/scan'
    expect(pendingTrialEmails(1, 0, appUrl, 6, path)[0].text).toContain(appUrl + path)
    expect(pendingTrialEmails(1, 0, appUrl, 6, null)[0].text).toContain('Run a site scan')
  })
  it('quotes the catalog price on the final day', async () => {
    const { getPlanDefinition } = await import('@/lib/plans/catalog')
    expect(pendingTrialEmails(6, 0, appUrl, 1, null)[0].text).toContain(`$${getPlanDefinition('basic').monthlyPriceUsd}/month`)
  })
})
