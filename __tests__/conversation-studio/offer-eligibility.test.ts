import { describe, expect, it, vi } from 'vitest'
import { createSection, inspectHtml, reviewOffer } from '@/lib/conversation-studio/page-inspection'

vi.mock('server-only', () => ({}))

const url = 'https://food.example/trial'
const intent = 'How do I order my first trial pack?'
const inspect = (html: string) => inspectHtml(html, url, intent)
const home = inspectHtml('<main><h2>Start your trial</h2><p>Select a pack.</p></main>', 'https://food.example/', intent)
const base = '<h1>Trial pack</h1><p>The first trial pack is free, one per household.</p><p>Delivery costs HK$40.</p>'

describe('eligibility in published offer evidence', () => {
  it.each([
    ['Eligibility', 'Only available to registered members in Hong Kong.'],
    ['申請資格', '只限已登記的香港會員。'],
  ])('includes %s and detects a change to a subordinate restriction', (heading, terms) => {
    const page = (age: number) => inspect(`<main>${base}<h2>${heading}</h2><p>${terms}</p><p>Proof of address applies.</p><h3>Age</h3><p>${age} or older.</p></main>`)
    const section = createSection(home, page(18), intent)!
    expect(section.passages).toContain(`${heading}: ${terms} Proof of address applies.`)
    expect(section.passages).toContain('Age: 18 or older.')
    expect(reviewOffer(page(18), section).state).toBe('current')
    expect(reviewOffer(page(21), section).state).toBe('changed')
  })

  it('stops approval if a short FAQ or separate section leaves eligibility unaccounted for', () => {
    const section = createSection(home, inspect(base), intent)!
    const eligibility = '<section><h2>Eligibility</h2><p>Registered residents only.</p></section>'
    for (const faq of ['', `<details><summary>${intent}</summary><p>Choose one trial pack.</p></details>`]) {
      const changed = inspect(`<main>${base}${faq}${eligibility}</main>`)
      expect(createSection(home, changed, intent)).toBeNull()
      expect(reviewOffer(changed, section).state).toBe('unresolved')
    }
  })
})
