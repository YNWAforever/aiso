'use client'
import { useEffect, useId, useRef, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import type { OutreachDraft } from '@/lib/outreach/drafts'
import { OUTREACH_SHAPES, type OutreachShape } from '@/lib/outreach/vocabulary'
import { isPromptMarket, readPromptLanguage, type PromptContextDefaults } from '@/lib/prompts/context'
import { OUTREACH_ACTIVE_QUESTIONS_PER_BRAND } from '@/lib/pulse/limits'
import type { PromptBankItem } from '@/lib/types'

const CONTROL = 'min-h-11 min-w-11 rounded-lg px-3 py-2 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-60'

export type SaveBuyingQuestionResult =
  | { ok: true; prompt: PromptBankItem; paused: boolean }
  | { ok: false; reason: 'limit' | 'unavailable' | 'failed' }

/**
 * Saves one draft through the ordinary question POST, as a buying question.
 * The route enforces the plan feature, the flag and the 10-active cap; this
 * only translates the refusal into something the section can word.
 */
export async function saveBuyingQuestion(
  clientId: string,
  draft: OutreachDraft,
  context: { language: string; market: string | null },
): Promise<SaveBuyingQuestionResult> {
  try {
    const res = await fetch(`/api/dashboard/clients/${clientId}/prompts`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      // A buying question is not one of the four monitoring angles; the column is
      // required, so the broadest stored category is used and never shown here.
      body: JSON.stringify({ category: 'category_query', question: draft.question, purpose: 'outreach', outreachShape: draft.shape, ...context }),
    })
    if (res.ok) {
      const body = await res.json()
      return { ok: true, prompt: body.prompt, paused: Boolean(body.activeLimitReached) }
    }
    if (res.status === 409) return { ok: false, reason: 'limit' }
    if (res.status === 403) return { ok: false, reason: 'unavailable' }
  } catch { /* falls through */ }
  return { ok: false, reason: 'failed' }
}

/**
 * Edits one buying question's text and shape through the ordinary question PATCH.
 * The route keeps the shape to buying questions; editing never activates, so the
 * plan, flag and active-cap checks are untouched.
 */
export async function editBuyingQuestion(
  clientId: string,
  id: string,
  change: { question: string; shape: OutreachShape },
): Promise<{ ok: true; prompt: PromptBankItem } | { ok: false }> {
  try {
    const res = await fetch(`/api/dashboard/clients/${clientId}/prompts/${id}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question: change.question, outreachShape: change.shape }),
    })
    if (res.ok) return { ok: true, prompt: (await res.json()).prompt }
  } catch { /* falls through */ }
  return { ok: false }
}

/** The outreach copy for a refused buying-question write (M3): never the monitoring limit. */
export function buyingQuestionRefusalKey(status: number | undefined): 'outreach.limit_reached' | 'outreach.unavailable' | 'outreach.save_failed' {
  return status === 409 ? 'outreach.limit_reached' : status === 403 ? 'outreach.unavailable' : 'outreach.save_failed'
}

/** The inline editor for one buying question: its text and its shape. */
export function BuyingQuestionEditForm({ prompt, saving, onSave, onCancel }: {
  prompt: PromptBankItem
  saving: boolean
  onSave: (question: string, shape: OutreachShape) => Promise<boolean>
  onCancel: () => void
}) {
  const t = useTranslations('pulse')
  const inputId = useId(), selectId = useId()
  const [question, setQuestion] = useState(prompt.question)
  const [shape, setShape] = useState<OutreachShape>(
    OUTREACH_SHAPES.includes(prompt.outreach_shape as OutreachShape) ? prompt.outreach_shape as OutreachShape : 'best_for')
  const save = () => { if (!saving && question.trim()) void onSave(question.trim(), shape) }
  return (
    <div className="flex w-full flex-wrap items-end gap-2">
      <div className="min-w-0 flex-1 basis-64">
        <label htmlFor={inputId} className="block text-xs text-muted-foreground">{t('outreach.question_label')}</label>
        <input id={inputId} autoFocus value={question} readOnly={saving} maxLength={500} onChange={e => setQuestion(e.target.value)}
          onKeyDown={e => {
            // IME keys confirm or cancel composition before acting on the draft.
            if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return
            if (e.key === 'Enter') { e.preventDefault(); save() }
            if (e.key === 'Escape') onCancel()
          }}
          className="min-h-11 w-full rounded-lg border border-border bg-background px-3 text-sm text-foreground focus-visible:outline-2 focus-visible:outline-primary" />
      </div>
      <div>
        <label htmlFor={selectId} className="block text-xs text-muted-foreground">{t('outreach.shape_label')}</label>
        <select id={selectId} value={shape} disabled={saving} onChange={e => setShape(e.target.value as OutreachShape)}
          className="min-h-11 rounded-lg border border-border bg-background px-3 text-sm text-foreground focus-visible:outline-2 focus-visible:outline-primary">
          {OUTREACH_SHAPES.map(s => <option key={s} value={s}>{t(`outreach.shape_${s}`)}</option>)}
        </select>
      </div>
      <button type="button" onClick={save} disabled={saving || !question.trim()} className={`${CONTROL} bg-primary text-primary-foreground`}>
        {saving ? t('outreach.saving') : t('save')}
      </button>
      <button type="button" onClick={onCancel} disabled={saving} className={`${CONTROL} border border-border text-foreground`}>{t('cancel')}</button>
    </div>
  )
}

function BuyingQuestionRow({ prompt, onToggle, onEdit, onDelete, shapeLabel }: {
  prompt: PromptBankItem
  onToggle: (id: string, is_active: boolean) => Promise<void>
  onEdit: (id: string, question: string, shape: OutreachShape) => Promise<boolean>
  onDelete: (id: string) => Promise<void>
  shapeLabel: (shape: string | null | undefined) => string
}) {
  const t = useTranslations('pulse')
  const [editing, setEditing] = useState(false)
  const [saving, setSaving] = useState(false)
  const editButton = useRef<HTMLButtonElement>(null), wasEditing = useRef(false)
  // Focus returns to the edit control once the form closes.
  useEffect(() => {
    if (wasEditing.current && !editing) editButton.current?.focus()
    wasEditing.current = editing
  }, [editing])
  const save = async (question: string, shape: OutreachShape) => {
    if (question === prompt.question && shape === prompt.outreach_shape) { setEditing(false); return true }
    setSaving(true)
    try {
      const ok = await onEdit(prompt.id, question, shape)
      if (ok) setEditing(false)
      return ok
    } finally { setSaving(false) }
  }
  return (
    <div aria-busy={saving} className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2.5 last:border-0">
      <button type="button" role="switch" aria-checked={prompt.is_active} aria-label={t('outreach.toggle_label', { question: prompt.question })}
        disabled={editing || saving} onClick={() => void onToggle(prompt.id, !prompt.is_active)} className={`${CONTROL} inline-flex shrink-0 items-center justify-center p-0`}>
        <span aria-hidden="true" className={`inline-flex h-5 w-9 rounded-full border-2 border-transparent ${prompt.is_active ? 'bg-primary' : 'bg-muted-foreground'}`}>
          <span className={`pointer-events-none inline-block h-4 w-4 rounded-full bg-white shadow transform transition ${prompt.is_active ? 'translate-x-4' : 'translate-x-0'}`} />
        </span>
      </button>
      {editing
        ? <BuyingQuestionEditForm prompt={prompt} saving={saving} onSave={save} onCancel={() => { if (!saving) setEditing(false) }} />
        : <>
          <span className={`min-w-0 flex-1 break-words text-sm text-foreground ${prompt.is_active ? '' : 'line-through'}`}>{prompt.question}</span>
          {prompt.outreach_shape && <span className="shrink-0 rounded-full border border-border px-2 py-0.5 text-2xs text-muted-foreground">{shapeLabel(prompt.outreach_shape)}</span>}
          <button type="button" ref={editButton} onClick={() => setEditing(true)} className={`${CONTROL} shrink-0 text-foreground`} aria-label={t('outreach.edit_label', { question: prompt.question })} title={t('edit')}><span aria-hidden="true">✏️</span></button>
          <button type="button" onClick={() => void onDelete(prompt.id)} className={`${CONTROL} shrink-0 text-destructive`} aria-label={t('outreach.delete_label', { question: prompt.question })} title={t('delete')}><span aria-hidden="true">🗑</span></button>
        </>}
    </div>
  )
}

interface Props {
  clientId: string
  /** Only this brand's buying questions (purpose = 'outreach'). */
  prompts: PromptBankItem[]
  contextDefaults?: PromptContextDefaults
  onToggle: (id: string, is_active: boolean) => Promise<void>
  /** Resolves false when the edit was refused; the row then stays open. */
  onEdit: (id: string, question: string, shape: OutreachShape) => Promise<boolean>
  onDelete: (id: string) => Promise<void>
  onAdd: (prompt: PromptBankItem) => void
  onError: (message: string | null) => void
}

export function BuyingQuestionsSection({ clientId, prompts, contextDefaults, onToggle, onEdit, onDelete, onAdd, onError }: Props) {
  const t = useTranslations('pulse')
  const locale = useLocale()
  const headingId = useId()
  const [drafts, setDrafts] = useState<OutreachDraft[] | null>(null)
  const [drafting, setDrafting] = useState(false)
  const [savingIndex, setSavingIndex] = useState<number | null>(null)
  const [note, setNote] = useState('')
  const active = prompts.filter(p => p.is_active).length
  const context = {
    language: readPromptLanguage(contextDefaults?.language) ?? (locale === 'zh-HK' ? 'zh-HK' : 'en'),
    market: isPromptMarket(contextDefaults?.market) ? contextDefaults.market : null,
  }
  const shapeLabel = (shape: string | null | undefined) => shape ? t(`outreach.shape_${shape as OutreachShape}`) : ''

  async function draft() {
    if (drafting) return
    onError(null); setNote(''); setDrafting(true)
    try {
      const res = await fetch(`/api/dashboard/clients/${clientId}/prompts/outreach-drafts`, { method: 'POST' })
      if (!res.ok) { onError(t(res.status === 403 ? 'outreach.unavailable' : 'outreach.draft_failed')); return }
      const body = await res.json()
      setDrafts(Array.isArray(body.drafts) ? body.drafts : [])
    } catch {
      onError(t('outreach.draft_failed'))
    } finally { setDrafting(false) }
  }

  async function save(index: number) {
    if (!drafts || savingIndex !== null) return
    onError(null); setNote(''); setSavingIndex(index)
    try {
      const result = await saveBuyingQuestion(clientId, drafts[index], context)
      if (!result.ok) {
        onError(t(result.reason === 'limit' ? 'outreach.limit_reached' : result.reason === 'unavailable' ? 'outreach.unavailable' : 'outreach.save_failed', { max: OUTREACH_ACTIVE_QUESTIONS_PER_BRAND }))
        return
      }
      onAdd(result.prompt)
      setDrafts(list => (list ?? []).filter((_, i) => i !== index))
      setNote(result.paused ? t('outreach.added_paused', { max: OUTREACH_ACTIVE_QUESTIONS_PER_BRAND }) : t('qb_saved'))
    } finally { setSavingIndex(null) }
  }

  return (
    <section id="buying-questions" aria-labelledby={headingId} className="mt-8 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 id={headingId} className="text-sm font-bold text-foreground">
          {t('outreach.section_count', { active, max: OUTREACH_ACTIVE_QUESTIONS_PER_BRAND })}
        </h3>
        <button type="button" onClick={() => void draft()} disabled={drafting} className={`${CONTROL} border border-border text-foreground`}>
          {drafting ? t('outreach.drafting') : t('outreach.draft_button')}
        </button>
      </div>
      <p className="text-xs text-muted-foreground">{t('outreach.intro')}</p>
      <p role="status" aria-live="polite" className="text-sm text-muted-foreground">{note}</p>

      {drafts && (
        drafts.length === 0
          ? <p className="text-sm text-muted-foreground">{t('outreach.no_drafts')}</p>
          : <ul className="divide-y divide-border rounded-xl border border-border bg-card" aria-label={t('outreach.drafts_label')}>
            {drafts.map((d, i) => (
              <li key={`${d.shape}-${d.question}`} className="flex flex-wrap items-center gap-2 px-3 py-2.5">
                <span className="min-w-0 flex-1 break-words text-sm text-foreground">{d.question}</span>
                <span className="shrink-0 rounded-full border border-border px-2 py-0.5 text-2xs text-muted-foreground">{shapeLabel(d.shape)}</span>
                <button type="button" onClick={() => void save(i)} disabled={savingIndex !== null} className={`${CONTROL} bg-primary text-primary-foreground`}>
                  {savingIndex === i ? t('outreach.saving') : t('outreach.save_draft')}
                </button>
              </li>
            ))}
          </ul>
      )}

      {prompts.length === 0
        ? <p className="text-sm text-muted-foreground">{t('outreach.empty')}</p>
        : <div className="overflow-hidden rounded-xl border border-border bg-card">
          {prompts.map(p => <BuyingQuestionRow key={p.id} prompt={p} onToggle={onToggle} onEdit={onEdit} onDelete={onDelete} shapeLabel={shapeLabel} />)}
        </div>}
    </section>
  )
}
