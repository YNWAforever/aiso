import { plainExcerpt } from '@/lib/conversation-studio/plain-text'

describe('plainExcerpt', () => {
  it('keeps the words and drops heading, emphasis, code and link syntax', () => {
    expect(plainExcerpt('### Best picks\nTry **Acme Bakery** or _Crumb_ — see [their menu](https://acme.test) and `sourdough`.'))
      .toBe('Best picks\nTry Acme Bakery or Crumb — see their menu and sourdough.')
  })

  it('reads a table as its cells, without the separator row', () => {
    expect(plainExcerpt('| Brand | Mentions |\n|---|:---:|\n| Acme | 3 |')).toBe('Brand · Mentions\nAcme · 3')
  })

  it('removes markers left open by clipping and leaves plain text alone', () => {
    expect(plainExcerpt('The top choice is **Acme Bak…')).toBe('The top choice is Acme Bak…')
    expect(plainExcerpt('2 * 3 = 6 and snake_case_name stay')).toBe('2 * 3 = 6 and snake_case_name stay')
  })
})
