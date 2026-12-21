'use client'

import { useEffect, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import type { PlanId } from '@/lib/plans/catalog'
import { OverrideControls, type OverrideChange } from '@/components/admin/OverrideControls'
import { PerFixBillingPanel } from '@/components/admin/PerFixBillingPanel'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { DataTable } from '@/components/ui/data-table'
import { PageHeader } from '@/components/ui/page-header'

interface AdminAccount {
  id: string
  plan: string
  status: string
  hasSubscription: boolean
  override_plan: PlanId | null
  override_reason: string | null
  override_expires_at: string | null
  override_set_by_name: string | null
  display_name: string | null
  admin_uncapped: boolean
  clients: { id: string; brand_name: string; status: string }[]
  entitlement: {
    plan: PlanId
    source: string
    features: { max_brands: number; history_weeks: number; alerts: boolean; csv_export: boolean }
  }
}

async function fetchAccounts(): Promise<AdminAccount[] | null> {
  const response = await fetch('/api/admin/clients')
  return response.ok ? response.json() : null
}

function EffectivePlan({ account }: { account: AdminAccount }) {
  const translate = useTranslations('adminBilling')
  const locale = useLocale()
  const { plan, source, features } = account.entitlement
  const overridden = source === 'override'
  const expired = account.override_plan !== null && !overridden
  const expiry = account.override_expires_at && new Date(account.override_expires_at).toLocaleDateString(locale)
  return <div className="space-y-1 text-xs text-muted-foreground">
    <Badge variant={overridden ? 'secondary' : 'outline'}>{plan} ({source})</Badge>
    {expired && <p className="text-tone-warning-fg">{translate('expired', { plan: account.override_plan! })}</p>}
    {(overridden || expired) && <>
      <p>{account.override_reason}</p>
      {account.override_set_by_name && <p>{translate('by', { name: account.override_set_by_name })}</p>}
      <p>{expiry ? translate(expired ? 'ended' : 'until', { date: expiry }) : translate('permanent')}</p>
    </>}
    <p>{[
      account.admin_uncapped ? translate('unlimited') : translate('limit', { count: features.max_brands }),
      translate('history', { weeks: features.history_weeks }),
      features.alerts && translate('alerts'), features.csv_export && 'CSV',
    ].filter(Boolean).join(' · ')}</p>
  </div>
}

export function AdminBilling({ administratorId }: { administratorId: string }) {
  const translate = useTranslations('adminBilling')
  const locale = useLocale()
  const [accounts, setAccounts] = useState<AdminAccount[] | null>(null)
  const [error, setError] = useState<'loadError' | 'refreshError' | null>(null)
  const [reload, setReload] = useState(0)

  useEffect(() => {
    let current = true
    fetchAccounts().catch(() => null).then(result => {
      if (!current) return
      if (result) setAccounts(result)
      else setError('loadError')
    })
    return () => { current = false }
  }, [reload])

  async function changeOverride(accountId: string, change: OverrideChange) {
    const response = await fetch('/api/admin/clients', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ accountId, ...change }),
    })
    if (!response.ok) return false
    const updated = await fetchAccounts().catch(() => null)
    if (updated) setAccounts(updated)
    else setError('refreshError')
    return true
  }

  return (
    <div lang={locale} className="min-w-0 space-y-6 [overflow-wrap:anywhere]">
      <PageHeader title={translate('title')} actions={
        <a className="inline-flex min-h-11 items-center underline" href={`/admin?lang=${locale}`}>{translate('directory')}</a>
      } />
      {error ? <div role="alert" className="space-y-2">
        <p>{translate(error)}</p>
        <Button variant="outline" className="min-h-11" onClick={() => {
          setAccounts(null)
          setError(null)
          setReload(value => value + 1)
        }}>{translate('retry')}</Button>
      </div> : accounts ? <DataTable
        singleTable caption={translate('title')} rows={accounts} getRowId={row => row.id}
        empty={<p>{translate('empty')}</p>}
        columns={[
          { key: 'account', header: translate('account'), cell: account => <>
            <p className="font-semibold">{account.display_name ?? account.id.slice(0, 8)}</p>
            <p className="text-xs text-muted-foreground">{account.id}</p>
            <a className="inline-flex min-h-11 items-center underline" href={`/admin/accounts/${encodeURIComponent(account.id)}/approvers?lang=${locale}`}>
              {translate('approvers')}
            </a>
          </> },
          { key: 'brands', header: translate('brands'), cell: account => account.clients?.map(client => client.brand_name).join(', ') || '—' },
          { key: 'stripe', header: 'Stripe', cell: account => <>
            <p>{account.plan} / {account.status}</p>
            {translate(account.hasSubscription ? 'subscription' : 'noSubscription')}
          </> },
          { key: 'effective', header: translate('effective'), cell: account => <EffectivePlan account={account} /> },
          { key: 'override', header: translate('override'), cell: account => <OverrideControls
            accountId={account.id} currentOverride={account.override_plan} onSave={changeOverride}
          /> },
        ]}
      /> : <p role="status">{translate('loading')}</p>}
      <PerFixBillingPanel administratorId={administratorId} />
    </div>
  )
}
