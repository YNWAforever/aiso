import { describe, expect, it } from 'vitest'
import { filledTemplateValue } from '@/lib/conversation-studio/template-title'

const improve = 'Page to improve: [paste the page URL]. Using the latest saved scan for this brand, which checks on this page need attention? Mark anything the saved evidence cannot verify.'

describe('filledTemplateValue', () => {
  it('names a filled-in URL by its host', () => {
    expect(filledTemplateValue(improve, improve.replace('[paste the page URL]', 'https://www.example.com/'))).toBe('example.com')
    expect(filledTemplateValue(improve, improve.replace('[paste the page URL]', 'example.com/menu/'))).toBe('example.com/menu')
  })

  it('keeps short non-URL values and clips long ones', () => {
    expect(filledTemplateValue(improve, improve.replace('[paste the page URL]', 'our menu page'))).toBe('our menu page')
    expect(filledTemplateValue(improve, improve.replace('[paste the page URL]', 'x'.repeat(80)))).toBe(`${'x'.repeat(60)}…`)
  })

  it('returns null when the prompt was changed outside the placeholder, or not filled in', () => {
    expect(filledTemplateValue(improve, `${improve} Also check images.`)).toBeNull()
    expect(filledTemplateValue(improve, improve)).toBeNull()
    expect(filledTemplateValue('No placeholder here.', 'No placeholder here.')).toBeNull()
  })

  it('works for the Chinese template too', () => {
    const zh = '要改善的頁面：[貼上頁面網址]。根據此品牌最新儲存的掃描，這個頁面有哪些檢查需要處理？'
    expect(filledTemplateValue(zh, zh.replace('[貼上頁面網址]', 'https://example.com.hk/about'))).toBe('example.com.hk/about')
  })
})
