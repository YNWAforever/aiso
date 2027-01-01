import 'server-only'
import { db } from '@/lib/db'
import { weeklyEnabled } from './policy'
import { processJob } from './worker'
import type { ReviewAdapter } from './adapter'
import type { Key } from './store'

const pause = () => new Promise<void>(resolve => setTimeout(resolve, 1100))

/** Only the worker that committed a waiting receipt continues polling it. */
export async function drainJob(key: Key, adapter: ReviewAdapter | null, deadline = Date.now() + 45000) {
  for (let step = 0; step < 7 && weeklyEnabled() && Date.now() + 5500 < deadline; step++) {
    if (!await processJob(key, adapter)) return
    await pause()
  }
}

export async function runAfterResponse(key: Key, adapter: ReviewAdapter | null) {
  try { await drainJob(key, adapter) }
  catch {
    // Leave the durable lease intact. Recovery distinguishes unsubmitted work from uncertain spend.
    console.error({ event: 'weekly_review_interrupted' })
  }
}

/** The recovery sweep takes only deployment-configured accounts. No tenant input from the request. */
export async function recoverDue(accounts: string[], adapter: ReviewAdapter, deadline = Date.now() + 45000) {
  const result = { examined: 0, failed: 0, deferred: 0 }
  if (!weeklyEnabled() || !accounts.length) return result
  const sql = db()
  const rows = await sql`
    select j.account_id,j.client_id,j.artifact_id,j.content_hash,j.grant_revision,j.requested_by,g.domain
    from weekly_reviews j join weekly_review_grants g on g.account_id=j.account_id and g.client_id=j.client_id
    where j.account_id=any(${accounts}::uuid[]) and j.grant_revision=g.revision and g.enabled
      and enterprise_active_member_role(j.account_id,j.requested_by) in ('editor','manager')
      and weekly_review_allowed(j.account_id,j.client_id,j.requested_by,j.artifact_id,j.content_hash,j.grant_revision)
      and j.state in ('queued','submitting','waiting','reading')
      and (j.state='queued' or (j.state='waiting' and j.next_read<=clock_timestamp())
        or (j.state in ('reading','submitting') and j.lease_until<=clock_timestamp()))
    order by j.updated_at,j.id limit 21`
  for (const row of rows) {
    if (result.examined >= 20 || !weeklyEnabled() || Date.now() + 5500 >= deadline) {
      result.deferred += rows.length - result.examined
      break
    }
    result.examined++
    const key: Key = {
      accountId: row.account_id, clientId: row.client_id, actor: row.requested_by, domain: row.domain,
      artifactId: row.artifact_id, hash: row.content_hash, revision: row.grant_revision,
    }
    try { await drainJob(key, adapter, deadline) }
    catch { result.failed++ }
  }
  return result
}
