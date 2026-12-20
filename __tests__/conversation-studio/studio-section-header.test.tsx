import { expect, it } from 'vitest'
import { renderWithIntl } from '@/__tests__/helpers/intl'
import { StudioSectionHeader } from '@/components/dashboard/StudioSectionHeader'
import en from '@/messages/en.json'
import zh from '@/messages/zh-HK.json'

const clientId = '11111111-1111-4111-8111-111111111111'
const base = `/${clientId}/assistant`

it.each(['en', 'zh-HK'])('renders the five Chat sections with one active tab in %s', lang => {
  const copy = (lang === 'en' ? en : zh).conversationStudio
  const rendered = renderWithIntl(<StudioSectionHeader clientId={clientId} active="weekly" title={copy.weekly.title} description={copy.weekly.subtitle} showTabs />, lang)
  const html = rendered.replaceAll('&amp;', '&')
  const localeBase = `/${lang}/dashboard${base}`
  const tabs = [[copy.threadsTitle, '?panel=history'], [copy.nav.weekly, '?panel=weekly'], [copy.nav.documents, '?panel=documents'], [copy.nav.connections, '/connections'], [copy.nav.tools, '?panel=tools']] as const
  for (const [label, path] of tabs) {
    expect(html).toContain(`href="${localeBase}${path}"`)
    expect(html).toContain(label)
  }
  expect(html).toContain(copy.sections.label)
  expect(html).toContain(copy.sections.backToStudioHome)
  expect(html).toContain(`href="${localeBase}"`)
  expect(html.match(/aria-current="page"/g)).toHaveLength(1)
  expect(html).toContain(`<h1>${copy.weekly.title}</h1>`)
})

it('keeps secondary views free of a second section nav when tabs are not shown', () => {
  const copy = en.conversationStudio
  const html = renderWithIntl(<StudioSectionHeader clientId={clientId} active="threads" title={copy.threadsTitle} description={copy.views.threads.description} />)
  expect(html).not.toContain(copy.sections.label)
  expect(html).not.toContain('aria-current')
  expect(html).toContain(copy.sections.backToStudioHome)
})

it('names the current conversation when the link opens a thread', () => {
  const copy = en.conversationStudio
  const html = renderWithIntl(<StudioSectionHeader clientId={clientId} active="threads" title={copy.threadsTitle} backThreadId={clientId} />)
  expect(html).toContain(copy.sections.backToCurrentThread)
  expect(html).toContain(`?thread=${clientId}`)
})
