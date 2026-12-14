'use client'

import { useId, useState, type ChangeEvent, type FormEvent } from 'react'
import { useTranslations } from 'next-intl'

// Type-only: erased at build, so no server module reaches the browser bundle.
import type { PitchBrief, PitchBriefField } from '@/lib/outreach/pitch-brief'

const POINTS = 3
const FIELD = 'w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground disabled:bg-neutral-3'
const BUTTON = 'min-h-11 rounded-lg border border-border bg-background px-4 text-sm font-semibold text-foreground disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary'
const PRIMARY = 'min-h-11 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary'

type Values = { offer: string; points: string[]; signerName: string; signerRole: string; link: string }
const EMPTY: Values = { offer: '', points: ['', '', ''], signerName: '', signerRole: '', link: '' }
const fromBrief = (b: PitchBrief): Values => ({
  offer: b.offer,
  points: Array.from({ length: POINTS }, (_, i) => b.points[i] ?? ''),
  signerName: b.signerName,
  signerRole: b.signerRole,
  link: b.link ?? '',
})

type Load = 'idle' | 'loading' | 'error' | 'ready'

/**
 * The brand's one pitch brief, at the top of the Outreach targets tab. Open and
 * empty until a brief exists, then collapsed to "Pitch brief · edit"; opening it
 * reads the stored brief. `disabled` (Basic plan) renders the fields inert and
 * never calls the route.
 */
export function PitchBriefForm({ clientId, briefVersion, disabled = false, onSaved }: {
  clientId: string
  briefVersion: number | null
  disabled?: boolean
  onSaved: (brief: PitchBrief) => void
}) {
  const t = useTranslations('citations.outreach.pitch')
  const tOuter = useTranslations('citations.outreach')
  const ids = useId()
  const hasBrief = briefVersion !== null
  const [open, setOpen] = useState(!hasBrief || disabled)
  const [values, setValues] = useState<Values>(EMPTY)
  const [load, setLoad] = useState<Load>(hasBrief ? 'idle' : 'ready')
  const [saving, setSaving] = useState(false)
  const [invalid, setInvalid] = useState<PitchBriefField | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const route = `/api/dashboard/clients/${encodeURIComponent(clientId)}/citations/outreach-targets/pitch-brief`

  const readBrief = async () => {
    setLoad('loading')
    try {
      const res = await fetch(route, { cache: 'no-store' })
      if (!res.ok) throw new Error('pitch-brief')
      const { brief } = await res.json() as { brief: PitchBrief | null }
      if (brief) setValues(fromBrief(brief))
      setLoad('ready')
    } catch { setLoad('error') }
  }

  const expand = () => {
    setOpen(true)
    setMessage(null)
    if (hasBrief && load !== 'ready') void readBrief()
  }

  const save = async (event: FormEvent) => {
    event.preventDefault()
    if (disabled) return
    setSaving(true)
    setInvalid(null)
    setMessage(null)
    try {
      const res = await fetch(route, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ...values, link: values.link.trim() === '' ? null : values.link }),
      })
      const body = await res.json().catch(() => ({})) as { brief?: PitchBrief; error?: string; field?: PitchBriefField }
      if (res.status === 400 && body.field) { setInvalid(body.field); return }
      if (!res.ok || !body.brief) { setMessage(t('brief_save_error')); return }
      setValues(fromBrief(body.brief))
      setOpen(false)
      setMessage(t('brief_saved'))
      onSaved(body.brief)
    } catch { setMessage(t('brief_save_error')) } finally { setSaving(false) }
  }

  const set = (key: Exclude<keyof Values, 'points'>) => (e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setValues(v => ({ ...v, [key]: e.target.value }))
  const errorFor = (field: PitchBriefField) => invalid === field
    ? <p id={`${ids}-${field}-error`} className="rounded-lg border border-tone-danger/40 bg-tone-danger-soft px-3 py-2 text-xs text-tone-danger-fg">{t(`brief_invalid_${field}`)}</p>
    : null
  const describe = (field: PitchBriefField, hint?: string) =>
    [hint, invalid === field ? `${ids}-${field}-error` : undefined].filter(Boolean).join(' ') || undefined

  if (!open) {
    return (
      <section aria-labelledby={`${ids}-title`} className="flex flex-wrap items-center gap-3 rounded-xl border border-border bg-card p-4">
        <h3 id={`${ids}-title`} className="sr-only">{t('brief_title')}</h3>
        <button type="button" onClick={expand} aria-expanded="false" aria-label={t('brief_collapsed_label')} className={BUTTON}>{t('brief_collapsed')}</button>
        {message && <p role="status" className="text-sm text-muted-foreground">{message}</p>}
      </section>
    )
  }

  return (
    <section aria-labelledby={`${ids}-title`} className="space-y-3 rounded-xl border border-border bg-card p-4">
      <h3 id={`${ids}-title`} className="text-base font-bold">{t('brief_title')}</h3>
      <p className="text-sm text-muted-foreground">{t('brief_intro')} {t('brief_stand_behind')}</p>
      {disabled && <p className="rounded-lg border border-border bg-neutral-3 px-3 py-2 text-sm text-foreground">{t('brief_upgrade')}</p>}
      {load === 'loading' && <p role="status" className="text-sm text-muted-foreground">{t('brief_loading')}</p>}
      {load === 'error' && (
        <div role="alert" className="flex flex-wrap items-center gap-3 rounded-xl border border-tone-danger/40 bg-tone-danger-soft p-3 text-sm text-tone-danger-fg">
          <span>{t('brief_load_error')}</span>
          <button type="button" onClick={() => void readBrief()} className={BUTTON}>{tOuter('retry')}</button>
        </div>
      )}
      <form onSubmit={save} noValidate>
        <fieldset disabled={disabled || saving || load !== 'ready'} className="space-y-3">
          <div className="space-y-1">
            <label htmlFor={`${ids}-offer`} className="block text-sm font-semibold">{t('brief_offer_label')}</label>
            <textarea id={`${ids}-offer`} rows={3} maxLength={500} value={values.offer} onChange={set('offer')} aria-describedby={describe('offer', `${ids}-offer-hint`)} aria-invalid={invalid === 'offer' || undefined} className={FIELD} />
            <p id={`${ids}-offer-hint`} className="text-xs text-muted-foreground">{t('brief_offer_hint')}</p>
            {errorFor('offer')}
          </div>
          <fieldset className="space-y-2" aria-describedby={describe('points', `${ids}-points-hint`)}>
            <legend className="text-sm font-semibold">{t('brief_points_label')}</legend>
            <p id={`${ids}-points-hint`} className="text-xs text-muted-foreground">{t('brief_points_hint')}</p>
            {values.points.map((point, i) => (
              <div key={i} className="space-y-1">
                <label htmlFor={`${ids}-point-${i}`} className="block text-xs font-semibold">{t('brief_point_n', { n: i + 1 })}</label>
                <input id={`${ids}-point-${i}`} type="text" maxLength={200} value={point} aria-invalid={invalid === 'points' || undefined}
                  onChange={e => setValues(v => ({ ...v, points: v.points.map((p, j) => (j === i ? e.target.value : p)) }))} className={FIELD} />
              </div>
            ))}
            {errorFor('points')}
          </fieldset>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label htmlFor={`${ids}-name`} className="block text-sm font-semibold">{t('brief_signer_name_label')}</label>
              <input id={`${ids}-name`} type="text" maxLength={100} value={values.signerName} onChange={set('signerName')} aria-describedby={describe('signerName')} aria-invalid={invalid === 'signerName' || undefined} className={FIELD} autoComplete="name" />
              {errorFor('signerName')}
            </div>
            <div className="space-y-1">
              <label htmlFor={`${ids}-role`} className="block text-sm font-semibold">{t('brief_signer_role_label')}</label>
              <input id={`${ids}-role`} type="text" maxLength={100} value={values.signerRole} onChange={set('signerRole')} aria-describedby={describe('signerRole')} aria-invalid={invalid === 'signerRole' || undefined} className={FIELD} autoComplete="organization-title" />
              {errorFor('signerRole')}
            </div>
          </div>
          <div className="space-y-1">
            <label htmlFor={`${ids}-link`} className="block text-sm font-semibold">{t('brief_link_label')}</label>
            <input id={`${ids}-link`} type="url" inputMode="url" maxLength={500} value={values.link} onChange={set('link')} aria-describedby={describe('link', `${ids}-link-hint`)} aria-invalid={invalid === 'link' || undefined} className={FIELD} />
            <p id={`${ids}-link-hint`} className="text-xs text-muted-foreground">{t('brief_link_hint')}</p>
            {errorFor('link')}
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="submit" className={PRIMARY}>{saving ? t('brief_saving') : t('brief_save')}</button>
            {hasBrief && !disabled && <button type="button" onClick={() => { setOpen(false); setInvalid(null) }} className={BUTTON}>{t('brief_cancel')}</button>}
          </div>
        </fieldset>
      </form>
      {message && <p role="status" className="text-sm text-muted-foreground">{message}</p>}
    </section>
  )
}
