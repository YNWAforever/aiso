import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const createCheckoutSession = vi.fn()
const listLineItems = vi.fn()
const canOpen = vi.fn()
const getProfile = vi.fn()
const sessions = vi.fn(), subscriptions = vi.fn(), retrieve = vi.fn(), expire = vi.fn(), portal = vi.fn()
const account = vi.fn(), requireAuth = vi.fn()
vi.mock('@/lib/billing/accounts', () => ({
  loadBillingAccount: account,
  conflictingCheckout: async () => null,
  ensureStripeCustomer: async () => ({ status: 'ok', customerId: 'cus_1' }),
  acquireSubscriptionOpening: async () => ({ canOpen, release: vi.fn() }),
}))

vi.mock('@/lib/stripe', () => ({
  stripe: { checkout: { sessions: { create: createCheckoutSession, list: sessions, expire, listLineItems } }, subscriptions: { list: subscriptions, retrieve }, billingPortal: { sessions: { create: portal } } },
  STRIPE_PRICES: {
    basic: 'price_basic_test',
    pro: 'price_pro_test',
    enterprise: 'price_enterprise_test',
  },
  APP_URL: 'https://app.example.com',
}))

vi.mock('@/lib/auth', () => ({ getProfile, requireAuth }))

async function postCheckout(body: unknown, raw = false) {
  const { POST } = await import('@/app/api/stripe/checkout/route')
  return POST(new NextRequest('http://localhost/api/stripe/checkout', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: raw ? String(body) : JSON.stringify(body),
  }))
}

describe('POST /api/stripe/checkout', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    canOpen.mockResolvedValue(true)
    account.mockResolvedValue({ id: 'account-1', stripe_customer_id: 'cus_1' })
    sessions.mockReturnValue([])
    subscriptions.mockReturnValue([])
    portal.mockResolvedValue({ url: 'https://billing.stripe.test/session' })
    getProfile.mockResolvedValue({ account_id: 'account-1', email: 'owner@example.com' })
    createCheckoutSession.mockResolvedValue({ url: 'https://checkout.stripe.test/session' })
  })

  it('preserves a supported Hong Kong Chinese locale in checkout return URLs', async () => {
    const response = await postCheckout({ plan: 'pro', lang: 'zh-HK' })

    expect(response.status).toBe(200)
    expect(createCheckoutSession).toHaveBeenCalledWith(expect.objectContaining({
      line_items: [{ price: 'price_pro_test', quantity: 1 }],
      success_url: 'https://app.example.com/zh-HK/dashboard',
      cancel_url: 'https://app.example.com/zh-HK/pricing',
    }), { idempotencyKey: 'checkout:cus_1:first' })
  })

  it.each([null, [], 'pro', 1, { plan: {} }, { plan: null }, { plan: 1 }, { plan: 'pro', lang: [] }, { plan: 'pro', lang: null }])('rejects malformed checkout input %j without Stripe work', async body => {
    const response = await postCheckout(body)
    expect(response.status).toBe(400)
    expect(createCheckoutSession).not.toHaveBeenCalled()
  })

  it.each(['{', ' '.repeat(1025) + '{"plan":"pro"}'])('returns a stable 400 for malformed or oversized JSON', async body => {
    const response = await postCheckout(body, true)
    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ error: 'Invalid checkout request' })
    expect(createCheckoutSession).not.toHaveBeenCalled()
  })

  it('sanitizes Stripe failures in both the response and logs', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      createCheckoutSession.mockRejectedValue(new Error('private-customer-text', { cause: { key: 'private-customer-text' } }))
      const response = await postCheckout({ plan: 'pro' })
      expect(response.status).toBe(500)
      expect(await response.json()).toEqual({ error: 'Checkout temporarily unavailable' })
      expect(JSON.stringify(log.mock.calls)).not.toContain('private-customer-text')
    } finally { log.mockRestore() }
  })

  it('falls back to English for an unsupported locale', async () => {
    const response = await postCheckout({ plan: 'enterprise', lang: 'javascript:alert(1)' })

    expect(response.status).toBe(200)
    expect(createCheckoutSession).toHaveBeenCalledWith(expect.objectContaining({
      line_items: [{ price: 'price_enterprise_test', quantity: 1 }],
      success_url: 'https://app.example.com/en/dashboard',
      cancel_url: 'https://app.example.com/en/pricing',
    }), { idempotencyKey: 'checkout:cus_1:first' })
  })

  it.each(['free', 'unexpected', ''])('rejects non-checkout plan %j', async plan => {
    const response = await postCheckout({ plan, lang: 'en' })

    expect(response.status).toBe(400)
    expect(createCheckoutSession).not.toHaveBeenCalled()
    await expect(response.json()).resolves.toEqual({
      error: 'Invalid plan. Use basic, pro, or enterprise.',
    })
  })

  it.each([
    ['basic', 'price_basic_test'],
    ['pro', 'price_pro_test'],
    ['enterprise', 'price_enterprise_test'],
  ] as const)('selects the catalog-backed Stripe price for %s', async (plan, price) => {
    const response = await postCheckout({ plan, lang: 'en' })

    expect(response.status).toBe(200)
    expect(createCheckoutSession).toHaveBeenCalledWith(expect.objectContaining({
      line_items: [{ price, quantity: 1 }],
      metadata: { account_id: 'account-1', plan },
    }), { idempotencyKey: 'checkout:cus_1:first' })
  })

  it('does not create a replacement if the opening lease was lost during expiration', async () => {
    sessions.mockReturnValue([{ id: 'cs_old', mode: 'subscription', status: 'open',
      metadata: { account_id: 'account-1', plan: 'basic' } }])
    expire.mockImplementationOnce(async () => { canOpen.mockResolvedValue(false) })
    expect((await postCheckout({ plan: 'pro' })).status).toBe(409)
    expect(expire).toHaveBeenCalledWith('cs_old')
    expect(createCheckoutSession).not.toHaveBeenCalled()
  })

  it.each(['active', 'paused', 'past_due', 'unpaid'])('manages a linked %s subscription in the portal', async status => {
    account.mockResolvedValue({ id: 'account-1', stripe_customer_id: 'cus_1', stripe_subscription_id: 'sub_old', status: 'cancelled' })
    retrieve.mockResolvedValue({ status, customer: 'cus_1' })
    expect(await (await postCheckout({ plan: 'pro', lang: 'zh-HK' })).json()).toEqual({ url: 'https://billing.stripe.test/session' })
    expect(portal).toHaveBeenCalledWith({ customer: 'cus_1', return_url: 'https://app.example.com/zh-HK/dashboard/settings' })
    expect(createCheckoutSession).not.toHaveBeenCalled()
  })

  it('allows a terminal subscription to restart with the same customer and prior subscription reference', async () => {
    account.mockResolvedValue({ id: 'account-1', stripe_customer_id: 'cus_1', stripe_subscription_id: 'sub_old', status: 'cancelled' })
    retrieve.mockResolvedValue({ status: 'canceled', customer: 'cus_1' })
    expect((await postCheckout({ plan: 'basic' })).status).toBe(200)
    expect(createCheckoutSession.mock.calls[0][0]).toMatchObject({ customer: 'cus_1', metadata: { previous_subscription_id: 'sub_old' } })
  })

  it('reuses an open session, and uses its identity to replace an expired attempt', async () => {
    const previous = { id: 'cs_1', mode: 'subscription', status: 'open', url: 'https://checkout.stripe.test/open',
      metadata: { account_id: 'account-1', plan: 'pro' }, success_url: 'https://app.example.com/en/dashboard' }
    sessions.mockReturnValue([previous])
    listLineItems.mockResolvedValueOnce({ data: [{ price: { id: 'price_pro_test' }, quantity: 1 }], has_more: false })
    expect(await (await postCheckout({ plan: 'pro' })).json()).toEqual({ url: previous.url })
    expect(listLineItems).toHaveBeenCalledWith('cs_1', { limit: 2 })
    expect(createCheckoutSession).not.toHaveBeenCalled()
    expect((await postCheckout({ plan: 'basic' })).status).toBe(200)
    expect(expire).toHaveBeenCalledWith('cs_1')
    expect(createCheckoutSession.mock.calls[0][1]).toEqual({ idempotencyKey: 'checkout:cus_1:cs_1' })
  })

  it.each([
    { price: 'price_pro_retired', quantity: 1, more: false },
    { price: 'price_pro_test', quantity: 2, more: false },
    { price: 'price_pro_test', quantity: 1, more: true },
  ])('replaces an open session whose live line items differ from the current offer: %j', async ({ price, quantity, more }) => {
    sessions.mockReturnValue([{ id: 'cs_old', mode: 'subscription', status: 'open', url: 'https://checkout.stripe.test/old',
      metadata: { account_id: 'account-1', plan: 'pro' }, success_url: 'https://app.example.com/en/dashboard' }])
    listLineItems.mockResolvedValueOnce({ data: [{ price: { id: price }, quantity }], has_more: more })
    expect(await (await postCheckout({ plan: 'pro' })).json()).toEqual({ url: 'https://checkout.stripe.test/session' })
    expect(expire).toHaveBeenCalledWith('cs_old')
    expect(expire).toHaveBeenCalledBefore(createCheckoutSession)
    expect(createCheckoutSession).toHaveBeenCalledWith(expect.objectContaining({
      line_items: [{ price: 'price_pro_test', quantity: 1 }],
    }), { idempotencyKey: 'checkout:cus_1:cs_old' })
  })

  it('uses one provider idempotency key for simultaneous first attempts on different plans', async () => {
    const created = new Map<string, string>()
    createCheckoutSession.mockImplementation((params, options) => {
      const key = options.idempotencyKey
      if (created.has(key)) throw new Error('concurrent provider request')
      created.set(key, params.line_items[0].price)
      return { url: 'https://checkout.stripe.test/open' }
    })
    const responses = await Promise.all(['basic', 'pro'].map(plan => postCheckout({ plan })))
    expect(responses.map(response => response.status).sort()).toEqual([200, 500])
    expect(created.size).toBe(1)
  })

  it('detects completion before its webhook arrives', async () => {
    subscriptions.mockReturnValue([{ status: 'active' }])
    expect((await postCheckout({ plan: 'basic' })).status).toBe(200)
    expect(portal).toHaveBeenCalledOnce()
    expect(createCheckoutSession).not.toHaveBeenCalled()
  })

  it.each(['en', 'zh-HK', 'other'])('keeps the existing portal return for lang=%s', async input => {
    const { GET } = await import('@/app/api/stripe/portal/route')
    requireAuth.mockResolvedValue({ accounts: { stripe_customer_id: 'cus_1' } })
    void input
    await GET()
    expect(requireAuth).toHaveBeenCalledWith()
    expect(portal).toHaveBeenCalledWith({ customer: 'cus_1', return_url: 'https://app.example.com/en/dashboard/settings' })
  })
})
