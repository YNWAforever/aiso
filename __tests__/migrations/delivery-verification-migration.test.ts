import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const [ACCOUNT, MEMBER, CLIENT, ITEM, VERSION, JOB, DECISION, EVENT, CHECK, OTHER] = Array.from(
  { length: 10 }, (_, index) => `10000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
)
const HASH = 'a'.repeat(64)
const originalTime = new Date('2026-01-01T00:00:00Z')
const identity = { client_id: CLIENT, work_item_id: ITEM, version_id: VERSION, content_hash: HASH }
const migration = (name: string) => readFileSync(`supabase/migrations/${name}.sql`, 'utf8')
let pg: PGlite

function insertEvent(jobId: string | null, checkId: string | null, provenance = 'verified_live') {
  return pg.query(`
    insert into work_item_delivery_events (account_id, client_id, work_item_id, version_id, content_hash,
      approval_decision_id, approval_decision, kind, actor_id, actor, request_id, destination,
      delivered_at, note, provenance, site_edit_job_id, site_edit_live_check_id)
    select account_id, client_id, work_item_id, version_id, content_hash, approval_decision_id,
      approval_decision, kind, actor_id, actor, gen_random_uuid(), destination, delivered_at,
      note, $1, $2, $3
    from work_item_delivery_events where id = $4
  `, [provenance, jobId, checkId, EVENT])
}

function insertDirectCheck(hash = HASH) {
  return pg.query<{ id: string } & typeof identity>(`
    insert into site_edit_live_checks (job_id, account_id, client_id, work_item_id, version_id,
      content_hash, outcome, http_status, page_sha256, checked_at, actor_id)
    values (null, $1, $2, $3, $4, $5, 'found', 200, $5, $6, $7)
    returning id, client_id, work_item_id, version_id, content_hash
  `, [ACCOUNT, CLIENT, ITEM, VERSION, hash, originalTime, MEMBER])
}

beforeAll(async () => {
  pg = await PGlite.create()
  await pg.exec(`
    create role aeo_app bypassrls;
    create role anon;
    create role authenticated;
    create role service_role;
    create table profiles(id uuid primary key, account_id uuid not null, unique (id, account_id));
    create table evidence_work_items(id uuid primary key, edit_spec jsonb,
      constraint evidence_work_items_edit_spec_check check (true));
    create table work_item_versions(id uuid primary key, account_id uuid not null, client_id uuid not null,
      work_item_id uuid not null, content_hash text not null, content jsonb not null default '{}',
      unique (account_id, client_id, work_item_id, id, content_hash),
      constraint work_item_versions_edit_spec_check check (true));
    create table work_item_decisions(id uuid primary key, account_id uuid, client_id uuid,
      work_item_id uuid, version_id uuid, content_hash text, decision text);
  `)
  for (const name of [
    '043_delivery_attestations', '045_export_events', '089_site_edit_jobs', '090_site_edit_receipts',
    '091_site_edit_live_checks', '092_site_edit_revert_checks', '094_site_edit_live_check_aeo',
    '095_site_edit_meta_spec_kind', '096_site_edit_llms_txt_spec_kind',
  ]) {
    await pg.exec(migration(name))
  }
  await pg.query('insert into profiles values ($1, $2)', [MEMBER, ACCOUNT])
  await pg.query(`
    insert into work_item_versions (id, account_id, client_id, work_item_id, content_hash)
    values ($1, $2, $3, $4, $5)
  `, [VERSION, ACCOUNT, CLIENT, ITEM, HASH])
  await pg.query(`
    insert into work_item_decisions values ($1, $2, $3, $4, $5, $6, 'approved')
  `, [DECISION, ACCOUNT, CLIENT, ITEM, VERSION, HASH])
  await pg.query(`
    insert into site_edit_jobs (id, account_id, client_id, work_item_id, version_id, content_hash, created_by)
    values ($1, $2, $3, $4, $5, $6, $7)
  `, [JOB, ACCOUNT, CLIENT, ITEM, VERSION, HASH, MEMBER])
  await pg.query(`
    insert into work_item_delivery_events (id, account_id, client_id, work_item_id, version_id,
      content_hash, approval_decision_id, approval_decision, kind, actor_id, actor, request_id,
      destination, delivered_at, note, provenance, site_edit_job_id)
    values ($1, $2, $3, $4, $5, $6, $7, 'approved', 'attest', $8::uuid,
      jsonb_build_object('profileId', $8::uuid, 'displayName', null, 'role', 'account_member'),
      gen_random_uuid(), 'Website', $9, 'Approved change confirmed.', 'verified_live', $10)
  `, [EVENT, ACCOUNT, CLIENT, ITEM, VERSION, HASH, DECISION, MEMBER, originalTime, JOB])
  await pg.query(`
    insert into site_edit_live_checks (id, job_id, account_id, outcome, http_status, page_sha256,
      checked_at, actor_id, attestation_id)
    values ($1, $2, $3, 'found', 200, $4, $5, $6, $7)
  `, [CHECK, JOB, ACCOUNT, HASH, originalTime, MEMBER, EVENT])
  // Mirror the migration owner's function default from 038.
  await pg.exec('alter default privileges in schema public grant execute on functions to aeo_app')
  await pg.exec(migration('125_delivery_verification'))
})

afterAll(async () => { await pg?.close() })

describe('125 delivery verification', () => {
  it('backfills version identity while preserving the old check and verified delivery', async () => {
    const { rows: [oldCheck] } = await pg.query('select * from site_edit_live_checks where id = $1', [CHECK])
    expect(oldCheck).toMatchObject(identity)
    expect(oldCheck).toMatchObject({
      job_id: JOB, outcome: 'found', http_status: 200, page_sha256: HASH,
      checked_at: originalTime, actor_id: MEMBER, attestation_id: EVENT,
    })
    const { rows } = await pg.query('select * from work_item_delivery_events where id = $1', [EVENT])
    expect(rows[0]).toMatchObject({
      provenance: 'verified_live', site_edit_job_id: JOB, site_edit_live_check_id: null, delivered_at: originalTime,
    })
  })

  it('revokes the default app EXECUTE grant on the trigger function', async () => {
    const { rows } = await pg.query(`
      select has_function_privilege(
        'aeo_app', 'public.fill_site_edit_live_check_job_identity()', 'EXECUTE'
      ) as can_execute
    `)
    expect(rows).toEqual([{ can_execute: false }])
  })

  it('accepts old-style job writes as the app role after revoking function EXECUTE', async () => {
    await pg.exec('set role aeo_app')
    try {
      const { rows } = await pg.query(`
        insert into site_edit_live_checks (job_id, account_id, outcome, checked_at, actor_id)
        values ($1, $2, 'fetch_failed', $3, $4)
        returning client_id, work_item_id, version_id, content_hash
      `, [JOB, ACCOUNT, originalTime, MEMBER])
      expect(rows).toEqual([identity])
    } finally {
      await pg.exec('reset role')
    }
  })

  it('takes job identity from the job even when the writer supplies conflicting values', async () => {
    const { rows } = await pg.query(`
      insert into site_edit_live_checks (job_id, account_id, outcome, checked_at, actor_id,
        client_id, work_item_id, version_id, content_hash)
      values ($1, $2, 'fetch_failed', $3, $4, $5, $5, $5, $6)
      returning client_id, work_item_id, version_id, content_hash
    `, [JOB, ACCOUNT, originalTime, MEMBER, OTHER, 'b'.repeat(64)])
    expect(rows).toEqual([identity])
  })

  it('requires a direct check to supply the matching version identity', async () => {
    expect((await insertDirectCheck()).rows[0]).toMatchObject(identity)
    await expect(insertDirectCheck('b'.repeat(64))).rejects.toMatchObject({ code: '23503' })
    await expect(pg.query(`
      insert into site_edit_live_checks (job_id, account_id, outcome, checked_at, actor_id)
      values (null, $1, 'fetch_failed', $2, $3)
    `, [ACCOUNT, originalTime, MEMBER])).rejects.toMatchObject({ code: '23502' })
  })

  it('requires exactly one link for verified delivery and enforces unique check links', async () => {
    const { rows: [direct] } = await insertDirectCheck()
    for (const [jobId, checkId] of [[null, null], [JOB, direct.id]]) {
      await expect(insertEvent(jobId, checkId)).rejects.toMatchObject({ constraint: 'delivery_provenance_check' })
    }
    await expect(insertEvent(null, direct.id, 'self_reported')).rejects.toMatchObject({ constraint: 'delivery_provenance_check' })
    await expect(insertEvent(null, OTHER)).rejects.toMatchObject({ code: '23503' })
    await insertEvent(null, direct.id)
    await expect(insertEvent(null, direct.id)).rejects.toMatchObject({ code: '23505' })
  })

  it.each(['site_edit_live_checks', 'work_item_delivery_events'])('keeps %s append-only with RLS and no policies', async table => {
    const { rows } = await pg.query(`
      select grantee, privilege_type from information_schema.table_privileges
      where table_schema = 'public' and table_name = $1 and grantee <> current_user
      order by grantee, privilege_type
    `, [table])
    expect(rows).toEqual([
      { grantee: 'aeo_app', privilege_type: 'INSERT' },
      { grantee: 'aeo_app', privilege_type: 'SELECT' },
    ])
    const { rows: rls } = await pg.query(`
      select relrowsecurity, not exists (
        select 1 from pg_policy where polrelid = pg_class.oid
      ) as no_policies
      from pg_class where oid = $1::regclass
    `, [`public.${table}`])
    expect(rls).toEqual([{ relrowsecurity: true, no_policies: true }])
    await pg.exec('set role aeo_app')
    try {
      await expect(pg.exec(`update public.${table} set recorded_at = now()`)).rejects.toMatchObject({ code: '42501' })
      await expect(pg.exec(`delete from public.${table}`)).rejects.toMatchObject({ code: '42501' })
    } finally {
      await pg.exec('reset role')
    }
  })
})
