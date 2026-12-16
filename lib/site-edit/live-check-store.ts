import 'server-only'
import { randomUUID } from 'node:crypto'
import { db } from '@/lib/db'
import { retryWrite, versionLocks } from '@/lib/change-sets/store'
import { normalizeVerificationDomain } from '@/lib/domain-verification/domain'
import { isFeatureEnabled } from '@/lib/flags'
import type { EditSpecDomainPin } from './domain'
import { HANDOFF_STALE_MS } from './handoff'
import type { HandoffScope } from './handoff-store'
import type { LiveFetch } from './live-check'
import { LIVE_CHECK_SPACING_MS } from './live-check-policy'
import { editSpecTargetsDomain } from './target-domain'

/**
 * Site-edit S4 store (migration 091). One statement, under the same item/actor
 * locks C9e attestation takes (versionLocks), re-establishes at write time:
 * the actor is an active member; the version is the LATEST, approved for
 * exactly `contentHash`; its job exists, was handed off (`sent` or `unknown`)
 * or reported completed, and was not declined. It then records the check, and
 * only when the check VERIFIES the spec (an add's payload found, or — S5 — a
 * revert's payload absent from a page that loaded, or — S9 — the approved
 * title/description, or — S10 — the approved llms.txt, found) and no attestation is active, a C9e
 * attestation with provenance 'verified_live' bound to the job, delivered at
 * the check time. Nothing here trusts an id the caller supplied.
 * Delivery verification also admits stale claims and revalidates the frozen
 * target, domain pin and shared cooldown before either insert.
 */

export type LiveCheckWrite =
  | { kind: 'denied' }
  | { kind: 'not_found' }
  | { kind: 'ineligible' }
  | { kind: 'domain_unverified' }
  | { kind: 'too_soon' }
  | { kind: 'recorded'; outcome: LiveFetch['outcome']; attested: boolean; alreadyAttested: boolean }

export const LIVE_CHECK_NOTES = {
  jsonld: 'Approved JSON-LD found on the live page at check time.',
  jsonld_remove: 'Approved JSON-LD removal confirmed: the block was absent from the live page at check time.',
  meta: 'Approved page title/description found on the live page at check time.',
  llms_txt: 'Approved llms.txt content found on the live site at check time.',
} as const
/** S6: who started the check. A receipt-triggered check says so in the attestation's note. */
export type LiveCheckTrigger = 'member' | 'receipt'
const AUTO_SUFFIX = ' Checked automatically when the developer reported completion.'

/**
 * S6: the scope an automatic check runs under — the job's own account,
 * client, item and version, and as actor the member who made its newest
 * claim (the person who pressed "Send"). Account-filtered: the account comes
 * from the receipt's job, never from a request.
 */
export async function loadAutoCheckScope(jobId: string, accountId: string): Promise<HandoffScope | null> {
  const [row] = await db()`
    SELECT j.account_id, j.client_id, j.work_item_id, j.version_id,
      (SELECT e.actor_id FROM site_edit_job_events e WHERE e.job_id = j.id AND e.account_id = j.account_id AND e.kind = 'claim'
        ORDER BY e.seq DESC LIMIT 1) AS actor_id
    FROM site_edit_jobs j WHERE j.id = ${jobId}::uuid AND j.account_id = ${accountId}::uuid`
  if (!row || !row.actor_id) return null
  return { accountId: String(row.account_id), clientId: String(row.client_id), itemId: String(row.work_item_id),
    versionId: String(row.version_id), actorId: String(row.actor_id) }
}

export async function recordLiveCheck(scope: HandoffScope, contentHash: string,
  check: LiveFetch & { targetUrl: string; kind: keyof typeof LIVE_CHECK_NOTES; trigger?: LiveCheckTrigger; pin?: EditSpecDomainPin | null }): Promise<LiveCheckWrite> {
  const { accountId, clientId, itemId, versionId, actorId } = scope
  const requestId = randomUUID()
  const destination = check.targetUrl.slice(0, 500)
  const deliveryVerification = isFeatureEnabled('delivery_verification')
  const pin = deliveryVerification ? check.pin : null
  const pinMatchesTarget = Boolean(pin && normalizeVerificationDomain(pin.clientDomain) === pin.verifiedDomain
    && editSpecTargetsDomain(check, pin.verifiedDomain))
  // Only a fetch that loaded the page can verify anything; a fetch failure never proves an absence.
  const verifies = check.kind === 'jsonld_remove' ? check.outcome === 'missing' : check.outcome === 'found'
  const note = LIVE_CHECK_NOTES[check.kind] + (check.trigger === 'receipt' ? AUTO_SUFFIX : '')
  const row = await retryWrite(async () => {
    const sql = db()
    const checkedAt = check.checkedAt.toISOString()
    const results = await sql.transaction([
      ...versionLocks(sql, accountId, clientId, itemId, actorId),
      sql`
        WITH member AS MATERIALIZED (
          SELECT p.id, p.display_name FROM profiles p WHERE p.id = ${actorId}::uuid AND p.account_id = ${accountId}::uuid
            AND p.deactivated_at IS NULL AND p.id::text = current_setting('aiso.version_actor_locked', true)
        ), owned AS MATERIALIZED (
          SELECT d.id FROM evidence_work_items d JOIN clients c ON c.id = d.client_id AND c.account_id = d.account_id
          WHERE d.account_id = ${accountId}::uuid AND d.client_id = ${clientId}::uuid AND d.id = ${itemId}::uuid
            AND d.id::text = current_setting('aiso.version_item_locked', true) AND EXISTS (SELECT 1 FROM member)
        ), version AS MATERIALIZED (
          SELECT v.*, r.id AS decision_id, r.decided_at FROM work_item_versions v
          JOIN work_item_decisions r ON r.account_id = v.account_id AND r.client_id = v.client_id AND r.work_item_id = v.work_item_id
            AND r.version_id = v.id AND r.content_hash = v.content_hash AND r.decision = 'approved'
          WHERE v.account_id = ${accountId}::uuid AND v.client_id = ${clientId}::uuid AND v.work_item_id = ${itemId}::uuid
            AND v.id = ${versionId}::uuid AND v.content_hash = ${contentHash} AND EXISTS (SELECT 1 FROM owned)
            AND v.version_number = (SELECT max(version_number) FROM work_item_versions WHERE account_id = ${accountId}::uuid
              AND client_id = ${clientId}::uuid AND work_item_id = ${itemId}::uuid)
            AND (NOT ${deliveryVerification}::boolean OR (
              v.content->'editSpec'->>'kind' = ${check.kind}
              AND v.content->'editSpec'->>'targetUrl' = ${check.targetUrl}
            ))
        ), open_job AS MATERIALIZED (
          SELECT j.id FROM site_edit_jobs j JOIN version v ON j.account_id = v.account_id AND j.client_id = v.client_id
            AND j.work_item_id = v.work_item_id AND j.version_id = v.id AND j.content_hash = v.content_hash
          WHERE NOT EXISTS (SELECT 1 FROM site_edit_receipts r WHERE r.job_id = j.id AND r.account_id = j.account_id AND r.status = 'rejected')
            AND (EXISTS (SELECT 1 FROM site_edit_receipts r WHERE r.job_id = j.id AND r.account_id = j.account_id AND r.status = 'completed')
              OR (SELECT e.kind IN ('sent', 'unknown') OR (${deliveryVerification}::boolean AND e.kind = 'claim'
                  AND e.created_at < statement_timestamp() - ${HANDOFF_STALE_MS} * interval '1 millisecond')
                FROM site_edit_job_events e WHERE e.job_id = j.id AND e.account_id = j.account_id
                ORDER BY e.seq DESC LIMIT 1))
        ), pinned_domain AS MATERIALIZED (
          SELECT c.id FROM clients c JOIN client_domain_verifications dv
            ON dv.account_id = c.account_id AND dv.client_id = c.id
          JOIN version v ON v.account_id = c.account_id AND v.client_id = c.id
          WHERE ${pinMatchesTarget}::boolean AND EXISTS (SELECT 1 FROM open_job)
            AND c.domain = ${pin?.clientDomain ?? null} AND dv.domain = ${pin?.verifiedDomain ?? null}
            AND dv.verified_at IS NOT NULL
          FOR SHARE OF c, dv
        ), cooldown AS MATERIALIZED (
          SELECT 1 FROM site_edit_live_checks c JOIN version v
            ON c.account_id = v.account_id AND c.client_id = v.client_id AND c.work_item_id = v.work_item_id
            AND c.version_id = v.id AND c.content_hash = v.content_hash
          WHERE EXISTS (SELECT 1 FROM pinned_domain)
            AND c.checked_at > ${checkedAt}::timestamptz - ${LIVE_CHECK_SPACING_MS} * interval '1 millisecond'
          LIMIT 1
        ), job AS MATERIALIZED (
          SELECT id FROM open_job
          WHERE (NOT ${deliveryVerification}::boolean OR EXISTS (SELECT 1 FROM pinned_domain))
            AND NOT EXISTS (SELECT 1 FROM cooldown)
        ), active AS MATERIALIZED (
          SELECT e.id FROM work_item_delivery_events e JOIN version v ON e.account_id = v.account_id AND e.client_id = v.client_id
            AND e.work_item_id = v.work_item_id AND e.version_id = v.id AND e.content_hash = v.content_hash
          WHERE e.kind = 'attest' AND NOT EXISTS (SELECT 1 FROM work_item_delivery_events w WHERE w.account_id = e.account_id
            AND w.client_id = e.client_id AND w.work_item_id = e.work_item_id AND w.version_id = e.version_id
            AND w.target_attestation_id = e.id AND w.kind = 'withdraw')
        ), clock AS MATERIALIZED (SELECT clock_timestamp() AS now), attested AS (
          INSERT INTO work_item_delivery_events (account_id, client_id, work_item_id, version_id, content_hash, approval_decision_id,
            approval_decision, kind, actor_id, actor, request_id, recorded_at, destination, delivered_at, note, provenance, site_edit_job_id)
          SELECT v.account_id, v.client_id, v.work_item_id, v.id, v.content_hash, v.decision_id, 'approved', 'attest', p.id,
            jsonb_build_object('profileId', p.id, 'displayName', p.display_name, 'role', 'account_member'), ${requestId}::uuid, clock.now,
            ${destination}, ${checkedAt}::timestamptz, ${note}, 'verified_live', j.id
          FROM version v CROSS JOIN member p CROSS JOIN job j CROSS JOIN clock
          WHERE ${verifies}::boolean AND NOT EXISTS (SELECT 1 FROM active)
            AND ${checkedAt}::timestamptz >= v.decided_at AND ${checkedAt}::timestamptz <= clock.now
          RETURNING id
        ), checked AS (
          INSERT INTO site_edit_live_checks (job_id, account_id, client_id, work_item_id, version_id, content_hash,
            outcome, http_status, page_sha256, structured_data_status, structured_data_message, checked_at, actor_id, attestation_id)
          SELECT j.id, ${accountId}::uuid, ${clientId}::uuid, ${itemId}::uuid, ${versionId}::uuid, ${contentHash},
            ${check.outcome}, ${check.httpStatus}, ${check.pageSha256},
            ${check.structuredData?.status ?? null}, ${check.structuredData?.message ?? null},
            ${checkedAt}::timestamptz, p.id, (SELECT id FROM attested)
          FROM job j CROSS JOIN member p
          RETURNING id
        )
        SELECT EXISTS (SELECT 1 FROM member) AS member, EXISTS (SELECT 1 FROM owned) AS owned,
          EXISTS (SELECT 1 FROM checked) AS checked, EXISTS (SELECT 1 FROM attested) AS attested,
          ${deliveryVerification}::boolean AND EXISTS (SELECT 1 FROM open_job)
            AND NOT EXISTS (SELECT 1 FROM pinned_domain) AS domain_unverified,
          EXISTS (SELECT 1 FROM cooldown) AS too_soon,
          EXISTS (SELECT 1 FROM active) AS already_attested`,
    ], { isolationLevel: 'ReadCommitted' })
    return results.at(-1)?.[0] as Record<string, unknown> | undefined
  })
  if (!row || 'kind' in row) throw new Error('LIVE_CHECK_UNAVAILABLE')
  if (row.member !== true) return { kind: 'denied' }
  if (row.owned !== true) return { kind: 'not_found' }
  if (row.domain_unverified === true) return { kind: 'domain_unverified' }
  if (row.too_soon === true) return { kind: 'too_soon' }
  if (row.checked !== true) return { kind: 'ineligible' }
  return { kind: 'recorded', outcome: check.outcome, attested: row.attested === true, alreadyAttested: row.already_attested === true }
}
