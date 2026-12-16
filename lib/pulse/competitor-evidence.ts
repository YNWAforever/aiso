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

/** Only a missing or unowned brand returns null. Read errors propagate to the caller. */
export async function readCompetitorEvidence(
  sql: ReturnType<typeof db>, scope: PulseScope, windowWeeks: EvidenceWindow,
): Promise<CompetitorEvidence | null> {
  const { accountId, clientId } = scope
  const [client] = await sql`
    select brand_name from clients where account_id = ${accountId} and id = ${clientId}
  `
  if (!client) return null

  const [configured, answers] = await Promise.all([
    sql`
      select subject_key as key, label from pulse_competitor_forms
      where account_id = ${accountId} and client_id = ${clientId} and kind = 'name'
      order by subject_order
    `,
    sql`
      with eligible as (
        select account_id, client_id, observation_id, scan_week, platform, prompt_id, brand_mentioned, recorded_at,
               dense_rank() over (order by scan_week desc) as week_rank
        from pulse_usable_answers
        where account_id = ${accountId} and client_id = ${clientId}
      )
      select a.observation_id as "observationId", a.scan_week::text as week, a.platform,
             a.prompt_id as "promptId", m.question, a.brand_mentioned as "brandMentioned",
             coalesce(jsonb_agg(jsonb_build_object('key', s.subject_key, 'label', s.label, 'kind', s.kind)
                       order by s.subject_key) filter (where s.subject_key is not null), '[]') as competitors,
             coalesce(bool_or(s.kind = 'ambiguous'), false) as ambiguous
      from eligible a
      left join pulse_metrics m on m.id = a.observation_id and m.client_id = a.client_id and m.scan_week = a.scan_week
      left join pulse_answer_competitors s
        on s.account_id = ${accountId} and s.client_id = ${clientId}
       and s.observation_id = a.observation_id and s.scan_week = a.scan_week
      where a.week_rank <= ${windowWeeks}
      group by a.observation_id, a.scan_week, a.platform, a.prompt_id, m.question, a.brand_mentioned, a.recorded_at
      order by a.scan_week desc, a.recorded_at, a.observation_id
    `,
  ]) as [CompetitorIdentity[], CompetitorEvidenceAnswer[]]

  return {
    brandName: client.brand_name,
    configured,
    weeks: [...new Set(answers.map(answer => answer.week))],
    answers,
    ambiguous: answers.some(answer => answer.ambiguous),
  }
}
