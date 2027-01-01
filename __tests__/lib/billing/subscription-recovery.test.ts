import { NextRequest } from 'next/server'
import { POST as checkout } from '@/app/api/stripe/checkout/route'
import { POST as webhook } from '@/app/api/stripe/webhook/route'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { openAccountBilling } from '@/lib/billing/accounts'
import { mirrorOneOffInvoice } from '@/lib/billing/invoices'

const pg = new PGlite()
const admin = randomUUID()
const subscriptions = new Map<string, {
  id: string; status: string; customer: string; metadata: { request_id: string };
  items: { data: { id: string; price: { id: string } }[] }
}>()
const providerKeys = new Map<string, string>()
const createResponses = new Map<string, NonNullable<ReturnType<typeof subscriptions.get>>>()
const getProfile = vi.fn()
const openSessions = new Map<string, { id: string; mode: string; status: string; metadata: { account_id: string } }>()
const createCheckout = vi.fn()
const beforeCreate = vi.fn()
const retrieveCustomer = vi.fn(async (id: string) => ({ id, metadata: {} }))
const retrieveInvoice = vi.fn()
let loseLinkResponse = false
let loseResponse = false
let rejectCleanup = false
let missingMeter = false

vi.mock('@/lib/auth', () => ({ getProfile: () => getProfile() }))
vi.mock('@/lib/db', () => ({ db: () => async (parts: TemplateStringsArray, ...values: unknown[]) => {
  const text = parts.reduce((sql, part, i) => sql + (i ? `$${i}` : '') + part, '')
  const result = await pg.query(text, values)
  if (loseLinkResponse && text.includes('select apply_stripe_account_event')) {
    loseLinkResponse = false
    throw new Error('Connection closed after account update committed')
  }
  return result.rows
} }))
vi.mock('@/lib/stripe', () => ({ STRIPE_PRICES: { basic: 'basic_price' }, invoiceDaysUntilDue: () => 14,
  APP_URL: 'https://fixture.test',
  fixPackMeterConfig: () => ({ priceId: 'meter_price', eventName: 'fix' }), stripe: {
    customers: { retrieve: (id: string) => retrieveCustomer(id) },
    invoices: {
      retrieve: (id: string) => retrieveInvoice(id),
      list: async function* ({ customer }: { customer: string }) {
        const invoice = await retrieveInvoice('in_fixture')
        if (invoice?.customer === customer) yield invoice
      },
    },
    checkout: { sessions: {
      list: ({ customer }: { customer?: string }) => customer
        ? openSessions.has(customer) ? [openSessions.get(customer)] : []
        : [...openSessions.values()],
      create: () => createCheckout(),
    } },
    webhooks: { constructEvent: (raw: string) => JSON.parse(raw) }, subscriptions: {
    create: async (params: { customer: string; metadata: { request_id: string }; items: { price: string }[] }, options: { idempotencyKey: string }) => {
      await beforeCreate()
      const id = providerKeys.get(options.idempotencyKey) ?? `sub_${randomUUID()}`
      providerKeys.set(options.idempotencyKey, id)
      if (!subscriptions.has(id)) subscriptions.set(id, { id, status: 'active', customer: params.customer, metadata: params.metadata,
        items: { data: params.items.filter(item => !missingMeter || item.price !== 'meter_price').map(item => ({ id: `si_${item.price}`, price: { id: item.price } })) } })
      if (!createResponses.has(id)) createResponses.set(id, structuredClone(subscriptions.get(id)!))
      if (loseResponse) { loseResponse = false; throw new Error('Response lost after acceptance') }
      return createResponses.get(id)
    },
    list: async function* ({ customer }: { customer: string }) {
      for (const subscription of subscriptions.values()) if (subscription.customer === customer) yield subscription
    },
    retrieve: async (id: string) => subscriptions.get(id),
    cancel: async (id: string) => {
      if (rejectCleanup) throw new Error('Cancellation unavailable')
      const subscription = subscriptions.get(id)!
      subscription.status = 'canceled'
      return subscription
    },
  } } }))

beforeAll(async () => {
  await pg.exec(`create role aeo_app bypassrls; create schema neon_auth;
    create table neon_auth."user"(id uuid, email text);
    create table profiles(id uuid, account_id uuid, deactivated_at timestamptz, created_at timestamptz);
    create table accounts(id uuid primary key, plan text, status text, stripe_customer_id text unique, stripe_subscription_id text);
    create table clients(id uuid, account_id uuid, unique(id, account_id)); create table fix_packs(id uuid primary key);`)
  for (const file of ['024_stripe_lifecycle_integrity.sql', '107_per_fix_billing.sql', '120_admin_invoice_requests.sql']) {
    await pg.exec(readFileSync(`supabase/migrations/${file}`, 'utf8'))
  }
  await pg.exec('grant all on all tables in schema public to aeo_app; grant execute on all functions in schema public to aeo_app; grant usage on schema neon_auth to aeo_app; grant select on neon_auth."user" to aeo_app')
  await pg.exec(readFileSync('supabase/migrations/131_billing_subscription_requests.sql', 'utf8'))
  await pg.exec('set role aeo_app')
})
afterAll(async () => { await pg.close() })
async function makeAccount() {
  const id = randomUUID()
  await pg.query("insert into accounts(id, stripe_customer_id, status) values ($1, $2, 'active')", [id, id])
  return id
}
const start = (accountId: string) => openAccountBilling({ accountId, openedBy: admin, mode: 'metered', createSubscription: true })
const openCheckout = (accountId: string) => {
  getProfile.mockResolvedValueOnce({ account_id: accountId })
  return checkout(new NextRequest('https://fixture.test/api/stripe/checkout', { method: 'POST', body: '{"plan":"basic"}' }))
}

describe('recurring subscription recovery on local PostgreSQL', () => {
  it.each([['old_basic', 'meter_price'], ['basic_price', 'old_meter']])(
    'sends a reserved price pair %s/%s to review after rotation without creating or cancelling', async (planPrice, meterPrice) => {
      const id = await makeAccount()
      const requestId = randomUUID()
      await pg.query(`insert into billing_subscription_requests
        (account_id, previous_subscription_id, customer_id, plan, plan_price, meter_price, days_until_due, request_id)
        values ($1, '', $2, 'basic', $3, $4, 14, $5)`, [id, id, planPrice, meterPrice, requestId])
      expect(await start(id)).toEqual({ status: 'subscription_review', reference: requestId })
      expect(providerKeys.has(`admin-subscription:${requestId}`)).toBe(false)
      expect((await pg.query('select subscription_id, cancelled_at from billing_subscription_requests where account_id=$1', [id])).rows)
        .toEqual([{ subscription_id: null, cancelled_at: null }])
    },
  )

  it('does not restart a cancelled subscription while a subscription Checkout is open', async () => {
    const id = await makeAccount()
    const previous = `sub_${randomUUID()}`
    subscriptions.set(previous, { id: previous, customer: id, status: 'canceled', metadata: { request_id: '' }, items: { data: [] } })
    await pg.query("update accounts set status='cancelled', stripe_subscription_id=$2 where id=$1", [id, previous])
    openSessions.set(id, { id: 'cs_open', mode: 'subscription', status: 'open', metadata: { account_id: id } })
    expect(await start(id)).toEqual({ status: 'subscription_review', reference: 'cs_open' })
    expect([...subscriptions.values()].filter(sub => sub.customer === id && sub.status === 'active')).toHaveLength(0)
    expect((await pg.query('select 1 from billing_subscription_requests where account_id=$1', [id])).rows).toEqual([])
    openSessions.delete(id)
    expect((await start(id)).status).toBe('ok')
  })

  it('blocks both entry points on an unbound pre-cutover session only for its own account', async () => {
    const id = await makeAccount()
    openSessions.set('unbound', { id: 'cs_legacy', mode: 'subscription', status: 'open', metadata: { account_id: id } })
    createCheckout.mockClear().mockResolvedValue({ url: 'https://checkout.stripe.test/open' })
    expect((await openCheckout(id)).status).toBe(409)
    expect(createCheckout).not.toHaveBeenCalled()
    expect(await start(id)).toEqual({ status: 'subscription_review', reference: 'cs_legacy' })
    expect((await openCheckout(await makeAccount())).status).toBe(200)
    openSessions.delete('unbound')
  })

  it('keeps an admin opening out while Checkout is being created, before Stripe lists it', async () => {
    const id = await makeAccount()
    let competing
    createCheckout.mockImplementationOnce(async () => {
      competing = await start(id)
      return { url: 'https://checkout.stripe.test/open' }
    })
    expect((await openCheckout(id)).status).toBe(200)
    expect(competing).toMatchObject({ status: 'subscription_review' })
    expect([...subscriptions.values()].some(sub => sub.customer === id)).toBe(false)
  })

  it('keeps Checkout out during admin creation and after an ambiguous provider response', async () => {
    const id = await makeAccount()
    let competing
    createCheckout.mockClear().mockResolvedValue({ url: 'https://checkout.stripe.test/open' })
    beforeCreate.mockImplementationOnce(async () => {
      competing = (await openCheckout(id)).status
      throw new Error('Unknown Stripe outcome')
    })
    expect((await start(id)).status).toBe('stripe_failed')
    expect(competing).toBe(409)
    expect((await openCheckout(id)).status).toBe(409)
    expect(createCheckout).not.toHaveBeenCalled()
    expect((await start(id)).status).toBe('ok')
  })

  it('sends an unlinked checkout subscription to review without creating or cancelling subscriptions', async () => {
    const customer = await makeAccount()
    const existing = `sub_${randomUUID()}`
    subscriptions.set(existing, { id: existing, customer, status: 'active', metadata: { request_id: '' },
      items: { data: [{ id: 'si_checkout', price: { id: 'basic_price' } }] } })
    expect(await start(customer)).toEqual({ status: 'subscription_review', reference: existing })
    expect(await start(customer)).toEqual({ status: 'subscription_review', reference: existing })
    expect([...subscriptions.values()].filter(sub => sub.customer === customer)).toEqual([
      expect.objectContaining({ id: existing, status: 'active' }),
    ])
    expect((await pg.query('select stripe_subscription_id from accounts where id=$1', [customer])).rows)
      .toEqual([{ stripe_subscription_id: null }])
  })

  it.each([false, true])('recovers an accepted opening even after the Stripe key expires (%s)', async expired => {
    const id = await makeAccount()
    loseResponse = true
    expect(await start(id)).toMatchObject({ status: 'stripe_failed' })
    if (expired) {
      providerKeys.clear()
      await pg.exec('reset role')
      await pg.query("update billing_subscription_requests set created_at = now() - interval '2 days' where account_id = $1", [id])
      await pg.exec('set role aeo_app')
    }
    await Promise.all([start(id), start(id)])
    const result = await start(id)
    expect(result.status).toBe('ok')
    const provider = [...subscriptions.values()].filter(sub => sub.customer === id)
    expect(provider).toHaveLength(1)
    expect(provider[0].status).toBe('active')
    const account = await pg.query('select stripe_subscription_id from accounts where id = $1', [id])
    expect(account.rows[0]).toEqual({ stripe_subscription_id: provider[0].id })
  })

  it('asks for review if the provider subscription acquired a second plan during recovery', async () => {
    const id = await makeAccount()
    loseResponse = true
    expect(await start(id)).toMatchObject({ status: 'stripe_failed' })
    const sub = [...subscriptions.values()].find(candidate => candidate.customer === id)!
    sub.items.data.push({ id: 'si_extra', price: { id: 'different_plan' } })
    expect(await start(id)).toEqual({ status: 'subscription_review', reference: sub.id })
    expect(sub.status).toBe('active')
    const account = await pg.query('select stripe_subscription_id from accounts where id = $1', [id])
    expect(account.rows[0]).toEqual({ stripe_subscription_id: null })
  })

  it('preserves the linked subscription if the database commits before the response is lost', async () => {
    const id = await makeAccount()
    loseLinkResponse = true
    const result = await start(id)
    const provider = [...subscriptions.values()].filter(sub => sub.customer === id)
    expect(provider).toHaveLength(1)
    expect(result).toEqual({ status: 'subscription_review', reference: provider[0].id })
    expect(provider[0].status).toBe('active')
    expect(await start(id)).toMatchObject({ status: 'ok', billing: { stripeSubscriptionId: provider[0].id } })
  })

  it('creates one replacement for a terminal subscription and reuses it on the next start', async () => {
    const id = await makeAccount()
    const original = await start(id)
    if (original.status !== 'ok') throw new Error('Expected original subscription')
    subscriptions.get(original.billing.stripeSubscriptionId!)!.status = 'canceled'
    await pg.query("update accounts set status = 'cancelled' where id = $1", [id])
    expect((await start(id)).status).toBe('ok')
    expect((await start(id)).status).toBe('ok')
    const active = [...subscriptions.values()].filter(sub => sub.customer === id && sub.status === 'active')
    expect(active).toHaveLength(1)
    expect(active[0].id).not.toBe(original.billing.stripeSubscriptionId)
  })

  it('keeps a failed cancellation identifiable and prevents another creation until cleanup succeeds', async () => {
    const id = await makeAccount()
    missingMeter = true
    rejectCleanup = true
    try {
      const [first, retry] = [await start(id), await start(id)]
      const provider = [...subscriptions.values()].filter(sub => sub.customer === id)
      expect(provider).toHaveLength(1)
      expect(provider[0].status).toBe('active')
      expect(first).toEqual({ status: 'subscription_review', reference: provider[0].id })
      expect(retry).toEqual(first)
      rejectCleanup = false
      expect(await start(id)).toEqual({ status: 'account_link_failed', subscriptionId: provider[0].id })
      expect(provider[0].status).toBe('canceled')
    } finally { missingMeter = false; rejectCleanup = false }
    expect((await start(id)).status).toBe('ok')
  })
})

it('protects an existing billing relationship and accepts replay after a legitimate replacement', async () => {
  const id = await makeAccount()
  const checkout = (subscriptionId: string, previous?: string) => {
    subscriptions.set(subscriptionId, { id: subscriptionId, customer: id, status: 'active', metadata: { request_id: '' },
      items: { data: [{ id: 'si_plan', price: { id: 'basic_price' } }] } })
    return webhook(new NextRequest('https://fixture.test/api/stripe/webhook', { method: 'POST', body: JSON.stringify({
      type: 'checkout.session.completed', id: 'evt_' + subscriptionId, created: 100,
      data: { object: { customer: id, subscription: subscriptionId, metadata: { account_id: id, previous_subscription_id: previous } } },
    }) }))
  }
  const first = 'sub_' + randomUUID(), second = 'sub_' + randomUUID()
  expect((await checkout(first)).status).toBe(200)
  expect((await checkout(second)).status).toBe(409)
  expect((await pg.query('select stripe_subscription_id from accounts where id=$1', [id])).rows).toEqual([{ stripe_subscription_id: first }])
  await pg.query("update accounts set status='cancelled' where id=$1", [id])
  expect((await checkout(second, first)).status).toBe(200)
  expect((await checkout(first)).status).toBe(200)
  expect((await pg.query('select stripe_subscription_id from accounts where id=$1', [id])).rows).toEqual([{ stripe_subscription_id: second }])
})

async function legacyCheckout() {
  const accountId = await makeAccount()
  const email = `${accountId}@example.test`
  await pg.exec('reset role')
  await pg.query('insert into neon_auth."user"(id, email) values ($1, $2)', [accountId, email])
  await pg.exec('set role aeo_app')
  await pg.query('insert into profiles(id, account_id) values ($1, $1)', [accountId])
  const requestId = randomUUID()
  const invoiceId = `in_${randomUUID()}`
  await pg.query(`insert into billing_invoice_requests(request_id, account_id, created_by, payload, days_until_due, sent_invoice_id)
    values ($1, $2, $3, '["Prior service",2000,"usd"]', 14, $4)`, [requestId, accountId, admin, invoiceId])
  const customer = `cus_${randomUUID()}`
  const subscription = `sub_${randomUUID()}`
  subscriptions.set(subscription, { id: subscription, customer, status: 'active', metadata: { request_id: '' },
    items: { data: [{ id: 'si_plan', price: { id: 'basic_price' } }] } })
  const session = { id: `cs_${randomUUID()}`, mode: 'subscription', status: 'complete', payment_status: 'paid',
    customer_email: email, customer, subscription, metadata: { account_id: accountId, plan: 'basic' } }
  const deliver = (type = 'checkout.session.completed', object: object = session) =>
    webhook(new NextRequest('https://fixture.test/api/stripe/webhook', { method: 'POST', body: JSON.stringify({
      id: `evt_${type}_${subscription}`, type, created: 100, data: { object },
    }) }))
  const account = async () => (await pg.query('select stripe_customer_id, stripe_subscription_id, status from accounts where id=$1', [accountId])).rows[0]
  return { accountId, session, deliver, account, requestId, invoiceId }
}

it('links a paid pre-cutover Checkout for an active member with an invoice-only customer and accepts lifecycle events', async () => {
  const { accountId, session, deliver, account, requestId, invoiceId } = await legacyCheckout()
  retrieveInvoice.mockResolvedValue({ id: invoiceId, customer: accountId, status: 'paid', total: 2000, currency: 'usd',
    description: 'Prior service', metadata: { account_id: accountId, source: 'aiso_admin_one_off', request_id: requestId, created_by: admin } })
  await pg.query(`insert into billing_invoices(account_id, stripe_invoice_id, description, amount_cents, currency, created_by)
    values ($1, $2, 'Prior service', 2000, 'usd', $3)`, [accountId, invoiceId, admin])
  expect((await deliver()).status).toBe(200)
  expect((await deliver()).status).toBe(200)
  expect((await pg.query('select event_id from stripe_webhook_events where account_id=$1', [accountId])).rows).toHaveLength(1)
  expect(await account()).toEqual({ stripe_customer_id: session.customer, stripe_subscription_id: session.subscription, status: 'active' })
  expect((await deliver('invoice.paid', { id: invoiceId, customer: accountId })).status).toBe(200)
  expect((await pg.query('select status from billing_invoices where account_id=$1 and stripe_invoice_id=$2', [accountId, invoiceId])).rows).toEqual([{ status: 'paid' }])
  subscriptions.get(session.subscription)!.status = 'past_due'
  expect((await deliver('customer.subscription.updated', { id: session.subscription })).status).toBe(200)
  expect(await account()).toMatchObject({ status: 'past_due' })
})

it.each(['included', 'cancelled'])('reconciles a verified legacy payment after a prior %s relationship', async kind => {
  const { accountId, session, deliver, account, requestId, invoiceId } = await legacyCheckout()
  retrieveInvoice.mockResolvedValue({ id: invoiceId, customer: accountId, status: 'paid', total: 2000, currency: 'usd',
    description: 'Prior service', metadata: { account_id: accountId, source: 'aiso_admin_one_off', request_id: requestId, created_by: admin } })
  if (kind === 'cancelled') {
    const previous = `sub_${randomUUID()}`
    retrieveCustomer.mockResolvedValueOnce({ id: accountId, metadata: { account_id: '', source: '' } })
    await pg.query("update accounts set status='cancelled', stripe_subscription_id=$2 where id=$1", [accountId, previous])
    subscriptions.set(previous, { id: previous, customer: accountId, status: 'canceled', metadata: { request_id: '' }, items: { data: [] } })
  } else {
    await pg.query(`insert into account_billing(account_id, stripe_customer_id, mode, opened_by)
      values ($1, $2, 'included', $3)`, [accountId, accountId, admin])
  }
  expect((await deliver()).status).toBe(200)
  expect(await account()).toMatchObject({ stripe_customer_id: session.customer, stripe_subscription_id: session.subscription })
  if (kind === 'included') {
    expect((await pg.query('select stripe_customer_id, stripe_subscription_id, mode from account_billing where account_id=$1', [accountId])).rows)
      .toEqual([{ stripe_customer_id: session.customer, stripe_subscription_id: session.subscription, mode: 'included' }])
  }
})

it('repairs a missing prior invoice mirror only from its exact durable send receipt after a legacy payment', async () => {
  const { accountId, deliver, requestId, invoiceId } = await legacyCheckout()
  retrieveInvoice.mockResolvedValue({ id: invoiceId, customer: accountId, status: 'paid', total: 2000, currency: 'usd',
    description: 'Prior service', metadata: { account_id: accountId, source: 'aiso_admin_one_off', request_id: requestId, created_by: admin } })
  expect((await deliver()).status).toBe(200)
  const prior = { customer: accountId, description: 'Prior service', total: 2000, currency: 'usd', status: 'paid',
    metadata: { account_id: accountId, source: 'aiso_admin_one_off', request_id: requestId, created_by: admin } }
  await pg.query(`update billing_invoice_requests set sent_invoice_id='in_missing' where request_id=$1`, [requestId])
  retrieveInvoice.mockResolvedValueOnce({ ...prior, id: 'in_unrelated' }).mockResolvedValueOnce({ ...prior, id: 'in_missing' })
  expect(await mirrorOneOffInvoice('in_unrelated')).toEqual({ status: 'invalid', code: 'INVOICE_CUSTOMER_MISMATCH' })
  expect(await mirrorOneOffInvoice('in_missing')).toMatchObject({ status: 'ok', reconciledRequestId: requestId })
  expect((await deliver('invoice.paid', { id: 'in_missing', customer: accountId })).status).toBe(200)
})

it.each(['nonmember', 'inactive member', 'no prefill', 'unpaid', 'wrong customer owner', 'already linked customer',
  'competing prior subscription', 'second new-customer subscription', 'paused subscription', 'metered billing', 'open Checkout'])(
  'does not replace a customer on a legacy Checkout with %s', async reason => {
    const { accountId, session, deliver, account } = await legacyCheckout()
    if (reason === 'nonmember') session.customer_email = 'somebody-else@example.test'
    if (reason === 'inactive member') await pg.query('update profiles set deactivated_at=now() where account_id=$1', [accountId])
    if (reason === 'no prefill') session.customer_email = ''
    if (reason === 'unpaid') session.payment_status = 'unpaid'
    if (reason === 'wrong customer owner') retrieveCustomer.mockResolvedValueOnce({
      id: accountId, metadata: { account_id: randomUUID(), source: 'aiso_admin_billing' },
    })
    if (reason === 'already linked customer') await pg.query('insert into accounts(id, stripe_customer_id) values ($1, $2)', [randomUUID(), session.customer])
    if (reason === 'competing prior subscription') subscriptions.set('sub_pending', {
      ...subscriptions.get(session.subscription)!, id: 'sub_pending', customer: accountId,
    })
    if (reason === 'second new-customer subscription') subscriptions.set('sub_pending', {
      ...subscriptions.get(session.subscription)!, id: 'sub_pending', customer: session.customer,
    })
    if (reason === 'paused subscription') {
      await pg.query("update accounts set status='cancelled', stripe_subscription_id='sub_paused' where id=$1", [accountId])
      subscriptions.set('sub_paused', { ...subscriptions.get(session.subscription)!, id: 'sub_paused', customer: accountId, status: 'paused' })
    }
    if (reason === 'metered billing') await pg.query(`insert into account_billing
      (account_id, stripe_customer_id, stripe_subscription_id, stripe_metered_item_id, mode, opened_by)
      values ($1, $2, 'sub_prior', 'si_meter', 'metered', $3)`, [accountId, accountId, admin])
    if (reason === 'open Checkout') openSessions.set(accountId, {
      id: 'cs_other', mode: 'subscription', status: 'open', metadata: { account_id: accountId },
    })
    const prior = await account()
    expect((await deliver()).status).toBe(409)
    expect(await account()).toEqual(prior)
    expect((await pg.query('select 1 from stripe_webhook_events where account_id=$1', [accountId])).rows).toEqual([])
  },
)
