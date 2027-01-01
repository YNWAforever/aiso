import {randomUUID} from 'node:crypto'
import {ids} from '../enterprise/fixture'
import {session} from './fixture'

/** A distinct profile in the disposable account. No production impersonation path. */
export async function addPilotReviewer(name='Second manager'){
  const pg=session.pg!
  const peer=randomUUID()
  await pg.exec('reset role')
  try{
    await pg.query('insert into profiles(id,account_id,display_name) values($1,$2,$3)',[peer,ids.account,name])
    await pg.query("select enterprise_set_role($1,$2,$3,'manager',0,$4,'Pilot fixture')",
      [ids.account,ids.manager,peer,randomUUID()])
  } finally {await pg.exec('set role aeo_app')}
  return peer
}
