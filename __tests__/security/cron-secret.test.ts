import { describe, expect, it } from 'vitest'
import { matchesCronSecret } from '@/lib/security/cron-secret'

const secret = 'cron-secret-fixture'
const bearer = `Bearer ${secret}`

describe('cron secret comparison', () => {
  it('matches exact bearer and raw header values', () => {
    expect(matchesCronSecret(bearer, bearer)).toBe(true)
    expect(matchesCronSecret(secret, secret)).toBe(true)
  })

  it.each([null, '', secret, bearer.toLowerCase(), `${bearer}x`, `${bearer.slice(0, -1)}x`])(
    'rejects a missing or nonmatching bearer value (%j)',
    header => expect(matchesCronSecret(header, bearer)).toBe(false),
  )

  it('does not match an empty expected value', () => {
    expect(matchesCronSecret('', '')).toBe(false)
  })
})
