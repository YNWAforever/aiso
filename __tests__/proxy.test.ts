/**
 * proxy.ts routing decision: requests returning from a Neon Auth OAuth/magic-link
 * completion carry a `neon_auth_session_verifier` query param. The SDK middleware
 * can only complete the exchange when the challenge cookie (set at sign-in
 * initiation, on flows that set it) is ALSO present — delegating without it makes
 * the middleware bounce the user to the login page and kills the sign-in. So the
 * proxy delegates only on verifier+challenge, and lets everything else (including
 * verifier-without-challenge, which the /auth/complete client page handles) go
 * through next-intl routing.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'

const authMiddlewareSpy = vi.fn(async () => new Response(null, { status: 302 }))
const middlewareFactory = vi.fn(() => authMiddlewareSpy)
vi.mock('@/lib/neon-auth', () => ({
  auth: () => ({ middleware: middlewareFactory }),
}))

const intlSpy = vi.fn((_request: NextRequest) => new Response('intl', { status: 200 }))
vi.mock('next-intl/middleware', () => ({
  default: () => intlSpy,
}))

const CHALLENGE_COOKIE = '__Secure-neon-auth.session_challange'
const CHALLENGE_COOKIES = ['__Secure-neon-auth.session_challenge', CHALLENGE_COOKIE] as const

describe('proxy', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it.each(CHALLENGE_COOKIES)('delegates verifier requests WITH %s to the auth middleware', async challengeCookie => {
    const { proxy } = await import('@/proxy')
    const req = new NextRequest(
      'https://app.example.com/en/dashboard?neon_auth_session_verifier=abc123',
      { headers: { cookie: `${challengeCookie}=challenge-value` } }
    )
    const res = await proxy(req)
    expect(middlewareFactory).toHaveBeenCalledWith({ loginUrl: '/en/auth/login' })
    expect(authMiddlewareSpy).toHaveBeenCalledTimes(1)
    expect(intlSpy).not.toHaveBeenCalled()
    expect(res.status).toBe(302)
  })

  it('derives a locale-aware loginUrl for zh-HK paths', async () => {
    const { proxy } = await import('@/proxy')
    const req = new NextRequest(
      'https://app.example.com/zh-HK/dashboard?neon_auth_session_verifier=abc123',
      { headers: { cookie: `${CHALLENGE_COOKIE}=challenge-value` } }
    )
    await proxy(req)
    expect(middlewareFactory).toHaveBeenCalledWith({ loginUrl: '/zh-HK/auth/login' })
  })

  it('routes verifier requests WITHOUT the challenge cookie through intl (magic-link flow — the client page completes the exchange)', async () => {
    const { proxy } = await import('@/proxy')
    // Regression: production logs showed exactly this request shape being
    // delegated to the middleware, which bounced the user to the login page
    // because the exchange requires the challenge cookie the magic-link flow
    // never sets.
    const req = new NextRequest(
      'https://app.example.com/en/auth/complete?next=%2Fen%2Fdashboard&neon_auth_session_verifier=abc123'
    )
    await proxy(req)
    expect(intlSpy).toHaveBeenCalledTimes(1)
    expect(middlewareFactory).not.toHaveBeenCalled()
  })

  it('routes ordinary requests through intl middleware without touching auth', async () => {
    const { proxy } = await import('@/proxy')
    const req = new NextRequest('https://app.example.com/en/pricing')
    await proxy(req)
    expect(intlSpy).toHaveBeenCalledTimes(1)
    expect(middlewareFactory).not.toHaveBeenCalled()
  })
  it.each(CHALLENGE_COOKIES)('keeps %s without a verifier on the public intl path', async challengeCookie => {
    const { proxy } = await import('@/proxy')
    const res = await proxy(new NextRequest('https://app.example.com/en/pricing', {
      headers: { cookie: `${challengeCookie}=challenge-value` },
    }))
    expect(res.status).toBe(200)
    expect(intlSpy).toHaveBeenCalledTimes(1)
    expect(middlewareFactory).not.toHaveBeenCalled()
  })
  it('overwrites a spoofed return header and strips callback secrets', async () => {
    const { proxy } = await import('@/proxy')
    const path = '/en/dashboard/11111111-1111-4111-8111-111111111111/opportunities'
    const req = new NextRequest(`https://app.example.com${path}?neon_auth_session_verifier=secret&token=secret`, { headers: { 'x-aiso-return-to': '//evil.test' } })
    await proxy(req)
    expect(intlSpy.mock.calls[0][0].headers.get('x-aiso-return-to')).toBe(path)
    expect(req.headers.get('x-aiso-return-to')).toBe('//evil.test')
    expect(middlewareFactory).not.toHaveBeenCalled()
  })
  it('forwards the trusted pathname only — never the query string — for layout scope resolution', async () => {
    const { proxy } = await import('@/proxy')
    const path = `/en/dashboard/11111111-1111-4111-8111-111111111111/actions`
    const req = new NextRequest(`https://app.example.com${path}?token=secret-value&view=opportunities`, {
      headers: { 'x-aiso-pathname': '/en/dashboard/spoofed' },
    })
    await proxy(req)
    const forwarded = intlSpy.mock.calls[0]![0].headers as Headers
    expect(forwarded.get('x-aiso-pathname')).toBe(path)
    expect(forwarded.get('x-aiso-pathname')).not.toContain('secret-value')
    expect(forwarded.get('x-aiso-return-to')).not.toContain('token=secret-value')
  })
})

/**
 * The matcher decides which requests reach `proxy` at all. Admin lives at
 * app/admin/ — outside the [lang] tree — so it must NOT reach next-intl, whose
 * default localePrefix 'always' would rewrite /admin to the nonexistent
 * /en/admin (307 → 404). Localised admin pages under app/[lang]/admin/ must
 * keep going through intl.
 *
 * Next.js compiles the matcher string with path-to-regexp; anchoring it here is
 * a faithful enough approximation to assert which paths are in/out of scope.
 */
describe('proxy matcher', () => {
  async function matches(pathname: string) {
    const { config } = await import('@/proxy')
    return new RegExp(`^${config.matcher[0]}$`).test(pathname)
  }

  it('excludes top-level /admin so it bypasses intl locale redirection', async () => {
    expect(await matches('/admin')).toBe(false)
    expect(await matches('/admin/authority')).toBe(false)
  })

  it('still routes localised admin pages through intl', async () => {
    expect(await matches('/en/admin/authority')).toBe(true)
    expect(await matches('/zh-HK/admin/authority')).toBe(true)
  })

  it('keeps the pre-existing exclusions and passes ordinary pages through', async () => {
    expect(await matches('/api/scan')).toBe(false)
    expect(await matches('/_next/static/chunk.js')).toBe(false)
    expect(await matches('/favicon.ico')).toBe(false)
    expect(await matches('/')).toBe(true)
    expect(await matches('/en/pricing')).toBe(true)
    expect(await matches('/en/dashboard/abc')).toBe(true)
  })
})

describe('embedded Google popup completion', () => {
  beforeEach(() => vi.clearAllMocks())
  for (const lang of ['en', 'zh-HK']) it.each(CHALLENGE_COOKIES)(`keeps the verifier when Next re-enters the ${lang} public popup completion with %s`, async challengeCookie => {
    const { proxy } = await import('@/proxy')
    await proxy(new NextRequest(`https://app.example.com/${lang}/auth/complete?neon_popup=1&neon_auth_session_verifier=synthetic`, { headers: { cookie: `${challengeCookie}=fixture` } }))
    expect(middlewareFactory).not.toHaveBeenCalled()
    expect(intlSpy).toHaveBeenCalledTimes(1)
  })

  it('preserves locale and trusted return request headers through the popup rewrite', async () => {
    const { proxy } = await import('@/proxy')
    intlSpy.mockImplementationOnce(request => {
      const headers = new Headers(request.headers)
      headers.set('x-next-intl-locale', 'zh-HK')
      return NextResponse.next({ request: { headers } })
    })
    const url = new URL('https://app.example.com/auth/callback?neon_popup=1')
    url.searchParams.set('neon_popup_callback', 'https://app.example.com/zh-HK/auth/complete?next=%2Fzh-HK%2Fdashboard')
    const res = await proxy(new NextRequest(url, { headers: { 'x-aiso-return-to': '//attacker.example' } }))
    expect(res.headers.get('x-middleware-request-x-aiso-return-to')).toBe('/zh-HK/dashboard')
    expect(res.headers.get('x-middleware-request-x-next-intl-locale')).toBe('zh-HK')
    expect(res.headers.get('x-middleware-override-headers')).toContain('x-next-intl-locale')
    expect(res.headers.has('x-middleware-next')).toBe(false)
  })
  it('uses the public Host when Next normalises a loopback callback URL to localhost', async () => {
    const { proxy } = await import('@/proxy')
    const url = new URL('http://localhost:3231/auth/callback?neon_popup=1')
    url.searchParams.set('neon_popup_callback', 'http://127.0.0.1:3231/zh-HK/auth/complete?next=%2Fzh-HK%2Fdashboard')
    const res = await proxy(new NextRequest(url, { headers: { host: '127.0.0.1:3231' } }))
    const rewrite = new URL(res.headers.get('x-middleware-rewrite')!)
    expect(rewrite.pathname).toBe('/zh-HK/auth/complete')
    expect(rewrite.searchParams.get('next')).toBe('/zh-HK/dashboard')
  })
  for (const lang of ['en', 'zh-HK']) for (const challenge of [false, true]) {
    it(`rewrites the ${lang} popup callback without consuming its verifier (challenge=${challenge})`, async () => {
      const { proxy } = await import('@/proxy')
      const next = `/${lang}/dashboard/11111111-1111-4111-8111-111111111111/sources`
      const original = `https://app.example.com/${lang}/auth/complete?next=${encodeURIComponent(next)}`
      const url = new URL('https://app.example.com/auth/callback')
      url.searchParams.set('neon_popup', '1')
      url.searchParams.set('neon_popup_callback', original)
      url.searchParams.set('neon_auth_session_verifier', 'synthetic-popup-verifier')
      const req = new NextRequest(url, challenge ? { headers: { cookie: `${CHALLENGE_COOKIE}=fixture-challenge` } } : undefined)
      const res = await proxy(req)
      expect(middlewareFactory).not.toHaveBeenCalled()
      const rewrite = new URL(res.headers.get('x-middleware-rewrite')!)
      expect(rewrite.origin).toBe(url.origin)
      expect(rewrite.pathname).toBe(`/${lang}/auth/complete`)
      expect(rewrite.searchParams.get('next')).toBe(next)
      expect(rewrite.searchParams.get('neon_auth_session_verifier')).toBe('synthetic-popup-verifier')
      expect(rewrite.searchParams.get('neon_popup')).toBe('1')
      expect(res.headers.has('location')).toBe(false)
      expect(req.nextUrl.pathname).toBe('/auth/callback')
    })
  }

  for (const callback of ['https://attacker.example/zh-HK/auth/complete?next=//attacker.example', 'not a callback']) {
    it(`keeps an invalid popup callback on a local safe completion page: ${callback}`, async () => {
      const { proxy } = await import('@/proxy')
      const url = new URL('https://app.example.com/auth/callback?neon_popup=1')
      url.searchParams.set('neon_popup_callback', callback)
      const res = await proxy(new NextRequest(url))
      const rewrite = new URL(res.headers.get('x-middleware-rewrite')!)
      expect(rewrite.origin).toBe(url.origin)
      expect(rewrite.pathname).toBe('/en/auth/complete')
      expect(rewrite.searchParams.get('next')).toBe('/en/dashboard')
    })
  }

  it('does not let a popup marker bypass an ordinary protected return', async () => {
    const { proxy } = await import('@/proxy')
    await proxy(new NextRequest('https://app.example.com/en/dashboard?neon_popup=1&neon_auth_session_verifier=fixture', {
      headers: { cookie: `${CHALLENGE_COOKIE}=fixture-challenge` },
    }))
    expect(authMiddlewareSpy).toHaveBeenCalledTimes(1)
  })

  it('keeps callback requests without the SDK popup marker on ordinary routing', async () => {
    const { proxy } = await import('@/proxy')
    const res = await proxy(new NextRequest('https://app.example.com/auth/callback'))
    expect(intlSpy).toHaveBeenCalledTimes(1)
    expect(res.headers.has('x-middleware-rewrite')).toBe(false)
  })
})
