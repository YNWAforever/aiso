'use client'
import { useId, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import type { OutreachDraft } from '@/lib/outreach/drafts'
import type { OutreachShape } from '@/lib/outreach/vocabulary'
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

interface Props {
  clientId: string
  /** Only this brand's buying questions (purpose = 'outreach'). */
  prompts: PromptBankItem[]
  contextDefaults?: PromptContextDefaults
  onToggle: (id: string, is_active: boolean) => Promise<void>
  onDelete: (id: string) => Promise<void>
  onAdd: (prompt: PromptBankItem) => void
  onError: (message: string | null) => void
}

export function BuyingQuestionsSection({ clientId, prompts, contextDefaults, onToggle, onDelete, onAdd, onError }: Props) {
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
          {prompts.map(p => (
            <div key={p.id} className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2.5 last:border-0">
              <button type="button" role="switch" aria-checked={p.is_active} aria-label={t('outreach.toggle_label', { question: p.question })}
                onClick={() => void onToggle(p.id, !p.is_active)} className={`${CONTROL} inline-flex shrink-0 items-center justify-center p-0`}>
                <span aria-hidden="true" className={`inline-flex h-5 w-9 rounded-full border-2 border-transparent ${p.is_active ? 'bg-primary' : 'bg-muted-foreground'}`}>
                  <span className={`pointer-events-none inline-block h-4 w-4 rounded-full bg-white shadow transform transition ${p.is_active ? 'translate-x-4' : 'translate-x-0'}`} />
                </span>
              </button>
              <span className={`min-w-0 flex-1 break-words text-sm text-foreground ${p.is_active ? '' : 'line-through'}`}>{p.question}</span>
              {p.outreach_shape && <span className="shrink-0 rounded-full border border-border px-2 py-0.5 text-2xs text-muted-foreground">{shapeLabel(p.outreach_shape)}</span>}
              <button type="button" onClick={() => void onDelete(p.id)} className={`${CONTROL} shrink-0 text-destructive`} aria-label={t('outreach.delete_label', { question: p.question })} title={t('delete')}><span aria-hidden="true">🗑</span></button>
            </div>
          ))}
        </div>}
    </section>
  )
}
