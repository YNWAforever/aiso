import { renderToStaticMarkup } from 'react-dom/server'
import { NextIntlClientProvider } from 'next-intl'
import { beforeAll, afterAll, expect, it, vi } from 'vitest'
import { report, resetActor, seed, session } from './fixture'
import { ids } from '../enterprise/fixture'
import Page from '@/app/[lang]/dashboard/reports/executive/[clientId]/page'
import en from '@/messages/en.json'
import zh from '@/messages/zh-HK.json'

vi.mock('@/lib/workspace/load-owned-workspace', () => ({ loadOwnedWorkspace: async () => ({}) }))
vi.mock('next-intl/server', () => ({ getTranslations: async () => (key: string) => key }))

beforeAll(async () => { await seed() })
afterAll(async () => { await session.pg?.close() })

it.each(['en','zh-HK'])('isolates the private review from the %s report document and leaves the disabled view unchanged', async lang => {
  resetActor()
  const messages = lang === 'en' ? en : zh
  const params = Promise.resolve({ lang, clientId: ids.client })
  const render = async (id: string) => renderToStaticMarkup(
    <NextIntlClientProvider locale={lang} messages={messages} timeZone="UTC">
      {await Page({ params, searchParams: Promise.resolve({ report: id }) })}
    </NextIntlClientProvider>,
  )
  const { artifactId } = await report()
  process.env.FEATURE_WEEKLY_REVIEW = '0'
  const disabled = await render(artifactId)
  expect(disabled).not.toContain('weekly-panel')
  expect(disabled).not.toContain('weekly-evidence')
  resetActor()
  expect(await render((await report('rejected')).artifactId)).not.toContain('weekly-panel')
  const enabled = await render(artifactId)
  expect(enabled).toContain('data-print-hide="true"')
  expect(enabled).toContain('data-testid="weekly-panel"')
  expect(enabled).toContain('id="weekly-evidence"')
  const document = (html: string) => html.slice(html.indexOf('data-report-document="print"'))
  expect(enabled).toContain('data-report-document="print"')
  expect(document(enabled).replace(' id="weekly-evidence"', '')).toEqual(document(disabled))
})
