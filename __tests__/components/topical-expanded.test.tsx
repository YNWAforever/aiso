import { describe, expect, it, vi } from 'vitest'
import { ExpandableCheckItem } from '@/components/ExpandableCheckItem'
import { getCheckExplanations } from '@/lib/checkExplanations'
import { renderWithIntl } from '../helpers/intl'

vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useState: () => [true, vi.fn()],
}))

describe.each(['en', 'zh-HK'] as const)('expanded topical guidance in %s', language => {
  it.each(['pass', 'warn', 'fail'] as const)('does not turn an inferred %s into a definitive finding', status => {
    const explanation = getCheckExplanations(language).c19_topical_authority
    const html = renderWithIntl(<ExpandableCheckItem
      label="C19" explanation={explanation} message="URL estimate"
      result={{ status, message: `topical_authority_${status}`, details: '987 orphan pages', diagnostic: { collection: 'partial', reason: 'inferred-only' } }}
    />, language)
    expect(html).toContain(explanation.question)
    expect(html).not.toContain(explanation.fix[status])
    expect(html).not.toMatch(/987|orphan|Strong topical cluster structure detected|偵測到穩健的主題群組結構/)
    expect(html).toContain(language === 'en' ? 'URL paths alone' : '單憑網址路徑')
  })

  it('keeps the recorded explanation for an observed pass', () => {
    const explanation = getCheckExplanations(language).c19_topical_authority
    const html = renderWithIntl(<ExpandableCheckItem
      label="C19" explanation={explanation} message="Observed"
      result={{ status: 'pass', message: 'topical_authority_pass', diagnostic: { collection: 'complete' } }}
    />, language)
    expect(html).toContain(explanation.fix.pass)
    expect(html).not.toContain(language === 'en' ? 'URL paths alone' : '單憑網址路徑')
  })
})
