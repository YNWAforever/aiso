import { NextIntlClientProvider } from 'next-intl'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import en from '@/messages/en.json'
import zh from '@/messages/zh-HK.json'

const mocks = vi.hoisted(() => ({ sql:vi.fn(), auth:vi.fn(), resume:vi.fn() }))
vi.mock('next/cache', () => ({ revalidatePath:vi.fn() }))
vi.mock('@/lib/auth', () => ({ requireAuth:mocks.auth }))
vi.mock('@/lib/db', () => ({ db:() => mocks.sql }))
vi.mock('@/lib/onboarding/service', () => ({ resumeOnboardingQuestions:mocks.resume }))
vi.mock('next/navigation', () => ({ notFound:() => { throw Error('404') }, redirect:(url: string) => { throw Error(url) } }))
vi.mock('next-intl/server', () => ({ getTranslations:async () => (key: string) => key }))
import Page from '@/app/[lang]/dashboard/[clientId]/monitor/questions/page'
import { finishStarterQuestions } from '@/app/[lang]/dashboard/[clientId]/prompts/actions'

const clientId = '11111111-1111-4111-8111-111111111111'
const saved = { brand_name:'Studio HK', prompt_language:'zh-HK', prompt_market:'TW', request_key:'saved', prompt_status:'pending', generating:false }
const profile = (plan: string) => ({ account_id:'session-account', accounts:{ plan, status:'active', stripe_subscription_id:'synthetic' } })
const render = async (lang: 'en' | 'zh-HK', starter?: string) => renderToStaticMarkup(
  <NextIntlClientProvider locale={lang} messages={lang === 'en' ? en : zh} timeZone="UTC">
    {await Page({ params:Promise.resolve({ lang, clientId }), searchParams:Promise.resolve({ starter }) })}
  </NextIntlClientProvider>)

beforeEach(() => {
  mocks.auth.mockReset().mockResolvedValue(profile('basic'))
  mocks.sql.mockReset()
  mocks.resume.mockReset()
})

describe('finishing saved starter questions', () => {
  it.each(['en','zh-HK'] as const)('offers pending Basic setup after a fresh visit in %s', async lang => {
    mocks.sql.mockResolvedValueOnce([saved])
    const html = await render(lang)
    expect(html).toContain((lang === 'en' ? en : zh).pulse.starter.start)
    expect(html).toContain('Studio HK')
    expect(html).toMatch(/value="zh-HK" selected=""/)
    expect(html).toMatch(/value="TW" selected=""/)
    expect(html).not.toContain('/pricing')
    expect(mocks.sql).toHaveBeenCalledTimes(1)
    expect(mocks.resume).not.toHaveBeenCalled()
  })
  it('keeps the Pro editor alongside a deferred setup', async () => {
    mocks.auth.mockResolvedValue(profile('pro'))
    mocks.sql.mockResolvedValueOnce([saved]).mockResolvedValueOnce([])
    const html = await render('en')
    expect(html).toContain(en.pulse.starter.start)
    expect(html).toContain(en.pulse.suggest_more)
    expect(mocks.resume).not.toHaveBeenCalled()
  })
  it('reads the actual status when another tab completes generation', async () => {
    mocks.sql.mockResolvedValueOnce([{ ...saved, prompt_status:'running', generating:true }])
    expect(await render('en')).toContain('?starter=status')
    mocks.sql.mockResolvedValueOnce([{ ...saved, prompt_status:'ready' }])
    const html = await render('en', 'status')
    expect(html).toContain('starter.ready')
    expect(html).not.toContain('<form')
    expect(html).toContain(`href="/en/dashboard/11111111-1111-4111-8111-111111111111/monitor"`)
    expect(mocks.resume).not.toHaveBeenCalled()
  })
  it('keeps ordinary editing gated after initial setup', async () => {
    mocks.sql.mockResolvedValueOnce([{ ...saved, prompt_status:'ready' }])
    const html = await render('en')
    expect(html).toContain('/en/pricing')
    expect(html).not.toContain('<form')
  })
  it('validates both choices before submission and scopes the write to the session', async () => {
    const form = new FormData()
    form.set('language','en')
    form.set('accountId','foreign')
    const submit = () => finishStarterQuestions('zh-HK',clientId,'saved',form)
    await expect(submit()).rejects.toThrow('?starter=context')
    expect(mocks.resume).not.toHaveBeenCalled()
    form.set('market','TW')
    mocks.resume.mockResolvedValueOnce('ready')
    await expect(submit()).rejects.toThrow('?starter=ready')
    expect(mocks.resume).toHaveBeenCalledExactlyOnceWith({accountId:'session-account'},clientId,'saved',{language:'en',market:'TW'})
    mocks.resume.mockResolvedValueOnce(null)
    await expect(submit()).rejects.toThrow('404')
  })
})
