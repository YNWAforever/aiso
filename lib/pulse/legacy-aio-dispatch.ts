import 'server-only'
import { randomUUID } from 'node:crypto'
import { db } from '@/lib/db'
import { AIO_PLATFORM } from './aio-keys'
import type { PulseScope } from './runs/schema'
import { aioErrorCodes, aioRetryable } from './runs/collection-reason'
import type { AioFailure } from './aio'

export type LegacyAioSlot = PulseScope & {promptId:string;scanWeek:string}
/** The canonical creator takes the same client lock before testing for a legacy receipt. */
export async function claimLegacyAio(slot:LegacyAioSlot):Promise<string|null> {
  const {accountId,clientId,promptId,scanWeek}=slot, sql=db(), token=randomUUID()
  const [,rows]=await sql.transaction([
    sql`select id from clients where account_id=${accountId} and id=${clientId}::uuid for update`,
    sql`insert into pulse_legacy_aio_dispatch as d(account_id,client_id,prompt_id,scan_week,token,attempts,state)
      select c.account_id,c.id,p.id,${scanWeek}::date,${token}::uuid,1,'started' from clients c join prompt_bank p on p.client_id=c.id
      where c.account_id=${accountId} and c.id=${clientId}::uuid and c.status='active' and p.id=${promptId}::uuid and p.is_active and p.purpose='monitor'
      and not exists(select 1 from pulse_runs r join pulse_run_items i on i.run_id=r.id and i.account_id=r.account_id and i.client_id=r.client_id
        where r.account_id=c.account_id and r.client_id=c.id and r.purpose='canonical' and r.scan_week=${scanWeek}::date
          and i.platform=${AIO_PLATFORM} and i.prompt_snapshot_id=p.id)
      and not exists(select 1 from pulse_metrics m where m.client_id=c.id and m.prompt_id=p.id and m.scan_week=${scanWeek}::date and m.platform=${AIO_PLATFORM}
        and m.run_item_id is null and (m.raw_answer ~ '[^[:space:]]' or m.collection_outcome='declined'))
      on conflict(account_id,client_id,prompt_id,scan_week) do update set token=excluded.token,attempts=d.attempts+1,state='started',
        next_attempt_at=null,error_code=null,updated_at=now() where d.state='retry_wait' and d.next_attempt_at<=now() and d.attempts<3
      returning d.token`,
  ])
  return rows[0] ? String(rows[0].token) : null
}

/** This query can be included in the same transaction as the saved observation. */
export function finishLegacyAio(slot:LegacyAioSlot,token:string,reason?:AioFailure,retryAt?:Date) {
  const retry=!!reason && aioRetryable(reason)
  return db()`update pulse_legacy_aio_dispatch set state=case when ${!reason} then 'observed' when ${retry} and attempts<3 then 'retry_wait' else 'blocked' end,
    error_code=${reason?aioErrorCodes[reason]:null},next_attempt_at=case when ${retry} and attempts<3 then greatest(${retryAt?.toISOString()??null}::timestamptz, now()+case attempts when 1 then interval '60 seconds' else interval '300 seconds' end) end,
    updated_at=now() where account_id=${slot.accountId} and client_id=${slot.clientId}::uuid and prompt_id=${slot.promptId}::uuid
    and scan_week=${slot.scanWeek}::date and token=${token}::uuid and state='started' returning token`
}
