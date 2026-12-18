import 'server-only'
import { db } from '@/lib/db'
import { isoDate } from '@/lib/iso-date'
import { AIO_PLATFORM } from '@/lib/pulse/aio-keys'
import { MAX_PROMPTS } from '@/lib/pulse/limits'
import { encodeObservationCursor, type ObservationQuery } from '@/lib/observations/query'
import { projectObservation,projectObservationDetail } from '@/lib/observations/schema'
import type { ObservationList, ObservationResponse, ObservationDetailDto, ObservationDetailRecord, ObservationDetailRow, PulseSourceRow, Question } from '@/lib/observations/types'

type ItemRow = Omit<PulseSourceRow, 'raw_answer' | 'scan_week'> & {
  scan_week: string | Date
  has_answer: boolean
  current_prompt: Question | null
}
interface SnapshotRow {
  owned: boolean
  selected_week: string | Date | null
  selected_run?: ObservationResponse['selectedRun'] | null
  filter_options?: ObservationResponse['filterOptions']
  weeks: (string | Date)[]
  questions: Question[]
  items: ItemRow[]
  recorded_rows: number | string
  no_overview_rows: number | string
  successful_rows: number | string
}

function projectQuestion(row: Question): Question {
  return { id: row.id.toLowerCase(), question: row.question, category: row.category, language: row.language, isActive: row.isActive }
}

/** All evidence and denominators come from the same PostgreSQL statement snapshot. */
export async function loadObservationSnapshot(accountId: string, clientId: string, query: ObservationQuery): Promise<ObservationList | null> {
  const sql = db()
  const v2 = query.version === 2
  const cursor = query.cursor
  const rows = await sql`
    with selected_run as (
      select id, scan_week, purpose from pulse_runs
      where id = ${query.runId ?? null}::uuid and client_id = ${clientId} and account_id = ${accountId} and purpose in ('canonical','retest','outreach')
    ), owned as (
      select id, account_id from clients
      where id = ${clientId} and account_id = ${accountId}
        and (${query.runId ?? null}::uuid is null or exists(select 1 from selected_run))
    ), retained_weeks as (
      select distinct m.scan_week from pulse_metrics m join owned c on c.id = m.client_id and ((${query.runId??null}::uuid is null and m.run_item_id is null) or exists(select 1 from pulse_run_items scope_item join pulse_runs scope_run on scope_run.id=scope_item.run_id and scope_run.account_id=c.account_id and scope_run.client_id=c.id where scope_item.id=m.run_item_id and scope_item.account_id=c.account_id and scope_item.client_id=c.id and ((${query.runId??null}::uuid is null and scope_run.purpose='canonical') or scope_run.id=${query.runId??null}::uuid)))
      order by m.scan_week desc limit 40
    ), selected_week as (
      select coalesce((select scan_week from selected_run), ${query.week}::date, max(scan_week)) as week from retained_weeks
    ), evidence as (
      select m.id, m.prompt_id, m.question, m.platform, m.scan_week, m.created_at,
        case when conflict.matched_name is null then m.brand_mentioned end as brand_mentioned,
        m.collection_outcome, coalesce(a.search_evidence->'aioContext', m.search_evidence->'aioContext', coalesce(i.snapshot,m.prompt_snapshot)->'aioContext') as aio_context,
        (${v2}::boolean and m.platform = ${AIO_PLATFORM} and m.collection_outcome = 'declined') as no_overview,
        row_number() over (partition by m.scan_week, m.platform, coalesce(i.prompt_snapshot_id::text, m.prompt_id::text, 'question:' || m.question)
          order by (i.id is not null) desc, m.created_at desc nulls last, m.id desc) as evidence_rank,
        coalesce(m.raw_answer ~ '[^[:space:]]', false) as has_answer,
        coalesce(m.classification_status='classified', false) and m.brand_mentioned is not null and conflict.matched_name is null as classified,
        m.classification_status,coalesce(a.actual_model,m.actual_model) as actual_model,
        to_char(coalesce(a.finished_at,m.collected_at) at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as collected_at,
        coalesce(i.snapshot,m.prompt_snapshot)->>'market' as market,
        case when p.id is null then null else jsonb_build_object(
          'id', p.id, 'question', p.question, 'category', p.category,
          'language', p.language, 'isActive', p.is_active
        ) end as current_prompt
      from pulse_metrics m join owned c on c.id = m.client_id and ((${query.runId??null}::uuid is null and m.run_item_id is null) or exists(select 1 from pulse_run_items scope_item join pulse_runs scope_run on scope_run.id=scope_item.run_id and scope_run.account_id=c.account_id and scope_run.client_id=c.id where scope_item.id=m.run_item_id and scope_item.account_id=c.account_id and scope_item.client_id=c.id and ((${query.runId??null}::uuid is null and scope_run.purpose='canonical') or scope_run.id=${query.runId??null}::uuid)))
      left join pulse_run_items i on i.id=m.run_item_id and i.client_id=c.id and i.account_id=c.account_id
      left join pulse_mention_conflicts conflict on conflict.id=m.id and conflict.client_id=c.id and conflict.account_id=c.account_id
      left join pulse_item_attempts a on a.id=i.accepted_attempt_id and a.item_id=i.id and a.client_id=c.id and a.account_id=c.account_id
      cross join selected_week w
      left join prompt_bank p on p.id = m.prompt_id and p.client_id = m.client_id and p.client_id = c.id
      where m.scan_week = w.week
    ), selected_evidence as (
      select * from evidence where not ${v2 && !query.runId}::boolean or evidence_rank = 1
    ), filtered as (
      select * from selected_evidence
      where (${query.promptId}::uuid is null or prompt_id = ${query.promptId})
        and (${query.question ?? null}::text is null or question = ${query.question ?? null})
        and (${query.platform}::text is null or platform = ${query.platform})
        and (${query.mention ?? null}::text is null
          or (${query.mention ?? null} = 'mentioned' and not no_overview and has_answer and classified and brand_mentioned)
          or (${query.mention ?? null} = 'absent' and not no_overview and has_answer and classified and not brand_mentioned)
          or (${query.mention ?? null} = 'unknown' and not no_overview and not (has_answer and classified)))
    ), platform_options as (
      select distinct platform from selected_evidence order by platform limit 100
    ), question_options as (
      select distinct prompt_id, question from selected_evidence
      where char_length(question) between 1 and 500 and btrim(question) <> ''
      order by question, prompt_id limit 100
    ), counts as (
      select count(*) as recorded_rows,
        count(*) filter (where no_overview) as no_overview_rows,
        count(*) filter (where not no_overview and has_answer and classified) as successful_rows from filtered
    ), page_rows as (
      select * from filtered
      where (${query.result}::text is null
        or (${query.result} = 'success' and not no_overview and has_answer and classified)
        or (${query.result} = 'incomplete' and not no_overview and not (has_answer and classified))
        or (${query.result} = 'no_overview' and no_overview))
        and (${cursor === null}::boolean
          or ${query.week}::date <> (select week from selected_week)
          or (${cursor?.recordedAt ?? null}::timestamptz is not null and (
            created_at < ${cursor?.recordedAt ?? null}::timestamptz
            or (created_at = ${cursor?.recordedAt ?? null}::timestamptz and id < ${cursor?.id ?? null}::uuid)
            or created_at is null))
          or (${cursor?.recordedAt ?? null}::timestamptz is null and created_at is null and id < ${cursor?.id ?? null}::uuid))
      order by created_at desc nulls last, id desc limit ${query.limit + 1}
    ), current_questions as (
      select p.id, p.question, p.category, p.language, p.is_active
      from prompt_bank p join owned c on c.id = p.client_id
      where p.purpose = 'monitor'
      order by p.id limit ${MAX_PROMPTS + 1}
    )
    select exists(select 1 from owned) as owned,
      (select week from selected_week) as selected_week,
      (select jsonb_build_object('id', id, 'week', scan_week, 'purpose', purpose) from selected_run) as selected_run,
      jsonb_build_object(
        'platforms', coalesce((select jsonb_agg(platform order by platform) from platform_options), '[]'::jsonb),
        'questions', coalesce((select jsonb_agg(jsonb_build_object('promptId', prompt_id, 'question', question)
          order by question, prompt_id) from question_options), '[]'::jsonb)
      ) as filter_options,
      coalesce((select jsonb_agg(scan_week order by scan_week desc) from retained_weeks), '[]'::jsonb) as weeks,
      coalesce((select jsonb_agg(jsonb_build_object(
        'id', q.id, 'question', q.question, 'category', q.category,
        'language', q.language, 'isActive', q.is_active
      ) order by q.id) from current_questions q), '[]'::jsonb) as questions,
      coalesce((select jsonb_agg(jsonb_build_object(
        'id', r.id, 'prompt_id', r.prompt_id, 'question', r.question, 'platform', r.platform,
        'scan_week', r.scan_week, 'collection_outcome', r.collection_outcome, 'aio_context', r.aio_context,
        'created_at', to_char(r.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
        'brand_mentioned', r.brand_mentioned, 'has_answer', r.has_answer, 'current_prompt', r.current_prompt,
        'classification_status',r.classification_status,'actual_model',r.actual_model,'collected_at',r.collected_at,'market',r.market
      ) order by r.created_at desc nulls last, r.id desc) from page_rows r), '[]'::jsonb) as items,
      counts.recorded_rows, counts.successful_rows, counts.no_overview_rows from counts
  ` as SnapshotRow[]
  const row = rows[0]
  if (!row?.owned) return null

  // Keep the database text timestamp intact: Date would discard microseconds and skip rows.
  const page = row.items.slice(0, query.limit)
  const last = page.at(-1)
  const recordedRows = Number(row.recorded_rows)
  const successfulRows = Number(row.successful_rows)
  const common = {
    clientId,
    selectedWeek: row.selected_week === null ? null : isoDate(row.selected_week, ''),
    ...(row.selected_run ? { selectedRun: row.selected_run } : {}),
    ...(row.filter_options ? { filterOptions: row.filter_options } : {}),
    weeks: row.weeks.map(week => isoDate(week, '')),
    questionsTruncated: row.questions.length > MAX_PROMPTS,
    questions: row.questions.slice(0, MAX_PROMPTS).map(projectQuestion),
    nextCursor: row.items.length > query.limit && last
      ? encodeObservationCursor({ recordedAt: last.created_at, id: last.id })
      : null,
  }
  const rowsToProject = page.map(item => ({ ...item, scan_week: isoDate(item.scan_week, ''), raw_answer: null }))
  const counts = { recordedRows, successfulRows, incompleteRows: recordedRows - successfulRows }
  if (!v2) return { ...common, schemaVersion: 1, counts, items: rowsToProject.map(item => projectObservation(item, item.current_prompt)) }
  const noOverviewRows = Number(row.no_overview_rows)
  return { ...common, schemaVersion: 2, counts: { ...counts, incompleteRows: counts.incompleteRows - noOverviewRows, noOverviewRows },
    items: rowsToProject.map(item => projectObservation(item, item.current_prompt, 2)) }
}

export function loadObservationDetail(accountId: string, clientId: string, observationId: string, runId?: string): Promise<ObservationDetailDto | null>
export function loadObservationDetail(accountId: string, clientId: string, observationId: string, runId: string | undefined, version: 2): Promise<ObservationDetailRecord | null>
export async function loadObservationDetail(accountId: string, clientId: string, observationId: string, runId?: string, version: 1 | 2 = 1) {
  const [row]=await db()`select m.id,m.prompt_id,m.question,m.platform,m.scan_week,m.collection_outcome,
    coalesce(a.search_evidence->'aioContext', m.search_evidence->'aioContext', coalesce(i.snapshot,m.prompt_snapshot)->'aioContext') as aio_context,
    to_char(m.created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as created_at,
    case when i.id is null then m.raw_answer else a.raw_answer end as raw_answer,m.brand_mentioned,m.classification_status,conflict.matched_name,
    coalesce(i.snapshot,m.prompt_snapshot) as snapshot,coalesce(r.manifest->'brand',m.brand_snapshot) as brand_snapshot,coalesce(a.requested_model,m.requested_model) as requested_model,coalesce(a.actual_model,m.actual_model) as actual_model,a.collector,a.collector_version,coalesce(a.provider_request_id,m.provider_request_id) as provider_request_id,
    coalesce(a.provider_citations,m.provider_citations) as provider_citations,coalesce(a.provider_finish_reason,m.provider_finish_reason) as provider_finish_reason,coalesce(a.grounding,m.grounding) as grounding,coalesce(a.search_evidence,m.search_evidence) as search_evidence,
    to_char(coalesce(a.finished_at,m.collected_at) at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as collected_at,
    coalesce(i.snapshot,m.prompt_snapshot)->>'market' as market,m.classifier_method,m.classifier_version,m.sentiment,m.matched_text
    from clients c join pulse_metrics m on m.client_id=c.id
    left join pulse_mention_conflicts conflict on conflict.id=m.id and conflict.client_id=c.id and conflict.account_id=c.account_id
    left join pulse_run_items i on i.id=m.run_item_id and i.client_id=c.id and i.account_id=c.account_id
    left join pulse_runs r on r.id=i.run_id and r.client_id=c.id and r.account_id=c.account_id
    left join pulse_item_attempts a on a.id=i.accepted_attempt_id and a.item_id=i.id and a.client_id=c.id and a.account_id=c.account_id
    where c.id=${clientId}::uuid and c.account_id=${accountId} and m.id=${observationId}::uuid
      and (${runId ?? null}::uuid is null or r.id = ${runId ?? null}::uuid)`
  return row?projectObservationDetail({...row,scan_week:isoDate(row.scan_week as string|Date,'')} as ObservationDetailRow, version):null
}
