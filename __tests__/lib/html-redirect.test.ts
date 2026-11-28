import { describe, expect, it } from 'vitest'
import { readImmediateHtmlRedirect, visibleText } from '@/lib/security/html-redirect'

const page = new URL('https://www.cice.edu.hk/')
const stub = (content: string, extra = '') =>
  `<html><head><meta http-equiv="refresh" content="${content}" />${extra}</head><body></body></html>`

describe('visibleText', () => {
  it('drops scripts, styles, comments and tags', () => {
    expect(visibleText('<style>a{}</style><!-- secret --><p>Course   text</p><script>track()</script>')).toBe('Course text')
  })
})

describe('readImmediateHtmlRedirect', () => {
  it('follows the stub an ASP.NET root answers with', () => {
    expect(readImmediateHtmlRedirect(stub('0; URL=default.aspx'), page)?.href)
      .toBe('https://www.cice.edu.hk/default.aspx')
  })

  it.each([
    ['an absolute same-origin destination', '0; url=https://www.cice.edu.hk/about', 'https://www.cice.edu.hk/about'],
    ['quoted and unquoted forms', "0;URL='/about_us.aspx'", 'https://www.cice.edu.hk/about_us.aspx'],
  ])('resolves %s', (_label, content, expected) => {
    expect(readImmediateHtmlRedirect(stub(content), page)?.href).toBe(expected)
  })

  it.each([
    ['a page that carries readable text of its own', stub('0; url=/landing') + '<p>Courses for adult learners in Hong Kong.</p>'],
    ['a delayed refresh, which is a notice rather than a stub', stub('5; url=/landing')],
    ['a refresh without a URL', stub('0')],
    ['two refreshes, which do not agree', stub('0; url=/a', '<meta http-equiv="refresh" content="0; url=/b">')],
    ['a <base> that would move a relative destination', stub('0; url=/a', '<base href="https://other.example/">')],
    ['a destination carrying credentials', stub('0; url=https://user:secret@www.cice.edu.hk/about')],
    ['a destination carrying a query string', stub('0; url=/account?invite=fixture')],
    ['a loop back to the same page', stub('0; url=/')],
    ['a fragment-only destination', stub('0; url=/#top')],
    ['no refresh at all', '<html><head><title>CICE</title></head><body></body></html>'],
  ])('does not follow %s', (_label, html) => {
    expect(readImmediateHtmlRedirect(html, page)).toBeNull()
  })
})
