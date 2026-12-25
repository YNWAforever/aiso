import { randomUUID } from 'node:crypto'
import { db } from '@/lib/db'
import { fixPackMeterConfig, invoiceDaysUntilDue, stripe, STRIPE_PRICES } from '@/lib/stripe'
import { getPlanFromStripePrice, type CheckoutPlanId } from '@/lib/plans/catalog'

/**
 * Admin billing controls, model B (metered per-fix billing). Design:
 * docs/superpowers/specs/2026-11-11-per-fix-billing-design.md.
 *
 * The platform administrator opens an account's billing here: reuse/create the
 * Stripe customer, attach the metered price to the account's plan subscription
 * (or, explicitly, create that subscription), and upsert the `account_billing`
 * control row. This is the only writer of `account_billing` mode.
 *
 * Nothing here reports usage or charges per fix pack — that is
 * lib/billing/usage.ts — and opening billing never changes entitlements except
 * through the guarded apply_stripe_account_event path, whose job is exactly
 * that (plan/status columns). Failures are returned as explicit outcomes, never
 * as a success response over a failed write.
 */

export type BillingMode = 'included' | 'metered'

export type AccountBillingRow = {
  accountId: string
  stripeCustomerId: string
  stripeSubscriptionId: string | null
  stripeMeteredItemId: string | null
  mode: BillingMode
  openedBy: string
  openedAt: string | Date
  updatedAt: string | Date
}

export type OpenBillingOutcome =
  | { status: 'ok'; billing: AccountBillingRow }
  | { status: 'account_not_found' }
  | { status: 'metered_not_configured' }
  | { status: 'subscription_required' }
  | { status: 'stripe_failed'; code: string }
  | { status: 'account_link_failed'; subscriptionId: string }
  | { status: 'subscription_review'; reference: string }

export type OpenBillingInput = {
  accountId: string
  mode: BillingMode
  /** Plan used only when the admin also asks to create the subscription. */
  plan?: CheckoutPlanId
  /** Explicit opt-in: create a send-invoice plan subscription when none exists. */
  createSubscription?: boolean
  openedBy: string
}

export type BillingAccountLookup = {
  id: string
  plan: string
  status: string
  stripe_customer_id: string | null
  stripe_subscription_id: string | null
  owner_email: string | null
}

export type CustomerOutcome =
  | { status: 'ok'; customerId: string }
  | { status: 'stripe_failed'; code: string }

type StripeSubscriptionShape = {
  id: string
  status: string
  customer?: unknown
  items?: { has_more?: boolean; data?: Array<{ id: string; price?: { id?: string } }> }
}

/** One account, with the owner's auth email used only when creating a customer. */
export async function loadBillingAccount(accountId: string): Promise<BillingAccountLookup | null> {
  const rows = await db()`
    select
      a.id, a.plan, a.status, a.stripe_customer_id, a.stripe_subscription_id,
      (
        select u.email
        from profiles p
        join neon_auth."user" u on u.id = p.id
        where p.account_id = a.id and p.deactivated_at is null
        order by p.created_at, p.id
        limit 1
      ) as owner_email
    from accounts a
    where a.id = ${accountId}::uuid
    limit 1
  `
  return (rows[0] as BillingAccountLookup | undefined) ?? null
}

/**
 * Reuse the account's Stripe customer, or create one and store it. The
 * `stripe_customer_id is null` predicate makes the link a compare-and-set: two
 * concurrent admin actions cannot overwrite each other's customer.
 */
export async function ensureStripeCustomer(
  account: BillingAccountLookup,
): Promise<CustomerOutcome> {
  if (account.stripe_customer_id) return { status: 'ok', customerId: account.stripe_customer_id }

  let customerId: string
  try {
    const customer = await stripe.customers.create({
      email: account.owner_email ?? undefined,
      metadata: { account_id: account.id, source: 'aiso_billing' },
    }, { idempotencyKey: `billing-customer:${account.id}` })
    customerId = customer.id
  } catch {
    console.error('[billing] customer create failed')
    return { status: 'stripe_failed', code: 'CUSTOMER_CREATE_FAILED' }
  }

  try {
    const rows = await db()`
      update accounts
         set stripe_customer_id = ${customerId}
       where id = ${account.id}::uuid
         and stripe_customer_id is null
      returning stripe_customer_id
    `
    if (rows.length > 0) return { status: 'ok', customerId }

    // A concurrent checkout or admin operation may already have linked this customer.
    const current = await loadBillingAccount(account.id)
    if (current?.stripe_customer_id) {
      if (current.stripe_customer_id !== customerId) console.warn('[billing] discarded duplicate Stripe customer', customerId)
      return { status: 'ok', customerId: current.stripe_customer_id }
    }
    return { status: 'stripe_failed', code: 'CUSTOMER_LINK_FAILED' }
  } catch {
    console.error('[billing] customer link failed')
    return { status: 'stripe_failed', code: 'CUSTOMER_LINK_FAILED' }
  }
}

export async function loadAccountBilling(accountId: string): Promise<AccountBillingRow | null> {
  const rows = await db()`
    select account_id, stripe_customer_id, stripe_subscription_id,
           stripe_metered_item_id, mode, opened_by, opened_at, updated_at
    from account_billing
    where account_id = ${accountId}::uuid
    limit 1
  `
  return mapBillingRow(rows[0] as Record<string, unknown> | undefined)
}

function mapBillingRow(row: Record<string, unknown> | undefined): AccountBillingRow | null {
  if (!row) return null
  return {
    accountId: row.account_id as string,
    stripeCustomerId: row.stripe_customer_id as string,
    stripeSubscriptionId: (row.stripe_subscription_id as string | null) ?? null,
    stripeMeteredItemId: (row.stripe_metered_item_id as string | null) ?? null,
    mode: row.mode as BillingMode,
    openedBy: row.opened_by as string,
    openedAt: row.opened_at as string | Date,
    updatedAt: row.updated_at as string | Date,
  }
}

const ACTIVE_SUBSCRIPTION_STATUSES = new Set(['active', 'trialing', 'past_due'])
const ACCOUNT_STATUS_BY_STRIPE_STATUS: Record<string, 'active' | 'past_due' | 'cancelled' | 'trialing'> = {
  active: 'active',
  trialing: 'trialing',
  past_due: 'past_due',
  incomplete: 'past_due',
  incomplete_expired: 'cancelled',
  canceled: 'cancelled',
  unpaid: 'past_due',
  paused: 'cancelled',
}

async function retrieveSubscription(id: string): Promise<StripeSubscriptionShape | null> {
  try {
    const subscription = await stripe.subscriptions.retrieve(id)
    return subscription as unknown as StripeSubscriptionShape
  } catch (error) {
    console.error(
      '[billing] subscription retrieve failed:',
      error instanceof Error ? error.message : 'unknown error',
    )
    return null
  }
}

function subscriptionItems(subscription: StripeSubscriptionShape) {
  return subscription.items?.data ?? []
}

function stripeCustomerId(value: unknown): string | null {
  if (typeof value === 'string' && value) return value
  if (value && typeof value === 'object' && 'id' in value && typeof (value as { id?: unknown }).id === 'string') {
    return (value as { id: string }).id
  }
  return null
}

export async function acquireSubscriptionOpening(account: BillingAccountLookup, customerId: string) {
  const sql = db()
  const key = `account-opening:${account.id}`
  const owner = randomUUID()
  const [lease] = await sql`select acquire_stripe_subscription_lease(${key}, ${owner}::uuid) as acquired`
  if (lease?.acquired !== true) return null
  return {
    async canOpen(requestId: string | null = null) {
      const [row] = await sql`
        select true as allowed from accounts a
        where a.id = ${account.id}::uuid and a.stripe_customer_id = ${customerId}
          and a.stripe_subscription_id is not distinct from ${account.stripe_subscription_id}::text
          and exists (
            select 1 from stripe_subscription_processing_leases
            where subscription_id = ${key} and lease_owner = ${owner}::uuid and lease_expires_at > clock_timestamp()
          )
          and not exists (
            select 1 from billing_subscription_requests
            where account_id = a.id and previous_subscription_id = ${account.stripe_subscription_id ?? ''}
              and cancelled_at is null and request_id is distinct from ${requestId}::uuid
          )`
      return row?.allowed === true
    },
    async release() {
      try {
        await sql`select release_stripe_subscription_lease(${key}, ${owner}::uuid)`
      } catch {
        console.error('[billing] subscription opening lease release failed')
      }
    },
  }
}

export async function conflictingCheckout(accountId: string, customerId: string, allowedSessionId?: string) {
  for await (const session of stripe.checkout.sessions.list({ status: 'open', limit: 100 })) {
    if (session.mode !== 'subscription' || session.id === allowedSessionId) continue
    if (session.metadata?.account_id === accountId || stripeCustomerId(session.customer) === customerId) return session.id
  }
  return null
}

function meteredItemIn(
  subscription: StripeSubscriptionShape,
  meteredPriceId: string,
): { id: string } | null {
  return subscriptionItems(subscription).find(item => item.price?.id === meteredPriceId) ?? null
}

/**
 * The webhook requires exactly one plan item. The admin action also checks
 * that the only additional item is the configured meter it manages.
 */
function hasUnexpectedItems(subscription: StripeSubscriptionShape, meteredPriceId: string, expectedPlanPrice?: string): boolean {
  const items = subscriptionItems(subscription)
  const plans = items.filter(item => expectedPlanPrice !== undefined
    ? item.price?.id === expectedPlanPrice
    : getPlanFromStripePrice(item.price?.id ?? '', STRIPE_PRICES) !== null)
  if (plans.length !== 1 || plans[0].price?.id === meteredPriceId) return true
  const otherItems = items.filter(item => item !== plans[0])
  return otherItems.length > 1 || otherItems.some(item => item.price?.id !== meteredPriceId)
}

function isResourceMissing(error: unknown): boolean {
  return (
    typeof error === 'object'
    && error !== null
    && 'code' in error
    && (error as { code?: unknown }).code === 'resource_missing'
  )
}

/**
 * Link an admin-created subscription to its account through the guarded event
 * path. A raw UPDATE would bypass the event ledger, the lease and the stale
 * ordering that the Stripe webhook depends on. Only a definite rejection
 * permits cleanup. A lost response can follow a successful commit.
 */
async function linkSubscriptionToAccount(args: {
  accountId: string
  subscriptionId: string
  customerId: string
  plan: CheckoutPlanId
  stripeStatus: string
  previousSubscriptionId: string | null
}): Promise<'linked' | 'rejected' | 'unconfirmed'> {
  const accountStatus = ACCOUNT_STATUS_BY_STRIPE_STATUS[args.stripeStatus]
  if (!accountStatus) return 'rejected'

  const leaseOwner = randomUUID()
  const sql = db()
  try {
    const acquiredRows = await sql`
      select acquire_stripe_subscription_lease(
        p_subscription_id => ${args.subscriptionId},
        p_lease_owner     => ${leaseOwner}::uuid
      ) as acquired
    `
    if (acquiredRows[0]?.acquired !== true) return 'unconfirmed'

    try {
      const rows = await sql`
        select apply_stripe_account_event(
          p_account_id      => ${args.accountId}::uuid,
          p_subscription_id => ${args.subscriptionId},
          p_customer_id     => ${args.customerId},
          p_plan            => ${args.plan},
          p_status          => ${accountStatus},
          p_event_created   => ${Math.floor(Date.now() / 1000)}::bigint,
          p_event_id        => ${`adminbilling:${randomUUID()}`},
          p_event_type      => 'admin.billing.open',
          p_lease_owner     => ${leaseOwner}::uuid
        ) as result from (
          select id from accounts where id = ${args.accountId}::uuid
            and (stripe_subscription_id is not distinct from ${args.previousSubscriptionId}::text
                 or stripe_subscription_id = ${args.subscriptionId})
          for update
        ) eligible
      `
      const outcome = rows[0]?.result
      if (outcome === 'applied') return 'linked'
      if (outcome === 'not_found' || rows.length === 0) return 'rejected'
      return 'unconfirmed'
    } finally {
      try {
        await sql`
          select release_stripe_subscription_lease(
            p_subscription_id => ${args.subscriptionId},
            p_lease_owner     => ${leaseOwner}::uuid
          ) as released
        `
      } catch (releaseError) {
        console.error('[billing] admin lease release failed', releaseError)
      }
    }
  } catch (error) {
    console.error(
      '[billing] admin subscription link failed:',
      error instanceof Error ? error.message : 'unknown error',
    )
    return 'unconfirmed'
  }
}

async function cancelUnlinkedSubscription(subscriptionId: string): Promise<boolean> {
  try {
    const cancelled = await stripe.subscriptions.cancel(subscriptionId)
    return cancelled.id === subscriptionId && cancelled.status === 'canceled'
  } catch (error) {
    console.error(
      '[billing] failed to cancel unlinked subscription',
      subscriptionId,
      error instanceof Error ? error.message : 'unknown error',
    )
    return false
  }
}

async function upsertAccountBilling(args: {
  accountId: string
  customerId: string
  subscriptionId: string | null
  meteredItemId: string | null
  mode: BillingMode
  openedBy: string
}): Promise<OpenBillingOutcome> {
  try {
    const rows = await db()`
      insert into account_billing (
        account_id, stripe_customer_id, stripe_subscription_id,
        stripe_metered_item_id, mode, opened_by
      )
      values (
        ${args.accountId}::uuid, ${args.customerId}, ${args.subscriptionId},
        ${args.meteredItemId}, ${args.mode}, ${args.openedBy}::uuid
      )
      on conflict (account_id) do update
        set stripe_customer_id = excluded.stripe_customer_id,
            stripe_subscription_id = excluded.stripe_subscription_id,
            stripe_metered_item_id = excluded.stripe_metered_item_id,
            mode = excluded.mode,
            updated_at = now()
      returning account_id, stripe_customer_id, stripe_subscription_id,
                stripe_metered_item_id, mode, opened_by, opened_at, updated_at
    `
    const billing = mapBillingRow(rows[0] as Record<string, unknown> | undefined)
    if (!billing) return { status: 'stripe_failed', code: 'BILLING_UPSERT_FAILED' }
    return { status: 'ok', billing }
  } catch (error) {
    console.error(
      '[billing] account billing upsert failed:',
      error instanceof Error ? error.message : 'unknown error',
    )
    return { status: 'stripe_failed', code: 'BILLING_UPSERT_FAILED' }
  }
}

/**
 * Ensure the account's plan subscription carries the metered item, attaching it
 * (or creating the whole subscription when explicitly requested and none
 * exists). Returns the metered item id on success.
 */
type MeteredResult =
  | { status: 'ok'; subscriptionId: string; meteredItemId: string }
  | Exclude<OpenBillingOutcome, { status: 'ok' }>

type MeteredInput = {
  account: BillingAccountLookup
  customerId: string
  plan: CheckoutPlanId
  createSubscription: boolean
}

async function ensureMeteredItem(args: MeteredInput): Promise<MeteredResult> {
  const { priceId: meteredPriceId } = fixPackMeterConfig()
  if (!meteredPriceId) return { status: 'metered_not_configured' }

  if (args.account.stripe_subscription_id) {
    const subscription = await retrieveSubscription(args.account.stripe_subscription_id)
    if (!subscription) return { status: 'stripe_failed', code: 'SUBSCRIPTION_LOOKUP_FAILED' }
    if (stripeCustomerId(subscription.customer) !== args.customerId) {
      return { status: 'stripe_failed', code: 'SUBSCRIPTION_CUSTOMER_MISMATCH' }
    }
    if (args.createSubscription && ['canceled', 'incomplete_expired'].includes(subscription.status)) {
      return startMeteredSubscription(args, meteredPriceId)
    }
    if (!ACTIVE_SUBSCRIPTION_STATUSES.has(subscription.status)) {
      return { status: 'stripe_failed', code: 'SUBSCRIPTION_INACTIVE' }
    }
    if (hasUnexpectedItems(subscription, meteredPriceId)) {
      return { status: 'stripe_failed', code: 'SUBSCRIPTION_ITEMS_UNSUPPORTED' }
    }

    const existing = meteredItemIn(subscription, meteredPriceId)
    if (existing) {
      return { status: 'ok', subscriptionId: subscription.id, meteredItemId: existing.id }
    }

    try {
      // Metered prices must not carry a quantity: Stripe rejects
      // `quantity` for them ("You cannot set the quantity for metered
      // plans"), and the unit is the meter event, not a seat count.
      const created = await stripe.subscriptionItems.create({
        subscription: subscription.id,
        price: meteredPriceId,
      })
      return { status: 'ok', subscriptionId: subscription.id, meteredItemId: created.id }
    } catch (error) {
      console.error(
        '[billing] metered item attach failed:',
        error instanceof Error ? error.message : 'unknown error',
      )
      return { status: 'stripe_failed', code: 'METERED_ITEM_ATTACH_FAILED' }
    }
  }

  if (!args.createSubscription) return { status: 'subscription_required' }
  return startMeteredSubscription(args, meteredPriceId)
}

async function startMeteredSubscription(args: MeteredInput, meteredPriceId: string): Promise<MeteredResult> {
  const planPrice = STRIPE_PRICES[args.plan]
  if (!planPrice) return { status: 'stripe_failed', code: 'PLAN_PRICE_MISSING' }
  const opening = await acquireSubscriptionOpening(args.account, args.customerId)
  if (!opening) return { status: 'subscription_review', reference: args.account.id }
  try {
    try {
      const sessionId = await conflictingCheckout(args.account.id, args.customerId)
      if (sessionId) return { status: 'subscription_review', reference: sessionId }
    } catch {
      return { status: 'stripe_failed', code: 'CHECKOUT_LOOKUP_FAILED' }
    }
    return await resumeMeteredSubscription(args, planPrice, meteredPriceId, opening.canOpen)
  } finally {
    await opening.release()
  }
}

async function resumeMeteredSubscription(
  args: MeteredInput, planPrice: string, meteredPriceId: string, canOpen: (requestId: string) => Promise<boolean>,
): Promise<MeteredResult> {
  const sql = db()
  const previous = args.account.stripe_subscription_id ?? ''
  const reserved = await sql`
    insert into billing_subscription_requests
      (account_id, previous_subscription_id, customer_id, plan, plan_price, meter_price, days_until_due)
    values (${args.account.id}::uuid, ${previous}, ${args.customerId}, ${args.plan}, ${planPrice}, ${meteredPriceId}, ${invoiceDaysUntilDue()})
    on conflict (account_id, previous_subscription_id) where cancelled_at is null do nothing
    returning request_id
  `
  const [request] = await sql`
    select request_id, customer_id, plan, plan_price, meter_price, days_until_due, subscription_id,
           created_at > now() - interval '23 hours' as replayable
    from billing_subscription_requests where account_id = ${args.account.id}::uuid
      and previous_subscription_id = ${previous} and cancelled_at is null
  `
  if (!request) throw new Error('Subscription request changed during opening')
  const reference = String(request.subscription_id ?? request.request_id)
  if (request.customer_id !== args.customerId || request.plan !== args.plan
    || request.plan_price !== planPrice || request.meter_price !== meteredPriceId) {
    return { status: 'subscription_review', reference }
  }
  let subscription: StripeSubscriptionShape
  try {
    if (request.subscription_id) {
      subscription = await stripe.subscriptions.retrieve(request.subscription_id)
    } else {
      // Checkout can already have subscribed this customer while its webhook is pending.
      // Only an exact match to this admin request is ours to recover or cancel.
      let recovered: StripeSubscriptionShape | undefined
      for await (const candidate of stripe.subscriptions.list({ customer: args.customerId, status: 'all', limit: 100 })) {
        if (candidate.metadata.request_id === request.request_id) {
          if (recovered) return { status: 'subscription_review', reference }
          recovered = candidate
        } else if (candidate.status !== 'canceled' && candidate.status !== 'incomplete_expired') {
          return { status: 'subscription_review', reference: candidate.id }
        }
      }
      if (!recovered && (!request.replayable || !await canOpen(request.request_id))) return { status: 'subscription_review', reference }
      subscription = recovered ?? await stripe.subscriptions.create({
        customer: args.customerId,
        items: [{ price: request.plan_price }, { price: request.meter_price }],
        collection_method: 'send_invoice',
        days_until_due: request.days_until_due,
        metadata: { account_id: args.account.id, source: 'aiso_admin_billing_open', request_id: request.request_id },
      }, { idempotencyKey: `admin-subscription:${request.request_id}` })
    }
  } catch (error) {
    console.error(
      '[billing] subscription create failed:',
      error instanceof Error ? error.message : 'unknown error',
    )
    return { status: 'stripe_failed', code: 'SUBSCRIPTION_CREATE_FAILED' }
  }

  if (!request.subscription_id) {
    const saved = await sql`update billing_subscription_requests set subscription_id = ${subscription.id}
      where account_id = ${args.account.id}::uuid and request_id = ${request.request_id}::uuid
        and cancelled_at is null and (subscription_id is null or subscription_id = ${subscription.id})
      returning request_id`
    if (!saved.length) return { status: 'subscription_review', reference: subscription.id }
    if (request.replayable && !reserved.length) {
      // Replaying a Stripe create can return yesterday's response. Read the current subscription.
      const current = await retrieveSubscription(subscription.id)
      if (!current) return { status: 'subscription_review', reference: subscription.id }
      subscription = current
    }
  }
  const terminal = ['canceled', 'incomplete_expired'].includes(subscription.status)
  // An operator may have edited the recovered subscription while the opening was pending.
  if (!terminal && hasUnexpectedItems(subscription, request.meter_price, request.plan_price)) {
    return { status: 'subscription_review', reference: subscription.id }
  }
  const meteredItem = meteredItemIn(subscription, request.meter_price)
  const linked = meteredItem && !terminal ? await linkSubscriptionToAccount({
    accountId: args.account.id,
    subscriptionId: subscription.id,
    customerId: args.customerId,
    plan: args.plan,
    stripeStatus: subscription.status,
    previousSubscriptionId: args.account.stripe_subscription_id,
  }) : 'rejected'
  // An uncertain database response (or a competing lease) can mean the link succeeded.
  if (linked === 'unconfirmed') return { status: 'subscription_review', reference: subscription.id }
  if (linked === 'rejected' || !meteredItem) {
    if (!terminal && !await cancelUnlinkedSubscription(subscription.id)) {
      return { status: 'subscription_review', reference: subscription.id }
    }
    await sql`update billing_subscription_requests set cancelled_at = now()
      where account_id = ${args.account.id}::uuid and request_id = ${request.request_id}::uuid`
    return { status: 'account_link_failed', subscriptionId: subscription.id }
  }

  return { status: 'ok', subscriptionId: subscription.id, meteredItemId: meteredItem.id }
}

/**
 * Detach the metered item when switching back to `included`. The ledger rows
 * stay — they record what was billable at the time — and future included generations produce no usage.
 */
async function detachMeteredItem(
  account: BillingAccountLookup,
): Promise<{ status: 'ok' } | { status: 'stripe_failed'; code: string }> {
  if (!account.stripe_subscription_id || account.status === 'cancelled') return { status: 'ok' }
  const priceId = fixPackMeterConfig().priceId
  if (!priceId) {
    const existing = await loadAccountBilling(account.id)
    if (!existing?.stripeMeteredItemId && existing?.mode !== 'metered') return { status: 'ok' }
    return { status: 'stripe_failed', code: 'METERED_PRICE_MISSING' }
  }
  const subscription = await retrieveSubscription(account.stripe_subscription_id)
  if (!subscription) return { status: 'stripe_failed', code: 'SUBSCRIPTION_LOOKUP_FAILED' }
  if (!account.stripe_customer_id || stripeCustomerId(subscription.customer) !== account.stripe_customer_id) {
    return { status: 'stripe_failed', code: 'SUBSCRIPTION_CUSTOMER_MISMATCH' }
  }
  if (!Array.isArray(subscription.items?.data) || subscription.items.has_more) return { status: 'stripe_failed', code: 'INCOMPLETE_SUBSCRIPTION_ITEMS' }
  for (const item of subscriptionItems(subscription).filter(item => item.price?.id === priceId)) {
    try {
      await stripe.subscriptionItems.del(item.id)
    } catch (error) {
      if (!isResourceMissing(error)) return { status: 'stripe_failed', code: 'METERED_ITEM_DETACH_FAILED' }
      // The item changed again. Keep the operation retryable until Stripe
      // confirms the current subscription no longer carries this meter.
      const current = await retrieveSubscription(subscription.id)
      if (!Array.isArray(current?.items?.data) || current.items.has_more || meteredItemIn(current, priceId)) return { status: 'stripe_failed', code: 'METERED_ITEM_DETACH_FAILED' }
    }
  }
  return { status: 'ok' }
}

/**
 * Open or change an account's billing mode. Idempotent: ids are reused and a
 * repeated call only rewrites the mode.
 */
export async function openAccountBilling(input: OpenBillingInput): Promise<OpenBillingOutcome> {
  const account = await loadBillingAccount(input.accountId)
  if (!account) return { status: 'account_not_found' }

  if (input.mode === 'metered') {
    const { priceId, eventName } = fixPackMeterConfig()
    if (!priceId || !eventName) return { status: 'metered_not_configured' }
  }
  const customer = await ensureStripeCustomer(account)
  if (customer.status !== 'ok') return customer

  if (input.mode === 'included') {
    const detached = await detachMeteredItem(account)
    if (detached.status !== 'ok') return detached
    return upsertAccountBilling({
      accountId: account.id,
      customerId: customer.customerId,
      subscriptionId: account.stripe_subscription_id,
      meteredItemId: null,
      mode: 'included',
      openedBy: input.openedBy,
    })
  }

  const metered = await ensureMeteredItem({
    account,
    customerId: customer.customerId,
    plan: input.plan ?? 'basic',
    createSubscription: input.createSubscription === true,
  })
  if (metered.status !== 'ok') return metered

  return upsertAccountBilling({
    accountId: account.id,
    customerId: customer.customerId,
    subscriptionId: metered.subscriptionId,
    meteredItemId: metered.meteredItemId,
    mode: 'metered',
    openedBy: input.openedBy,
  })
}
