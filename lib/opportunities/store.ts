import 'server-only'
import { createHash } from 'node:crypto'
import { db } from '@/lib/db'
import { projectObservation } from '@/lib/observations/schema'
import type { PulseSourceRow } from '@/lib/observations/types'
import { readScanEvidence } from '@/lib/scan-evidence'
import type { OpportunityResponse, OpportunityWindow, SourceEvidence } from '@/lib/opportunities/types'
import { encodeOpportunityCursor,type OpportunityQuery } from './query'

export type PersistedPulseInput = PulseSourceRow & { client_id: string; has_answer: boolean; matched_name?: string | null; monitoring_context?:import('./types').MonitoringContext }
export interface PersistedScanInput {
  id: string
  client_id: string
  account_id: string
  created_at: string | null
  envelope: unknown
}
/** SERVER ONLY: exact persisted values for Task4's guarded INSERT equality, never a DTO. */
export type EvidenceVersionToken =
  | { kind: 'pulse-metric'; accountId: string; row: PersistedPulseInput }
  | { kind: 'scan-check'; accountId: string; row: PersistedScanInput }
export interface SourceWindow {
  window: OpportunityWindow
  sourceStates: OpportunityResponse['sourceStates']
  sources: SourceEvidence[]
  evidenceVersions: EvidenceVersionToken[]
}

/** Reusable projection after an owned exact-row read; keeps timestamps and nullable answer intact. */
export function projectPulseOpportunityInput(accountId: string, row: PersistedPulseInput) {
  const input: PersistedPulseInput = {
    id: row.id, client_id: row.client_id, prompt_id: row.prompt_id, question: row.question,
    platform: row.platform, scan_week: row.scan_week, created_at: row.created_at,
    raw_answer: row.raw_answer, brand_mentioned: row.brand_mentioned, has_answer: row.has_answer,
    classification_status:row.classification_status??'legacy_unknown',
  }
  const source: SourceEvidence = {
    monitoringContext:row.monitoring_context,
    kind: 'pulse-metric', observation: projectObservation(row.matched_name ? {...input, brand_mentioned:null} : input, null),
    answerDigest: createHash('sha256').update(JSON.stringify(input.raw_answer), 'utf8').digest('hex'),
  }
  const version: EvidenceVersionToken = { kind: 'pulse-metric', accountId, row: input }
  return { source, version }
}

/** Validates the selected envelope; invalid newest rows must not fall back to older scans. */
export function projectScanOpportunityInput(accountId: string, row: PersistedScanInput) {
  const envelope = readScanEvidence(row.envelope)
  if (envelope === null) return null
  const source: SourceEvidence = { kind: 'scan-check', scanId: row.id, recordedAt: row.created_at, envelope }
  const version: EvidenceVersionToken = {
    kind: 'scan-check', accountId,
    row: { id: row.id, client_id: row.client_id, account_id: row.account_id, created_at: row.created_at, envelope: row.envelope },
  }
  return { source, version }
}

export async function loadOwnedOpportunitySources(accountId: string, clientId: string,query:OpportunityQuery={cursor:null}): Promise<SourceWindow | null> {
  const sql = db()
  const owned = await sql`select id from clients where id = ${clientId} and account_id = ${accountId}`
  if (!owned.length) return null
  const cursor=query.cursor,asOf=cursor?.asOf??new Date().toISOString()
  const result: SourceWindow = {
    window: { pulseWeek: cursor?.week??null, pulseLimit: 200, pulseTruncated: false, scanId: null,nextCursor:null,asOf },
    sourceStates: { pulse: 'unavailable', scan: 'unavailable' }, sources: [], evidenceVersions: [],
  }
  const [pulse, scan] = await Promise.allSettled([
    sql`
      select m.id, m.client_id, m.prompt_id, m.question, m.platform, conflict.matched_name,
        m.scan_week::text as scan_week,
        to_char(m.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as created_at,
        jsonb_build_object('runId',i.run_id,'language',coalesce(i.snapshot,m.prompt_snapshot)->>'language','market',coalesce(i.snapshot,m.prompt_snapshot)->>'market') as monitoring_context,m.raw_answer, m.brand_mentioned,m.classification_status, coalesce(m.raw_answer ~ '[^[:space:]]', false) as has_answer
      from pulse_metrics m join clients c on c.id = m.client_id and (m.run_item_id is null or exists(select 1 from pulse_run_items scope_item join pulse_runs scope_run on scope_run.id=scope_item.run_id and scope_run.account_id=scope_item.account_id and scope_run.client_id=scope_item.client_id where scope_item.id=m.run_item_id and scope_item.client_id=m.client_id and scope_run.purpose='canonical'))
      left join pulse_run_items i on i.id=m.run_item_id and i.account_id=c.account_id and i.client_id=c.id
      left join pulse_mention_conflicts conflict on conflict.id=m.id and conflict.client_id=c.id and conflict.account_id=c.account_id
      where c.id = ${clientId} and c.account_id = ${accountId}
        and m.scan_week = coalesce(${cursor?.week??null}::date,(select max(p.scan_week) from pulse_metrics p
          join clients owner on owner.id = p.client_id and (p.run_item_id is null or exists(select 1 from pulse_run_items scope_item join pulse_runs scope_run on scope_run.id=scope_item.run_id and scope_run.account_id=scope_item.account_id and scope_run.client_id=scope_item.client_id where scope_item.id=p.run_item_id and scope_item.client_id=p.client_id and scope_run.purpose='canonical'))
          where owner.id = ${clientId} and owner.account_id = ${accountId}))
        and (m.created_at is null or m.created_at<=${asOf}::timestamptz)
        and (${cursor===null} or
          (${cursor?.recordedAt??null}::timestamptz is not null and (m.created_at<${cursor?.recordedAt??null}::timestamptz or (m.created_at=${cursor?.recordedAt??null}::timestamptz and m.id<${cursor?.id??null}::uuid) or m.created_at is null)) or
          (${cursor?.recordedAt??null}::timestamptz is null and m.created_at is null and m.id<${cursor?.id??null}::uuid))
      order by m.created_at desc nulls last, m.id desc limit 201
    `,
    sql`
      select s.id, s.client_id, s.account_id,
        to_char(s.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as created_at,
        s.results -> 'evidence' as envelope
      from scans s join clients c on c.id = s.client_id and c.account_id = s.account_id
      where s.client_id = ${clientId} and s.account_id = ${accountId}
      order by s.created_at desc nulls last, s.id desc limit 1
    `,
  ])
  if (pulse.status === 'fulfilled') {
    try {
      const rows = pulse.value as PersistedPulseInput[]
      const projected = rows.slice(0, 200).map(row => projectPulseOpportunityInput(accountId, row))
      result.window.pulseWeek = rows[0]?.scan_week ?? cursor?.week ?? null
      result.window.pulseTruncated = rows.length > 200
      const last=rows.slice(0,200).at(-1)
      result.window.nextCursor=rows.length>200&&last?encodeOpportunityCursor({accountId,clientId,week:last.scan_week,asOf,recordedAt:last.created_at,id:last.id}):null
      result.sourceStates.pulse = rows.length ? 'ok' : 'empty'
      result.sources.push(...projected.map(item => item.source))
      result.evidenceVersions.push(...projected.map(item => item.version))
    } catch { /* A malformed source is unavailable, never empty. */ }
  }
  if (scan.status === 'fulfilled') {
    const row = scan.value[0] as PersistedScanInput | undefined
    if (!row) result.sourceStates.scan = 'empty'
    else {
      result.window.scanId = row.id
      const projected = projectScanOpportunityInput(accountId, row)
      if (projected) {
        result.sourceStates.scan = 'ok'
        result.sources.push(projected.source)
        result.evidenceVersions.push(projected.version)
      }
    }
  }
  return result
}

/**
 * Which of the caller's opportunity keys already have a draft, and which item.
 *
 * Reads work_item_sources rather than evidence_work_items.opportunity_key
 * directly (051): an item created for one opportunity can later have a SECOND
 * live source attached under a different key, and that key was never written
 * to the item's own column -- only to its source row. Reading the old column
 * alone would report a genuinely-saved opportunity as unsaved, and the caller
 * (lib/opportunities/service.ts) would then offer to draft it again.
 *
 * `withdrawn_at is null` matters for the same reason it does in
 * findOwnedDraft: a withdrawn source's key is free to be reattached under
 * 051's partial unique index, so it must not still read as "saved" here.
 *
 * Select list stays `s.`/`d.` qualified with no overlapping names projected
 * (`s.opportunity_key`, `d.id`), so there is nothing for the Neon driver's
 * Object.fromEntries to collapse.
 */
export async function loadSavedDraftMapping(accountId: string, clientId: string, keys: string[]): Promise<Map<string, string>> {
  if (!keys.length) return new Map()
  const sql = db()
  const rows = await sql`
    select s.opportunity_key, d.id from work_item_sources s
    join evidence_work_items d on d.id = s.work_item_id and d.account_id = s.account_id and d.client_id = s.client_id
    where s.account_id = ${accountId} and s.client_id = ${clientId} and s.withdrawn_at is null
      and s.opportunity_key = any(${keys}::text[])
    order by s.opportunity_key limit 240
  ` as { id: string; opportunity_key: string }[]
  const requested = new Set(keys)
  return new Map(rows.filter(row => requested.has(row.opportunity_key)).map(row => [row.opportunity_key, row.id]))
}
