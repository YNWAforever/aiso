import 'server-only'
import { randomUUID } from 'node:crypto'
import { retryWrite, validIds, versionDTO, versionLocks } from '@/lib/change-sets/store'
import type { VersionDetail } from '@/lib/change-sets/types'
import { db } from '@/lib/db'
import { normalizeVerificationDomain } from '@/lib/domain-verification/domain'
import type { EditSpecDomainPin } from '@/lib/site-edit/domain'
import type { EditSpecKind } from '@/lib/site-edit/edit-spec'
import { HANDOFF_STALE_MS, handoffState, type HandoffEvent, type HandoffState } from '@/lib/site-edit/handoff'
import { LIVE_CHECK_SPACING_MS } from '@/lib/site-edit/live-check-policy'
import { LIVE_CHECK_NOTES } from '@/lib/site-edit/live-check-store'
import { editSpecTargetsDomain } from '@/lib/site-edit/target-domain'
import type { DeliveryScope } from './types'
import { liveCheckVerifies, type VerificationOutcome } from './verification'

type StructuredData = 'pass' | 'warn' | 'fail'

export type VerificationFacts = {
  version: VersionDetail
  latestVersionId: string
  activeAttestation: { provenance: 'self_reported' | 'verified_live'; deliveredAt: string; recordedAt: string } | null
  exportedAt: string | null
  handoff: { state: HandoffState; receipt: { status: 'completed' | 'rejected'; completedAt: string } | null }
  latestCheck: { outcome: VerificationOutcome; checkedAt: string; structuredData: StructuredData | null } | null
}

export type VerificationRead = { kind: 'ok'; value: VerificationFacts } | { kind: 'denied' | 'not_found' }

export type VerificationWrite =
  | { kind: 'denied' | 'not_found' | 'ineligible' | 'too_soon' | 'domain_unverified' }
  | { kind: 'recorded'; outcome: VerificationOutcome; verified: boolean; createdDelivery: boolean }

type VerificationCheck = {
  outcome: VerificationOutcome
  httpStatus: number | null
  pageSha256: string | null
  checkedAt: Date
  structuredData: { status: StructuredData; message: string } | null
  targetUrl: string
  kind: EditSpecKind
  pin: EditSpecDomainPin
}

type VerificationWriteRow = { kind: VerificationWrite['kind'] | null; created_delivery: boolean }

const ISO = 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'

function scopedFacts(sql: ReturnType<typeof db>, scope: DeliveryScope, locked: boolean) {
  const { accountId, clientId, itemId, versionId, actorId } = scope
  return sql`
    WITH member AS MATERIALIZED (
      SELECT p.id, p.display_name FROM profiles p
      WHERE p.id = ${actorId}::uuid AND p.account_id = ${accountId}::uuid AND p.deactivated_at IS NULL
        AND (NOT ${locked}::boolean OR p.id::text = current_setting('aiso.version_actor_locked', true))
    ), owned AS MATERIALIZED (
      SELECT d.id FROM evidence_work_items d
      JOIN clients c ON c.id = d.client_id AND c.account_id = d.account_id
      WHERE d.account_id = ${accountId}::uuid AND d.client_id = ${clientId}::uuid AND d.id = ${itemId}::uuid
        AND d.source_kind IN ('pulse-metric', 'scan-check') AND EXISTS (SELECT 1 FROM member)
        AND (NOT ${locked}::boolean OR d.id::text = current_setting('aiso.version_item_locked', true))
    ), version AS MATERIALIZED (
      SELECT v.* FROM work_item_versions v
      WHERE v.account_id = ${accountId}::uuid AND v.client_id = ${clientId}::uuid
        AND v.work_item_id = ${itemId}::uuid AND v.id = ${versionId}::uuid AND EXISTS (SELECT 1 FROM owned)
    ), latest AS (
      SELECT id FROM work_item_versions
      WHERE account_id = ${accountId}::uuid AND client_id = ${clientId}::uuid
        AND work_item_id = ${itemId}::uuid AND EXISTS (SELECT 1 FROM owned)
      ORDER BY version_number DESC LIMIT 1
    ), decision AS (
      SELECT d.* FROM work_item_decisions d JOIN version v
        ON d.account_id = v.account_id AND d.client_id = v.client_id AND d.work_item_id = v.work_item_id
        AND d.version_id = v.id AND d.content_hash = v.content_hash
    ), active AS (
      SELECT e.provenance, e.delivered_at, e.recorded_at FROM work_item_delivery_events e JOIN version v
        ON e.account_id = v.account_id AND e.client_id = v.client_id AND e.work_item_id = v.work_item_id
        AND e.version_id = v.id AND e.content_hash = v.content_hash
      WHERE e.kind = 'attest' AND NOT EXISTS (
        SELECT 1 FROM work_item_delivery_events w
        WHERE w.account_id = e.account_id AND w.client_id = e.client_id AND w.work_item_id = e.work_item_id
          AND w.version_id = e.version_id AND w.content_hash = e.content_hash
          AND w.target_attestation_id = e.id AND w.kind = 'withdraw'
      )
    ), exported AS (
      SELECT max(e.exported_at) AS at FROM work_item_export_events e JOIN version v
        ON e.account_id = v.account_id AND e.client_id = v.client_id AND e.work_item_id = v.work_item_id
        AND e.version_id = v.id AND e.content_hash = v.content_hash
    ), job AS (
      SELECT j.id, j.account_id FROM site_edit_jobs j JOIN version v
        ON j.account_id = v.account_id AND j.client_id = v.client_id AND j.work_item_id = v.work_item_id
        AND j.version_id = v.id AND j.content_hash = v.content_hash
    ), job_event AS (
      SELECT e.kind, e.seq, e.created_at FROM site_edit_job_events e
      JOIN job j ON e.job_id = j.id AND e.account_id = j.account_id
      ORDER BY e.seq DESC LIMIT 1
    ), receipt AS (
      SELECT r.status, r.completed_at FROM site_edit_receipts r
      JOIN job j ON r.job_id = j.id AND r.account_id = j.account_id
    ), latest_check AS (
      SELECT c.outcome, c.checked_at, c.structured_data_status FROM site_edit_live_checks c JOIN version v
        ON c.account_id = v.account_id AND c.client_id = v.client_id AND c.work_item_id = v.work_item_id
        AND c.version_id = v.id AND c.content_hash = v.content_hash
      ORDER BY c.checked_at DESC, c.recorded_at DESC, c.id DESC LIMIT 1
    )`
}

export async function readDeliveryVerification(scope: DeliveryScope, now = new Date()): Promise<VerificationRead> {
  if (!validIds(scope.accountId, scope.clientId, scope.itemId, scope.versionId, scope.actorId)) return { kind: 'not_found' }
  const sql = db()
  const [row] = await sql`${scopedFacts(sql, scope, false)}
    SELECT EXISTS (SELECT 1 FROM member) AS member, (SELECT id FROM latest) AS latest_id,
      (SELECT to_jsonb(v) || jsonb_build_object(
        'submitted_at', to_char(v.submitted_at AT TIME ZONE 'UTC', ${ISO}),
        'can_decide', false,
        'decision_record', (SELECT to_jsonb(d) || jsonb_build_object(
          'decided_at', to_char(d.decided_at AT TIME ZONE 'UTC', ${ISO})) FROM decision d)
      ) FROM version v) AS version,
      (SELECT jsonb_build_object('provenance', provenance,
        'deliveredAt', to_char(delivered_at AT TIME ZONE 'UTC', ${ISO}),
        'recordedAt', to_char(recorded_at AT TIME ZONE 'UTC', ${ISO})) FROM active) AS active,
      (SELECT to_char(at AT TIME ZONE 'UTC', ${ISO}) FROM exported) AS exported_at,
      (SELECT jsonb_build_object('seq', seq, 'kind', kind,
        'at', to_char(created_at AT TIME ZONE 'UTC', ${ISO})) FROM job_event) AS job_event,
      (SELECT jsonb_build_object('status', status,
        'completedAt', to_char(completed_at AT TIME ZONE 'UTC', ${ISO})) FROM receipt) AS receipt,
      (SELECT jsonb_build_object('outcome', outcome,
        'checkedAt', to_char(checked_at AT TIME ZONE 'UTC', ${ISO}),
        'structuredData', structured_data_status) FROM latest_check) AS latest_check`

  if (!row) throw new Error('DELIVERY_VERIFICATION_UNAVAILABLE')
  if (row.member === false) return { kind: 'denied' }
  if (row.version === null) return { kind: 'not_found' }
  const event = row.job_event as Pick<HandoffEvent, 'seq' | 'kind' | 'at'> | null
  return {
    kind: 'ok',
    value: {
      version: versionDTO(row.version as Record<string, unknown>),
      latestVersionId: row.latest_id as string,
      activeAttestation: row.active as VerificationFacts['activeAttestation'],
      exportedAt: row.exported_at as VerificationFacts['exportedAt'],
      handoff: {
        state: handoffState(event ? [{ ...event, executorStatus: null, executorRef: null }] : [], now),
        receipt: row.receipt as VerificationFacts['handoff']['receipt'],
      },
      latestCheck: row.latest_check as VerificationFacts['latestCheck'],
    },
  }
}

export async function recordDeliveryVerification(
  scope: DeliveryScope,
  contentHash: string,
  check: VerificationCheck,
): Promise<VerificationWrite> {
  const { accountId, clientId, itemId, versionId, actorId } = scope
  if (!validIds(accountId, clientId, itemId, versionId, actorId)) return { kind: 'not_found' }
  const checkedAt = check.checkedAt.toISOString()
  const destination = check.targetUrl.slice(0, 500)
  const verified = liveCheckVerifies(check.kind, check.outcome)
  const pinMatchesTarget = normalizeVerificationDomain(check.pin.clientDomain) === check.pin.verifiedDomain
    && editSpecTargetsDomain(check, check.pin.verifiedDomain)
  const requestId = randomUUID()
  const row = await retryWrite(async () => {
    const sql = db()
    // A separate Read Committed statement after the shared locks sees ledger
    // rows committed by the preceding writer, even if this request already fetched.
    const results = await sql.transaction([
      ...versionLocks(sql, accountId, clientId, itemId, actorId),
      sql`${scopedFacts(sql, scope, true)}, clock AS MATERIALIZED (SELECT clock_timestamp() AS now), eligible AS (
        SELECT v.*, d.id AS decision_id FROM version v CROSS JOIN decision d CROSS JOIN clock
        WHERE v.content_hash = ${contentHash} AND v.id = (SELECT id FROM latest) AND d.decision = 'approved'
          AND ${checkedAt}::timestamptz >= d.decided_at AND ${checkedAt}::timestamptz <= clock.now
          AND v.content->'editSpec'->>'kind' = ${check.kind}
          AND v.content->'editSpec'->>'targetUrl' = ${check.targetUrl}
          AND (
            EXISTS (SELECT 1 FROM active)
            OR EXISTS (SELECT 1 FROM exported WHERE at IS NOT NULL)
            OR EXISTS (SELECT 1 FROM receipt WHERE status = 'completed')
            OR (NOT EXISTS (SELECT 1 FROM receipt) AND EXISTS (
              SELECT 1 FROM job_event WHERE kind IN ('sent', 'unknown')
                OR (kind = 'claim' AND created_at < statement_timestamp() - ${HANDOFF_STALE_MS} * interval '1 millisecond')
            ))
          )
      ), pinned_domain AS MATERIALIZED (
        SELECT c.id FROM clients c JOIN client_domain_verifications dv
          ON dv.account_id = c.account_id AND dv.client_id = c.id
        JOIN eligible v ON v.account_id = c.account_id AND v.client_id = c.id
        WHERE ${pinMatchesTarget}::boolean AND c.domain = ${check.pin.clientDomain}
          AND dv.domain = ${check.pin.verifiedDomain} AND dv.verified_at IS NOT NULL
        FOR SHARE OF c, dv
      ), cooldown AS (
        SELECT 1 FROM latest_check
        WHERE ${checkedAt}::timestamptz < checked_at + ${LIVE_CHECK_SPACING_MS} * interval '1 millisecond'
      ), inserted_check AS (
        INSERT INTO site_edit_live_checks (
          account_id, client_id, work_item_id, version_id, content_hash, job_id, attestation_id,
          outcome, http_status, page_sha256, structured_data_status, structured_data_message, checked_at, recorded_at, actor_id
        )
        SELECT v.account_id, v.client_id, v.work_item_id, v.id, v.content_hash, NULL, NULL,
          ${check.outcome}, ${check.httpStatus}, ${check.pageSha256}, ${check.structuredData?.status ?? null},
          ${check.structuredData?.message ?? null}, ${checkedAt}::timestamptz, clock.now, p.id
        FROM eligible v CROSS JOIN member p CROSS JOIN clock
        WHERE EXISTS (SELECT 1 FROM pinned_domain) AND NOT EXISTS (SELECT 1 FROM cooldown)
        RETURNING id, checked_at
      ), inserted_delivery AS (
        INSERT INTO work_item_delivery_events (
          account_id, client_id, work_item_id, version_id, content_hash, approval_decision_id, approval_decision,
          kind, actor_id, actor, request_id, recorded_at, destination, delivered_at, note, provenance,
          site_edit_job_id, site_edit_live_check_id
        )
        SELECT v.account_id, v.client_id, v.work_item_id, v.id, v.content_hash, v.decision_id, 'approved',
          'attest', p.id, jsonb_build_object('profileId', p.id, 'displayName', p.display_name, 'role', 'account_member'),
          ${requestId}::uuid, clock.now, ${destination}, c.checked_at, ${LIVE_CHECK_NOTES[check.kind]}, 'verified_live', NULL, c.id
        FROM inserted_check c CROSS JOIN eligible v CROSS JOIN member p CROSS JOIN clock
        WHERE ${verified}::boolean AND NOT EXISTS (SELECT 1 FROM active)
        RETURNING id
      )
      SELECT CASE
        WHEN NOT EXISTS (SELECT 1 FROM member) THEN 'denied'
        WHEN NOT EXISTS (SELECT 1 FROM version) THEN 'not_found'
        WHEN NOT EXISTS (SELECT 1 FROM eligible) THEN 'ineligible'
        WHEN NOT EXISTS (SELECT 1 FROM pinned_domain) THEN 'domain_unverified'
        WHEN EXISTS (SELECT 1 FROM cooldown) THEN 'too_soon'
        WHEN EXISTS (SELECT 1 FROM inserted_check) THEN 'recorded'
      END AS kind, EXISTS (SELECT 1 FROM inserted_delivery) AS created_delivery`,
    ], { isolationLevel: 'ReadCommitted' })
    return results.at(-1)?.[0] as VerificationWriteRow | undefined
  })

  switch (row?.kind) {
    case 'denied':
    case 'not_found':
    case 'ineligible':
    case 'domain_unverified':
    case 'too_soon':
      return { kind: row.kind }
    case 'recorded':
      return { kind: 'recorded', outcome: check.outcome, verified, createdDelivery: row.created_delivery === true }
    default:
      throw new Error('DELIVERY_VERIFICATION_UNAVAILABLE')
  }
}
