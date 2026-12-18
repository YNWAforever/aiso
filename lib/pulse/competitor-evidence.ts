import type { db } from '@/lib/db'
import type { PulseScope } from '@/lib/pulse/runs/schema'

export type EvidenceWindow = 4 | 8
export type CompetitorIdentity = { key: string; label: string }
export type CompetitorMention = CompetitorIdentity & { kind: 'competitor' | 'other' }
export type CompetitorEvidenceAnswer = {
  observationId: string
  week: string
  platform: string
  promptId: string | null
  question: string | null
  brandMentioned: boolean
  competitors: CompetitorMention[]
  ambiguous: boolean
}
export type CompetitorEvidence = {
  brandName: string
  configured: CompetitorIdentity[]
  weeks: string[]
  answers: CompetitorEvidenceAnswer[]
  ambiguous: boolean
}

export type PulseCompetitorRow = {
  key: string | null
  name: string | null
  kind: 'brand' | 'competitor' | 'other'
  mentions: number
  answers: number
}

export type PulseCompetitorComparison = {
  rows: PulseCompetitorRow[]
  weeks: string[]
  ambiguous: boolean
}

export function buildCompetitorComparison(evidence: CompetitorEvidence): PulseCompetitorComparison {
  const answers = evidence.answers.length
  const counts = new Map<string, number>()
  const otherLabels = new Map<string, string>()
  let brandMentions = 0
  for (const answer of evidence.answers) {
    if (answer.brandMentioned) brandMentions++
    const seen = new Set<string>()
    for (const { key, label, kind } of answer.competitors) {
      seen.add(key)
      if (kind === 'other') otherLabels.set(key, label)
    }
    for (const key of seen) counts.set(key, (counts.get(key) ?? 0) + 1)
  }

  const configured = evidence.configured.map(({ key, label }) => ({
    key, name: label, kind: 'competitor' as const, mentions: counts.get(key) ?? 0, answers,
  }))
  const others = [...otherLabels].map(([key, name]) => ({
    key, name, kind: 'other' as const, mentions: counts.get(key) ?? 0, answers,
  })).sort((a, b) => b.mentions - a.mentions || a.name.localeCompare(b.name))
  return {
    rows: [{ key: null, name: null, kind: 'brand', mentions: brandMentions, answers }, ...configured, ...others],
    weeks: evidence.weeks,
    ambiguous: evidence.ambiguous,
  }
}

/** Only a missing or unowned brand returns null. Read errors propagate to the caller. */
export async function readCompetitorEvidence(
  sql: ReturnType<typeof db>, scope: PulseScope, windowWeeks: EvidenceWindow,
): Promise<CompetitorEvidence | null> {
  const { accountId, clientId } = scope
  const [row] = await sql`
    with owned as (
      select id, account_id, brand_name
      from clients
      where account_id = ${accountId} and id = ${clientId}
    ),
    eligible as (
      select a.observation_id, a.scan_week, a.platform, a.prompt_id, a.brand_mentioned, a.recorded_at,
             dense_rank() over (order by a.scan_week desc) as week_rank
      from pulse_usable_answers a
      join owned o on o.id = a.client_id and o.account_id = a.account_id
      where a.account_id = ${accountId} and a.client_id = ${clientId}
    ),
    configured as (
      select coalesce(
        jsonb_agg(
          jsonb_build_object('key', f.subject_key, 'label', f.label)
          order by f.subject_order
        ),
        '[]'::jsonb
      ) as items
      from pulse_competitor_forms f
      join owned o on o.id = f.client_id and o.account_id = f.account_id
      where f.account_id = ${accountId} and f.client_id = ${clientId} and f.kind = 'name'
    ),
    answer_rows as (
      select a.observation_id, a.scan_week, a.platform, a.prompt_id, m.question,
             a.brand_mentioned, a.recorded_at,
             coalesce(
               jsonb_agg(
                 jsonb_build_object('key', s.subject_key, 'label', s.label, 'kind', s.kind)
                 order by s.subject_key
               ) filter (where s.subject_key is not null),
               '[]'::jsonb
             ) as competitors,
             coalesce(bool_or(s.kind = 'ambiguous'), false) as ambiguous
      from eligible a
      left join pulse_metrics m
        on m.id = a.observation_id and m.client_id = ${clientId} and m.scan_week = a.scan_week
      left join pulse_answer_competitors s
        on s.account_id = ${accountId} and s.client_id = ${clientId}
       and s.observation_id = a.observation_id and s.scan_week = a.scan_week
      where a.week_rank <= ${windowWeeks}
      group by a.observation_id, a.scan_week, a.platform, a.prompt_id, m.question,
               a.brand_mentioned, a.recorded_at
    ),
    answers as (
      select coalesce(
        jsonb_agg(
          jsonb_build_object(
            'observationId', r.observation_id,
            'week', r.scan_week::text,
            'platform', r.platform,
            'promptId', r.prompt_id,
            'question', r.question,
            'brandMentioned', r.brand_mentioned,
            'competitors', r.competitors,
            'ambiguous', r.ambiguous
          )
          order by r.scan_week desc, r.recorded_at, r.observation_id
        ),
        '[]'::jsonb
      ) as items
      from answer_rows r
    )
    select o.brand_name, c.items as configured, a.items as answers
    from owned o
    cross join configured c
    cross join answers a
  ` as unknown as Array<{
    brand_name: string
    configured: CompetitorIdentity[] | null
    answers: CompetitorEvidenceAnswer[] | null
  }>
  if (!row) return null

  const answers = row.answers ?? []
  return {
    brandName: row.brand_name,
    configured: row.configured ?? [],
    weeks: [...new Set(answers.map(answer => answer.week))],
    answers,
    ambiguous: answers.some(answer => answer.ambiguous),
  }
}
