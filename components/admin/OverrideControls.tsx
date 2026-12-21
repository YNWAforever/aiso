'use client'

import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { PLAN_IDS, type PlanId } from '@/lib/plans/catalog'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'

export type OverrideChange =
  | { action: 'grant'; plan: PlanId; reason: string; expiresAt: string | null }
  | { action: 'revoke' }

export function OverrideControls({ accountId, currentOverride, onSave }: {
  accountId: string
  currentOverride: PlanId | null
  onSave: (accountId: string, change: OverrideChange) => Promise<boolean>
}) {
  const translate = useTranslations('adminBilling')
  const [open, setOpen] = useState(false)
  const [plan, setPlan] = useState<PlanId>(currentOverride ?? 'pro')
  const [reason, setReason] = useState('')
  const [expiresAt, setExpiresAt] = useState('')
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const field = 'mt-1 block min-h-11 w-full min-w-0 max-w-full rounded-lg border border-border bg-background px-2'
  const button = 'h-auto min-h-11 whitespace-normal'

  async function save(change: OverrideChange) {
    if (busy) return
    setBusy(true)
    setFailed(false)
    const saved = await onSave(accountId, change).catch(() => false)
    setBusy(false)
    if (saved) setOpen(false)
    else setFailed(true)
  }

  return <Dialog open={open} onOpenChange={next => {
    if (busy) return
    if (next) {
      setPlan(currentOverride ?? 'pro')
      setReason('')
      setExpiresAt('')
      setFailed(false)
    }
    setOpen(next)
  }}>
    <DialogTrigger asChild>
      <Button variant="outline" className={button}>{translate('manage')}</Button>
    </DialogTrigger>
    <DialogContent hideClose={busy} className="max-h-[90dvh] grid-cols-[minmax(0,1fr)] overflow-y-auto p-3 [overflow-wrap:anywhere] sm:p-6 [&>button]:size-11 [&>button]:grid [&>button]:place-items-center">
      <DialogHeader className="pr-12">
        <DialogTitle>{translate('manage')}</DialogTitle>
        <DialogDescription>{accountId}</DialogDescription>
      </DialogHeader>
      <fieldset className="grid min-w-0 grid-cols-1 gap-3 text-sm [&>label]:min-w-0" disabled={busy}>
        <label>{translate('plan')}
          <select className={field} value={plan} onChange={event => setPlan(event.target.value as PlanId)}>
            {PLAN_IDS.map(id => <option key={id} value={id}>{id}</option>)}
          </select>
        </label>
        <label>{translate('reason')}
          <textarea className={field} required maxLength={500} value={reason} onChange={event => setReason(event.target.value)} />
        </label>
        <label>{translate('expiry')}
          <input type="date" className={field} value={expiresAt} onChange={event => setExpiresAt(event.target.value)} />
        </label>
      </fieldset>
      {failed && <p role="alert" className="text-sm text-tone-danger-fg">{translate('saveError')}</p>}
      <DialogFooter>
        {currentOverride && <Button className={button} variant="outline" disabled={busy}
          onClick={() => save({ action: 'revoke' })}>{translate('revoke')}</Button>}
        <Button className={button} disabled={busy || !reason.trim()}
          onClick={() => save({
            action: 'grant', plan, reason: reason.trim(),
            expiresAt: expiresAt ? new Date(`${expiresAt}T23:59:59`).toISOString() : null,
          })}>{translate('grant')}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
}
