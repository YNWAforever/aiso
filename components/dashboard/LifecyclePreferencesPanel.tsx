'use client'

import { FormEvent, useState } from 'react'
import { Check, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { parseLifecyclePreferencesResponse, type LifecyclePreferencesView } from '@/lib/lifecycle/habit-state'
import en from '@/messages/en.json'
import zhHK from '@/messages/zh-HK.json'

type Notice = 'idle' | 'saved' | 'error'

const OPTIONS = [
  { key: 'weeklyNextMove', id: 'lifecycle-weekly-next-move', body: 'weeklyNextMoveBody' },
  { key: 'monthlyClose', id: 'lifecycle-monthly-close', body: 'monthlyCloseBody' },
  { key: 'approvalNudge', id: 'lifecycle-approval-nudge', body: 'approvalNudgeBody' },
  { key: 'deliveryNudge', id: 'lifecycle-delivery-nudge', body: 'deliveryNudgeBody' },
] as const

export function LifecyclePreferencesPanel({
  lang,
  initial,
}: {
  lang: string
  initial: LifecyclePreferencesView | null
}) {
  const locale = lang === 'zh-HK' ? 'zh-HK' : 'en'
  const copy = (locale === 'zh-HK' ? zhHK : en).settings.reminders
  const [enabled, setEnabled] = useState({
    weeklyNextMove: initial?.weeklyNextMove ?? false,
    monthlyClose: initial?.monthlyClose ?? false,
    approvalNudge: initial?.approvalNudge ?? false,
    deliveryNudge: initial?.deliveryNudge ?? false,
  })
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState<Notice>('idle')

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setSaving(true)
    setNotice('idle')
    try {
      const response = await fetch('/api/account/lifecycle-preferences', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...enabled, locale }),
      })
      const body = parseLifecyclePreferencesResponse(await response.json().catch(() => null))
      if (!response.ok || !body) throw new Error('Invalid lifecycle preference response')
      const preferences = body.preferences
      setEnabled({
        weeklyNextMove: preferences.weeklyNextMove,
        monthlyClose: preferences.monthlyClose,
        approvalNudge: preferences.approvalNudge,
        deliveryNudge: preferences.deliveryNudge,
      })
      setNotice('saved')
      window.dispatchEvent(new Event('lifecycle-reminders-refresh'))
      window.dispatchEvent(new Event(preferences.weeklyNextMove ? 'weekly-focus-refresh' : 'weekly-focus-clear'))
    } catch {
      setNotice('error')
    } finally {
      setSaving(false)
    }
  }

  return (
    <section id="reminders" className="scroll-mt-6 rounded-xl border border-border bg-card p-5 sm:p-6">
      <h2 className="text-lg font-bold text-foreground">{copy.title}</h2>
      {!initial ? (
        <p role="alert" className="mt-3 text-sm text-muted-foreground">{copy.loadError}</p>
      ) : (
        <form onSubmit={save} className="mt-4 space-y-4">
          {OPTIONS.map(option => (
            <label key={option.key} htmlFor={option.id} className="flex min-h-11 cursor-pointer items-start gap-3">
              <input
                id={option.id}
                type="checkbox"
                checked={enabled[option.key]}
                disabled={saving}
                onChange={event => {
                  const checked = event.target.checked
                  setEnabled(current => ({ ...current, [option.key]: checked }))
                  setNotice('idle')
                }}
                className="mt-0.5 size-5 shrink-0 accent-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
              />
              <span className="min-w-0">
                <span className="block text-sm font-semibold text-foreground">{copy[option.key]}</span>
                <span className="mt-1 block text-sm text-muted-foreground">{copy[option.body]}</span>
              </span>
            </label>
          ))}
          <p className="text-sm text-muted-foreground">{copy.emailOff}</p>
          <div aria-live="polite" className="min-h-6 text-sm">
            {notice === 'saved' && <span className="text-tone-success-fg">{copy.saved}</span>}
            {notice === 'error' && <span role="alert" className="text-destructive">{copy.saveError}</span>}
          </div>
          <Button type="submit" className="min-h-11" disabled={saving}>
            {saving
              ? <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
              : <Check aria-hidden="true" />}
            {saving ? copy.saving : copy.save}
          </Button>
        </form>
      )}
    </section>
  )
}
