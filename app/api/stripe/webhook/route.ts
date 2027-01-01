import { NextRequest, NextResponse } from 'next/server'
import { randomUUID } from 'node:crypto'
import { stripe, STRIPE_PRICES } from '@/lib/stripe'
import { db } from '@/lib/db'
import { acquireSubscriptionOpening, conflictingCheckout, loadBillingAccount, type BillingAccountLookup } from '@/lib/billing/accounts'
import { updateOneOffInvoiceStatus, type InvoiceStatus } from '@/lib/billing/invoices'
import {
  getPlanFromStripePrice,
  type CheckoutPlanId as Plan,
} from '@/lib/plans/catalog'

export const dynamic = 'force-dynamic'

type AccountStatus = 'active' | 'past_due' | 'cancelled' | 'trialing'
type PersistenceOutcome = 'applied' | 'duplicate' | 'stale' | 'not_found' | 'lease_lost'
type Sql = ReturnType<typeof db>

type CanonicalSubscription = {
  id: string
  customer?: unknown
  status: string
  items?: {
    data?: Array<{
      price?: { id?: string }
    }>
  }
}

const LIFECYCLE_EVENTS = new Set([
  'checkout.session.completed',
  'customer.subscription.created',
  'customer.subscription.updated',
  'customer.subscription.deleted',
  'invoice.payment_failed',
])

/**
 * Statuses for admin-issued one-off invoices (model C). These have no
 * subscription, so they never reach apply_stripe_account_event: the mirror in
 * billing_invoices is updated instead. Subscription invoices keep the existing
 * lifecycle path using the current or legacy subscription reference.
 */
const ONE_OFF_INVOICE_STATUS: Record<string, InvoiceStatus> = {
  'invoice.finalized': 'open',
  'invoice.paid': 'paid',
  'invoice.payment_failed': 'open',
  'invoice.voided': 'void',
  'invoice.marked_uncollectible': 'uncollectible',
}

async function handleOneOffInvoiceEvent(event: {
  type: string
  data: { object: unknown }
}): Promise<Response | null> {
  if (!Object.hasOwn(ONE_OFF_INVOICE_STATUS, event.type)) return null

  const object = event.data.object as Record<string, unknown>
  if (invoiceSubscriptionId(object)) return null // subscription invoice: existing path below

  const stripeInvoiceId = stripeId(object.id)
  if (!stripeInvoiceId) return invalidEvent('Invalid invoice id')

  const status = ONE_OFF_INVOICE_STATUS[event.type]!
  const hostedInvoiceUrl =
    typeof object.hosted_invoice_url === 'string' ? object.hosted_invoice_url : null

  try {
    // A webhook may arrive between a successful Stripe send and the local mirror write.
    const matched = await updateOneOffInvoiceStatus({ stripeInvoiceId, status, hostedInvoiceUrl })
    if (!matched && (object.metadata as { source?: string } | undefined)?.source === 'aiso_admin_one_off') {
      return NextResponse.json({ error: 'Invoice mirror is not ready' }, { status: 503 })
    }
  } catch (error) {
    // Surface a 5xx so Stripe retries: the invoice exists and its status is the
    // point of this event.
    console.error('[stripe/webhook] one-off invoice status update failed', error)
    return NextResponse.json({ error: 'Failed to update invoice status' }, { status: 500 })
  }

  return NextResponse.json({ ok: true })
}

function planForPrice(priceId: string): Plan | null {
  return getPlanFromStripePrice(priceId, STRIPE_PRICES)
}

function getPurchasedPlan(subscription: CanonicalSubscription): Plan | null {
  const items = subscription.items?.data
  if (!Array.isArray(items) || items.length === 0) return null

  // Per-fix billing (migration 107) adds a metered item beside the plan item on
  // an admin-opened account. That item is deliberately ignored here: the plan
  // still comes from the one plan-priced item. 0 or 2+ plan-priced items stay a
  // refusal rather than a guess — a subscription the webhook cannot attribute
  // must not be allowed to rewrite entitlements.
  const plans = items
    .map(item => planForPrice(item?.price?.id ?? ''))
    .filter((plan): plan is Plan => plan !== null)
  return plans.length === 1 ? plans[0]! : null
}

function getAccountState(
  stripeStatus: string,
  purchasedPlan: Plan,
): { plan: Plan; status: AccountStatus } | null {
  if (stripeStatus === 'active') return { plan: purchasedPlan, status: 'active' }
  if (stripeStatus === 'trialing') return { plan: purchasedPlan, status: 'trialing' }
  if (stripeStatus === 'past_due' || stripeStatus === 'incomplete') {
    return { plan: purchasedPlan, status: 'past_due' }
  }
  if (
    stripeStatus === 'incomplete_expired'
    || stripeStatus === 'canceled'
    || stripeStatus === 'unpaid'
    || stripeStatus === 'paused'
  ) {
    return { plan: 'basic', status: 'cancelled' }
  }
  return null
}

function stripeId(value: unknown): string | null {
  if (typeof value === 'string' && value) return value
  if (value && typeof value === 'object' && 'id' in value && typeof value.id === 'string') {
    return value.id
  }
  return null
}

function invalidEvent(message: string) {
  return NextResponse.json({ error: message }, { status: 400 })
}

function retryableLeaseResponse(message: string) {
  return NextResponse.json(
    { error: message },
    { status: 503, headers: { 'Retry-After': '5' } },
  )
}

function invoiceSubscriptionId(object: Record<string, unknown>): string | null {
  const parent = object.parent as { subscription_details?: { subscription?: unknown } } | null
  return stripeId(parent?.subscription_details?.subscription) ?? stripeId(object.subscription)
}

function getSubscriptionId(eventType: string, object: Record<string, unknown>): string | null {
  if (eventType === 'invoice.payment_failed') return invoiceSubscriptionId(object)
  if (eventType === 'checkout.session.completed') {
    return stripeId(object.subscription)
  }
  return stripeId(object.id)
}

async function canReplaceLegacyCustomer(account: BillingAccountLookup, customerId: string) {
  const customer = await stripe.customers.retrieve(customerId)
  if (customer.deleted || customer.id !== customerId || (customer.metadata.account_id && customer.metadata.account_id !== account.id)) return false
  if (await conflictingCheckout(account.id, customerId)) return false
  let verified = false
  for await (const subscription of stripe.subscriptions.list({ customer: customerId, status: 'all', limit: 100 })) {
    if (subscription.status !== 'canceled' && subscription.status !== 'incomplete_expired') return false
    if (subscription.id === account.stripe_subscription_id && stripeId(subscription.customer) === customerId) verified = true
  }
  if (account.stripe_subscription_id) return verified
  if (customer.metadata.account_id === account.id && ['aiso_admin_billing', 'aiso_billing'].includes(customer.metadata.source)) return true
  // Checkout customers can lack metadata. A durable invoice receipt still ties them to this account.
  for await (const invoice of stripe.invoices.list({ customer: customerId, limit: 100 })) {
    if (invoice.metadata?.account_id !== account.id || invoice.metadata?.source !== 'aiso_admin_one_off') continue
    const requestId = invoice.metadata.request_id
    if (!requestId || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(requestId)) continue
    const rows = await db()`select 1 from billing_invoice_requests
      where account_id = ${account.id}::uuid and request_id = ${requestId}::uuid and sent_invoice_id = ${invoice.id}`
    if (rows.length) return true
  }
  return false
}

async function persistEvent(args: {
  sql: Sql
  accountId: string | null
  customerId: string
  subscriptionId: string
  plan: Plan
  status: AccountStatus
  eventCreated: number
  eventId: string
  eventType: string
  leaseOwner: string
  previousSubscriptionId: string | null
  legacyEmail: string | null
}) {
  const apply = (legacy?: BillingAccountLookup) => args.sql`
    with applied as (
    select apply_stripe_account_event(
      p_account_id      => ${args.accountId}::uuid,
      p_subscription_id => ${args.subscriptionId},
      p_customer_id     => ${args.customerId},
      p_plan            => ${args.plan},
      p_status          => ${args.status},
      p_event_created   => ${args.eventCreated}::bigint,
      p_event_id        => ${args.eventId},
      p_event_type      => ${args.eventType},
      p_lease_owner     => ${args.leaseOwner}::uuid
    ) as result
    where ${args.accountId}::uuid is null or exists (
      select 1 from stripe_webhook_events where event_id = ${args.eventId} and account_id = ${args.accountId}::uuid
    ) or exists (
      select 1 from accounts where id = ${args.accountId}::uuid
        and (nullif(stripe_customer_id, '') is null or stripe_customer_id = ${args.customerId}
          or (stripe_customer_id = ${legacy?.stripe_customer_id ?? null}
            and stripe_subscription_id is not distinct from ${legacy?.stripe_subscription_id ?? null}::text
            and not exists (
              select 1 from account_billing b where b.account_id = accounts.id
                and (b.mode <> 'included' or b.stripe_metered_item_id is not null or b.stripe_customer_id <> accounts.stripe_customer_id)
            )
            and not exists (select 1 from accounts linked where linked.stripe_customer_id = ${args.customerId} and linked.id <> accounts.id)
            and exists (
              select 1 from profiles p join neon_auth."user" u on u.id = p.id
              where p.account_id = accounts.id and p.deactivated_at is null
                and lower(u.email) = lower(${args.legacyEmail}::text)
            )))
        and (nullif(stripe_subscription_id, '') is null or stripe_subscription_id = ${args.subscriptionId}
             or (status = 'cancelled' and stripe_subscription_id = ${args.previousSubscriptionId ?? legacy?.stripe_subscription_id ?? null}))
      for update
    )
    ), synced as (
      update account_billing set stripe_customer_id = ${args.customerId}, stripe_subscription_id = ${args.subscriptionId}, updated_at = now()
      where account_id = ${args.accountId}::uuid and stripe_customer_id = ${legacy?.stripe_customer_id ?? null}
        and mode = 'included' and exists (select 1 from applied where result = 'applied')
    )
    select result from applied
  `
  let rows = await apply()
  if (!rows.length && args.accountId && args.legacyEmail) {
    const account = await loadBillingAccount(args.accountId)
    const prior = account?.stripe_customer_id
    if (account && prior && prior !== args.customerId && (!account.stripe_subscription_id || account.status === 'cancelled')) {
      const opening = await acquireSubscriptionOpening(account, prior)
      if (!opening) return retryableLeaseResponse('Subscription opening in progress')
      try {
        if (await canReplaceLegacyCustomer(account, prior) && await opening.canOpen()) rows = await apply(account)
      } finally {
        await opening.release()
      }
    }
  }
  if (!rows.length && args.accountId) {
    return NextResponse.json({ error: 'Checkout billing relationship requires reconciliation' }, { status: 409 })
  }
  const outcome = rows[0]?.result as PersistenceOutcome | undefined

  if (outcome === 'not_found') {
    return NextResponse.json({ error: 'Stripe account linkage is not ready' }, { status: 503 })
  }
  if (outcome === 'lease_lost') {
    return retryableLeaseResponse('Stripe subscription processing lease was lost')
  }
  if (outcome === 'applied' || outcome === 'duplicate' || outcome === 'stale') {
    return null
  }

  console.error('[stripe/webhook] unexpected persistence outcome', outcome)
  return NextResponse.json({ error: 'Failed to persist Stripe event' }, { status: 500 })
}

export async function POST(req: NextRequest) {
  const rawBody = await req.text()
  const sig = req.headers.get('stripe-signature') ?? ''

  let event
  try {
    event = stripe.webhooks.constructEvent(rawBody, sig, process.env.STRIPE_WEBHOOK_SECRET!)
  } catch {
    return NextResponse.json({ error: 'Invalid signature' }, { status: 400 })
  }

  // One-off invoices (model C) have no subscription and update their own mirror.
  // Handled before the lifecycle branch so a one-off invoice.payment_failed is
  // not mistaken for a subscription event.
  const oneOffResponse = await handleOneOffInvoiceEvent(event)
  if (oneOffResponse) return oneOffResponse

  if (!LIFECYCLE_EVENTS.has(event.type)) {
    return NextResponse.json({ ok: true })
  }

  if (
    typeof event.id !== 'string'
    || !event.id
    || typeof event.created !== 'number'
    || !Number.isInteger(event.created)
    || event.created < 0
  ) {
    return invalidEvent('Invalid Stripe event metadata')
  }

  const object = event.data.object as unknown as Record<string, unknown>
  const subscriptionId = getSubscriptionId(event.type, object)
  if (!subscriptionId) return invalidEvent('Invalid event subscription')

  let accountId: string | null = null
  let previousSubscriptionId: string | null = null
  let checkoutCustomerId: string | null = null
  if (event.type === 'checkout.session.completed') {
    const metadata = object.metadata as { account_id?: unknown; previous_subscription_id?: unknown } | null | undefined
    accountId = typeof metadata?.account_id === 'string' && metadata.account_id
      ? metadata.account_id
      : null
    previousSubscriptionId = stripeId(metadata?.previous_subscription_id)
    checkoutCustomerId = stripeId(object.customer)
    if (!accountId || !checkoutCustomerId) {
      return invalidEvent('Invalid checkout metadata')
    }
  }

  const leaseOwner = randomUUID()
  let leaseAcquired = false
  let sql: Sql | null = null

  try {
    sql = db()
    const acquireRows = await sql`
      select acquire_stripe_subscription_lease(
        p_subscription_id => ${subscriptionId},
        p_lease_owner     => ${leaseOwner}::uuid
      ) as acquired
    `
    const acquired = acquireRows[0]?.acquired

    if (acquired === false) {
      return retryableLeaseResponse('Stripe subscription is already being processed')
    }
    if (acquired !== true) {
      console.error('[stripe/webhook] unexpected lease acquisition outcome', acquired)
      return NextResponse.json({ error: 'Failed to acquire Stripe processing lease' }, { status: 500 })
    }
    leaseAcquired = true

    const subscription = await stripe.subscriptions.retrieve(subscriptionId) as unknown as CanonicalSubscription
    if (!subscription || subscription.id !== subscriptionId) {
      return invalidEvent('Invalid canonical subscription')
    }

    const customerId = stripeId(subscription.customer)
    if (!customerId || (checkoutCustomerId && checkoutCustomerId !== customerId)) {
      return invalidEvent('Invalid subscription customer')
    }

    const purchasedPlan = getPurchasedPlan(subscription)
    if (!purchasedPlan) return invalidEvent('Unsupported subscription price')

    const accountState = getAccountState(subscription.status, purchasedPlan)
    if (!accountState) return invalidEvent('Unsupported subscription status')

    const failure = await persistEvent({
      sql,
      accountId,
      customerId,
      subscriptionId,
      plan: accountState.plan,
      status: accountState.status,
      eventCreated: event.created,
      eventId: event.id,
      eventType: event.type,
      leaseOwner,
      previousSubscriptionId,
      legacyEmail: accountId && !previousSubscriptionId && object.mode === 'subscription'
        && object.status === 'complete' && object.payment_status === 'paid'
        && (object.metadata as { plan?: string })?.plan === purchasedPlan
        && typeof object.customer_email === 'string' ? object.customer_email.trim() : null,
    })
    if (failure) return failure
  } catch (error) {
    console.error('[stripe/webhook] processing failed', error)
    return NextResponse.json({ error: 'Failed to process Stripe event' }, { status: 500 })
  } finally {
    if (leaseAcquired && sql) {
      try {
        await sql`
          select release_stripe_subscription_lease(
            p_subscription_id => ${subscriptionId},
            p_lease_owner     => ${leaseOwner}::uuid
          ) as released
        `
      } catch (releaseError) {
        console.error('[stripe/webhook] lease release failed', releaseError)
      }
    }
  }

  return NextResponse.json({ ok: true })
}
