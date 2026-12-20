import { describe, it, expect } from 'vitest'
import { normalizeAuthNext } from '@/lib/auth-navigation'
import { safeReturnTo } from '@/lib/auth-return-to'
import { workspaceAfterSetup } from '@/lib/onboarding/continuation'
const client = '11111111-1111-4111-8111-111111111111'
describe('validated return destination', () => {
  it.each(['settings', 'billing', 'this-month'])('retains valid brand context on %s without unrelated query values', path => {
    const route = `/en/dashboard/${path}`
    expect(safeReturnTo(`${route}?brand=${client}&next=//example.com`, 'en')).toBe(`${route}?brand=${client}`)
    expect(safeReturnTo(`${route}?brand=${client}&brand=${client}`, 'en')).toBe(route)
    expect(safeReturnTo(`${route}?brand=invalid`, 'en')).toBe(route)
  })
  it('keeps the selected Account view after sign-in', () => {
    const path = `/en/dashboard/settings?view=team&brand=${client}`
    expect(safeReturnTo(`${path}&ignored=1`, 'en')).toBe(path)
    expect(safeReturnTo('/en/dashboard/settings?view=team&view=integrations', 'en')).toBe('/en/dashboard/settings')
  })
  it('keeps an allow-listed brand picker destination after sign-in', () => {
    const root = '/en/dashboard'
    expect(safeReturnTo(`${root}?view=brands&destination=monitor#portfolio-brands`, 'en')).toBe(`${root}?view=brands&destination=monitor#portfolio-brands`)
    expect(safeReturnTo(`${root}?view=brands&destination=https://example.com`, 'en')).toBe(root)
    expect(safeReturnTo(`${root}?view=brands&destination=monitor&destination=reports`, 'en')).toBe(root)
  })
  it.each([
    ['en', ''], ['en', '&scanId=scan_older-123'],
    ['zh-HK', ''], ['zh-HK', '&scanId=scan_older-123'],
  ])('retains the recovery scan URL after re-login in %s (%s)', (lang, scanQuery) => {
    const path = `/${lang}/dashboard/${client}?step=scan${scanQuery}&url=https%3A%2F%2Fbrand.example%2Flanding%3Fcampaign%3Dreport%26source%3Dold%23section`
    expect(safeReturnTo(`${path}&access_token=secret&next=//evil.test`, lang)).toBe(path)
    expect(normalizeAuthNext(lang, safeReturnTo(path, lang))).toBe(path)
  })
  it.each(['url=', 'url=https%3A%2F%2Fone.example&url=https%3A%2F%2Ftwo.example'])('drops empty or ambiguous recovery URLs: %s', query => {
    const path = `/en/dashboard/${client}?step=scan&scanId=scan_older-123`
    expect(safeReturnTo(`${path}&${query}`, 'en')).toBe(path)
  })
  it.each([
    ['/en/dashboard?step=scan', '/en/dashboard?step=scan'],
    [`/en/dashboard/${client}?step=results`, `/en/dashboard/${client}?step=results`],
    [`/en/dashboard/${client}/reports/new?step=scan`, `/en/dashboard/${client}/reports/new`],
    [`/en/dashboard/${client}?step=scan&step=results`, `/en/dashboard/${client}`],
  ])('drops recovery URLs outside an unambiguous client scan step: %s', (path, expected) => {
    expect(safeReturnTo(`${path}&url=https%3A%2F%2Fbrand.example`, 'en')).toBe(expected)
  })
  it.each(['results', 'improve', 'scan'])('retains the selected scan on %s after re-login', step => {
    const path = `/en/dashboard/${client}?step=${step}&scanId=scan_older-123`
    expect(safeReturnTo(`${path}&access_token=secret`, 'en')).toBe(path)
  })
  it.each(['reports', 'reports/new', `reports/${client}`])('retains report scan context on %s', route => {
    const path = `/zh-HK/dashboard/${client}/${route}?scanId=scan_older-123`
    expect(safeReturnTo(path, 'zh-HK')).toBe(path)
  })
  it.each(['scanId=one&scanId=two', 'scanId=bad%2Fid', 'scanId=', `scanId=${'a'.repeat(129)}`])('rejects ambiguous or invalid scan context: %s', query => {
    expect(safeReturnTo(`/en/dashboard/${client}?step=results&${query}`, 'en')).toBe(`/en/dashboard/${client}?step=results`)
  })
  it('retains first-use scan context while stripping secrets and ambiguous IDs',()=>{
    expect(safeReturnTo(`/en/onboarding?scan=${client}&access_token=secret`,'en')).toBe(`/en/onboarding?scan=${client}`)
    expect(safeReturnTo('/zh-HK/onboarding?scan=bad','zh-HK')).toBe('/zh-HK/onboarding')
    expect(safeReturnTo(`/en/onboarding?scan=${client}&scan=${client}`,'en')).toBe('/en/onboarding')
  })
  it.each(['en', 'zh-HK'])('retains the explicit overview and associated scan after re-login in %s', lang => {
    const target = workspaceAfterSetup(lang, client, client)
    expect(safeReturnTo(`${target}&access_token=secret`, lang)).toBe(target)
  })
  it('preserves exact version and run item context after authentication',()=>{
    const sources=`/zh-HK/dashboard/${client}/sources?source=${client}&version=${client}#source-review`
    const run=`/en/dashboard/${client}/observations?run=${client}&runStatus=failed&runCursor=${client}&week=2026-09-28#run-status`
    expect(safeReturnTo(sources,'zh-HK')).toBe(sources)
    expect(safeReturnTo(run,'en')).toBe(`/en/dashboard/${client}/observations?run=${client}&runCursor=${client}&runStatus=failed&week=2026-09-28#run-status`)
    expect(safeReturnTo(`/en/dashboard/${client}/sources?source=${client}&version=bad`,'en')).toBe(`/en/dashboard/${client}/sources`)
  })
  it.each(['en', 'zh-HK'])('preserves run, both pagination cursors and an open answer in %s', lang => {
    const scope = new URLSearchParams({ run: client, week: '2026-11-16', promptId: client,
      question: '品牌有甚麼服務？', platform: 'gpt-4o', result: 'success', mention: 'absent', limit: '5',
      cursor: 'cursor_123', observation: client, runStatus: 'failed', runCursor: client,
    })
    const path = `/${lang}/dashboard/${client}/observations`
    const safe = normalizeAuthNext(lang, `${path}?${scope}&access_token=secret#run-status`)
    const restored = new URL(safe, 'https://aiso.test')
    expect(restored.pathname).toBe(path)
    expect(restored.hash).toBe('#run-status')
    expect(Object.fromEntries(restored.searchParams)).toEqual(Object.fromEntries(scope))
    const monitor = `/${lang}/dashboard/${client}?step=monitor&run=${client}#first-monitoring`
    expect(normalizeAuthNext(lang, monitor)).toBe(monitor)
  })
  it('retains one no-overview observation filter after authentication', () => {
    const target = `/en/dashboard/${client}/observations?run=${client}&week=2026-11-16&result=no_overview`
    expect(safeReturnTo(`/en/dashboard/${client}/observations?run=${client}&week=2026-11-16&result=no_overview`, 'en')).toBe(target)
    expect(safeReturnTo(`/en/dashboard/${client}/observations?result=no_overview&result=success`, 'en'))
      .toBe(`/en/dashboard/${client}/observations`)
  })
  it.each([null, [], { next: '/en/dashboard' }, '/en/dashboard?step=monitor&step=roi', '/en/dashboard#access_token=secret'])('does not adopt ambiguous context %j', raw => {
    expect(safeReturnTo(raw, 'en')).toBe('/en/dashboard')
  })
  it.each(['en', 'zh-HK'])('preserves the brand, Studio view and allowed link context in %s', lang => {
    const base = `/${lang}/dashboard/${client}/studio`
    const ask = new URLSearchParams({ ask: '如何改善試食套餐？', task: 'improve' })
    const fingerprint = 'a'.repeat(64)
    for (const suffix of ['', '/threads', '/documents', '/overview', '/tools', '/connections', '/weekly', '/improvements',
      `?thread=${client}`, `?${ask}`, `/improvements?id=${client}&reviewUpdated=1`, '/improvements?history=2',
      `/improvements?from=${fingerprint}#start`, '/connections?drive=error&reason=scope_missing']) {
      const path = base + suffix
      const incoming = new URL(path, 'https://aiso.test')
      incoming.searchParams.set('access_token', 'fixture-secret')
      expect(normalizeAuthNext(lang, incoming.pathname + incoming.search + incoming.hash)).toBe(path)
    }
    expect(safeReturnTo(`${base}?task=other&thread=bad&ask=one&ask=two`, lang)).toBe(base)
    expect(safeReturnTo(`${base}/documents?id=${client}&task=brief`, lang)).toBe(`${base}/documents`)
    expect(safeReturnTo(`${base}/improvements?id=bad&history=bad&reviewUpdated=1&from=bad`, lang)).toBe(`${base}/improvements`)
    expect(safeReturnTo(`${base}/unknown`, lang)).toBe(`/${lang}/dashboard`)
  })
  it.each(['en', 'zh-HK'])('preserves the canonical Assistant view and allowed context in %s', lang => {
    const base = `/${lang}/dashboard/${client}/assistant`
    const turn = '22222222-2222-4222-8222-222222222222'
    const ask = new URLSearchParams({ ask: '如何改善試食套餐？', task: 'improve' })
    const fingerprint = 'a'.repeat(64)
    for (const suffix of ['', '?panel=history', '?panel=weekly&week=2026-11-16', '?panel=documents', '?panel=tools',
      '/connections?drive=error&reason=scope_missing', '/improvements?history=2', `/improvements?from=${fingerprint}#start`,
      `?thread=${client}`, `?thread=${client}&turn=${turn}`, `?${ask}`]) {
      const path = base + suffix
      const incoming = new URL(path, 'https://aiso.test')
      incoming.searchParams.set('access_token', 'fixture-secret')
      expect(normalizeAuthNext(lang, incoming.pathname + incoming.search + incoming.hash)).toBe(path)
    }
    expect(safeReturnTo(`${base}?task=other&thread=bad&ask=one&ask=two`, lang)).toBe(base)
    expect(safeReturnTo(`${base}?turn=${turn}`, lang)).toBe(base)
    expect(safeReturnTo(`${base}?thread=${client}&turn=bad`, lang)).toBe(`${base}?thread=${client}`)
    expect(safeReturnTo(`${base}/unknown`, lang)).toBe(`/${lang}/dashboard`)
  })
  it('retains the selected scan on canonical Actions and account Reports routes', () => {
    const actions = `/en/dashboard/${client}/actions?view=opportunities&scanId=scan_older-123`
    const reports = `/en/dashboard/reports?brand=${client}&scanId=scan_older-123`
    const reportNew = `/en/dashboard/reports/new?brand=${client}&scanId=scan_older-123`
    expect(safeReturnTo(`${actions}&access_token=secret`, 'en')).toBe(actions)
    expect(safeReturnTo(`${reports}&access_token=secret`, 'en')).toBe(reports)
    expect(safeReturnTo(`${reportNew}&access_token=secret`, 'en')).toBe(reportNew)
    expect(safeReturnTo(`/en/dashboard/${client}/actions?view=opportunities&scanId=bad%2Fid`, 'en'))
      .toBe(`/en/dashboard/${client}/actions?view=opportunities`)
  })
  it.each(['entities', 'sources', 'observations', 'opportunities', 'prompts', 'tasks'])('retains deep link to %s', tool => {
    const path = `/zh-HK/dashboard/${client}/${tool}`
    expect(normalizeAuthNext('zh-HK', path)).toBe(path)
  })
  it.each(['//evil.test', '/\\evil.test', '/%2f%2fevil.test', '/%252f%252fevil.test', 'javascript:alert(1)', '/en/auth/login', '/en/auth/complete?next=/en/auth/login', '/en/not-a-route', '/en/dashboard/%252e%252e/auth/login', '/en/dashboard\r\nlocation:evil'])('rejects unsafe or looping destination %s', raw => {
    expect(normalizeAuthNext('en', raw)).toBe('/en/dashboard')
  })
  it('keeps known business context while removing session secrets', () => {
    expect(normalizeAuthNext('en', `/en/dashboard/${client}?step=monitor&neon_auth_session_verifier=secret&access_token=secret&code=secret&next=//evil.test`)).toBe(`/en/dashboard/${client}?step=monitor`)
  })
  it('retains a selected private draft id without arbitrary query data', () => {
    expect(normalizeAuthNext('en', `/en/dashboard/${client}/opportunities?draft=${client}&token=secret`)).toBe(`/en/dashboard/${client}/opportunities?draft=${client}`)
  })
})
