import { NextRequest } from 'next/server'
import { POST as webhook } from '@/app/api/stripe/webhook/route'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { openAccountBilling } from '@/lib/billing/accounts'

const pg = new PGlite()
const admin = randomUUID()
const subscriptions = new Map<string, {
  id: string; status: string; customer: string; metadata: { request_id: string };
  items: { data: { id: string; price: { id: string } }[] }
}>()
const providerKeys = new Map<string, string>()
const createResponses = new Map<string, NonNullable<ReturnType<typeof subscriptions.get>>>()
let loseLinkResponse = false
let loseResponse = false
let rejectCleanup = false
let missingMeter = false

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
  fixPackMeterConfig: () => ({ priceId: 'meter_price', eventName: 'fix' }), stripe: { webhooks: { constructEvent: (raw: string) => JSON.parse(raw) }, subscriptions: {
    create: async (params: { customer: string; metadata: { request_id: string }; items: { price: string }[] }, options: { idempotencyKey: string }) => {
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
    create table accounts(id uuid primary key, plan text, status text, stripe_customer_id text, stripe_subscription_id text);
    create table clients(id uuid, account_id uuid, unique(id, account_id)); create table fix_packs(id uuid primary key);`)
  for (const file of ['024_stripe_lifecycle_integrity.sql', '107_per_fix_billing.sql']) {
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

describe('recurring subscription recovery on local PostgreSQL', () => {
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
