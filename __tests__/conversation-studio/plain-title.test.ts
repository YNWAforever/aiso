import { describe, expect, it } from 'vitest'
import { plainWorkTitle } from '@/lib/conversation-studio/plain-title'

describe('plainWorkTitle', () => {
  it('replaces a title that only names a raw check key with the check name', () => {
    expect(plainWorkTitle('Review website check: c10_headings', 'en')).toBe('Review heading structure')
  })

  it('replaces a raw key inside a longer title', () => {
    expect(plainWorkTitle('Fix c10_headings on the pricing page', 'en')).toBe('Fix Review heading structure on the pricing page')
  })

  it('leaves titles without a check key, and unknown keys, unchanged', () => {
    expect(plainWorkTitle('Pricing page FAQ', 'en')).toBe('Pricing page FAQ')
    expect(plainWorkTitle('Review website check: c99_unknown', 'en')).toBe('Review website check: c99_unknown')
  })

  it('uses the Chinese check name in zh-HK', () => {
    expect(plainWorkTitle('Review website check: c10_headings', 'zh-HK')).not.toMatch(/c10_headings/)
  })
})
