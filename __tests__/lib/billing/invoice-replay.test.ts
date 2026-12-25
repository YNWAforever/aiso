import { PGlite } from '@electric-sql/pglite'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { POST } from '@/app/api/admin/billing/invoices/route'
import { listAccountInvoices, mirrorOneOffInvoice, updateOneOffInvoiceStatus } from '@/lib/billing/invoices'

const pg = new PGlite()
const accountId = randomUUID()
const adminId = randomUUID()
const otherAccountId = randomUUID()
vi.mock('@/lib/admin-guard', () => ({ requireApiAdmin: async () => ({ ok: true, profile: { id: adminId } }) }))
vi.mock('@/lib/billing/accounts', () => ({
  loadBillingAccount: async () => ({ id: accountId, stripe_customer_id: 'cus_fixture' }),
  ensureStripeCustomer: async () => ({ status: 'ok', customerId: 'cus_usd_default' }),
}))
vi.mock('@/lib/db', () => ({ db: () => async (parts: TemplateStringsArray, ...values: unknown[]) => {
  const text = parts.reduce((sql, part, i) => sql + (i ? `$${i}` : '') + part, '')
  return (await pg.query(text, values)).rows
} }))

// Model Stripe's per-step idempotency, including an accepted send whose response is lost.
const operations = new Map<string, string>()
let loseSend = false
let remainingDue = 3000
const providerInvoices = new Map<string, { id: string; customer: string; status: string; total: number; currency: string; description: string; metadata: Record<string, string> }>()
function accepted(options: { idempotencyKey: string }, id: string) {
  if (!operations.has(options.idempotencyKey)) operations.set(options.idempotencyKey, id)
  return { id: operations.get(options.idempotencyKey)! }
}
vi.mock('@/lib/stripe', () => ({ invoiceDaysUntilDue: () => 14, stripe: {
  invoices: {
    retrieve: async (id: string) => providerInvoices.get(id) ?? ({ id, customer: 'cus_fixture', status: 'paid', total: 5000, amount_due: remainingDue, currency: 'hkd',
      description: 'Credited service', metadata: { account_id: accountId, created_by: adminId } }),
    create: async (params: { currency: string }, opts: { idempotencyKey: string }) => {
      expect(params.currency).toBe('hkd')
      return accepted(opts, `in_${randomUUID().replaceAll('-', '')}`)
    },
    finalizeInvoice: async (id: string, _: unknown, opts: { idempotencyKey: string }) => accepted(opts, id),
    sendInvoice: async (id: string, _: unknown, opts: { idempotencyKey: string }) => {
      const result = accepted(opts, id)
      if (loseSend) { loseSend = false; throw new Error('Connection closed after delivery') }
      return { ...result, status: 'open' }
    },
  },
  invoiceItems: { create: async (params: { invoice: string; currency: string }, opts: { idempotencyKey: string }) => {
    expect(params.currency).toBe('hkd')
    return accepted(opts, params.invoice)
  } },
} }))

beforeAll(async () => {
  await pg.exec(`create role aeo_app bypassrls; create table accounts(id uuid primary key);
    create table clients(id uuid, account_id uuid, unique(id, account_id)); create table fix_packs(id uuid primary key);`)
  for (const file of ['107_per_fix_billing.sql', '120_admin_invoice_requests.sql']) {
    await pg.exec(readFileSync(`supabase/migrations/${file}`, 'utf8'))
  }
  await pg.query('insert into accounts values ($1), ($2)', [accountId, otherAccountId])
  await pg.exec('set role aeo_app')
})
afterAll(async () => { await pg.close() })
function issue(requestId: string, amountCents = 700) {
  return POST(new Request('http://localhost/api/admin/billing/invoices', { method: 'POST',
    body: JSON.stringify({ requestId, accountId, description: 'Retainer', currency: 'hkd', amountCents }) }))
}

describe('admin invoice submissions on local PostgreSQL', () => {
  it('replays an ambiguous send, a lost HTTP response and concurrent retries without issuing again', async () => {
    const requestId = randomUUID()
    loseSend = true
    expect((await issue(requestId)).status).toBe(502)
    const results = await Promise.all([issue(requestId), issue(requestId)])
    const invoiceIds = new Set<string>()
    for (const response of [...results, await issue(requestId)]) {
      expect(response.status).toBe(201)
      invoiceIds.add((await response.json()).invoice.stripeInvoiceId)
    }
    expect(invoiceIds.size).toBe(1)
    expect(operations.size).toBe(4)
    expect((await issue(requestId, 900)).status).toBe(409)
    const second = await issue(randomUUID())
    expect(second.status).toBe(201)
    expect(invoiceIds.has((await second.json()).invoice.stripeInvoiceId)).toBe(false)
    expect(operations.size).toBe(8)
  })

  it.each([['paid', 'open'], ['open', 'paid'], ['uncollectible', 'paid'], ['paid', 'uncollectible']] as const)('keeps the invoice paid after %s then %s', async (first, second) => {
    const requestId = randomUUID()
    const response = await issue(requestId)
    const { invoice } = await response.json()
    expect(await updateOneOffInvoiceStatus({ stripeInvoiceId: invoice.stripeInvoiceId, status: first, hostedInvoiceUrl: null })).toBe(true)
    expect((await (await issue(requestId)).json()).invoice.status).toBe(first)
    expect(await updateOneOffInvoiceStatus({ stripeInvoiceId: invoice.stripeInvoiceId, status: second, hostedInvoiceUrl: null })).toBe(true)
    expect((await (await issue(requestId)).json()).invoice.status).toBe('paid')
  })

  it.each([3000, 0])('repairs an existing understated invoice when the remaining balance is %i', async balance => {
    remainingDue = balance
    const id = `in_${randomUUID()}`
    await pg.query(`insert into billing_invoices (account_id, stripe_invoice_id, description, amount_cents, currency, created_by)
      values ($1, $2, 'Credited service', 3000, 'hkd', $3)`, [accountId, id, adminId])
    expect(await mirrorOneOffInvoice(id)).toMatchObject({ status: 'ok', invoice: { amountCents: 5000, status: 'paid' } })
  })

  it('does not move an invoice mirror to the account named in its metadata', async () => {
    const id = `in_${randomUUID()}`
    await pg.query(`insert into billing_invoices(account_id,stripe_invoice_id,description,amount_cents,currency,status,created_by)
      values ($1,$2,'Other account',700,'hkd','open',$3)`, [otherAccountId, id, adminId])
    providerInvoices.set(id, { id, customer: 'cus_fixture', description: 'Retainer', total: 700, status: 'open', currency: 'hkd',
      metadata: { account_id: accountId, created_by: adminId, source: 'aiso_admin_one_off' } })

    expect(await mirrorOneOffInvoice(id)).toEqual({ status: 'stripe_failed', code: 'INVOICE_MIRROR_FAILED' })
    const rows = await pg.query('select account_id from billing_invoices where stripe_invoice_id=$1', [id])
    expect(rows.rows).toEqual([{ account_id: otherAccountId }])
  })

  it('keeps the old hosted payment link reachable behind fifty newer paid invoices', async () => {
    await pg.query(`insert into billing_invoices(account_id,stripe_invoice_id,description,amount_cents,currency,status,hosted_invoice_url,created_by,created_at)
      select $1,'page_' || i,'Statement',100,'hkd',case when i=0 then 'open' else 'paid' end,
        'https://invoice.stripe.test/' || i,$2,now()+i*interval '1 day' from generate_series(0,50) i`, [accountId, adminId])
    const invoices = await listAccountInvoices(accountId)
    expect(invoices).toHaveLength(50)
    expect(invoices.every(row => row.accountId === accountId)).toBe(true)
    expect(invoices.some(row => row.stripeInvoiceId === 'page_0')).toBe(false)
  })
  it('links a verified sent invoice to its expired request without another provider operation', async () => {
    const requestId = randomUUID()
    loseSend = true
    expect((await issue(requestId)).status).toBe(502)
    const id = operations.get(`aiso-invoice-${requestId}-send`)!
    await pg.exec('reset role')
    try {
      await pg.query("update billing_invoice_requests set created_at=now()-interval '25 hours' where request_id=$1", [requestId])
    } finally { await pg.exec('set role aeo_app') }
    const count = operations.size
    const providerInvoice = { id, customer: 'cus_fixture', description: 'Retainer', total: 700, status: 'open', currency: 'hkd',
      metadata: { account_id: accountId, created_by: adminId, source: 'aiso_admin_one_off', request_id: requestId } }
    providerInvoices.set(id, providerInvoice)
    const repair = async (confirmedSent = false) => POST(new Request('http://localhost/api/admin/billing/invoices', {
      method: 'POST', body: JSON.stringify({ stripeInvoiceId: id, confirmedSent }),
    }))
    expect(await (await repair()).json()).toMatchObject({ invoice: { stripeInvoiceId: id }, needsSendConfirmation: true })
    expect((await issue(requestId)).status).toBe(409)
    providerInvoice.total = 701
    expect((await (await repair(true)).json()).reconciledRequestId).toBeUndefined()
    expect((await issue(requestId)).status).toBe(409)
    providerInvoice.total = 700
    expect(await (await repair(true)).json()).toMatchObject({ reconciledRequestId: requestId })
    expect(await (await issue(requestId)).json()).toMatchObject({ invoice: { stripeInvoiceId: id, amountCents: 700 } })
    expect(operations.size).toBe(count)
  })

  it('requires reconciliation for an incomplete request past the provider replay window', async () => {
    const requestId = randomUUID()
    await pg.query(`insert into billing_invoice_requests (request_id, account_id, created_by, payload, days_until_due, created_at)
      values ($1, $2, $3, '["Retainer",700,"hkd"]', 14, now() - interval '2 days')`, [requestId, accountId, adminId])
    const count = operations.size
    const response = await issue(requestId)
    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({ error: 'INVOICE_RECONCILIATION_REQUIRED' })
    expect(operations.size).toBe(count)
  })
})
