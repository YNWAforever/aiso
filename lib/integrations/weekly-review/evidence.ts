import 'server-only'
import { createHash } from 'node:crypto'
import { db } from '@/lib/db'
import { isFeatureEnabled } from '@/lib/flags'
import { normalizeBrandDomain } from '@/lib/integrations/search-console/binding'
import { OutcomeError } from '@/lib/outcome-integrations/input'
import type { OutcomeScope } from '@/lib/outcome-integrations/store'
import { projectVisibilityObservation, type VisibilityObservation } from '@/lib/visibility/report'
import type { Key } from './store'
import { pageSize, type AnswerGroup, type Answers } from './types'

function fingerprint(row: VisibilityObservation) {
  return createHash('sha256').update(JSON.stringify([
    row.id, row.runId, row.promptId, row.question, row.platform, row.model, row.observedAt,
    row.answerDigest, row.answerPresence,
  ])).digest('hex')
}

/** Capture the same ordered rows that produced the report, never a later query for the same dates. */
export function captureSample(scope: OutcomeScope, window: { start: string; end: string }) {
  if (!isFeatureEnabled('weekly_review') || !isFeatureEnabled('enterprise_os') ||
    !isFeatureEnabled('closed_loop_visibility') || Date.parse(window.end) - Date.parse(window.start) !== 6 * 86400000) return
  let entries: { ordinal: number; observation_id: string; present: boolean | null; fingerprint: string }[] = []
  return {
    collect(rows: VisibilityObservation[]) {
      entries = rows.map((row, i) => ({
        ordinal: i + 1, observation_id: row.id, present: row.answerPresence, fingerprint: fingerprint(row),
      }))
    },
    insert(artifactId: string) {
      if (!entries.length) return
      const sql = db()
      return sql`
        insert into weekly_review_samples(account_id,client_id,artifact_id,content_hash,ordinal,observation_id,present,fingerprint)
        select a.account_id,a.client_id,a.id,a.content_hash,s.ordinal,s.observation_id,s.present,s.fingerprint
        from enterprise_artifacts a cross join jsonb_to_recordset(${JSON.stringify(entries)}::jsonb)
          as s(ordinal integer,observation_id uuid,present boolean,fingerprint text)
        where a.account_id=${scope.accountId}::uuid and a.client_id=${scope.clientId}::uuid
          and a.id=${artifactId}::uuid and a.kind='executive_report'`
    },
  }
}

export async function readAnswers(key: Key, group: AnswerGroup, page: number, expected: number): Promise<Answers> {
  const { accountId, clientId, actor, artifactId, hash, revision, domain } = key
  const sql = db()
  const rows = await sql`
    with selected as (
      select s.*,count(*) over()::integer as total from weekly_review_samples s
      join weekly_reviews j on j.account_id=s.account_id and j.client_id=s.client_id
        and j.artifact_id=s.artifact_id and j.content_hash=s.content_hash
      where s.account_id=${accountId}::uuid and s.client_id=${clientId}::uuid and s.artifact_id=${artifactId}::uuid
        and s.content_hash=${hash} and j.state='draft' and j.grant_revision=${revision}
        and s.present is not distinct from ${group === 'unknown' ? null : group === 'mentioned'}::boolean
        and weekly_review_allowed(s.account_id,s.client_id,${actor}::uuid,s.artifact_id,s.content_hash,j.grant_revision)
      order by s.ordinal limit ${pageSize} offset ${page * pageSize}
    )
    select s.total,s.fingerprint,o.id,o.run_id,o.prompt_id,o.snapshot,o.platform,o.actual_model,o.finished_at,
      o.classification,o.classification_status,o.raw_answer,o.brand->>'domain' as domain
    from selected s left join ai_observations o on o.account_id=s.account_id and o.client_id=s.client_id
      and o.id=s.observation_id and o.purpose in ('canonical','retest')
    order by s.ordinal`
  if (!rows.length || rows[0].total !== expected) throw new OutcomeError('ENTERPRISE_NOT_FOUND', 404)
  return { group, page, total: expected, rows: rows.map(row => {
    if (!row.id || normalizeBrandDomain(row.domain) !== normalizeBrandDomain(domain)) return null
    const item = projectVisibilityObservation(row, { domain, competitors: [] })
    if (fingerprint(item) !== row.fingerprint || !item.observedAt || !item.answerExcerpt.trim()) return null
    return {
      question: item.question.slice(0, 500), platform: item.platform.slice(0, 80),
      excerpt: item.answerExcerpt.slice(0, 600), observedAt: item.observedAt,
    }
  }) }
}
