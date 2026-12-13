import { describe, expect, it } from 'vitest'

import { OUTREACH_DRAFT_FORMAT, parseOutreachDrafts } from '@/lib/outreach/drafts'

const ctx = { competitors: ['Rival Co', 'Other Inc'], existing: ['Best CRM for small teams in Hong Kong?'] }
const reply = (drafts: unknown[]) => JSON.stringify({ drafts })

describe('parseOutreachDrafts', () => {
  it('keeps valid drafts and canonicalises the competitor spelling', () => {
    const out = parseOutreachDrafts(reply([
      { shape: 'best_for', question: 'Best CRM for agencies?', competitor: null },
      { shape: 'versus', question: 'AcmeCo vs Rival Co?', competitor: 'rival co' },
    ]), ctx)
    expect(out).toEqual([
      { shape: 'best_for', question: 'Best CRM for agencies?', competitor: null },
      { shape: 'versus', question: 'AcmeCo vs Rival Co?', competitor: 'Rival Co' },
    ])
  })

  it('drops versus/alternatives items naming a competitor that is not on the list', () => {
    const out = parseOutreachDrafts(reply([
      { shape: 'versus', question: 'AcmeCo vs Invented?', competitor: 'Invented Ltd' },
      { shape: 'alternatives', question: 'Alternatives to Rival Co?', competitor: null },
      { shape: 'alternatives', question: 'Alternatives to Other Inc?', competitor: 'Other Inc' },
    ]), ctx)
    expect(out.map(d => d.question)).toEqual(['Alternatives to Other Inc?'])
  })

  it('drops a duplicate of an existing question, case-insensitively after NFKC, and duplicates within the reply', () => {
    const out = parseOutreachDrafts(reply([
      { shape: 'best_for', question: 'ＢＥＳＴ CRM for small teams in Hong Kong?', competitor: null },
      { shape: 'best_for', question: 'Best CRM for freelancers?', competitor: null },
      { shape: 'best_for', question: 'BEST CRM FOR FREELANCERS?', competitor: null },
    ]), ctx)
    expect(out.map(d => d.question)).toEqual(['Best CRM for freelancers?'])
  })

  it('drops items with a missing or unknown shape, empty or over-long text', () => {
    const out = parseOutreachDrafts(reply([
      { question: 'No shape?', competitor: null },
      { shape: 'listicle', question: 'Bad shape?', competitor: null },
      { shape: 'best_for', question: '   ', competitor: null },
      { shape: 'best_for', question: 'x'.repeat(301), competitor: null },
      { shape: 'best_for', question: 'Fine?', competitor: null },
    ]), ctx)
    expect(out.map(d => d.question)).toEqual(['Fine?'])
  })

  it('caps at 10 and treats unparseable replies as empty', () => {
    const many = Array.from({ length: 15 }, (_, i) => ({ shape: 'best_for', question: `Q${i}?`, competitor: null }))
    expect(parseOutreachDrafts(reply(many), ctx)).toHaveLength(10)
    expect(parseOutreachDrafts('not json', ctx)).toEqual([])
    expect(parseOutreachDrafts('{"drafts": 3}', ctx)).toEqual([])
  })

  it('declares a strict schema with at most 10 items', () => {
    const schema = OUTREACH_DRAFT_FORMAT.schema as { additionalProperties: boolean; properties: { drafts: { maxItems: number } } }
    expect(schema.additionalProperties).toBe(false)
    expect(schema.properties.drafts.maxItems).toBe(10)
  })
})
