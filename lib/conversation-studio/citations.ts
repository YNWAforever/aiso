import type { StudioEvidenceTarget, StudioReply } from './types'
import { platformName } from '@/lib/brand-month/labels'
import { CORE_PTS, EXT_PTS, GEO_PTS } from '@/lib/scoring'
import { getCheckActionCopy } from '@/lib/checkExplanations'

const WEIGHTS: Record<string, number> = { ...CORE_PTS, ...EXT_PTS, ...GEO_PTS }

export type ScanCheckState = 'fail' | 'warn' | 'pass' | 'unverified'
export type ScanCheck = { key: string; state: ScanCheckState; weight: number; title: string }
export type ScanFix = ScanCheck & { state: 'fail' | 'warn' }

const STATE_ORDER: Record<ScanCheckState, number> = { fail: 0, warn: 1, pass: 2, unverified: 3 }

/**
 * Every check in the latest scan, most important first: failures, then
 * warnings, then passes, then checks the scan could not assess; within each,
 * by the check's weight in the score. Titles are the plain action names
 * readers already see elsewhere, never check keys.
 */
export function orderedScanChecks(scan: StudioReply['scan'] | null | undefined, locale: string): ScanCheck[] {
  const checks = scan?.evidence?.checks ?? []
  return checks
    .map(check => ({
      key: check.key,
      state: (check.collection === 'complete' && (check.assessment === 'fail' || check.assessment === 'warn' || check.assessment === 'pass')
        ? check.assessment : 'unverified') as ScanCheckState,
      weight: WEIGHTS[check.key] ?? 0,
      title: getCheckActionCopy(check.key, locale)?.title ?? check.key,
    }))
    .sort((a, b) => STATE_ORDER[a.state] - STATE_ORDER[b.state] || b.weight - a.weight || a.key.localeCompare(b.key))
}

/** How many fixes the reply leads with, in the "Fix these first" box and in the AI's answer alike. */
export const FIX_FIRST_COUNT = 3

/** The failing and warning checks only, in the same order. */
export function rankScanFixes(scan: StudioReply['scan'] | null | undefined, locale: string): ScanFix[] {
  return orderedScanChecks(scan, locale).filter((check): check is ScanFix => check.state === 'fail' || check.state === 'warn')
}

/**
 * One numbering for a turn's sources, shared by the live model prompt and the
 * evidence panel. Saved answers come first as [1]…[N] (the order the panel
 * already shows them), then each check of the latest scan in priority order,
 * so a reply can point at the exact check behind a claim. A scan carrying no
 * checks is one source. A live reply's `[n]` marker is only clickable when `n`
 * is in this list, so the model cannot point a reader at a source that does not exist.
 */
export type StudioCitationSource = { number: number; target: StudioEvidenceTarget; kind: 'observation' | 'scan' | 'check' }

type CitableReply = Pick<StudioReply, 'observations' | 'scan'>

export function studioCitationSources(reply: CitableReply | null | undefined): StudioCitationSource[] {
  if (!reply) return []
  const sources: StudioCitationSource[] = (reply.observations ?? []).map((_, index) => ({
    number: index + 1, target: `source-${index}` as const, kind: 'observation' as const,
  }))
  const checks = orderedScanChecks(reply.scan, 'en')
  if (checks.length) for (const check of checks) sources.push({ number: sources.length + 1, target: `check-${check.key}`, kind: 'check' })
  else if (reply.scan) sources.push({ number: sources.length + 1, target: 'scan', kind: 'scan' })
  return sources
}

const STATE_WORDS: Record<ScanCheckState, string> = { fail: 'failing', warn: 'warning', pass: 'passing', unverified: 'not verifiable from the saved scan' }

/** The numbered list the model is told to cite from, ahead of the saved JSON. */
export function studioCitationPrompt(reply: CitableReply | null | undefined): string | null {
  if (!reply) return null
  const lines = (reply.observations ?? []).map((item, index) =>
    `[${index + 1}] Saved ${platformName(item.platform)} answer, week of ${item.scanWeek}: ${JSON.stringify(String(item.question).slice(0, 160))}`)
  const checks = orderedScanChecks(reply.scan, 'en')
  // The same three the reply's "Fix these first" box shows, so the AI and the box never disagree.
  const fixFirst = new Map(rankScanFixes(reply.scan, 'en').slice(0, FIX_FIRST_COUNT).map((fix, index) => [fix.key, index + 1]))
  for (const check of checks) {
    const rank = fixFirst.get(check.key)
    lines.push(`[${lines.length + 1}] Latest site scan check "${check.title}": ${STATE_WORDS[check.state]} (weight ${check.weight}).${rank ? ` FIX FIRST #${rank}.` : ''} Cite this number for claims about this check.`)
  }
  if (!checks.length && reply.scan) lines.push(`[${lines.length + 1}] Latest saved site scan of this brand's website (no individual checks recorded)`)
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
