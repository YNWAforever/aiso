import type { JsonSchemaFormat } from '@/lib/openrouter'
import { OUTREACH_SHAPES, type OutreachShape } from '@/lib/outreach/vocabulary'

export const OUTREACH_DRAFT_MAX_ITEMS = 10
export const OUTREACH_DRAFT_QUESTION_MAX = 300

export interface OutreachDraft {
  shape: OutreachShape
  question: string
  /** The named rival for `versus` / `alternatives`; null for `best_for`. */
  competitor: string | null
}

// Object root because strict schemas require one; the parser also accepts a bare array.
export const OUTREACH_DRAFT_FORMAT: JsonSchemaFormat = {
  name: 'outreach_question_drafts',
  schema: {
    type: 'object',
    properties: {
      drafts: {
        type: 'array',
        maxItems: OUTREACH_DRAFT_MAX_ITEMS,
        items: {
          type: 'object',
          properties: {
            shape: { type: 'string', enum: [...OUTREACH_SHAPES] },
            question: { type: 'string', maxLength: OUTREACH_DRAFT_QUESTION_MAX },
            competitor: { type: ['string', 'null'] },
          },
          required: ['shape', 'question', 'competitor'],
          additionalProperties: false,
        },
      },
    },
    required: ['drafts'],
    additionalProperties: false,
  },
}

const fold = (s: string) => s.normalize('NFKC').trim().toLowerCase()

/**
 * Turns the model's reply into drafts a member can save. A model that invents a
 * rival (`versus`/`alternatives` naming someone not on the brand's competitor
 * list), repeats an existing question, or omits the shape yields fewer drafts,
 * never one the member would accept and be refused on.
 */
export function parseOutreachDrafts(
  raw: string,
  ctx: { competitors: string[]; existing: string[] },
): OutreachDraft[] {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return []
  }
  const list = Array.isArray(parsed) ? parsed : (parsed as { drafts?: unknown } | null)?.drafts
  if (!Array.isArray(list)) return []

  const competitors = new Map(ctx.competitors.map(c => [fold(c), c.trim()] as const))
  const seen = new Set(ctx.existing.map(fold))
  const out: OutreachDraft[] = []
  for (const item of list) {
    if (!item || typeof item !== 'object') continue
    const { shape, question, competitor } = item as Record<string, unknown>
    if (!(OUTREACH_SHAPES as readonly unknown[]).includes(shape)) continue
    if (typeof question !== 'string') continue
    const text = question.trim()
    if (!text || text.length > OUTREACH_DRAFT_QUESTION_MAX) continue
    let rival: string | null = null
    if (shape !== 'best_for') {
      rival = typeof competitor === 'string' ? competitors.get(fold(competitor)) ?? null : null
      if (!rival) continue
    }
    const key = fold(text)
    if (seen.has(key)) continue
    seen.add(key)
    out.push({ shape: shape as OutreachShape, question: text, competitor: rival })
    if (out.length === OUTREACH_DRAFT_MAX_ITEMS) break
  }
  return out
}
