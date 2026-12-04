import { brandForms, literalBrandEvidence } from './analysis-fallback'

export type MentionIdentity = { name: string; aliases: string[]; revision: number }
export type RecordedVerdict = {
  brandMentioned?: boolean | null
  identity?: MentionIdentity
  method?: string
  matchedText?: string[]
}

export function needsIdentityReview(
  answer: string,
  verdict: RecordedVerdict,
  identity: MentionIdentity,
): boolean {
  if (!answer.trim()) return false
  const forms = brandForms(identity.name, identity.aliases)
  const matches = forms.filter((form) => literalBrandEvidence(answer, form))
  // An old literal-absence result can contradict the same frozen bilingual name.
  if (verdict.method === 'literal-absence' && matches.length && verdict.brandMentioned === false) return true
  if (verdict.identity?.revision === identity.revision &&
      verdict.identity.name === identity.name &&
      JSON.stringify(verdict.identity.aliases) === JSON.stringify(identity.aliases))
    return false
  if (verdict.brandMentioned === true && !matches.length) return true
  if (verdict.identity) {
    const previous = brandForms(verdict.identity.name, verdict.identity.aliases)
    const changed = [...new Set([...previous, ...forms])].filter(
      (form) => previous.includes(form) !== forms.includes(form),
    )
    return changed.some((form) => literalBrandEvidence(answer, form))
  }
  // Older assessments lack an identity snapshot. A literal absence and a currently
  // present spelling disagree. A semantic homonym rejection is still meaningful.
  if (verdict.brandMentioned === true && verdict.matchedText?.length)
    return !verdict.matchedText.some((text) => forms.some((form) => literalBrandEvidence(text, form)))
  return matches.length > 0 && (verdict.method === 'literal-absence' || verdict.brandMentioned == null)
}
