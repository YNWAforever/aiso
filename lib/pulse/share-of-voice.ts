import type { db } from '@/lib/db'
import { mergeCompetitorRefs, type CompetitorRef } from '@/lib/competitors/schema'
import { isFeatureEnabled } from '@/lib/flags'
import { isoDate } from '@/lib/iso-date'
import { readCompetitorEvidence, type CompetitorEvidence, type CompetitorIdentity } from '@/lib/pulse/competitor-evidence'

type Sql = ReturnType<typeof db>

/**
 * Share of voice per brand and per competitor, computed on read from
 * classified Pulse answers (GEO parity Step 6).
 *
 * Computed rather than rolled up: at most 30 prompts x 5 platforms x 8 weeks
 * of rows, so one read is cheap, and there is no second writer to keep in step
 * with pulse_metrics — which has no unique key and has been inflated by a
 * careless writer before (CLAUDE.md).
 *
 * The canonical reader uses eligible Pulse evidence. The legacy reader keeps
 * its raw classified-answer filter. Each subject counts at most once per answer.
 */

export const SOV_WEEKS = 8
const MAX_OTHER_BRANDS = 5
/** The all-platforms cell key. Platform keys never contain `*`. */
export const ALL_PLATFORMS = '*'

export type SovAnswer = {
  scan_week: string | Date
  platform: string
  prompt_id: string | null
  question: string | null
  brand_mentioned: boolean
  competitors_mentioned: string[] | null
}
export type SovCell = { mentions: number; answers: number; share: number | null }
export type SovSubject = {
  kind: 'brand' | 'competitor' | 'other'
  label: string
  /** cells[week][platform | ALL_PLATFORMS] */
  cells: Record<string, Record<string, SovCell>>
  /** Latest week minus the week before, in percentage points; null without consecutive weeks. */
  change: number | null
}
export type SovPrompt = {
  promptId: string | null
  question: string
  answers: number
  brandMentions: number
  competitors: { label: string; mentions: number }[]
}
export type ShareOfVoiceView = {
  weeks: string[]
  platforms: string[]
  subjects: SovSubject[]
  prompts: SovPrompt[]
  ambiguous?: boolean
  /** Canonical weeks with an ambiguous answer, newest first. */
  ambiguousWeeks?: string[]
}

type CountedAnswer = {
  week: string
  platform: string
  promptId: string | null
  question: string | null
  brandMentioned: boolean
  mentions: Map<string, string>
}

const key = (value: string) => value.normalize('NFKC').trim().toLowerCase()
const share = (mentions: number, answers: number) => answers ? Math.round((mentions / answers) * 1000) / 10 : null
const byMentionsThenLabel = (a: { label: string; mentions: number }, b: { label: string; mentions: number }) =>
  b.mentions - a.mentions || a.label.localeCompare(b.label)

export function buildShareOfVoice(input: { brandName: string; refs: CompetitorRef[]; answers: SovAnswer[] }): ShareOfVoiceView {
  const brandKey = key(input.brandName)
  const canonical = new Map<string, string>()
  for (const ref of input.refs) for (const form of [ref.name, ...ref.aliases]) if (form.trim()) canonical.set(key(form), ref.name)

  const answers = input.answers.map(a => ({ ...a, scan_week: isoDate(a.scan_week, '') })).filter(a => a.scan_week)
  const weeks = [...new Set(answers.map(a => a.scan_week))].sort().reverse().slice(0, SOV_WEEKS)
  const inWindow = answers.filter(a => weeks.includes(a.scan_week))

  // Subjects each answer mentions: canonical competitor names and other names,
  // once per answer, never the brand itself.
  const otherLabels = new Map<string, string>()
  const mentionsOf = (a: SovAnswer) => {
    const labels = new Set<string>()
    for (const raw of a.competitors_mentioned ?? []) {
      if (typeof raw !== 'string' || !raw.trim()) continue
      const k = key(raw)
      if (k === brandKey) continue
      const configured = canonical.get(k)
      if (configured) { labels.add(configured); continue }
      if (!otherLabels.has(k)) otherLabels.set(k, raw.trim())
      labels.add(otherLabels.get(k)!)
    }
    return labels
  }
  const counted = inWindow.map(a => ({
    week: a.scan_week,
    platform: a.platform,
    promptId: a.prompt_id,
    question: a.question,
    brandMentioned: a.brand_mentioned,
    mentions: new Map([...mentionsOf(a)].map(label => [label, label])),
  }))
  const configured = input.refs.map(ref => ({ key: ref.name, label: ref.name }))
  const others = new Map([...otherLabels.values()].map(label => [label, label]))
  return buildView(input.brandName, weeks, counted, configured, others)
}

export function buildCanonicalShareOfVoice(evidence: CompetitorEvidence): ShareOfVoiceView {
  const weeks = [...evidence.weeks].sort().reverse().slice(0, SOV_WEEKS)
  const others = new Map<string, string>()
  const ambiguousWeeks = new Set<string>()
  const answers = evidence.answers.filter(answer => weeks.includes(answer.week)).map(answer => {
    if (answer.ambiguous) ambiguousWeeks.add(answer.week)
    const mentions = new Map<string, string>()
    for (const { key, label, kind } of answer.competitors) {
      mentions.set(key, label)
      if (kind === 'other') others.set(key, label)
    }
    return { ...answer, mentions }
  })
  return {
    ...buildView(evidence.brandName, weeks, answers, evidence.configured, others),
    ambiguous: evidence.ambiguous,
    ambiguousWeeks: [...ambiguousWeeks].sort().reverse(),
  }
}

function buildView(
  brandName: string,
  weeks: string[],
  answers: CountedAnswer[],
  configured: CompetitorIdentity[],
  otherLabels: Map<string, string>,
): ShareOfVoiceView {
  const platforms = [...new Set(answers.map(a => a.platform))].sort()
  const latest = weeks[0]
  const latestAnswers = answers.filter(a => a.week === latest)
  // scan_week is a calendar date. Parse in UTC so DST cannot shorten a week.
  const previous = weeks[1]
  const consecutiveWeeks = latest && previous && Date.parse(latest) - Date.parse(previous) === 7 * 86_400_000
  const others = [...otherLabels]
    .map(([key, label]) => ({
      key,
      label,
      mentions: latestAnswers.filter(a => a.mentions.has(key)).length,
      total: answers.filter(a => a.mentions.has(key)).length,
    }))
    .sort((a, b) => b.mentions - a.mentions || b.total - a.total || a.label.localeCompare(b.label))
    .slice(0, MAX_OTHER_BRANDS)

  const subjects: { kind: SovSubject['kind']; label: string; hit: (a: CountedAnswer) => boolean }[] = [
    { kind: 'brand', label: brandName, hit: a => a.brandMentioned === true },
    ...configured.map(c => ({ kind: 'competitor' as const, label: c.label, hit: (a: CountedAnswer) => a.mentions.has(c.key) })),
    ...others.map(o => ({ kind: 'other' as const, label: o.label, hit: (a: CountedAnswer) => a.mentions.has(o.key) })),
  ]

  const cellFor = (rows: CountedAnswer[], hit: (a: CountedAnswer) => boolean): SovCell => {
    const mentions = rows.filter(hit).length
    return { mentions, answers: rows.length, share: share(mentions, rows.length) }
  }

  const built: SovSubject[] = subjects.map(({ kind, label, hit }) => {
    const cells: SovSubject['cells'] = {}
    for (const week of weeks) {
      const rows = answers.filter(a => a.week === week)
      cells[week] = { [ALL_PLATFORMS]: cellFor(rows, hit) }
      for (const platform of platforms) {
        const scoped = rows.filter(a => a.platform === platform)
        if (scoped.length) cells[week][platform] = cellFor(scoped, hit)
      }
    }
    const now = weeks[0] ? cells[weeks[0]][ALL_PLATFORMS].share : null
    const before = consecutiveWeeks ? cells[previous][ALL_PLATFORMS].share : null
    return { kind, label, cells, change: now !== null && before !== null ? Math.round((now - before) * 10) / 10 : null }
  })

  const promptCounts: (Omit<SovPrompt, 'competitors'> & { mentions: Map<string, SovPrompt['competitors'][number]> })[] = []
  for (const a of latestAnswers) {
    const question = (a.question ?? '').trim()
    let prompt = promptCounts.find(p => (a.promptId ? p.promptId === a.promptId : p.question === question))
    if (!prompt) {
      prompt = { promptId: a.promptId, question, answers: 0, brandMentions: 0, mentions: new Map() }
      promptCounts.push(prompt)
    }
    prompt.answers += 1
    if (a.brandMentioned) prompt.brandMentions += 1
    for (const [key, label] of a.mentions) {
      const entry = prompt.mentions.get(key)
      if (entry) entry.mentions += 1
      else prompt.mentions.set(key, { label, mentions: 1 })
    }
  }
  const prompts = promptCounts.map(({ mentions, ...prompt }) => ({
    ...prompt, competitors: [...mentions.values()].sort(byMentionsThenLabel),
  }))

  return { weeks, platforms, subjects: built, prompts }
}

/** A cell value a spreadsheet will not execute, quoted when it needs to be. */
function csvField(value: string | number | null): string {
  if (value === null) return ''
  let text = String(value)
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(text)) text = `'${text}`
  return /[",\r\n]|^\s|\s$/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

/** Long format: one row per week x platform (or "all") x subject. */
export function shareOfVoiceCsv(view: ShareOfVoiceView): string {
  const lines = ['week,platform,subject,type,mentions,answers,share_percent']
  for (const week of view.weeks) {
    for (const platform of [ALL_PLATFORMS, ...view.platforms]) {
      for (const subject of view.subjects) {
        const cell = subject.cells[week]?.[platform]
        if (!cell) continue
        lines.push([week, platform === ALL_PLATFORMS ? 'all' : platform, subject.label, subject.kind, cell.mentions, cell.answers, cell.share]
          .map(csvField).join(','))
      }
    }
  }
  return lines.join('\r\n') + '\r\n'
}

/** Null when the client is not the account's. Every statement carries the account. */
export async function readShareOfVoice(sql: Sql, accountId: string, clientId: string): Promise<ShareOfVoiceView | null> {
  if (isFeatureEnabled('pulse_competitor_trust')) {
    const evidence = await readCompetitorEvidence(sql, { accountId, clientId }, SOV_WEEKS)
    return evidence ? buildCanonicalShareOfVoice(evidence) : null
  }

  const [client] = await sql`select brand_name, competitors from clients where id = ${clientId} and account_id = ${accountId} limit 1`
  if (!client) return null
  const [competitorRows, answers] = await Promise.all([
    sql`
      select name, aliases from competitors
      where client_id = ${clientId} and account_id = ${accountId} and archived_at is null
      order by created_at, id
    `,
    sql`
      select m.scan_week, m.platform, m.prompt_id, m.question as question,
             m.brand_mentioned, m.competitors_mentioned
      from pulse_metrics m
      join clients c on c.id = m.client_id and (m.run_item_id is null or exists(select 1 from pulse_run_items scope_item join pulse_runs scope_run on scope_run.id=scope_item.run_id and scope_run.account_id=scope_item.account_id and scope_run.client_id=scope_item.client_id where scope_item.id=m.run_item_id and scope_item.client_id=m.client_id and scope_run.purpose='canonical'))
      left join prompt_bank p on p.id = m.prompt_id and p.client_id = m.client_id
      where c.id = ${clientId} and c.account_id = ${accountId}
        and to_jsonb(m)->>'classification_status' = 'classified'
        and m.brand_mentioned is not null and m.raw_answer ~ '[^[:space:]]'
        and m.scan_week in (
          select distinct w.scan_week from pulse_metrics w
          where w.client_id = c.id and (w.run_item_id is null or exists(select 1 from pulse_run_items wi join pulse_runs wr on wr.id=wi.run_id and wr.account_id=wi.account_id and wr.client_id=wi.client_id where wi.id=w.run_item_id and wi.client_id=w.client_id and wr.account_id=c.account_id and wr.purpose='canonical')) order by 1 desc limit ${SOV_WEEKS}
        )
      order by m.scan_week desc, m.question, m.platform
    `,
  ])
  return buildShareOfVoice({
    brandName: String(client.brand_name ?? ''),
    refs: mergeCompetitorRefs(client.competitors as unknown[] | null, competitorRows),
    answers: answers as SovAnswer[],
  })
}
