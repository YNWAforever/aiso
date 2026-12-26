import 'server-only'
import { db } from '@/lib/db'
import { conflict, enterpriseWrite } from '@/lib/enterprise/store'
import { OutcomeError, text, uuid } from '@/lib/outcome-integrations/input'
import type { Actor } from './store'

function version(value: unknown) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || value >= 2147483647) {
    throw new OutcomeError('INVALID_WEEKLY_INPUT')
  }
  return value
}

/** The selected brand authorizes the operation. Capacity belongs to the account member. */
export async function setCapacity(scope: Actor, body: Record<string, unknown>) {
  const { accountId, clientId, actor } = scope
  const member = uuid(body.memberId), revision = version(body.revision), expected = version(body.capacityVersion)
  const maximum = body.limit === null ? null : version(body.limit)
  if (maximum !== null && maximum > 10000) throw new OutcomeError('INVALID_WEEKLY_INPUT')
  const sql = db()
  const rows = await enterpriseWrite(scope, sql`
    insert into weekly_review_capacity_events(account_id,member_id,actor_id,version,maximum)
    select c.account_id,${member}::uuid,${actor}::uuid,${expected+1},${maximum}::int
    from clients c join weekly_review_grants g on g.account_id=c.account_id and g.client_id=c.id
    cross join lateral weekly_member_load(c.account_id,${actor}::uuid,${member}::uuid) l
    where c.account_id=${accountId}::uuid and c.id=${clientId}::uuid and c.status='active'
      and g.domain=c.domain and g.revision=${revision} and g.enabled and g.expires_at>clock_timestamp()
      and enterprise_active_member_role(c.account_id,g.owner_id)='manager'
      and enterprise_active_member_role(c.account_id,${actor}::uuid)='manager'
      and l.capacity_version=${expected} and l.maximum is distinct from ${maximum}::int
    on conflict do nothing returning version`)
  if (!rows.length) conflict()
}

export async function triage(scope: Actor, body: Record<string, unknown>) {
  const { accountId, clientId, actor } = scope
  const revision = version(body.revision), expected = version(body.caseVersion)
  const kind = body.op === 'takeException' ? 'take' : 'release'
  const sql = db()
  const rows = await enterpriseWrite(scope, sql`
    insert into weekly_review_exception_events(account_id,client_id,job_id,grant_revision,occurrence,version,actor_id,kind,opened_at)
    select ${accountId}::uuid,${clientId}::uuid,x.job_id,x.grant_revision,x.occurrence,x.version+1,${actor}::uuid,${kind},x.changed_at
    from weekly_open_exceptions(${accountId}::uuid,${clientId}::uuid,${actor}::uuid) x
    where enterprise_active_member_role(${accountId}::uuid,${actor}::uuid)='manager'
      and x.grant_revision=${revision} and x.version=${expected} and x.job_id=${uuid(body.jobId)}::uuid
      and x.occurrence=${text(body.occurrence,100)}
      and case when ${kind}::text='take' then x.claimed_by is null else x.claimed_by=${actor}::uuid end
    on conflict do nothing returning version`)
  if (!rows.length) conflict()
}
