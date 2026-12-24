import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { NextIntlClientProvider } from 'next-intl'
import { GuidedBrandHome } from '@/components/operating/GuidedBrandHome'
import { LifecyclePreferencesPanel } from '@/components/dashboard/LifecyclePreferencesPanel'
import { NotificationBell } from '@/components/dashboard/NotificationBell'
import { PortfolioView } from '@/components/dashboard/PortfolioView'
import type { LifecycleLocale } from '@/lib/lifecycle/contract'
import { defaultLifecyclePreferencesView } from '@/lib/lifecycle/habit-state'
import { portfolioFixture } from '../../tests/fixtures/portfolio'
import { workspaceHomeFixture } from '../../tests/fixtures/workspace-home'
import en from '@/messages/en.json'
import zhHK from '@/messages/zh-HK.json'

const hooks = vi.hoisted(() => ({
  slots: [] as unknown[], cursor: 0, effects: [] as Array<() => void | (() => void)>,
  push: vi.fn(), refresh: vi.fn(), track: vi.fn(),
  buttons: new Map<string, () => void>(),
}))
vi.mock('react/jsx-dev-runtime', async original => {
  const runtime = await original<typeof import('react/jsx-dev-runtime')>()
  return { ...runtime, jsxDEV(...args: Parameters<typeof runtime.jsxDEV>) {
    const props = args[1] as {
      'data-testid'?: string; 'aria-controls'?: string; children: string; onClick?: () => void
      id?: string
      onChange?: (event: { target: { checked: boolean } }) => void
      onSubmit?: (event: { preventDefault: () => void }) => void
    }
    if (args[0] === 'button' && props.onClick) {
      hooks.buttons.set(props['data-testid'] ?? (props['aria-controls'] ? 'trigger' : props.children), props.onClick)
    }
    if (args[0] === 'input' && props.onChange) {
      const off = () => props.onChange!({ target: { checked: false } })
      const on = () => props.onChange!({ target: { checked: true } })
      if (props.id === 'lifecycle-weekly-next-move') {
        hooks.buttons.set('opt out', off)
        hooks.buttons.set('opt in', on)
      } else if (props.id) {
        hooks.buttons.set(`${props.id}:off`, off)
        hooks.buttons.set(`${props.id}:on`, on)
      }
    }
    if (args[0] === 'form' && props.onSubmit) hooks.buttons.set('save', () => props.onSubmit!({ preventDefault: vi.fn() }))
    return runtime.jsxDEV(...args)
  } }
})
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useState(initial: unknown) {
    const index = hooks.cursor++
    if (!(index in hooks.slots)) hooks.slots[index] = typeof initial === 'function' ? initial() : initial
    return [hooks.slots[index], (next: unknown) => {
      hooks.slots[index] = typeof next === 'function' ? next(hooks.slots[index]) : next
    }]
  },
  useRef(initial: unknown) {
    const index = hooks.cursor++
    return hooks.slots[index] ??= { current: initial }
  },
  useEffect(effect: () => void | (() => void)) { hooks.effects.push(effect) },
}))
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: hooks.push, refresh: hooks.refresh }) }))
vi.mock('@/lib/funnel-client', () => ({ consumeOneTimeFunnelEvent: () => true, trackGuidedEvent: hooks.track }))

const endpoint = '/api/account/weekly-focus'
const historyEndpoint = '/api/account/nudges'
const brandId = '11111111-1111-4111-8111-111111111111'
const otherBrand = '22222222-2222-4222-8222-222222222222'
const id = '33333333-3333-4333-8333-333333333333'
const focus = (locale: LifecycleLocale = 'en', brand = brandId) => ({
  id, brandId: brand, brandName: 'Harbour Books', actionKind: 'review_results', periodKey: '2026-W52',
  href: `/${locale}/dashboard/${brand}/monitor/answers`,
})
const cleanups: Array<void | (() => void)> = []
const request = vi.fn<typeof fetch>()
const flush = () => new Promise<void>(resolve => setTimeout(resolve, 0))

function visibility(value: DocumentVisibilityState) {
  Object.defineProperty(document, 'visibilityState', { value, configurable: true })
  document.dispatchEvent(new Event('visibilitychange'))
}

beforeEach(() => {
  vi.clearAllMocks()
  request.mockReset()
  hooks.slots = []
  vi.stubGlobal('window', new EventTarget())
  vi.stubGlobal('document', new EventTarget())
  vi.stubGlobal('fetch', request)
  visibility('visible')
})
afterEach(() => {
  cleanups.splice(0).forEach(cleanup => cleanup?.())
  vi.unstubAllGlobals()
})

function mount(node: ReactNode, locale: LifecycleLocale = 'en') {
  const html = () => {
    hooks.cursor = 0
    hooks.effects = []
    hooks.buttons.clear()
    return renderToStaticMarkup(
      <NextIntlClientProvider locale={locale} messages={locale === 'en' ? en : zhHK} timeZone="UTC">
        {node}
      </NextIntlClientProvider>,
    )
  }
  const initial = html()
  expect(request).not.toHaveBeenCalled()
  function runEffects() {
    cleanups.splice(hooks.effects.length).forEach(cleanup => cleanup?.())
    for (const effect of hooks.effects.slice(cleanups.length)) cleanups.push(effect())
  }
  runEffects()
  const click = async (name: string) => {
    html()
    const handler = hooks.buttons.get(name)
    expect(handler, `button ${name}`).toBeDefined()
    await handler!()
    html()
    runEffects()
    await flush()
  }
  return { initial, html, click }
}

function home(locale: LifecycleLocale = 'en', weeklyFocusEnabled?: boolean) {
  const workspace = workspaceHomeFixture('empty', locale)
  workspace.client.id = brandId
  workspace.nextStep = {
    kind: 'review_results', labelKey: 'results', href: `/__locale__/dashboard/${brandId}/observations`,
    secondary: [{ labelKey: 'work', href: `/__locale__/dashboard/${brandId}/tasks` }],
  }
  return <GuidedBrandHome workspace={workspace} lang={locale} clientReportsOnline={false} weeklyFocusEnabled={weeklyFocusEnabled} />
}

describe('visible weekly visits', () => {
  it('keeps the default Home inert through tab changes', async () => {
    const view = mount(home())
    visibility('hidden')
    visibility('visible')
    await flush()
    expect(request).not.toHaveBeenCalled()
    expect(view.html()).not.toContain('weekly-focus')
    expect(view.html()).toContain(`href="${focus().href}"`)
  })

  it.each(['en', 'zh-HK'] as const)('merges the matching %s hero only on a visible visit and rechecks on return', async locale => {
    visibility('hidden')
    request.mockResolvedValueOnce(Response.json({ focus: focus(locale) })).mockResolvedValueOnce(Response.json({ focus: null }))
    const view = mount(home(locale, true), locale)
    await flush()
    expect(request).not.toHaveBeenCalled()
    visibility('visible')
    await flush()
    expect(request).toHaveBeenCalledTimes(1)
    expect(request).toHaveBeenCalledWith(endpoint, expect.objectContaining({
      method: 'POST', body: JSON.stringify({ intent: 'visit', locale }),
    }))
    const html = view.html()
    const hero = html.match(/<article data-testid="next-move-card"[\s\S]*?<\/article>/)?.[0]
    expect(hero).toContain(locale === 'en' ? 'This week' : '本週')
    expect(hero).toContain('data-testid="weekly-open"')
    expect(hero).not.toContain(`href="${focus(locale).href}"`)
    expect(hero).toContain(`href="/${locale}/dashboard/${brandId}/actions"`)
    expect(html.match(/data-testid="weekly-open"/g)).toHaveLength(1)
    expect(html).toContain('data-testid="weekly-dismiss"')
    expect(html).toContain(`href="/${locale}/dashboard/settings#reminders"`)
    visibility('hidden')
    visibility('visible')
    await flush()
    expect(request).toHaveBeenCalledTimes(2)
    expect(view.html()).not.toContain('weekly-focus')
    expect(view.html()).toContain(`href="${focus(locale).href}"`)
  })

  it.each(['home', 'portfolio'])('keeps another brand’s reminder subordinate on %s', async surface => {
    const another = focus('en', otherBrand)
    request.mockResolvedValueOnce(Response.json({ focus: another }))
    const portfolio = portfolioFixture('ready')
    portfolio.clients = [brandId, otherBrand].map(clientId => ({ ...portfolio.clients[0]!, id: clientId }))
    const view = mount(surface === 'home' ? home('en', true) : (
      <PortfolioView lang="en" portfolio={portfolio} activation={{ state: 'unavailable' }} firstRunScanId={null}
        creationControl={null} weeklyFocusEnabled />
    ))
    await flush()
    const html = view.html()
    expect(html).toContain('data-testid="weekly-focus"')
    expect(html).toContain('Harbour Books')
    expect(html).not.toContain(`href="${another.href}"`)
    expect(html).toMatch(/<button[^>]*data-testid="weekly-open"[^>]*min-h-11/)
    if (surface === 'home') expect(html).toContain(`href="${focus().href}"`)
  })

  it.each([null, { ...focus(), href: '//elsewhere.test' }, { ...focus(), href: `/en/dashboard/${brandId}/actions` }])(
    'leaves Home untouched for absent, invalid or mismatched same-brand work', async result => {
      request.mockResolvedValueOnce(Response.json({ focus: result }))
      const view = mount(home('en', true))
      await flush()
      expect(view.html()).toBe(view.initial)
    },
  )
})

describe('weekly interactions', () => {
  it('opens the hero only after a successful, validated PUT and permits retry', async () => {
    const result = focus('zh-HK')
    request.mockResolvedValueOnce(Response.json({ focus: result }))
      .mockResolvedValueOnce(Response.json({ href: result.href }, { status: 503 }))
      .mockResolvedValueOnce(Response.json({ href: 'https://elsewhere.test' }))
      .mockResolvedValueOnce(Response.json({ href: result.href }))
    const view = mount(home('zh-HK', true), 'zh-HK')
    await flush()
    await view.click('weekly-open')
    expect(request).toHaveBeenLastCalledWith(endpoint, expect.objectContaining({ method: 'PUT' }))
    expect(JSON.parse(String(request.mock.calls[1]![1]?.body))).toEqual({ id, intent: 'open', locale: 'zh-HK' })
    expect(view.html()).toContain('請重試')
    await view.click('weekly-open')
    expect(hooks.push).not.toHaveBeenCalled()
    expect(hooks.track).not.toHaveBeenCalledWith(expect.objectContaining({ name: 'guided_next_move_opened' }))
    await view.click('weekly-open')
    expect(hooks.push).toHaveBeenCalledExactlyOnceWith(result.href)
    expect(hooks.track).toHaveBeenCalledWith(expect.objectContaining({ name: 'guided_next_move_opened' }))
  })

  it('retires a stale reminder without opening the original destination', async () => {
    request.mockResolvedValueOnce(Response.json({ focus: focus() }))
      .mockResolvedValueOnce(Response.json({ href: focus().href }, { status: 409 }))
    const view = mount(home('en', true))
    await flush()
    await view.click('weekly-open')
    expect(hooks.push).not.toHaveBeenCalled()
    expect(view.html()).toContain('no longer available')
    expect(view.html()).not.toContain('weekly-open')
  })

  it('retries a failed dismissal, restores ordinary Home and stays dismissed on replay', async () => {
    request.mockResolvedValueOnce(Response.json({ focus: focus() }))
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(Response.json({ href: null }))
      .mockResolvedValueOnce(Response.json({ focus: null }))
    const view = mount(home('en', true))
    await flush()
    await view.click('weekly-dismiss')
    expect(view.html()).toContain('Try again')
    await view.click('weekly-dismiss')
    expect(JSON.parse(String(request.mock.calls[2]![1]?.body))).toEqual({ id, intent: 'dismiss', locale: 'en' })
    expect(view.html()).toBe(view.initial)
    visibility('hidden')
    visibility('visible')
    await flush()
    expect(view.html()).toBe(view.initial)
    expect(hooks.push).not.toHaveBeenCalled()
  })

  it('discards an open response after the tab becomes hidden', async () => {
    const pending = Promise.withResolvers<Response>()
    request.mockResolvedValueOnce(Response.json({ focus: focus() })).mockReturnValueOnce(pending.promise)
    const view = mount(home('en', true))
    await flush()
    const opening = view.click('weekly-open')
    expect(view.html()).toMatch(/data-testid="weekly-open"[^>]*disabled/)
    visibility('hidden')
    pending.resolve(Response.json({ href: focus().href }))
    await opening
    expect(hooks.push).not.toHaveBeenCalled()
    expect(view.html()).not.toContain('weekly-open')
  })

  it('clears on confirmed opt-out and refreshes on confirmed opt-in', async () => {
    const changes: string[] = []
    for (const name of ['weekly-focus-clear', 'weekly-focus-refresh']) {
      window.addEventListener(name, () => changes.push(name))
    }
    const preferences = { ...defaultLifecyclePreferencesView(), locale: 'en' as const }
    const optedIn = { ...preferences, weeklyNextMove: true, inAppEnabled: true }
    request.mockResolvedValueOnce(Response.json({ focus: focus() }))
      .mockResolvedValueOnce(Response.json({}, { status: 503 }))
      .mockResolvedValueOnce(Response.json({ preferences }))
      .mockResolvedValueOnce(Response.json({ preferences: optedIn }))
      .mockResolvedValueOnce(Response.json({ focus: null }))
    const view = mount(<>
      {home('en', true)}
      <LifecyclePreferencesPanel lang="en" initial={optedIn} />
    </>)
    await flush()
    await view.click('opt out')
    await view.click('save')
    expect(view.html()).toContain('weekly-open')
    expect(changes).toEqual([])
    await view.click('save')
    expect(view.html()).not.toContain('weekly-open')
    expect(changes).toEqual(['weekly-focus-clear'])
    expect(request.mock.calls.filter(([url]) => url === endpoint)).toHaveLength(1)
    await view.click('opt in')
    await view.click('save')
    expect(changes).toEqual(['weekly-focus-clear', 'weekly-focus-refresh'])
    expect(request.mock.calls.filter(([url]) => url === endpoint)).toHaveLength(2)
    expect(view.html()).not.toContain('weekly-open')
  })

  it('saves all four reminder choices and announces the in-app refresh', async () => {
    const events: string[] = []
    for (const name of ['lifecycle-reminders-refresh', 'weekly-focus-clear', 'weekly-focus-refresh']) {
      window.addEventListener(name, () => events.push(name))
    }
    const saved = {
      ...defaultLifecyclePreferencesView(), inAppEnabled: true,
      weeklyNextMove: false, monthlyClose: true, approvalNudge: true, deliveryNudge: false,
      locale: 'en' as const, revision: 1, updatedAt: '2026-12-24T09:00:00.000Z',
    }
    request.mockResolvedValueOnce(Response.json({ preferences: saved }))
    const view = mount(<LifecyclePreferencesPanel lang="en" initial={defaultLifecyclePreferencesView()} />)
    await view.click('lifecycle-monthly-close:on')
    await view.click('lifecycle-approval-nudge:on')
    await view.click('save')
    expect(JSON.parse(String(request.mock.calls[0]![1]?.body))).toEqual({
      weeklyNextMove: false, monthlyClose: true, approvalNudge: true, deliveryNudge: false, locale: 'en',
    })
    expect(events).toEqual(['lifecycle-reminders-refresh', 'weekly-focus-clear'])
  })
})

const alertResponse = () => Response.json({ notifications: [{
  id: 'alert', title: 'Shared alert', message: 'Visibility changed', type: 'sov_threshold',
  read: false, created_at: '2026-12-22T09:00:00Z',
}] })
const current = {
  id, touchpoint: 'weekly_next_move' as const, brandName: 'Harbour Books', title: null,
  actionKind: 'review_results' as const, periodKey: '2026-W52',
  deliveredAt: '2026-12-22T09:00:00Z', state: 'delivered' as const, actionable: true,
}
const past = {
  ...current, id: '44444444-4444-4444-8444-444444444444', brandName: 'Old Brand', periodKey: '2026-W51',
  deliveredAt: '2026-12-15T09:00:00Z', state: 'actioned' as const, actionable: false,
}

describe('personal weekly history', () => {
  it('never queries the weekly endpoint for a disabled bell', async () => {
    request.mockResolvedValueOnce(alertResponse())
    const view = mount(<NotificationBell initialCount={1} />)
    await view.click('trigger')
    expect(view.html()).toContain('Shared alert')
    expect(request.mock.calls.map(([url]) => url)).toEqual(['/api/notifications'])
  })

  it.each(['en', 'zh-HK'] as const)('reads on open and keeps Mark all read separate in %s', async locale => {
    const copy = locale === 'en' ? en : zhHK
    request.mockResolvedValueOnce(alertResponse())
      .mockResolvedValueOnce(Response.json({ history: [current, past] }))
      .mockResolvedValueOnce(Response.json({ ok: true }))
      .mockResolvedValueOnce(Response.json({ href: focus(locale).href }))
    const view = mount(<NotificationBell initialCount={1} lang={locale} weeklyFocusEnabled />, locale)
    await flush()
    expect(request).not.toHaveBeenCalled()
    await view.click('trigger')
    expect(request.mock.calls[1]?.[0]).toBe(historyEndpoint)
    expect(request.mock.calls[1]?.[1]?.method ?? 'GET').toBe('GET')
    expect(request.mock.calls[1]?.[1]?.body).toBeUndefined()
    const html = view.html()
    expect(html).toContain('weekly-history')
    expect(html).toContain('Old Brand')
    expect(html).toContain(locale === 'en' ? 'Opened' : '已開啟')
    expect(html.match(/data-testid="weekly-open"/g)).toHaveLength(1)
    await view.click(copy.notificationBell.mark)
    expect(request).toHaveBeenLastCalledWith('/api/notifications/read-all', { method: 'PUT' })
    expect(view.html()).toContain('weekly-open')
    expect(view.html()).not.toContain(copy.notificationBell.mark)
    await view.click('weekly-open')
    expect(request.mock.calls[3]?.[0]).toBe(endpoint)
    expect(JSON.parse(String(request.mock.calls[3]![1]?.body))).toEqual({ intent: 'open', id, locale })
    expect(hooks.push).toHaveBeenCalledWith(focus(locale).href)
  })

  it('keeps alerts usable after invalid personal data and refreshes history on reopen', async () => {
    request.mockResolvedValueOnce(alertResponse())
      .mockResolvedValueOnce(Response.json({ history: [{ ...current, href: focus().href }] }))
      .mockResolvedValueOnce(Response.json({ history: [past] }))
    const view = mount(<NotificationBell initialCount={1} weeklyFocusEnabled />)
    await view.click('trigger')
    expect(view.html()).toContain('Shared alert')
    expect(view.html()).toContain('Mark all read')
    expect(view.html()).toContain('Retry')
    expect(view.html()).not.toContain('weekly-open')
    await view.click('trigger')
    await view.click('trigger')
    expect(view.html()).toContain('Old Brand')
    expect(view.html()).not.toContain('weekly-open')
    expect(request.mock.calls.map(([url]) => url)).toEqual(['/api/notifications', historyEndpoint, historyEndpoint])
  })

  it('dismisses from the bell without marking alerts read or making another visit', async () => {
    request.mockResolvedValueOnce(Response.json({ focus: focus() }))
      .mockResolvedValueOnce(alertResponse())
      .mockResolvedValueOnce(Response.json({ history: [current] }))
      .mockResolvedValueOnce(Response.json({ href: null }))
    const view = mount(<>{home('en', true)}<NotificationBell initialCount={1} weeklyFocusEnabled /></>)
    await flush()
    await view.click('trigger')
    expect(view.html()).toContain('weekly-history')
    expect(view.html()).toContain('weekly-focus')
    await view.click('weekly-dismiss')
    expect(view.html()).toContain('Dismissed')
    expect(view.html()).not.toContain('weekly-focus')
    expect(view.html()).not.toContain('weekly-open')
    expect(view.html()).toContain('Mark all read')
    expect(request.mock.calls.map(([url, init]) => [url, init?.method ?? 'GET'])).toEqual([
      [endpoint, 'POST'], ['/api/notifications', 'GET'], [historyEndpoint, 'GET'], [endpoint, 'PUT'],
    ])
    expect(hooks.push).not.toHaveBeenCalled()
  })

  it('renders monthly-close and Work reminders in the unified history and opens a nudge through its own route', async () => {
    const monthly = {
      id: '55555555-5555-4555-8555-555555555555', touchpoint: 'monthly_close' as const,
      state: 'delivered' as const, brandName: 'Harbour Books', title: null,
      periodKey: '2026-12', actionKind: 'open_monthly_close' as const,
      deliveredAt: '2026-12-22T09:00:00Z', actionable: true,
    }
    const workNudge = {
      id: '66666666-6666-4666-8666-666666666666', touchpoint: 'approval_nudge' as const,
      state: 'delivered' as const, brandName: 'Harbour Books', title: 'Answer the top buyer question',
      periodKey: 'v2', actionKind: 'review_submitted_work' as const,
      deliveredAt: '2026-12-21T09:00:00Z', actionable: true,
    }
    const href = `/en/dashboard/${brandId}/actions/${workNudge.id}?view=review`
    request.mockResolvedValueOnce(alertResponse())
      .mockResolvedValueOnce(Response.json({ history: [monthly, workNudge] }))
      .mockResolvedValueOnce(Response.json({ href }))
    const view = mount(<NotificationBell initialCount={1} weeklyFocusEnabled />)
    await view.click('trigger')
    expect(view.html()).toContain('Harbour Books · December 2026')
    expect(view.html()).toContain('Answer the top buyer question')
    expect(view.html()).toContain(en.weeklyFocus.action.open_monthly_close)
    expect(view.html()).toContain(en.weeklyFocus.action.review_submitted_work)
    expect(request.mock.calls[1]?.[0]).toBe(historyEndpoint)
    await view.click('weekly-open')
    expect(request.mock.calls[2]?.[0]).toBe(historyEndpoint)
    expect(JSON.parse(String(request.mock.calls[2]![1]?.body))).toEqual({
      intent: 'open', id: workNudge.id, locale: 'en',
    })
    await flush()
    expect(hooks.push).toHaveBeenCalledWith(href)
  })
})
