import { db } from '@/lib/db'
import { invoiceDaysUntilDue, stripe } from '@/lib/stripe'
import { ensureStripeCustomer, loadBillingAccount } from '@/lib/billing/accounts'

/**
 * Model C: one-off invoices the super admin issues against an account.
 * Design: docs/superpowers/specs/2026-11-11-per-fix-billing-design.md.
 *
 * Stripe is the source of truth for payment; `billing_invoices` is the local
 * mirror that lets the admin and client views render without a Stripe round
 * trip and lets a Stripe outage not erase what was issued. Because a Stripe
 * success followed by a local write failure is possible, the mirror is written
 * with an upsert keyed on `stripe_invoice_id` and can be repaired from Stripe
 * (`mirrorOneOffInvoice`) instead of issuing a second invoice.
 */

export type InvoiceCurrency = 'usd' | 'hkd'
export type InvoiceStatus = 'draft' | 'open' | 'paid' | 'void' | 'uncollectible'

export type BillingInvoiceRow = {
  id: string
  accountId: string
  stripeInvoiceId: string | null
  description: string
  amountCents: number
  currency: InvoiceCurrency
  status: InvoiceStatus
  hostedInvoiceUrl: string | null
  createdBy: string
  createdAt: string | Date
  updatedAt: string | Date
}

export type IssueInvoiceOutcome =
  | { status: 'ok'; invoice: BillingInvoiceRow }
  | { status: 'account_not_found' }
  | { status: 'conflict'; code: string }
  | { status: 'stripe_failed'; code: string }
  | { status: 'mirror_failed'; stripeInvoiceId: string; hostedInvoiceUrl: string | null }

export type MirrorInvoiceOutcome =
  | { status: 'ok'; invoice: BillingInvoiceRow; reconciledRequestId?: string; needsSendConfirmation?: boolean }
  | { status: 'stripe_failed'; code: string }
  | { status: 'not_found' }
  | { status: 'invalid'; code: string }

type StripeInvoiceShape = {
  id: string
  customer?: unknown
  status: string
  hosted_invoice_url?: string | null
  total?: number | null
  currency?: string | null
  description?: string | null
  metadata?: Record<string, string> | null
  lines?: { data?: Array<{ description?: string | null }> }
}

const INVOICE_STATUSES: readonly InvoiceStatus[] = [
  'draft', 'open', 'paid', 'void', 'uncollectible',
]

export function isInvoiceCurrency(value: unknown): value is InvoiceCurrency {
  return value === 'usd' || value === 'hkd'
}

export function isInvoiceStatus(value: unknown): value is InvoiceStatus {
  return typeof value === 'string' && (INVOICE_STATUSES as readonly string[]).includes(value)
}

export const MAX_INVOICE_AMOUNT_CENTS = 10_000_000

function mapInvoiceRow(row: Record<string, unknown> | undefined): BillingInvoiceRow | null {
  if (!row) return null
  return {
    id: row.id as string,
    accountId: row.account_id as string,
    stripeInvoiceId: (row.stripe_invoice_id as string | null) ?? null,
    description: row.description as string,
    amountCents: Number(row.amount_cents),
    currency: row.currency as InvoiceCurrency,
    status: row.status as InvoiceStatus,
    hostedInvoiceUrl: (row.hosted_invoice_url as string | null) ?? null,
    createdBy: row.created_by as string,
    createdAt: row.created_at as string | Date,
    updatedAt: row.updated_at as string | Date,
  }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

async function writeInvoiceMirror(args: {
  accountId: string
  stripeInvoiceId: string
  description: string
  amountCents: number
  currency: InvoiceCurrency
  status: InvoiceStatus
  hostedInvoiceUrl: string | null
  createdBy: string
}): Promise<BillingInvoiceRow | null> {
  const rows = await db()`
    insert into billing_invoices (
      account_id, stripe_invoice_id, description, amount_cents,
      currency, status, hosted_invoice_url, created_by
    )
    values (
      ${args.accountId}::uuid, ${args.stripeInvoiceId}, ${args.description},
      ${args.amountCents}, ${args.currency}, ${args.status},
      ${args.hostedInvoiceUrl}, ${args.createdBy}::uuid
    )
    on conflict (stripe_invoice_id) do update
      set status = case when billing_invoices.status in ('paid','void') then billing_invoices.status
                        when billing_invoices.status = 'uncollectible' and excluded.status in ('draft','open') then billing_invoices.status
                        when billing_invoices.status = 'open' and excluded.status = 'draft' then billing_invoices.status
                        else excluded.status end,
          amount_cents = excluded.amount_cents,
          hosted_invoice_url = coalesce(excluded.hosted_invoice_url, billing_invoices.hosted_invoice_url),
          updated_at = now()
    where billing_invoices.account_id = excluded.account_id
    returning id, account_id, stripe_invoice_id, description, amount_cents,
              currency, status, hosted_invoice_url, created_by, created_at, updated_at
  `
  return mapInvoiceRow(rows[0] as Record<string, unknown> | undefined)
}

/** Reserve each submission before contacting Stripe. Replay each provider step with its own key. */
export async function issueOneOffInvoice(input: {
  requestId: string
  accountId: string
  description: string
  amountCents: number
  currency: InvoiceCurrency
  createdBy: string
}): Promise<IssueInvoiceOutcome> {
  const account = await loadBillingAccount(input.accountId)
  if (!account) return { status: 'account_not_found' }

  const sql = db()
  const payload = JSON.stringify([input.description, input.amountCents, input.currency])
  await sql`insert into billing_invoice_requests (request_id, account_id, created_by, payload, days_until_due)
    values (${input.requestId}::uuid, ${account.id}::uuid, ${input.createdBy}::uuid, ${payload}::jsonb, ${invoiceDaysUntilDue()})
    on conflict (request_id) do nothing`
  const [receipt] = await sql`select days_until_due, sent_invoice_id, created_at > now() - interval '23 hours' as retryable
    from billing_invoice_requests where request_id = ${input.requestId}::uuid and account_id = ${account.id}::uuid
      and created_by = ${input.createdBy}::uuid and payload = ${payload}::jsonb`
  if (!receipt) return { status: 'conflict', code: 'INVOICE_REQUEST_MISMATCH' }
  if (receipt.sent_invoice_id) {
    const rows = await sql`select * from billing_invoices where account_id = ${account.id}::uuid and stripe_invoice_id = ${receipt.sent_invoice_id}`
    const invoice = mapInvoiceRow(rows[0])
    if (invoice) return { status: 'ok', invoice }
    const repaired = await mirrorOneOffInvoice(receipt.sent_invoice_id)
    if (repaired.status === 'ok') return repaired
    return { status: 'mirror_failed', stripeInvoiceId: receipt.sent_invoice_id, hostedInvoiceUrl: null }
  }
  if (!receipt.retryable) return { status: 'conflict', code: 'INVOICE_RECONCILIATION_REQUIRED' }
  const key = (step: string) => ({ idempotencyKey: `aiso-invoice-${input.requestId.toLowerCase()}-${step}` })
  const customer = await ensureStripeCustomer(account)
  if (customer.status !== 'ok') return customer

  let stripeInvoiceId: string | null = null
  let issued: StripeInvoiceShape
  let hostedInvoiceUrl: string | null = null
  try {
    const invoice = await stripe.invoices.create({
      customer: customer.customerId,
      collection_method: 'send_invoice',
      days_until_due: receipt.days_until_due,
      currency: input.currency,
      auto_advance: false,
      description: input.description,
      metadata: {
        account_id: account.id,
        source: 'aiso_admin_one_off',
        created_by: input.createdBy,
        request_id: input.requestId.toLowerCase(),
      },
    }, key('create')) as unknown as StripeInvoiceShape
    stripeInvoiceId = invoice.id

    await stripe.invoiceItems.create({
      customer: customer.customerId,
      invoice: invoice.id,
      amount: input.amountCents,
      currency: input.currency,
      description: input.description,
    }, key('item'))

    const finalized = await stripe.invoices.finalizeInvoice(invoice.id, {}, key('finalize')) as unknown as StripeInvoiceShape
    issued = await stripe.invoices.sendInvoice(invoice.id, {}, key('send')) as unknown as StripeInvoiceShape
    hostedInvoiceUrl = issued.hosted_invoice_url ?? finalized.hosted_invoice_url ?? null
  } catch (error) {
    console.error(
      '[billing] one-off invoice issue failed:',
      error instanceof Error ? error.message : 'unknown error',
    )
    return { status: 'stripe_failed', code: 'INVOICE_CREATE_FAILED' }
  }
  if (!stripeInvoiceId) return { status: 'stripe_failed', code: 'INVOICE_CREATE_FAILED' }

  try {
    await sql`update billing_invoice_requests set sent_invoice_id = ${stripeInvoiceId}
      where request_id = ${input.requestId}::uuid and account_id = ${account.id}::uuid`
    if (!isInvoiceStatus(issued.status)) return { status: 'mirror_failed', stripeInvoiceId, hostedInvoiceUrl }
    const mirrored = await writeInvoiceMirror({
      accountId: account.id,
      stripeInvoiceId,
      description: input.description,
      amountCents: issued.total ?? input.amountCents,
      currency: input.currency,
      status: issued.status,
      hostedInvoiceUrl,
      createdBy: input.createdBy,
    })
    if (!mirrored) return { status: 'mirror_failed', stripeInvoiceId, hostedInvoiceUrl }
    return { status: 'ok', invoice: mirrored }
  } catch (error) {
    console.error(
      '[billing] invoice mirror write failed:',
      error instanceof Error ? error.message : 'unknown error',
    )
    return { status: 'mirror_failed', stripeInvoiceId, hostedInvoiceUrl }
  }
}

function invoiceDescription(invoice: StripeInvoiceShape): string {
  const candidates = [
    invoice.description,
    invoice.lines?.data?.[0]?.description,
    'AISO one-off invoice',
  ]
  for (const candidate of candidates) {
    const text = typeof candidate === 'string' ? candidate.trim() : ''
    if (text.length >= 3) return text.slice(0, 500)
  }
  return 'AISO one-off invoice'
}

/**
 * Re-read an invoice from Stripe and upsert the local mirror. This is the repair
 * path for a mirror write that failed after Stripe accepted the invoice, and the
 * same shape the webhook uses to keep statuses current.
 */
export async function mirrorOneOffInvoice(stripeInvoiceId: string, confirmedSent = false): Promise<MirrorInvoiceOutcome> {
  let invoice: StripeInvoiceShape
  try {
    const retrieved = await stripe.invoices.retrieve(stripeInvoiceId, { expand: ['lines'] })
    invoice = retrieved as unknown as StripeInvoiceShape
  } catch (error) {
    if (isResourceMissing(error)) return { status: 'not_found' }
    console.error(
      '[billing] invoice retrieve failed:',
      error instanceof Error ? error.message : 'unknown error',
    )
    return { status: 'stripe_failed', code: 'INVOICE_LOOKUP_FAILED' }
  }

  const metadata = invoice.metadata ?? {}
  const accountId = metadata.account_id
  const createdBy = metadata.created_by
  if (typeof accountId !== 'string' || !UUID_RE.test(accountId)) {
    return { status: 'invalid', code: 'INVOICE_METADATA_MISSING' }
  }
  if (typeof createdBy !== 'string' || !UUID_RE.test(createdBy)) {
    return { status: 'invalid', code: 'INVOICE_METADATA_MISSING' }
  }

  const account = await loadBillingAccount(accountId)
  if (!account) return { status: 'not_found' }

  const customer = typeof invoice.customer === 'string' ? invoice.customer
    : invoice.customer && typeof invoice.customer === 'object' && 'id' in invoice.customer
      ? invoice.customer.id : null
  if (!account.stripe_customer_id || customer !== account.stripe_customer_id) {
    const receipt = account.stripe_customer_id && account.stripe_subscription_id && typeof customer === 'string' && customer
      && invoice.id === stripeInvoiceId && metadata.source === 'aiso_admin_one_off' && UUID_RE.test(metadata.request_id ?? '')
      ? await db()`select 1 from billing_invoice_requests
          where account_id = ${accountId}::uuid and request_id = ${metadata.request_id}::uuid
            and created_by = ${createdBy}::uuid and sent_invoice_id = ${stripeInvoiceId}
            and payload = ${JSON.stringify([invoice.description, invoice.total, invoice.currency])}::jsonb`
      : []
    if (!receipt.length) return { status: 'invalid', code: 'INVOICE_CUSTOMER_MISMATCH' }
  }

  if (!isInvoiceStatus(invoice.status)) {
    return { status: 'invalid', code: 'INVOICE_STATUS_UNSUPPORTED' }
  }
  const currency = invoice.currency
  if (!isInvoiceCurrency(currency)) {
    return { status: 'invalid', code: 'INVOICE_CURRENCY_UNSUPPORTED' }
  }
  const amountCents = invoice.total ?? 0
  if (!Number.isInteger(amountCents) || amountCents <= 0) {
    return { status: 'invalid', code: 'INVOICE_AMOUNT_MISSING' }
  }

  try {
    const mirrored = await writeInvoiceMirror({
      accountId,
      stripeInvoiceId: invoice.id,
      description: invoiceDescription(invoice),
      amountCents,
      currency,
      status: invoice.status,
      hostedInvoiceUrl: invoice.hosted_invoice_url ?? null,
      createdBy,
    })
    if (!mirrored) return { status: 'stripe_failed', code: 'INVOICE_MIRROR_FAILED' }
    const requestId = metadata.request_id
    if (metadata.source === 'aiso_admin_one_off' && UUID_RE.test(requestId ?? '') && invoice.status !== 'draft') {
      // Finalization alone can make an invoice open, even if its send failed.
      const canConfirm = confirmedSent || invoice.status === 'paid'
      const payload = JSON.stringify([invoice.description, amountCents, currency])
      const [receipt] = await db()`with matching as (
        select request_id, sent_invoice_id from billing_invoice_requests
        where request_id = ${requestId}::uuid and account_id = ${accountId}::uuid
          and created_by = ${createdBy}::uuid and payload = ${payload}::jsonb
      ), confirmed as (
        update billing_invoice_requests r set sent_invoice_id = ${invoice.id}
        from matching m where r.request_id = m.request_id and r.sent_invoice_id is null and ${canConfirm}
        returning r.request_id
      ) select exists(select 1 from confirmed) or sent_invoice_id = ${invoice.id} as reconciled,
               sent_invoice_id is null and not ${canConfirm} as needs_confirmation from matching`
      if (receipt?.reconciled) return { status: 'ok', invoice: mirrored, reconciledRequestId: requestId }
      if (receipt?.needs_confirmation) return { status: 'ok', invoice: mirrored, needsSendConfirmation: true }
    }
    return { status: 'ok', invoice: mirrored }
  } catch (error) {
    console.error(
      '[billing] invoice mirror upsert failed:',
      error instanceof Error ? error.message : 'unknown error',
    )
    return { status: 'stripe_failed', code: 'INVOICE_MIRROR_FAILED' }
  }
}

/**
 * Webhook path: update an existing mirrored one-off invoice's status. Never
 * creates a row — an invoice this app did not issue is not ours to mirror.
 * Returns false when there is no local row.
 */
export async function updateOneOffInvoiceStatus(args: {
  stripeInvoiceId: string
  status: InvoiceStatus
  hostedInvoiceUrl: string | null
}): Promise<boolean> {
  const rows = await db()`
    update billing_invoices
       set status = case when status in ('paid','void') then status
                         when status = 'uncollectible' and ${args.status}::text = 'open' then status
                         else ${args.status} end,
           hosted_invoice_url = coalesce(${args.hostedInvoiceUrl}, hosted_invoice_url), updated_at = now()
     where stripe_invoice_id = ${args.stripeInvoiceId}
     returning id
  `
  return rows.length > 0
}

/** Invoices for one account, newest first. Account-scoped by construction. */
export async function listAccountInvoices(accountId: string, limit = 50): Promise<BillingInvoiceRow[]> {
  const bounded = Math.min(Math.max(Math.trunc(limit) || 50, 1), 100)
  const rows = await db()`
    select id, account_id, stripe_invoice_id, description, amount_cents,
           currency, status, hosted_invoice_url, created_by, created_at, updated_at
    from billing_invoices
    where account_id = ${accountId}::uuid
    order by created_at desc
    limit ${bounded}
  `
  return (rows as Record<string, unknown>[])
    .map(row => mapInvoiceRow(row))
    .filter((row): row is BillingInvoiceRow => row !== null)
}

function isResourceMissing(error: unknown): boolean {
  return (
    typeof error === 'object'
    && error !== null
    && 'code' in error
    && (error as { code?: unknown }).code === 'resource_missing'
  )
}
