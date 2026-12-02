import { literalBrandEvidence } from '@/lib/pulse/analysis-fallback'
import { brandNameKey } from './schema'

export const nameRelationships = ['spelling', 'shortName', 'property', 'product', 'parent'] as const
export type NameSuggestion = {
  name: string
  relationship: (typeof nameRelationships)[number]
  quote: string
}

export const nameSuggestionSchema = {
  type: 'array',
  items: {
    type: 'object',
    additionalProperties: false,
    properties: {
      name: { type: 'string' },
      relationship: { type: 'string', enum: [...nameRelationships] },
      quote: { type: 'string' },
    },
    required: ['name', 'relationship', 'quote'],
  },
}

/** Require the proposed spelling inside a verbatim excerpt from one supplied source. */
export function validateNameSuggestions(
  raw: unknown,
  sources: readonly string[],
  known: readonly string[],
): NameSuggestion[] {
  const seen = new Set(known.map(brandNameKey))
  const proposals: NameSuggestion[] = []
  for (const row of Array.isArray(raw) ? raw : []) {
    if (
      !row ||
      typeof row.name !== 'string' ||
      typeof row.quote !== 'string' ||
      !nameRelationships.includes(row.relationship)
    )
      continue
    const name = row.name.trim(),
      quote = row.quote.trim()
    if (
      !name ||
      [...name].length > 120 ||
      /[\p{Cc}\p{Cs}]/u.test(name) ||
      seen.has(brandNameKey(name)) ||
      quote.length > 240 ||
      !quote ||
      !quote.includes(name) ||
      !sources.some((s) => s.includes(quote)) ||
      !literalBrandEvidence(quote, name)
    )
      continue
    seen.add(brandNameKey(name))
    proposals.push({ name, relationship: row.relationship, quote })
    if (proposals.length === 5) break
  }
  return proposals
}
