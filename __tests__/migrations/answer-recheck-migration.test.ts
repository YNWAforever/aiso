import { PGlite } from '@electric-sql/pglite'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'

const headers = 'work_item_answer_rechecks'
const subjects = 'work_item_answer_recheck_subjects'
const week = '2026-12-14'
const account = randomUUID()
const client = randomUUID()
const item = randomUUID()
const withdrawal = randomUUID()
const secondRun = randomUUID()
const otherItem = randomUUID()
const secondItem = randomUUID()
const secondAttempt = randomUUID()
const baselineRun = randomUUID()
const baselineItem = randomUUID()
const baselineAttempt = randomUUID()
const otherBaselineRun = randomUUID()
const otherBaselineItem = randomUUID()
const otherBaselineAttempt = randomUUID()
const migration = (name: string) => readFileSync(`supabase/migrations/${name}.sql`, 'utf8')
let pg: PGlite

function target(accountId: string, clientId: string, itemId: string) {
  return {
    account_id: accountId, client_id: clientId, work_item_id: itemId, version_id: randomUUID(),
    content_hash: 'a'.repeat(64), live_check_id: randomUUID(), delivery_event_id: randomUUID(),
    actor_id: randomUUID(), request_id: randomUUID(), run_id: randomUUID(),
    plan_fingerprint: 'b'.repeat(64), scan_week: week, reserved_units: 1,
  }
}

const header = target(account, client, item)
const nextVersion = target(account, client, item)
const otherClient = target(account, randomUUID(), randomUUID())
const foreign = target(randomUUID(), randomUUID(), randomUUID())
const snapshot = { question: 'Which service?', language: 'en', market: 'HK', contextVersion: '2026-10-03.v1' }
const provenance = {
  collector: 'openrouter_api', collectorVersion: '2026-10-03.v1', classifierVersion: '2026-12-05.v8',
  grounding: 'none', searchEvidence: { requested: 'none', execution: 'unknown', basis: 'request-only' },
}
const scheduled = {
  account_id: account, client_id: client, run_id: header.run_id, ordinal: 1,
  question: snapshot.question, platform: 'gemini-flash', baseline_observation_id: randomUUID(),
  baseline_run_id: baselineRun, baseline_run_item_id: baselineItem, baseline_attempt_id: baselineAttempt,
  baseline_mentioned: false, baseline_recorded_at: '2026-12-15T01:00:00Z', baseline_scan_week: week,
  baseline_finished_at: '2026-12-15T00:59:59.123456Z', baseline_snapshot: snapshot, baseline_provenance: provenance,
  prompt_snapshot_id: randomUUID(), model_id: 'google/gemini-3.8-flash', baseline_actual_model: 'gemini-3.8-flash',
  baseline_identity: { name: 'Baseline', aliases: ['Alias'], revision: 1 },
  baseline_brand: { name: 'Run brand', competitors: [], industry: null },
  scheduled: true, exclusion_reason: null, run_item_id: randomUUID(),
}
const excluded = {
  account_id: account, client_id: client, run_id: header.run_id, ordinal: 50,
  question: 'Legacy question?', platform: 'gemini-flash', baseline_observation_id: randomUUID(),
  baseline_mentioned: false, scheduled: false, exclusion_reason: 'baseline_not_reproducible',
}

async function insert(table: string, row: Record<string, unknown>) {
  const keys = Object.keys(row)
  const { rows } = await pg.query<{ id: string }>(`
    insert into public.${table} (${keys.join(', ')})
    values (${keys.map((_, index) => `$${index + 1}`).join(', ')}) returning id
  `, Object.values(row))
  return rows[0].id
}

async function seedVersion(target: typeof header) {
  const { account_id, client_id, work_item_id, version_id, content_hash } = target
  const scope = { account_id, client_id, work_item_id, version_id, content_hash }
  const member = await insert('profiles', { id: randomUUID(), account_id })
  await insert('work_item_versions', { account_id, client_id, work_item_id, id: version_id, content_hash })
  const decision = await insert('work_item_decisions', { ...scope, id: randomUUID(), decision: 'approved' })
  const actor = { actor_id: member, actor: { profileId: member, displayName: null, role: 'account_member' } }
  const attestation = {
    ...scope, ...actor, kind: 'attest',
    approval_decision_id: decision, approval_decision: 'approved', destination: 'Website',
    delivered_at: '2026-12-16T00:00:00Z', recorded_at: '2026-12-16T00:01:00Z', note: 'Published',
  }
  if (target === header) {
    const priorId = await insert('work_item_delivery_events', { ...attestation, request_id: randomUUID() })
    await insert('work_item_delivery_events', {
      ...scope, ...actor, id: withdrawal, kind: 'withdraw', request_id: randomUUID(),
      recorded_at: '2026-12-16T00:02:00Z', target_attestation_id: priorId, target_kind: 'attest', reason: 'Retracted',
    })
  }
  await insert('work_item_delivery_events', {
    ...attestation, id: target.delivery_event_id, request_id: randomUUID(), recorded_at: '2026-12-16T00:03:00Z',
  })
  await insert('site_edit_live_checks', {
    ...scope, id: target.live_check_id, actor_id: member, outcome: 'found',
    http_status: 200, page_sha256: content_hash, checked_at: '2026-12-16T01:00:00Z', recorded_at: '2026-12-16T01:00:01Z',
  })
}

function run(id: string, { account_id, client_id }: typeof header, purpose: string) {
  return insert('pulse_runs', {
    id, account_id, client_id, purpose, scan_week: week, manifest: {},
    intent_key: purpose === 'retest' ? 'retest-intent' : null,
  })
}

function runItem(id: string, run_id: string, { account_id, client_id }: typeof header, prompt = scheduled.prompt_snapshot_id) {
  return insert('pulse_run_items', {
    id, run_id, account_id, client_id, prompt_snapshot_id: prompt, snapshot,
    platform: scheduled.platform, model_id: scheduled.model_id,
  })
}

async function seedBaseline(target: typeof header, runId: string, itemId: string, attemptId: string) {
  const { account_id, client_id } = target
  await run(runId, target, 'canonical')
  await runItem(itemId, runId, target)
  await insert('pulse_item_attempts', {
    id: attemptId, item_id: itemId, account_id, client_id, attempt_number: 1,
    lease_token: randomUUID(), fence: 1, requested_model: scheduled.model_id,
    accepted: true, collection_status: 'succeeded', actual_model: scheduled.baseline_actual_model,
    finished_at: scheduled.baseline_finished_at,
  })
  await pg.query(`
    update pulse_run_items set status = 'succeeded', accepted_attempt_id = $1
    where id = $2 and run_id = $3 and client_id = $4 and account_id = $5
  `, [attemptId, itemId, runId, client_id, account_id])
}

async function history() {
  const { rows } = await pg.query(`
    select (select jsonb_agg(runs order by id) from pulse_runs runs) as runs,
           (select jsonb_agg(events order by id) from work_item_delivery_events events) as deliveries,
           (select jsonb_agg(checks order by id) from site_edit_live_checks checks) as checks,
           (select count(*) from pulse_metrics) as metrics,
           (select jsonb_agg(indexdef order by indexname) from pg_indexes where tablename = 'pulse_runs') as indexes,
           (select relacl::text from pg_class where oid = 'pulse_runs'::regclass) as grants
  `)
  return rows[0]
}

beforeAll(async () => {
  pg = await PGlite.create()
  await pg.exec(`
    create role aeo_app bypassrls;
    create role anon;
    create role authenticated;
    create role service_role;
    alter default privileges in schema public grant select, insert, update, delete on tables to aeo_app;
    create table accounts(id uuid primary key);
    create table clients(id uuid primary key, account_id uuid references accounts, unique (id, account_id));
    create table profiles(id uuid primary key, account_id uuid, unique (id, account_id));
    create table prompt_bank(id uuid primary key);
    create table pulse_metrics(id uuid primary key, prompt_id uuid references prompt_bank);
    create table work_item_versions(id uuid primary key, account_id uuid, client_id uuid, work_item_id uuid,
      content_hash text, unique (account_id, client_id, work_item_id, id, content_hash));
    create table work_item_decisions(id uuid primary key, account_id uuid, client_id uuid,
      work_item_id uuid, version_id uuid, content_hash text, decision text);
  `)
  for (const name of [
    '043_delivery_attestations', '057_pulse_run_ledger', '058_pulse_classification_repair',
    '065_pulse_run_identity_and_repair', '089_site_edit_jobs', '091_site_edit_live_checks',
    '121_citation_outreach', '125_delivery_verification',
  ]) {
    await pg.exec(migration(name))
  }
  for (const id of [account, foreign.account_id]) await insert('accounts', { id })
  for (const { account_id, client_id } of [header, otherClient, foreign]) {
    await insert('clients', { id: client_id, account_id })
  }
  for (const version of [header, nextVersion, otherClient, foreign]) await seedVersion(version)
  await seedBaseline(header, baselineRun, baselineItem, baselineAttempt)
  await seedBaseline(otherClient, otherBaselineRun, otherBaselineItem, otherBaselineAttempt)
  await runItem(secondItem, baselineRun, header, randomUUID())
  await insert('pulse_item_attempts', {
    id: secondAttempt, item_id: secondItem, account_id: account, client_id: client,
    attempt_number: 1, lease_token: randomUUID(), fence: 1, requested_model: scheduled.model_id,
  })
  await run(randomUUID(), header, 'retest')
  await run(randomUUID(), header, 'outreach')
  await pg.exec('alter default privileges in schema public grant all on tables to public, anon, authenticated, service_role')
  const before = await history()
  await pg.exec(migration('126_answer_evidence_rechecks'))
  expect(await history()).toEqual(before)
})

afterAll(async () => { await pg?.close() })
beforeEach(async () => { await pg.exec('begin; set local role aeo_app') })
afterEach(async () => { await pg.exec('rollback') })

describe('126 answer recheck ledger', () => {
  it('accepts rechecks alongside the existing run purposes and rejects unknown purposes', async () => {
    await run(header.run_id, header, 'recheck')
    const { rows } = await pg.query<{ purpose: string }>(
      'select purpose from pulse_runs where account_id = $1 and client_id = $2 order by purpose', [account, client],
    )
    expect(rows.map(row => row.purpose)).toEqual(['canonical', 'outreach', 'recheck', 'retest'])
    await expect(run(randomUUID(), header, 'unknown')).rejects.toMatchObject({ code: '23514', constraint: 'pulse_runs_purpose_check' })
  })

  it('shares one (id, run_id, client_id, account_id) key across both item links and indexes account weeks', async () => {
    const { rows } = await pg.query(`
      select count(*)::int as links, count(distinct conindid)::int as supporting_keys
      from pg_constraint where conrelid = 'work_item_answer_recheck_subjects'::regclass
        and confrelid = 'pulse_run_items'::regclass and contype = 'f'
    `)
    expect(rows).toEqual([{ links: 2, supporting_keys: 1 }])
    const indexes = await pg.query(`
      select indexname from pg_indexes where schemaname = 'public' and tablename = $1
        and indexdef like '%(account_id, scan_week)%'
    `, [headers])
    expect(indexes.rows).toHaveLength(1)
  })

  describe('headers', () => {
    beforeEach(async () => {
      for (const version of [header, nextVersion, foreign, otherClient]) await run(version.run_id, version, 'recheck')
    })

    it('accepts both unit bounds, a historical actor and the same request in another account', async () => {
      await insert(headers, header)
      await insert(headers, { ...foreign, reserved_units: 50, request_id: header.request_id })
      const { rows } = await pg.query(`select delivery_event_id, actor_id, plan_fingerprint from ${headers} where account_id = $1`, [account])
      expect(rows).toEqual([{ delivery_event_id: header.delivery_event_id, actor_id: header.actor_id, plan_fingerprint: header.plan_fingerprint }])
    })

    it.each([
      ['account', { account_id: foreign.account_id }], ['client', { client_id: otherClient.client_id }],
      ['work item', { work_item_id: otherClient.work_item_id }], ['version', { version_id: nextVersion.version_id }],
      ['hash', { content_hash: 'c'.repeat(64) }], ['check', { live_check_id: nextVersion.live_check_id }],
      ['attestation', { delivery_event_id: nextVersion.delivery_event_id }], ['withdrawal', { delivery_event_id: withdrawal }],
      ['other client run', { run_id: otherClient.run_id }], ['other account run', { run_id: foreign.run_id }],
    ])('rejects a mismatched %s', async (_, change) => {
      await expect(insert(headers, { ...header, ...change })).rejects.toMatchObject({ code: '23503' })
    })

    it.each(['actor_id', 'delivery_event_id', 'plan_fingerprint', 'live_check_id', 'run_id'])('requires %s', async field => {
      await expect(insert(headers, { ...header, [field]: null })).rejects.toMatchObject({ code: '23502' })
    })

    it.each([
      { reserved_units: 0 }, { reserved_units: 51 }, { scan_week: '2026-12-15' }, { content_hash: 'A'.repeat(64) },
      { plan_fingerprint: 'F'.repeat(64) }, { plan_fingerprint: '0'.repeat(63) }, { plan_fingerprint: 'x'.repeat(64) },
    ])('rejects malformed header %j', async change => {
      await expect(insert(headers, { ...header, ...change })).rejects.toMatchObject({ code: '23514' })
    })

    it.each([
      ['target', { ...header, request_id: nextVersion.request_id, run_id: nextVersion.run_id }],
      ['request', { ...nextVersion, request_id: header.request_id }],
      ['run', { ...nextVersion, run_id: header.run_id }],
    ])('reserves a unique %s', async (_, duplicate) => {
      await insert(headers, header)
      await expect(insert(headers, duplicate)).rejects.toMatchObject({ code: '23505' })
    })
  })

  describe('subjects', () => {
    let recheckId: string
    const subject = (fields: Record<string, unknown>) => insert(subjects, { recheck_id: recheckId, ...fields })

    beforeEach(async () => {
      await run(header.run_id, header, 'recheck')
      await runItem(scheduled.run_item_id, header.run_id, header)
      recheckId = await insert(headers, header)
    })

    it('preserves the exact scheduled evidence and allows excluded observations without a baseline link', async () => {
      await subject(scheduled)
      await subject({ ...excluded, prompt_snapshot_id: scheduled.prompt_snapshot_id, model_id: scheduled.model_id })
      const { rows } = await pg.query(`
        select ordinal, run_item_id, baseline_snapshot, baseline_provenance,
          to_char(baseline_finished_at at time zone 'UTC', 'US') as micros, exclusion_reason
        from ${subjects} where recheck_id = $1 and account_id = $2 order by ordinal
      `, [recheckId, account])
      expect(rows).toEqual([
        { ordinal: 1, run_item_id: scheduled.run_item_id, baseline_snapshot: snapshot, baseline_provenance: provenance, micros: '123456', exclusion_reason: null },
        { ordinal: 50, run_item_id: null, baseline_snapshot: null, baseline_provenance: null, micros: null, exclusion_reason: excluded.exclusion_reason },
      ])
    })

    it.each(['baseline_not_reproducible', 'conflicting_baseline', 'platform_unavailable', 'baseline_model_unknown'])(
      'retains %s exclusions', async reason => { await subject({ ...excluded, exclusion_reason: reason }) },
    )

    it.each(['recheck_id', 'run_id', 'account_id', 'client_id', 'baseline_observation_id', 'baseline_mentioned', 'scheduled'])(
      'requires %s even for an excluded subject', async field => {
        await expect(subject({ ...excluded, [field]: null })).rejects.toMatchObject({ code: '23502' })
      },
    )

    it.each([
      'baseline_run_id', 'baseline_run_item_id', 'baseline_attempt_id', 'baseline_finished_at',
      'baseline_snapshot', 'baseline_provenance', 'baseline_identity', 'baseline_brand',
      'baseline_actual_model', 'prompt_snapshot_id', 'model_id', 'run_item_id',
    ])('requires scheduled %s', async field => {
      await expect(subject({ ...scheduled, [field]: null })).rejects.toMatchObject({ code: '23514' })
    })

    it.each([
      { ordinal: 0 }, { ordinal: 51 }, { question: '' }, { platform: ' ' }, { model_id: ' ' }, { baseline_actual_model: '' },
      { exclusion_reason: 'conflicting_baseline' }, { baseline_identity: {} }, { baseline_brand: {} },
      { baseline_snapshot: {} }, { baseline_snapshot: { ...snapshot, language: null } },
      { baseline_provenance: {} }, { baseline_provenance: { ...provenance, grounding: 'unknown' } },
      { baseline_provenance: { ...provenance, searchEvidence: {} } },
      { baseline_provenance: { ...provenance, grounding: 'web' } },
      { baseline_provenance: { ...provenance, collectorVersion: ' ' } },
      { baseline_provenance: { ...provenance, classifierVersion: 8 } },
    ])('rejects malformed scheduled evidence %j', async change => {
      await expect(subject({ ...scheduled, ...change })).rejects.toMatchObject({ code: '23514' })
    })

    it.each(['collector', 'collectorVersion', 'classifierVersion', 'grounding', 'searchEvidence'])(
      'rejects provenance without %s', async field => {
        await expect(subject({ ...scheduled, baseline_provenance: { ...provenance, [field]: undefined } })).rejects.toMatchObject({ code: '23514' })
      },
    )

    it.each([
      { exclusion_reason: null }, { exclusion_reason: 'identity_changed' }, { run_item_id: scheduled.run_item_id },
      { baseline_run_item_id: otherBaselineItem }, { baseline_attempt_id: otherBaselineAttempt },
    ])('rejects malformed exclusions %j', async change => {
      await expect(subject({ ...excluded, ...change })).rejects.toMatchObject({ code: '23514' })
    })

    it.each([
      ['header', { recheck_id: randomUUID() }],
      ['account', { account_id: foreign.account_id }], ['client', { client_id: otherClient.client_id }],
      ['header run', { run_id: secondRun, run_item_id: otherItem }],
      ['item from another run of the same client', { run_item_id: otherItem }],
      ['baseline run', { baseline_run_id: secondRun }],
      ['attempt from another item of the same run', { baseline_attempt_id: secondAttempt }],
      ['other client baseline', { baseline_run_id: otherBaselineRun, baseline_run_item_id: otherBaselineItem, baseline_attempt_id: otherBaselineAttempt }],
    ])('rejects a mismatched %s', async (_, change) => {
      await run(secondRun, header, 'recheck')
      await runItem(otherItem, secondRun, header)
      await expect(subject({ ...scheduled, ...change })).rejects.toMatchObject({ code: '23503' })
    })

    it('checks the tenant even on a lone excluded baseline run', async () => {
      await expect(subject({ ...excluded, baseline_run_id: otherBaselineRun })).rejects.toMatchObject({ code: '23503' })
    })

    it.each([
      ['ordinal', { ...excluded, ordinal: 1 }],
      ['observation', { ...excluded, baseline_observation_id: scheduled.baseline_observation_id }],
      ['scheduled target', { ...scheduled, ordinal: 2, baseline_observation_id: randomUUID(), run_item_id: otherItem }],
      ['run item', { ...scheduled, ordinal: 2, baseline_observation_id: randomUUID(), prompt_snapshot_id: randomUUID() }],
    ])('rejects a duplicate %s independently', async (_, duplicate) => {
      await runItem(otherItem, header.run_id, header, randomUUID())
      await subject(scheduled)
      await expect(subject(duplicate)).rejects.toMatchObject({ code: '23505' })
    })
  })

  describe.each([headers, subjects])('%s privileges', table => {
    it('removes inherited grants and enables RLS without policies', async () => {
      await pg.exec('reset role')
      const { rows } = await pg.query(`
        select grantee, privilege_type from information_schema.table_privileges
        where table_schema = 'public' and table_name = $1 and grantee <> current_user
        order by grantee, privilege_type
      `, [table])
      expect(rows).toEqual([{ grantee: 'aeo_app', privilege_type: 'INSERT' }, { grantee: 'aeo_app', privilege_type: 'SELECT' }])
      const rls = await pg.query(`
        select relrowsecurity, not exists (
          select 1 from pg_policies where schemaname = 'public' and tablename = $1
        ) as no_policies from pg_class where oid = $1::regclass
      `, [table])
      expect(rls.rows).toEqual([{ relrowsecurity: true, no_policies: true }])
    })

    it.each([`update ${table} set id = id`, `delete from ${table}`])('denies %s as aeo_app', async statement => {
      await expect(pg.exec(statement)).rejects.toMatchObject({ code: '42501' })
    })
  })
})
