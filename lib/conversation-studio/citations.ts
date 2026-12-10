import type { StudioEvidenceTarget, StudioReply } from './types'
import { platformName } from '@/lib/brand-month/labels'
import { CORE_PTS, EXT_PTS, GEO_PTS } from '@/lib/scoring'
import { getCheckActionCopy } from '@/lib/checkExplanations'

const WEIGHTS: Record<string, number> = { ...CORE_PTS, ...EXT_PTS, ...GEO_PTS }

export type ScanFix = { key: string; assessment: 'fail' | 'warn'; weight: number; title: string }

/**
 * The latest scan's failing and warning checks, most important first: every
 * failure before any warning, then by the check's weight in the score. Titles
 * are the plain action names readers already see elsewhere, never check keys.
 */
export function rankScanFixes(scan: StudioReply['scan'] | null | undefined, locale: string): ScanFix[] {
  const checks = scan?.evidence?.checks ?? []
  return checks
    .filter(check => check.collection === 'complete' && (check.assessment === 'fail' || check.assessment === 'warn'))
    .map(check => ({
      key: check.key, assessment: check.assessment as 'fail' | 'warn', weight: WEIGHTS[check.key] ?? 0,
      title: getCheckActionCopy(check.key, locale)?.title ?? check.key,
    }))
    .sort((a, b) => (a.assessment === b.assessment ? 0 : a.assessment === 'fail' ? -1 : 1) || b.weight - a.weight || a.key.localeCompare(b.key))
}

/**
 * One numbering for a turn's sources, shared by the live model prompt and the
 * evidence panel. Saved answers come first as [1]…[N] (the order the panel
 * already shows them), and the latest scan, when the turn carries one, is
 * [N+1]. A live reply's `[n]` marker is only clickable when `n` is in this list,
 * so the model cannot point a reader at a source that does not exist.
 */
export type StudioCitationSource = { number: number; target: StudioEvidenceTarget; kind: 'observation' | 'scan' }

type CitableReply = Pick<StudioReply, 'observations' | 'scan'>

export function studioCitationSources(reply: CitableReply | null | undefined): StudioCitationSource[] {
  if (!reply) return []
  const sources: StudioCitationSource[] = (reply.observations ?? []).map((_, index) => ({
    number: index + 1, target: `source-${index}` as const, kind: 'observation' as const,
  }))
  if (reply.scan) sources.push({ number: sources.length + 1, target: 'scan', kind: 'scan' })
  return sources
}

/** The numbered list the model is told to cite from, ahead of the saved JSON. */
export function studioCitationPrompt(reply: CitableReply | null | undefined): string | null {
  if (!reply) return null
  const lines = (reply.observations ?? []).map((item, index) =>
    `[${index + 1}] Saved ${platformName(item.platform)} answer, week of ${item.scanWeek}: ${JSON.stringify(String(item.question).slice(0, 160))}`)
  if (reply.scan) {
    const fixes = rankScanFixes(reply.scan, 'en').map(fix => `${fix.title} (${fix.assessment === 'fail' ? 'failing' : 'warning'}, weight ${fix.weight})`)
    lines.push(`[${lines.length + 1}] Latest saved site scan of this brand's website (all of its checks are this one source).${fixes.length ? ` Checks to fix, most important first: ${fixes.join('; ')}.` : ''}`)
  }
  return lines.length ? lines.join('\n') : null
}

export type CitationPiece = { kind: 'text'; text: string } | { kind: 'cite'; number: number }

const MARKER = /\[(\d{1,3})\](?!\()/g

/**
 * Splits plain text into text and `[n]` markers. Repeats of the same marker in
 * a row (`[1][1]`) collapse to one. When `valid` is given, a marker outside it
 * is dropped rather than shown as a dead reference.
 */
export function splitCitations(text: string, valid?: ReadonlySet<number>): CitationPiece[] {
  const pieces: CitationPiece[] = []
  let last = 0
  let previous: number | null = null
  for (const match of text.matchAll(MARKER)) {
    const index = match.index ?? 0
    const between = text.slice(last, index)
    if (between) { pieces.push({ kind: 'text', text: between }); previous = null }
    const number = Number(match[1])
    if ((!valid || valid.has(number)) && number !== previous) pieces.push({ kind: 'cite', number })
    if (!valid || valid.has(number)) previous = number
    last = index + match[0].length
  }
  if (last < text.length) pieces.push({ kind: 'text', text: text.slice(last) })
  return pieces
}
