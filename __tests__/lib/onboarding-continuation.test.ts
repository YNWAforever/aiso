import { describe, expect, it } from 'vitest'
import { safeReturnTo } from '@/lib/auth-return-to'
import { stepAfterName, workspaceAfterSetup } from '@/lib/onboarding/continuation'

const clientId = '11111111-1111-4111-8111-111111111111'
const scanId = '22222222-2222-4222-8222-222222222222'

describe('onboarding continuation targets', () => {
  it.each([
    ['en', clientId, scanId, `/en/dashboard/${clientId}?scanId=${scanId}`],
    ['zh-HK', clientId, scanId, `/zh-HK/dashboard/${clientId}?scanId=${scanId}`],
  ])('builds the canonical brand Home with the associated scan in %s', (lang, client, scan, expected) => {
    expect(workspaceAfterSetup(lang, client, scan)).toBe(expected)
  })

  it('omits an absent or malformed scan and refuses malformed brand IDs', () => {
    expect(workspaceAfterSetup('en', clientId, null)).toBe(`/en/dashboard/${clientId}`)
    expect(workspaceAfterSetup('zh-HK', clientId, 'not-a-scan')).toBe(`/zh-HK/dashboard/${clientId}`)
    expect(workspaceAfterSetup('en', 'not-a-brand', scanId)).toBe('/en/dashboard')
  })

  it.each([
    ['en', `/en/dashboard/${clientId}?scanId=${scanId}`],
    ['zh-HK', `/zh-HK/dashboard/${clientId}?scanId=${scanId}`],
  ] as const)('returns to the selected brand and scan after authentication in %s', (lang, target) => {
    expect(workspaceAfterSetup(lang, clientId, scanId)).toBe(target)
    expect(safeReturnTo(target, lang)).toBe(target)
    expect(safeReturnTo(`${target}&access_token=secret`, lang)).toBe(target)
  })

  it('drops ambiguous or cross-route workspace context at authentication', () => {
    expect(safeReturnTo(`/en/dashboard/${clientId}?scanId=${scanId}&scanId=${clientId}`, 'en'))
      .toBe(`/en/dashboard/${clientId}`)
    expect(safeReturnTo(`/en/dashboard/${clientId}?step=overview&scanId=${scanId}&access_token=secret`, 'en'))
      .toBe(`/en/dashboard/${clientId}?step=overview&scanId=${scanId}`)
  })
})

describe('choosing the step after the brand name', () => {
  it('skips the website step only for a valid unchanged scanned site', () => {
    expect(stepAfterName('example.hk', 'example.hk', true)).toBe(3)
    expect(stepAfterName('https://Example.hk/path', 'example.hk', true)).toBe(3)
    expect(stepAfterName('example.hk', 'other.hk', true)).toBe(2)
    expect(stepAfterName('example.hk', '', true)).toBe(2)
    expect(stepAfterName('example.hk', 'example.hk', false)).toBe(2)
  })

  it('keeps the website step when either site is missing or invalid', () => {
    expect(stepAfterName('', '', true)).toBe(2)
    expect(stepAfterName('not a domain', 'not a domain', true)).toBe(2)
    expect(stepAfterName('example.hk', 'not a domain', true)).toBe(2)
  })
})
