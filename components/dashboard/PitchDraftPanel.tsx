'use client'

import { useId, useState } from 'react'
import { useTranslations } from 'next-intl'

// Type-only: erased at build, so no server module reaches the browser bundle.
import type { PitchDraft } from '@/lib/outreach/pitch-store'

/** What the clipboard receives for a pitch. */
export const pitchClipboardText = (subject: string, body: string) => `Subject: ${subject}\n\n${body}`

/** Copies a pitch; false when the browser refuses (no permission, insecure context). */
export async function copyPitch(subject: string, body: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(pitchClipboardText(subject, body))
    return true
  } catch {
    return false
  }
}

export type PitchEdit = { subject?: string; body?: string; contactEmail?: string | null }
export type PitchAction = 'pitch' | 'unpitch'
export type PatchResult = { ok: true } | { ok: false; field?: 'subject' | 'body' | 'contactEmail' }
/** A row-level drafting failure, by the route's answer. */
export type RowError = 'failed' | 'unavailable' | 'not_target' | 'brief_required' | 'limit'

const BUTTON = 'min-h-11 rounded-lg border border-border bg-background px-4 text-sm font-semibold text-foreground disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary'
const PRIMARY = 'min-h-11 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary'
const FIELD = 'w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground'
const NOTE = 'inline-block rounded-full border border-tone-warning/40 bg-tone-warning-soft px-3 py-1 text-xs font-semibold text-tone-warning-fg'

type Translate = ReturnType<typeof useTranslations>

function DraftEditor({ name, draft, currentBriefVersion, busy, onDraft, onPatch, t }: {
  name: string; draft: PitchDraft; currentBriefVersion: number | null; busy: boolean
  onDraft: () => void; onPatch: (change: PitchEdit | { action: PitchAction }) => Promise<PatchResult>; t: Translate
}) {
  const ids = useId()
  const [email, setEmail] = useState(draft.contactEmail ?? '')
  const [subject, setSubject] = useState(draft.subject)
  const [body, setBody] = useState(draft.body)
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState<string | null>(null)

  const edit: PitchEdit = {}
  if (subject !== draft.subject) edit.subject = subject
  if (body !== draft.body) edit.body = body
  if (email.trim() !== (draft.contactEmail ?? '')) edit.contactEmail = email.trim() === '' ? null : email.trim()
  const dirty = Object.keys(edit).length > 0

  const save = async () => {
    // Never send an empty edit: the route reads it as an invalid subject.
    if (!dirty) return
    setSaving(true)
    setMessage(null)
    const result = await onPatch(edit)
    setSaving(false)
    setMessage(result.ok ? t('saved') : result.field ? t(`edit_invalid_${result.field}`) : t('save_error'))
  }
  const [acting, setActing] = useState(false)
  const act = async (action: PitchAction) => {
    // One action at a time: the button stays disabled while its own PATCH is in flight.
    setActing(true)
    setMessage(null)
    const result = await onPatch({ action })
    setActing(false)
    if (!result.ok) setMessage(t('action_error'))
  }
  const copy = async () => setMessage(await copyPitch(subject, body) ? t('copied') : t('copy_failed'))

  const source = draft.contactEmail && draft.contactSource ? t(`source_${draft.contactSource}`) : null
  const pitched = draft.status === 'pitched'
  return (
    <div className="space-y-3 rounded-xl border border-border bg-neutral-2 p-4">
      <div className="flex flex-wrap gap-2">
        {pitched && <span className="inline-block rounded-full border border-tone-success/40 bg-tone-success-soft px-3 py-1 text-xs font-semibold text-tone-success-fg">{t('pitched_note')}</span>}
        {currentBriefVersion !== null && draft.briefVersion < currentBriefVersion && <span className={NOTE}>{t('older_brief')}</span>}
        {!draft.pageRead && <span className={NOTE}>{t('not_reread')}</span>}
      </div>
      <div className="space-y-1">
        <label htmlFor={`${ids}-to`} className="block text-sm font-semibold">{t('to_label')}</label>
        <input id={`${ids}-to`} type="email" value={email} onChange={e => setEmail(e.target.value)} aria-describedby={`${ids}-source`} className={FIELD} autoComplete="off" />
        <p id={`${ids}-source`} className="text-xs text-muted-foreground">{source ?? (draft.contactEmail ? '' : t('no_address'))}</p>
      </div>
      <div className="space-y-1">
        <label htmlFor={`${ids}-subject`} className="block text-sm font-semibold">{t('subject_label')}</label>
        <textarea id={`${ids}-subject`} rows={2} value={subject} onChange={e => setSubject(e.target.value)} className={FIELD} />
      </div>
      <div className="space-y-1">
        <label htmlFor={`${ids}-body`} className="block text-sm font-semibold">{t('body_label')}</label>
        <textarea id={`${ids}-body`} rows={10} value={body} onChange={e => setBody(e.target.value)} className={FIELD} />
      </div>
      {draft.usedClaims.length > 0 && <p className="text-xs text-muted-foreground">{t('based_on', { claims: draft.usedClaims.join(', ') })}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={save} disabled={!dirty || saving} aria-label={t('save_changes_for', { name })} className={PRIMARY}>{saving ? t('saving') : t('save_changes')}</button>
        <button type="button" onClick={copy} aria-label={t('copy_for', { name })} className={BUTTON}>{t('copy')}</button>
        <button type="button" onClick={onDraft} disabled={busy} aria-label={t('redraft_for', { name })} className={BUTTON}>{t('redraft')}</button>
        {pitched
          ? <button type="button" onClick={() => act('unpitch')} disabled={acting} aria-label={t('undo_pitched_for', { name })} className={BUTTON}>{t('undo_pitched')}</button>
          : <button type="button" onClick={() => act('pitch')} disabled={acting} aria-label={t('mark_pitched_for', { name })} className={BUTTON}>{t('mark_pitched')}</button>}
      </div>
      <p role="status" className="text-xs text-muted-foreground">{message}</p>
    </div>
  )
}

/**
 * One target's pitch: the brief prompt, a Draft button, or the editable draft, plus
 * Dismiss / Restore, which belong to the target and work with or without a draft.
 * Requests are the parent's; this owns only unsaved edits and in-flight flags.
 */
export function PitchDraftPanel({ name, draft, dismissed, hasBrief, currentBriefVersion, busy, error, onDraft, onPatch, onSetDismissed }: {
  name: string
  draft: PitchDraft | null
  dismissed: boolean
  hasBrief: boolean
  currentBriefVersion: number | null
  busy: boolean
  error: RowError | null
  onDraft: () => void
  onPatch: (change: PitchEdit | { action: PitchAction }) => Promise<PatchResult>
  onSetDismissed: (dismissed: boolean) => Promise<boolean>
}) {
  const t = useTranslations('citations.outreach.pitch')
  const [dismissing, setDismissing] = useState(false)
  const [dismissFailed, setDismissFailed] = useState(false)
  const toggleDismissed = async () => {
    setDismissing(true)
    setDismissFailed(false)
    const ok = await onSetDismissed(!dismissed)
    setDismissing(false)
    setDismissFailed(!ok)
  }
  return (
    <div className="space-y-2">
      {dismissed && <span className="inline-block rounded-full border border-border bg-neutral-3 px-3 py-1 text-xs font-semibold text-foreground">{t('dismissed_note')}</span>}
      {draft
        // Remount on a new draft (redraft) so the fields show its text; a saved edit already matches them.
        ? <DraftEditor key={draft.draftedAt} name={name} draft={draft} currentBriefVersion={currentBriefVersion} busy={busy || !hasBrief} onDraft={onDraft} onPatch={onPatch} t={t} />
        : !hasBrief && <p className="text-sm text-muted-foreground">{t('needs_brief')}</p>}
      <div className="flex flex-wrap gap-2">
        {!draft && hasBrief && <button type="button" onClick={onDraft} disabled={busy} aria-label={t('draft_for', { name })} className={PRIMARY}>{t('draft')}</button>}
        {dismissed
          ? <button type="button" onClick={toggleDismissed} disabled={dismissing} aria-label={t('restore_for', { name })} className={BUTTON}>{t('restore')}</button>
          : <button type="button" onClick={toggleDismissed} disabled={dismissing} aria-label={t('dismiss_for', { name })} className={BUTTON}>{t('dismiss')}</button>}
      </div>
      {busy && <p role="status" className="text-sm text-muted-foreground">{t('drafting')}</p>}
      {dismissFailed && <p role="alert" className="rounded-lg border border-tone-danger/40 bg-tone-danger-soft px-3 py-2 text-sm text-tone-danger-fg">{t('action_error')}</p>}
      {error && <p role="alert" className="rounded-lg border border-tone-danger/40 bg-tone-danger-soft px-3 py-2 text-sm text-tone-danger-fg">{t(`error_${error}`)}</p>}
    </div>
  )
}
