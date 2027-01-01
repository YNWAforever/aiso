import { NextRequest, NextResponse } from 'next/server'
import { stripe, STRIPE_PRICES, APP_URL } from '@/lib/stripe'
import { acquireSubscriptionOpening, conflictingCheckout, ensureStripeCustomer, loadBillingAccount } from '@/lib/billing/accounts'
import { getProfile } from '@/lib/auth'
import { getCheckoutPlanId } from '@/lib/plans/catalog'
import { readLimitedJson } from '@/lib/approvals/request'

export const dynamic = 'force-dynamic'

const VALID_LANGS = ['en', 'zh-HK'] as const

function getSupportedLang(lang: unknown): (typeof VALID_LANGS)[number] {
  return typeof lang === 'string' && VALID_LANGS.includes(lang as (typeof VALID_LANGS)[number])
    ? lang as (typeof VALID_LANGS)[number]
    : 'en'
}

export async function POST(req: NextRequest) {
  let body: { plan?: unknown; lang?: unknown }
  try {
    const raw = await readLimitedJson(req, 1024)
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('invalid')
    body = raw
    if (typeof body.plan !== 'string' || (body.lang !== undefined && typeof body.lang !== 'string')) throw new Error('invalid')
  } catch {
    return NextResponse.json({ error: 'Invalid checkout request' }, { status: 400 })
  }
  const plan = getCheckoutPlanId(body.plan)
  const supportedLang = getSupportedLang(body.lang)
  const profile = await getProfile()
  if (!profile) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  if (!plan) {
    return NextResponse.json(
      { error: 'Invalid plan. Use basic, pro, or enterprise.' },
      { status: 400 },
    )
  }

  const priceId = STRIPE_PRICES[plan]
  if (!priceId) {
    return NextResponse.json({ error: `Price not configured for plan: ${plan}` }, { status: 500 })
  }

  let opening: Awaited<ReturnType<typeof acquireSubscriptionOpening>> = null
  try {
    const account = await loadBillingAccount(profile.account_id)
    if (!account) throw new Error('Billing account unavailable')
    if (account.stripe_subscription_id && !account.stripe_customer_id) {
      return NextResponse.json({ error: 'Contact billing to verify your subscription.' }, { status: 409 })
    }
    const customer = await ensureStripeCustomer(account)
    if (customer.status !== 'ok') throw new Error('Billing customer unavailable')
    const customerId = customer.customerId
    const portal = async () => {
      const session = await stripe.billingPortal.sessions.create({ customer: customerId,
        return_url: `${APP_URL}/${supportedLang}/dashboard/settings` })
      return NextResponse.json({ url: session.url })
    }
    if (account.stripe_subscription_id) {
      const linked = await stripe.subscriptions.retrieve(account.stripe_subscription_id)
      const owner = typeof linked.customer === 'string' ? linked.customer : linked.customer.id
      if (owner !== customerId) throw new Error('Subscription customer mismatch')
      if (linked.status !== 'canceled' && linked.status !== 'incomplete_expired') return await portal()
      if (account.status !== 'cancelled') throw new Error('Subscription update pending')
    }
    opening = await acquireSubscriptionOpening(account, customerId)
    if (!opening) return NextResponse.json({ error: 'Subscription opening in progress' }, { status: 409 })
    // The latest attempt supplies the same creation key to concurrent requests,
    // including requests for different plans. Never derive the key from the clock.
    let previous
    for await (const attempt of stripe.checkout.sessions.list({ customer: customerId, limit: 100 })) {
      if (attempt.mode === 'subscription' && attempt.metadata?.account_id === account.id) { previous = attempt; break }
    }
    if (await conflictingCheckout(account.id, customerId, previous?.id)) {
      return NextResponse.json({ error: 'Another subscription Checkout is still open' }, { status: 409 })
    }
    // Check the provider even when the checkout webhook has not linked its subscription yet.
    for await (const subscription of stripe.subscriptions.list({ customer: customerId, status: 'all', limit: 100 })) {
      if (subscription.status !== 'canceled' && subscription.status !== 'incomplete_expired') return await portal()
    }
    const pendingReview = () => NextResponse.json({ error: 'Subscription opening pending review' }, { status: 409 })
    if (previous?.status === 'open') {
      let reusable = false
      if (previous.metadata?.plan === plan && previous.success_url === `${APP_URL}/${supportedLang}/dashboard` && previous.url
        && (previous.metadata.previous_subscription_id ?? null) === (account.stripe_subscription_id ?? null)) {
        const items = await stripe.checkout.sessions.listLineItems(previous.id, { limit: 2 })
        reusable = items.has_more === false && items.data.length === 1 && items.data[0].price?.id === priceId && items.data[0].quantity === 1
      }
      if (!await opening.canOpen()) return pendingReview()
      if (reusable) return NextResponse.json({ url: previous.url })
      // Stripe refuses expiration if the customer completed it in another tab.
      await stripe.checkout.sessions.expire(previous.id)
    }
    if (previous?.status === 'complete') {
      if (typeof previous.subscription !== 'string') throw new Error('Checkout settlement pending')
      const linked = await stripe.subscriptions.retrieve(previous.subscription)
      if (linked.status !== 'canceled' && linked.status !== 'incomplete_expired') return await portal()
    }
    if (!await opening.canOpen()) return pendingReview()
    const session = await stripe.checkout.sessions.create({
      mode: 'subscription',
      payment_method_types: ['card'],
      line_items: [{ price: priceId, quantity: 1 }],
      customer: customerId,
      metadata: { account_id: profile.account_id, plan, ...(account.stripe_subscription_id ? { previous_subscription_id: account.stripe_subscription_id } : {}) },
      success_url: `${APP_URL}/${supportedLang}/dashboard`,
      cancel_url:  `${APP_URL}/${supportedLang}/pricing`,
    }, { idempotencyKey: `checkout:${customerId}:${previous?.id ?? 'first'}` })
    if (!session.url) throw new Error('Checkout session unavailable')
    return NextResponse.json({ url: session.url })
  } catch {
    console.error('[stripe/checkout] session creation failed')
    return NextResponse.json({ error: 'Checkout temporarily unavailable' }, { status: 500 })
  } finally {
    await opening?.release()
  }
}
