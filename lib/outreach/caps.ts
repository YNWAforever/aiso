import { OUTREACH_SHAPES, PROMPT_PURPOSES, type OutreachShape, type PromptPurpose } from '@/lib/outreach/vocabulary'
import { OUTREACH_ACTIVE_QUESTIONS_PER_BRAND, PULSE_ACTIVE_QUESTIONS_PER_BRAND } from '@/lib/pulse/limits'

/** Active-question ceiling for one purpose. The two purposes are counted separately. */
export function activeCapFor(purpose: PromptPurpose): number {
  return purpose === 'outreach' ? OUTREACH_ACTIVE_QUESTIONS_PER_BRAND : PULSE_ACTIVE_QUESTIONS_PER_BRAND
}

export type OutreachFieldError = 'INVALID_PURPOSE' | 'SHAPE_REQUIRED' | 'SHAPE_NOT_ALLOWED'

/**
 * Reads `purpose` / `outreachShape` from a request body. Absent means a monitor
 * question, so every existing caller keeps its behaviour. The pairing mirrors
 * migration 121's both-or-neither CHECK.
 */
export function parseOutreachFields(
  body: unknown,
): { purpose: PromptPurpose; outreachShape: OutreachShape | null } | { error: OutreachFieldError } {
  const b = body && typeof body === 'object' ? (body as Record<string, unknown>) : {}
  const purpose = b.purpose === undefined ? 'monitor' : b.purpose
  if (!PROMPT_PURPOSES.includes(purpose as PromptPurpose)) return { error: 'INVALID_PURPOSE' }
  const shape = b.outreachShape
  if (purpose === 'monitor') {
    return shape === undefined || shape === null ? { purpose: 'monitor', outreachShape: null } : { error: 'SHAPE_NOT_ALLOWED' }
  }
  if (!OUTREACH_SHAPES.includes(shape as OutreachShape)) return { error: 'SHAPE_REQUIRED' }
  return { purpose: 'outreach', outreachShape: shape as OutreachShape }
}
