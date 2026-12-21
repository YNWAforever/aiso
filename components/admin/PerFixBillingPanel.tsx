'use client'
import { useEffect, useRef, useState } from 'react'
import { useTranslations } from 'next-intl'
import type { PlanId } from '@/lib/plans/catalog'
import { DataTable } from '@/components/ui/data-table'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'

type BillingMode = 'included' | 'metered' | null

type FailedEvent = {
  eventId: string
  fixPackId: string
  attempts: number
  lastErrorCode: string | null
  createdAt: string
}

type OverviewAccount = {
  accountId: string
  ownerEmail: string | null
  plan: string | null
  status: string | null
  mode: BillingMode
  hasStripeCustomer: boolean
  hasSubscription: boolean
  usage: { reported: number; pending: number; failed: number }
  failedEvents: FailedEvent[]
}

type Overview = { month: string; accounts: OverviewAccount[] }

const PLAN_OPTIONS: PlanId[] = ['basic', 'pro', 'enterprise']

// Deliberately setState-free (same reason as app/admin/billing/page.tsx): the
// mount effect and each action keep every state transition.
async function fetchOverview(): Promise<Overview | null> {
  const res = await fetch('/api/admin/billing/per-fix')
  if (!res.ok) return null
  return res.json()
}

async function postJson(url: string, body: Record<string, unknown>): Promise<{ ok: boolean; status: number; data: Record<string, unknown> }> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>
  return { ok: res.ok, status: res.status, data }
}

type InvoiceDetails = { accountId: string; description: string; amountCents: number; currency: string }

function invoiceStorageKey(administratorId: string, invoice: InvoiceDetails) {
  const { accountId, description, amountCents, currency } = invoice
  return JSON.stringify(['admin-invoice', administratorId, { accountId, description, amountCents, currency }])
}

export function PerFixBillingPanel({ administratorId }: { administratorId: string }) {
  const t = useTranslations('adminBilling')
  const [data, setData] = useState<Overview | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busyKey, setBusyKey] = useState<string | null>(null)
  const [planChoice, setPlanChoice] = useState<Record<string, PlanId>>({})
  const [pendingMode, setPendingMode] = useState<{ account: OverviewAccount; mode: 'included' | 'metered' } | null>(null)
  const modeTrigger = useRef<HTMLButtonElement>(null)

  // Invoice form state.
  const [invoiceAccountId, setInvoiceAccountId] = useState('')
  const [description, setDescription] = useState('')
  const [amount, setAmount] = useState('')
  const [currency, setCurrency] = useState<'usd' | 'hkd'>('usd')
  const [invoiceResult, setInvoiceResult] = useState<string>('')
  const [stripeInvoiceId, setStripeInvoiceId] = useState('')

  const [awaitingConfirmation, setAwaitingConfirmation] = useState('')
  const [confirmedSent, setConfirmedSent] = useState(false)

  const reload = () => {
    fetchOverview().then(result => {
      if (result === null) setError(t('meterError'))
      else {
        setData(result)
        setError('')
      }
      setLoading(false)
    }).catch(() => {
      setError(t('meterError'))
      setLoading(false)
    })
  }

  useEffect(() => {
    fetchOverview().then(result => {
      if (result === null) setError(t('meterError'))
      else setData(result)
      setLoading(false)
    }).catch(() => {
      setError(t('meterError'))
      setLoading(false)
    })
  }, [t])

  const setMode = async (account: OverviewAccount, mode: 'included' | 'metered') => {
    setBusyKey(account.accountId)
    setError('')
    setNotice('')
    try {
      const body: Record<string, unknown> = { accountId: account.accountId, mode }
      if (mode === 'metered' && !account.hasSubscription) {
        body.plan = planChoice[account.accountId] ?? 'basic'
        body.createSubscription = true
      }
      const { ok } = await postJson('/api/admin/billing/accounts', body)
      if (!ok) setError(t('saveError'))
      else {
        setNotice(t('changeSaved', { account: account.ownerEmail ?? account.accountId }))
        reload()
      }
    } catch {
      setError(t('saveError'))
    } finally {
      setBusyKey(null)
    }
  }

  const retry = async (eventId: string) => {
    setBusyKey(eventId)
    setError('')
    setNotice('')
    try {
      const { ok } = await postJson(`/api/admin/billing/usage/${eventId}/retry`, {})
      if (!ok) setError(t('retryFailed'))
      else {
        setNotice(t('retried', { id: eventId.slice(0, 8) }))
        reload()
      }
    } catch {
      setError(t('retryFailed'))
    } finally {
      setBusyKey(null)
    }
  }

  const issueInvoice = async () => {
    setBusyKey('invoice')
    setError('')
    setNotice('')
    setInvoiceResult('')
    try {
      const dollars = Number(amount)
      if (!invoiceAccountId) {
        setError(t('chooseFirst'))
        return
      }
      if (!Number.isFinite(dollars) || dollars <= 0) {
        setError(t('positive'))
        return
      }
      const invoice = { accountId: invoiceAccountId, description: description.trim(), amountCents: Math.round(dollars * 100), currency }
      if (invoice.description.length < 3 || invoice.description.length > 500) {
        setError(t('descriptionLength'))
        return
      }
      const storageKey = invoiceStorageKey(administratorId, invoice)
      const requestId = sessionStorage.getItem(storageKey) ?? crypto.randomUUID()
      sessionStorage.setItem(storageKey, requestId)
      const { ok, status, data: payload } = await postJson('/api/admin/billing/invoices', { ...invoice, requestId })
      if (status === 400) {
        setError(t('invalidInvoice', { reason: String(payload.error ?? '') }))
        return
      }
      if (!ok) {
        const hosted = typeof payload.hostedInvoiceUrl === 'string' ? payload.hostedInvoiceUrl : ''
        const stripeId = typeof payload.stripeInvoiceId === 'string' ? payload.stripeInvoiceId : ''
        setError(
          stripeId
            ? t('mirrorFailed', { id: stripeId, url: hosted })
            : payload.error === 'INVOICE_RECONCILIATION_REQUIRED' ? t('reconcile', { id: requestId }) : t('invoiceFailed'),
        )
        if (stripeId) {
          setStripeInvoiceId(stripeId)
          sessionStorage.setItem(JSON.stringify(['invoice-repair', administratorId, stripeId]), JSON.stringify({ storageKey, requestId }))
        }
      } else {
        const invoice = payload.invoice as { stripeInvoiceId?: string; hostedInvoiceUrl?: string } | undefined
        if (!invoice?.stripeInvoiceId) {
          setError(t('invoiceFailed'))
          return
        }
        sessionStorage.removeItem(storageKey)
        setNotice(t('invoiceIssued', { id: invoice.stripeInvoiceId }))
        setInvoiceResult(String(invoice.hostedInvoiceUrl ?? ''))
        setDescription('')
        setAmount('')
        reload()
      }
    } catch {
      setError(t('invoiceFailed'))
    } finally {
      setBusyKey(null)
    }
  }

  const repairMirror = async () => {
    setBusyKey('mirror')
    setError('')
    setNotice('')
    try {
      const id = stripeInvoiceId.trim()
      const { ok, data: payload } = await postJson('/api/admin/billing/invoices', {
        stripeInvoiceId: id, ...(awaitingConfirmation === id && confirmedSent ? { confirmedSent: true } : {}),
      })
      if (!ok) setError(String(payload.message ?? payload.error ?? t('repairFailed')))
      else {
        if (payload.needsSendConfirmation) {
          setAwaitingConfirmation(id)
          setConfirmedSent(false)
          setNotice(t('mirrorOnly'))
          return
        }
        setAwaitingConfirmation('')
        setConfirmedSent(false)
        const repaired = payload.invoice as InvoiceDetails | undefined
        if (repaired && typeof payload.reconciledRequestId === 'string') {
          const key = invoiceStorageKey(administratorId, repaired)
          if (sessionStorage.getItem(key) === payload.reconciledRequestId) sessionStorage.removeItem(key)
        }
        const repairKey = JSON.stringify(['invoice-repair', administratorId, id])
        const saved = sessionStorage.getItem(repairKey)
        if (saved) {
          const { storageKey, requestId } = JSON.parse(saved)
          if (sessionStorage.getItem(storageKey) === requestId) sessionStorage.removeItem(storageKey)
          sessionStorage.removeItem(repairKey)
        }
        setNotice(t('mirrored', { id: stripeInvoiceId }))
        reload()
      }
    } catch {
      setError(t('repairFailed'))
    } finally {
      setBusyKey(null)
    }
  }

  const control = 'h-auto min-h-11 max-w-full whitespace-normal px-3'
  if (loading) return <p role="status">{t('loading')}</p>
  if (!data) return <div role="alert">
    <p>{error || t('meterError')}</p>
    <Button variant="outline" className={control} onClick={reload}>{t('retry')}</Button>
  </div>
  const failed = data.accounts.flatMap(account => account.failedEvents.map(event => ({
    ...event, account: account.ownerEmail ?? account.accountId,
  })))

  return (
    <div className="space-y-6">
      <section>
        <h2 className="mb-1 text-lg font-bold">{t('meter')}</h2>
        <p className="mb-3 text-sm text-muted-foreground">{t('meterHelp', { month: data.month })}</p>
        {error && <p role="alert" className="mb-2 text-sm text-tone-danger-fg">{error}</p>}
        {notice && <p role="status" className="mb-2 text-sm text-tone-success-fg">{notice}</p>}
        <DataTable singleTable caption={t('meter')} rows={data.accounts} getRowId={account => account.accountId}
          empty={<p>{t('empty')}</p>}
          columns={[
            { key: 'account', header: t('account'), cell: account => <>
              <p className="font-medium">{account.ownerEmail}</p>
              <p className="text-xs text-muted-foreground">{account.accountId}</p>
              <p className="text-xs">{account.plan ?? 'free'} · {account.status ?? '—'} · {t(account.hasSubscription ? 'subscription' : 'noSubscription')}</p>
            </> },
            { key: 'mode', header: t('mode'), cell: account => <Badge variant="outline">{t(account.mode ?? 'unopened')}</Badge> },
            { key: 'reported', header: t('reported'), align: 'right', cell: account => account.usage.reported },
            { key: 'pending', header: t('pending'), align: 'right', cell: account => account.usage.pending },
            { key: 'failed', header: t('failed'), align: 'right', cell: account => account.usage.failed },
            { key: 'controls', header: t('controls'), cell: account => <div className="flex flex-wrap items-center gap-2">
              <Button className={control} variant="outline" disabled={busyKey !== null || account.mode === 'included'}
                onClick={event => { modeTrigger.current = event.currentTarget; setPendingMode({ account, mode: 'included' }) }}>
                {t('setIncluded')}
              </Button>
              {!account.hasSubscription && <select
                aria-label={`${t('plan')} · ${account.ownerEmail ?? account.accountId}`}
                value={planChoice[account.accountId] ?? 'basic'} disabled={busyKey !== null}
                onChange={event => {
                  const plan = event.target.value as PlanId
                  setPlanChoice(current => ({ ...current, [account.accountId]: plan }))
                }}
                className="min-h-11 max-w-full rounded-lg border border-border bg-background px-2">
                {PLAN_OPTIONS.map(plan => <option key={plan} value={plan}>{plan}</option>)}
              </select>}
              <Button className={control} variant="outline" disabled={busyKey !== null || account.mode === 'metered'}
                onClick={event => { modeTrigger.current = event.currentTarget; setPendingMode({ account, mode: 'metered' }) }}>
                {t(account.hasSubscription ? 'setMetered' : 'startMetered')}
              </Button>
            </div> },
          ]}
        />
        <ConfirmDialog open={!!pendingMode} onOpenChange={open => { if (!open) setPendingMode(null) }}
          title={t('reviewMode')} returnFocusRef={modeTrigger}
          description={pendingMode ? [
            pendingMode.account.ownerEmail, pendingMode.account.accountId,
            pendingMode.mode === 'included' ? t('setIncluded') : pendingMode.account.hasSubscription
              ? t('setMetered') : `${t('startMetered')} · ${planChoice[pendingMode.account.accountId] ?? 'basic'}`,
          ].filter(Boolean).join(' · ') : undefined}
          onConfirm={async () => { if (pendingMode) await setMode(pendingMode.account, pendingMode.mode) }}
        />
      </section>

      <section>
        <h2 className="mb-1 text-lg font-bold">{t('failures')}</h2>
        <p className="mb-3 text-sm text-muted-foreground">{t('retryHelp')}</p>
        <DataTable singleTable caption={t('failures')} rows={failed} getRowId={event => event.eventId}
          empty={<p className="text-sm text-muted-foreground">{t('noFailures')}</p>}
          columns={[
            { key: 'event', header: t('event'), cell: event => event.eventId.slice(0, 8) },
            { key: 'account', header: t('account'), cell: event => event.account },
            { key: 'attempts', header: t('attempts'), cell: event => event.attempts },
            { key: 'code', header: t('lastError'), cell: event => event.lastErrorCode ?? '—' },
            { key: 'created', header: t('created'), cell: event => new Date(event.createdAt).toISOString().slice(0, 16).replace('T', ' ') },
            { key: 'actions', header: t('controls'), cell: event => <Button variant="outline" className={control}
              disabled={busyKey !== null} onClick={() => retry(event.eventId)}>{t('retry')}</Button> },
          ]}
        />
      </section>

      <section className="min-w-0 rounded-xl border border-border bg-card p-3 text-card-foreground sm:p-5 [&_input]:min-w-0 [&_input]:bg-background [&_label]:min-w-0 [&_select]:min-w-0 [&_select]:bg-background">
        <h2 className="mb-1 text-lg font-bold">{t('issueTitle')}</h2>
        <p className="mb-3 text-sm text-muted-foreground">
          {t('issueHelp')}
        </p>
        <fieldset disabled={busyKey === 'invoice'} className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="text-sm">
            <span className="mb-1 block">{t('account')}</span>
            <select
              value={invoiceAccountId}
              onChange={event => {
                setInvoiceAccountId(event.target.value)
                setInvoiceResult('')
                setNotice('')
              }}
              className="min-h-11 w-full rounded-lg border border-slate-300 px-3"
            >
              <option value="">{t('choose')}</option>
              {data.accounts.map(account => (
                <option key={account.accountId} value={account.accountId}>
                  {[account.ownerEmail, account.accountId].filter(Boolean).join(' · ')}
                </option>
              ))}
            </select>
          </label>
          <label className="text-sm">
            <span className="mb-1 block">{t('description')}</span>
            <input
              value={description}
              onChange={event => setDescription(event.target.value)}
              maxLength={500}
              className="min-h-11 w-full rounded-lg border border-slate-300 px-3"
            />
          </label>
          <label className="text-sm">
            <span className="mb-1 block">{t('amount')}</span>
            <input
              value={amount}
              onChange={event => setAmount(event.target.value)}
              inputMode="decimal"
              className="min-h-11 w-full rounded-lg border border-slate-300 px-3"
            />
          </label>
          <label className="text-sm">
            <span className="mb-1 block">{t('currency')}</span>
            <select
              value={currency}
              onChange={event => setCurrency(event.target.value === 'hkd' ? 'hkd' : 'usd')}
              className="min-h-11 w-full rounded-lg border border-slate-300 px-3"
            >
              <option value="usd">USD</option>
              <option value="hkd">HKD</option>
            </select>
          </label>
        </fieldset>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={busyKey !== null}
            onClick={issueInvoice}
            className="min-h-11 rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-40"
          >
            {t('issue')}
          </button>
          {invoiceResult && (
            <a className="inline-flex min-h-11 items-center text-sm underline" href={invoiceResult} rel="noreferrer">{t('openInvoice')}</a>
          )}
        </div>
        <div className="mt-5 border-t border-slate-200 pt-4">
          <h3 className="text-sm font-semibold">{t('repairTitle')}</h3>
          <p className="mb-2 text-xs text-muted-foreground">
            {t('repairHelp')}
          </p>
          <div className="flex flex-wrap items-end gap-2">
            <label className="text-sm">
              <span className="mb-1 block">{t('invoiceId')}</span>
              <input
                value={stripeInvoiceId}
                disabled={busyKey === 'mirror'}
                onChange={event => { setStripeInvoiceId(event.target.value); setAwaitingConfirmation(''); setConfirmedSent(false) }}
                className="min-h-11 w-full rounded-lg border border-slate-300 px-3"
              />
            </label>
            {awaitingConfirmation && awaitingConfirmation === stripeInvoiceId.trim() && <label className="inline-flex min-h-11 items-center gap-2 text-sm">
              <input type="checkbox" checked={confirmedSent} disabled={busyKey !== null} onChange={event => setConfirmedSent(event.target.checked)} />
              {' '}{t('confirmSent', { id: awaitingConfirmation })}
            </label>}
            <button
              type="button"
              disabled={busyKey !== null || !stripeInvoiceId.trim() || (awaitingConfirmation === stripeInvoiceId.trim() && !confirmedSent)}
              onClick={repairMirror}
              className="min-h-11 rounded-lg border border-border px-4 py-2 text-sm font-semibold disabled:opacity-40"
            >
              {t('repair')}
            </button>
          </div>
        </div>
      </section>
    </div>
  )
}
