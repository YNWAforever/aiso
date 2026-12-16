import { PGlite } from '@electric-sql/pglite'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { freezeReview } from '@/lib/change-sets/validation'
import { attestDelivery, withdrawDelivery } from '@/lib/delivery/store'
import { readDeliveryVerification, recordDeliveryVerification } from '@/lib/delivery/verification-store'
import type { VerificationOutcome } from '@/lib/delivery/verification'
import { parseEditSpec, type EditSpecKind } from '@/lib/site-edit/edit-spec'
import { autoCheckAfterReceipt, checkAuthenticatedLivePage, readAuthenticatedHandoff } from '@/lib/site-edit/handoff-service'
import { decodeHandoff } from '@/lib/site-edit/handoff-read-view'
import { readHandoff } from '@/lib/site-edit/handoff-store'
import { LIVE_CHECK_SPACING_MS } from '@/lib/site-edit/live-check-policy'
import { LIVE_CHECK_NOTES, recordLiveCheck } from '@/lib/site-edit/live-check-store'
import { listTasks } from '@/lib/tasks/list'
import { approvedVersion } from '../delivery/fixtures'

const state = vi.hoisted(() => ({
  pg: null as PGlite | null,
  afterLocks: null as (() => Promise<void>) | null,
  fetchLivePage: vi.fn(),
}))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/auth', () => ({ getProfile: async () => ({ id: actorId, account_id: accountId, accounts: null }) }))
vi.mock('@/lib/site-edit/live-check', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/site-edit/live-check')>(),
  fetchLivePage: state.fetchLivePage,
}))
vi.mock('@/lib/db', async () => {
  const { neon, SqlTemplate } = await import('@neondatabase/serverless')
  const neonTag = neon('postgresql://unused@localhost/unused')
  const parameterize = (statement: ReturnType<typeof neonTag>) => {
    const data = statement.queryData
    return data instanceof SqlTemplate ? data.toParameterizedQuery() : data
  }
  const tag = (parts: TemplateStringsArray, ...values: unknown[]) => {
    const statement = neonTag(parts, ...values)
    statement.then = (resolve, reject) => {
      const { query, params } = parameterize(statement)
      return state.pg!.query<Record<string, unknown>>(query, params).then(result => result.rows).then(resolve, reject)
    }
    return statement
  }
  // A single PGlite connection queues overlapping transactions. Use its
  // transaction handle so another caller cannot interleave its statements.
  const transaction = (statements: ReturnType<typeof neonTag>[]) => state.pg!.transaction(async tx => {
    const results = []
    for (const [index, statement] of statements.entries()) {
      const { query, params } = parameterize(statement)
      results.push((await tx.query(query, params)).rows)
      if (index === 1 && state.afterLocks) {
        const afterLocks = state.afterLocks
        state.afterLocks = null
        await afterLocks()
      }
    }
    return results
  })
  return { db: () => Object.assign(tag, { transaction }) }
})

const accountId = randomUUID()
const clientId = randomUUID()
const itemId = randomUUID()
const versionId = randomUUID()
const actorId = randomUUID()
const otherAccount = randomUUID()
const otherActor = randomUUID()
const otherClient = randomUUID()
const scope = { accountId, clientId, itemId, versionId, actorId }
const identity = [accountId, clientId, itemId, versionId]
const actor = { profileId: actorId, displayName: 'Editor', role: 'account_member' }
const review = approvedVersion()
const decisionTime = '2026-09-06T01:00:00.000Z'
const checkedAt = new Date('2026-09-07T00:00:00.000Z')
const pin = { clientDomain: 'https://www.bakery.hk/', verifiedDomain: 'www.bakery.hk' }
const pageHash = 'a'.repeat(64)
const kinds = ['jsonld', 'meta', 'llms_txt', 'jsonld_remove'] as const
const target = (kind: EditSpecKind) => kind === 'llms_txt' ? 'https://www.bakery.hk/llms.txt' : 'https://www.bakery.hk/'
type Check = Parameters<typeof recordDeliveryVerification>[2]

let hash: string
let decisionId: string

async function q(text: string, values: unknown[] = []) {
  return (await state.pg!.query<Record<string, unknown>>(text, values)).rows
}

async function seedVersion(kind: EditSpecKind | null = 'jsonld', id = versionId, number = 1, decision = 'approved', targetUrl = target(kind ?? 'jsonld')) {
  const base = { schemaVersion: 1, kind, targetUrl }
  const editSpec = kind === null ? null : parseEditSpec({
    ...base,
    ...(kind === 'meta' ? { title: 'Bakery', description: null } : kind === 'llms_txt' ? { content: '# Bakery' } : {
      schemaType: 'Organization', payload: { '@context': 'https://schema.org', '@type': 'Organization', name: 'Bakery' },
    }),
  })
  const frozen = freezeReview({
    id: itemId, clientId, status: 'draft', revision: number, title: review.title, action: review.action,
    notes: review.notes, locale: review.locale, evidenceSnapshot: review.evidenceSnapshot, editSpec,
    createdAt: review.submittedAt, updatedAt: review.submittedAt,
  })
  await q(`insert into work_item_versions
    (account_id, client_id, work_item_id, id, version_number, draft_revision, content_hash, content, validation, submitter, submitted_at)
    values ($1, $2, $3, $4, $5, $5, $6, $7, $8, $9, $10)`,
  [accountId, clientId, itemId, id, number, frozen.contentHash, frozen.content, frozen.validation, actor, review.submittedAt])
  const approval = randomUUID()
  if (decision) {
    await q(`insert into work_item_decisions
      (account_id, client_id, work_item_id, version_id, content_hash, id, decision, reason, actor_id, actor, decided_at)
      values ($1, $2, $3, $4, $5, $6, $7, 'Reviewed', $8, $9, $10)`,
    [accountId, clientId, itemId, id, frozen.contentHash, approval, decision, actorId,
      { ...actor, role: 'account_approver' }, decisionTime])
  }
  return { hash: frozen.contentHash, decisionId: approval }
}

async function resetVersion(kind: EditSpecKind | null = 'jsonld', decision = 'approved', targetUrl?: string) {
  await state.pg!.exec('delete from work_item_decisions; delete from work_item_versions')
  ;({ hash, decisionId } = await seedVersion(kind, versionId, 1, decision, targetUrl))
}

function check(kind: EditSpecKind = 'jsonld', outcome: VerificationOutcome = 'found', overrides: Partial<Check> = {}): Check {
  return {
    outcome, httpStatus: outcome === 'fetch_failed' ? null : 200,
    pageSha256: outcome === 'fetch_failed' ? null : pageHash,
    structuredData: null, checkedAt, targetUrl: target(kind), kind, pin, ...overrides,
  }
}

async function exportVersion(id = versionId, contentHash = hash) {
  await q(`insert into work_item_export_events
    (account_id, client_id, work_item_id, version_id, content_hash, artifact_hash, format, renderer_version, actor_id, actor, exported_at)
    values ($1, $2, $3, $4, $5, $6, 'json', 'v1', $7, $8, $9)`,
  [accountId, clientId, itemId, id, contentHash, pageHash, actorId, actor, decisionTime])
}

async function handoff(kind: 'sent' | 'unknown' | 'claim' | 'failed', receipt?: 'completed' | 'rejected', createdAt = decisionTime) {
  const jobId = randomUUID()
  await q(`insert into site_edit_jobs (account_id, client_id, work_item_id, version_id, content_hash, id, created_by)
    values ($1, $2, $3, $4, $5, $6, $7)`, [...identity, hash, jobId, actorId])
  await q(`insert into site_edit_job_events (account_id, job_id, seq, kind, actor_id, executor_status, created_at)
    values ($1, $2, 1, $3, $4, $5, $6)`,
  [accountId, jobId, kind, actorId, kind === 'sent' ? 202 : kind === 'failed' ? 503 : null, createdAt])
  if (receipt) {
    await q(`insert into site_edit_receipts (account_id, job_id, status, url, completed_at, body_sha256)
      values ($1, $2, $3, $4, $5, $6)`, [accountId, jobId, receipt, target('jsonld'), decisionTime, pageHash])
  }
  return jobId
}

async function legacyCheck(jobId: string, at: Date, outcome: VerificationOutcome = 'missing') {
  await q(`insert into site_edit_live_checks (account_id, job_id, actor_id, outcome, http_status, page_sha256, checked_at)
    values ($1, $2, $3, $4, 200, $5, $6)`, [accountId, jobId, actorId, outcome, pageHash, at])
}

const attest = () => attestDelivery(scope, {
  requestId: randomUUID(), contentHash: hash, destination: 'Website', deliveredAt: checkedAt.toISOString(), note: 'Published manually',
})
const withdraw = (eventId: string) => withdrawDelivery(scope, eventId, { requestId: randomUUID(), reason: 'Undelivered' })
const checks = () => q('select * from site_edit_live_checks')
const events = () => q('select * from work_item_delivery_events')

async function overlap<First, Second>(first: () => Promise<First>, second: () => Promise<Second>) {
  const locked = Promise.withResolvers<void>()
  const resume = Promise.withResolvers<void>()
  state.afterLocks = () => {
    locked.resolve()
    return resume.promise
  }
  const firstResult = first()
  try {
    // Propagate a failure before lock acquisition without leaving a waiter behind.
    await Promise.race([locked.promise, firstResult])
    const secondResult = second()
    resume.resolve()
    return await Promise.all([firstResult, secondResult])
  } finally {
    state.afterLocks = null
    resume.resolve()
  }
}

async function seedScopedTask(owner: { accountId: string; clientId: string; itemId: string }) {
  const version = randomUUID()
  const decision = randomUUID()
  const scopedActor = owner.accountId === accountId ? actorId : otherActor
  const editSpec = parseEditSpec({
    schemaVersion: 1,
    kind: 'jsonld',
    targetUrl: 'https://www.bakery.hk/',
    schemaType: 'Organization',
    payload: { '@context': 'https://schema.org', '@type': 'Organization', name: 'Bakery' },
  })
  const frozen = freezeReview({
    id: owner.itemId,
    clientId: owner.clientId,
    status: 'draft',
    revision: 1,
    title: review.title,
    action: review.action,
    notes: review.notes,
    locale: review.locale,
    evidenceSnapshot: review.evidenceSnapshot,
    editSpec,
    createdAt: review.submittedAt,
    updatedAt: review.submittedAt,
  })
  const hash = frozen.contentHash
  await q(`insert into evidence_work_items (id, account_id, client_id, title, check_key, updated_at)
    values ($1, $2, $3, 'Other scope edit', 'c2_llms_txt', $4)`,
  [owner.itemId, owner.accountId, owner.clientId, decisionTime])
  await q(`insert into work_item_versions
    (account_id, client_id, work_item_id, id, version_number, draft_revision, content_hash, content, validation, submitter, submitted_at)
    values ($1, $2, $3, $4, 1, 1, $5, $6::jsonb, $7::jsonb, $8::jsonb, $9)`,
  [owner.accountId, owner.clientId, owner.itemId, version, hash, JSON.stringify(frozen.content),
    JSON.stringify(frozen.validation), JSON.stringify(actor), decisionTime])
  await q(`insert into work_item_decisions
    (id, account_id, client_id, work_item_id, version_id, content_hash, decision, actor_id, actor, reason, decided_at)
    values ($1, $2, $3, $4, $5, $6, 'approved', $7, $8, 'Reviewed', $9)`,
  [decision, owner.accountId, owner.clientId, owner.itemId, version, hash, scopedActor, actor, decisionTime])
  await q(`insert into site_edit_live_checks
    (account_id, client_id, work_item_id, version_id, content_hash, outcome, http_status, page_sha256, checked_at, actor_id)
    values ($1, $2, $3, $4, $5, 'found', 200, $6, $7, $8)`,
  [owner.accountId, owner.clientId, owner.itemId, version, hash, pageHash, checkedAt, scopedActor])
}

beforeAll(async () => {
  state.pg = await PGlite.create()
  await state.pg.exec(`
    create role aeo_app bypassrls;
    create table accounts(id uuid primary key);
    create table profiles(id uuid primary key, account_id uuid not null references accounts(id),
      display_name text, deactivated_at timestamptz, unique (id, account_id));
    create table clients(id uuid primary key, account_id uuid not null references accounts(id), domain text, brand_name text, unique (id, account_id));
    create table client_domain_verifications(client_id uuid, account_id uuid, domain text, verified_at timestamptz,
      token text, last_checked_at timestamptz, last_outcome text);
    create table evidence_work_items(id uuid primary key, account_id uuid not null, client_id uuid not null,
      source_kind text not null default 'pulse-metric', edit_spec jsonb, title text not null, check_key text,
      updated_at timestamptz not null default now(),
      constraint evidence_work_items_edit_spec_check check (true));
    create table work_item_versions(id uuid primary key, account_id uuid not null, client_id uuid not null, work_item_id uuid not null,
      version_number int not null, draft_revision int not null, content_hash text not null, content jsonb not null,
      validation jsonb not null, submitter jsonb not null, submitted_at timestamptz not null,
      unique (account_id, client_id, work_item_id, id, content_hash),
      constraint work_item_versions_edit_spec_check check (true));
    create table work_item_decisions(id uuid primary key, account_id uuid, client_id uuid, work_item_id uuid, version_id uuid,
      content_hash text, decision text, actor_id uuid, actor jsonb, reason text, decided_at timestamptz);
  `)
  for (const file of [
    '043_delivery_attestations', '045_export_events', '089_site_edit_jobs', '090_site_edit_receipts',
    '091_site_edit_live_checks', '092_site_edit_revert_checks', '094_site_edit_live_check_aeo',
    '095_site_edit_meta_spec_kind', '096_site_edit_llms_txt_spec_kind', '125_delivery_verification',
  ]) {
    await state.pg.exec(readFileSync(`supabase/migrations/${file}.sql`, 'utf8'))
  }
  await q('insert into accounts values ($1), ($2)', [accountId, otherAccount])
  await q(`insert into profiles values ($1, $2, 'Editor', null), ($3, $4, null, null)`, [actorId, accountId, otherActor, otherAccount])
  await q("insert into clients values ($1, $2, $3, 'Bakery'), ($4, $2, $3, 'Other')", [clientId, accountId, pin.clientDomain, otherClient])
  await q(`insert into evidence_work_items (id, account_id, client_id, title, check_key, updated_at)
    values ($1, $2, $3, 'Bakery edit', 'c2_llms_txt', $4)`, [itemId, accountId, clientId, decisionTime])
})

beforeEach(async () => {
  state.fetchLivePage.mockReset()
  await state.pg!.exec(`
    delete from work_item_delivery_events where site_edit_live_check_id is not null;
    delete from site_edit_live_checks; delete from work_item_delivery_events; delete from work_item_export_events;
    delete from site_edit_receipts; delete from site_edit_job_events; delete from site_edit_jobs;
    delete from client_domain_verifications; update profiles set deactivated_at = null;
  `)
  await q('update clients set domain = $1 where id = $2', [pin.clientDomain, clientId])
  await q(`insert into client_domain_verifications (client_id, account_id, domain, verified_at)
    values ($1, $2, $3, now())`, [clientId, accountId, pin.verifiedDomain])
  await resetVersion()
})

afterAll(async () => { await state.pg?.close() })
afterEach(() => { vi.unstubAllEnvs() })

describe('delivery verification SQL', () => {
  it('reads the retained public version and keeps account, client and membership boundaries', async () => {
    expect(await readDeliveryVerification(scope)).toMatchObject({
      kind: 'ok', value: { version: { id: versionId, contentHash: hash, decision: { decision: 'approved' },
        submittedAt: expect.stringMatching(/Z$/) }, latestVersionId: versionId, activeAttestation: null,
      exportedAt: null, handoff: { state: 'none', receipt: null }, latestCheck: null },
    })
    for (const [foreign, result] of [
      [{ ...scope, actorId: otherActor }, 'denied'],
      [{ ...scope, accountId: otherAccount, actorId: otherActor }, 'not_found'],
      [{ ...scope, clientId: otherClient }, 'not_found'],
      [{ ...scope, itemId: randomUUID() }, 'not_found'],
      [{ ...scope, versionId: randomUUID() }, 'not_found'],
    ] as const) {
      expect(await readDeliveryVerification(foreign)).toEqual({ kind: result })
      expect(await recordDeliveryVerification(foreign, hash, check())).toEqual({ kind: result })
    }
    await exportVersion()
    await q('update profiles set deactivated_at = now() where id = $1', [actorId])
    expect(await readDeliveryVerification(scope)).toEqual({ kind: 'denied' })
    expect(await recordDeliveryVerification(scope, hash, check())).toEqual({ kind: 'denied' })
    expect(await checks()).toEqual([])
    expect(await events()).toEqual([])
  })

  it('reads export, manual attestation and the newest direct or job check without exposing private fields', async () => {
    const job = await handoff('sent')
    await legacyCheck(job, new Date(checkedAt.getTime() - 60_000))
    await exportVersion()
    expect((await attest()).kind).toBe('created')
    expect(await readDeliveryVerification(scope)).toMatchObject({
      kind: 'ok', value: { exportedAt: '2026-09-06T01:00:00.000000Z',
        activeAttestation: { provenance: 'self_reported', deliveredAt: '2026-09-07T00:00:00.000000Z', recordedAt: expect.stringMatching(/Z$/) },
        handoff: { state: 'sent', receipt: null }, latestCheck: { outcome: 'missing', structuredData: null } },
    })
    const prior = await events()
    expect(await recordDeliveryVerification(scope, hash, check('jsonld', 'found', { structuredData: { status: 'warn', message: 'Internal verdict' } })))
      .toEqual({ kind: 'recorded', outcome: 'found', verified: true, createdDelivery: false })
    expect(await events()).toEqual(prior)
    const read = await readDeliveryVerification(scope)
    expect(read.kind === 'ok' && read.value.latestCheck).toEqual({
      outcome: 'found', checkedAt: '2026-09-07T00:00:00.000000Z', structuredData: 'warn',
    })
    expect(JSON.stringify(read)).not.toContain('Internal verdict')
    await legacyCheck(job, checkedAt)
    expect(await readDeliveryVerification(scope)).toMatchObject({ kind: 'ok', value: { latestCheck: { outcome: 'missing' } } })
    await q(`update site_edit_live_checks set recorded_at = '2026-09-08T00:00:00Z' where checked_at = $1`, [checkedAt])
    const [last] = await q('select outcome from site_edit_live_checks where checked_at = $1 order by id desc limit 1', [checkedAt])
    expect(await readDeliveryVerification(scope)).toMatchObject({ kind: 'ok', value: { latestCheck: last } })
  })

  it.each([
    ['unknown', undefined, 'unknown', 'recorded'],
    ['claim', undefined, 'unknown', 'recorded'],
    ['failed', 'completed', 'failed', 'recorded'],
    ['sent', 'rejected', 'sent', 'ineligible'],
    ['failed', undefined, 'failed', 'ineligible'],
  ] as const)('reads %s handoff with receipt %s and checks its eligibility', async (event, receipt, state, result) => {
    await handoff(event, receipt)
    expect(await readDeliveryVerification(scope, checkedAt)).toMatchObject({
      kind: 'ok', value: { handoff: { state, receipt: receipt ? { status: receipt, completedAt: '2026-09-06T01:00:00.000000Z' } : null } },
    })
    expect((await recordDeliveryVerification(scope, hash, check())).kind).toBe(result)
    expect(await checks()).toHaveLength(result === 'recorded' ? 1 : 0)
    expect(await events()).toHaveLength(result === 'recorded' ? 1 : 0)
  })

  it.each(kinds)('records a matching %s check before creating a linked verified event', async kind => {
    await resetVersion(kind)
    if (kind === 'meta') await handoff('sent')
    else await exportVersion()
    const outcome = kind === 'jsonld_remove' ? 'missing' : 'found'
    expect(await recordDeliveryVerification(scope, hash, check(kind, outcome)))
      .toEqual({ kind: 'recorded', outcome, verified: true, createdDelivery: true })
    const [stored] = await checks()
    expect(stored).toMatchObject({ account_id: accountId, client_id: clientId, work_item_id: itemId, version_id: versionId,
      content_hash: hash, job_id: null, attestation_id: null, checked_at: checkedAt, actor_id: actorId, http_status: 200, page_sha256: pageHash })
    expect(await events()).toMatchObject([{ site_edit_job_id: null, site_edit_live_check_id: stored.id, destination: target(kind),
      kind: 'attest', provenance: 'verified_live', delivered_at: checkedAt, note: LIVE_CHECK_NOTES[kind], approval_decision_id: decisionId,
      request_id: expect.any(String) }])
    expect(await readDeliveryVerification(scope)).toMatchObject({ kind: 'ok', value: { activeAttestation: { provenance: 'verified_live' } } })
    const prior = await events()
    expect(await recordDeliveryVerification(scope, hash, check(kind, outcome, { checkedAt: new Date(checkedAt.getTime() + 60_000) })))
      .toEqual({ kind: 'recorded', outcome, verified: true, createdDelivery: false })
    expect(await events()).toEqual(prior)
    expect(await checks()).toHaveLength(2)
  })

  it.each([
    ['pre-approval', new Date(Date.parse(decisionTime) - 1)],
    ['future', new Date(Date.now() + 60_000)],
  ] as const)('rejects a %s check timestamp as ineligible without either insert', async (_label, at) => {
    await exportVersion()
    expect(await recordDeliveryVerification(scope, hash, check('jsonld', 'found', { checkedAt: at })))
      .toEqual({ kind: 'ineligible' })
    expect(await checks()).toEqual([])
    expect(await events()).toEqual([])
  })

  it('records an exact approval-boundary check and keeps its stored recording times at or after checkedAt', async () => {
    const boundary = new Date(decisionTime)
    await exportVersion()
    expect(await recordDeliveryVerification(scope, hash, check('jsonld', 'found', { checkedAt: boundary })))
      .toEqual({ kind: 'recorded', outcome: 'found', verified: true, createdDelivery: true })
    const [stored] = await checks()
    const [event] = await events()
    expect(stored).toMatchObject({ checked_at: boundary })
    expect(event).toMatchObject({ delivered_at: boundary, site_edit_live_check_id: stored.id })
    expect((stored.recorded_at as Date).getTime()).toBeGreaterThanOrEqual(boundary.getTime())
    expect((event.recorded_at as Date).getTime()).toBeGreaterThanOrEqual(boundary.getTime())
  })

  it('records a verified check for a long frozen URL and trims the event destination', async () => {
    const targetUrl = target('jsonld') + 'a'.repeat(550)
    await resetVersion('jsonld', 'approved', targetUrl)
    await exportVersion()
    vi.stubEnv('FEATURE_DELIVERY_VERIFICATION', '1')
    expect(await recordDeliveryVerification(scope, hash, check('jsonld', 'found', { targetUrl })))
      .toEqual({ kind: 'recorded', outcome: 'found', verified: true, createdDelivery: true })
    const stored = await checks()
    expect(stored).toMatchObject([{ job_id: null, attestation_id: null, outcome: 'found' }])
    expect(await events()).toMatchObject([{
      provenance: 'verified_live', site_edit_live_check_id: stored[0].id, destination: targetUrl.slice(0, 500),
    }])
    expect(await readHandoff(scope)).toMatchObject({ kind: 'ok', job: null, liveCheck: { outcome: 'found', attested: true } })
  })

  it.each(['found', 'missing', 'fetch_failed'] as const)(
    'keeps a direct %s check in the shared store but returns a jobless handoff wire view its decoder accepts',
    async outcome => {
      vi.stubEnv('FEATURE_DELIVERY_VERIFICATION', '1')
      await exportVersion()
      expect(await recordDeliveryVerification(scope, hash, check('jsonld', outcome))).toMatchObject({
        kind: 'recorded',
        outcome,
      })
      expect(await readHandoff(scope)).toMatchObject({ kind: 'ok', job: null, liveCheck: { outcome } })

      const response = await readAuthenticatedHandoff(clientId, itemId, versionId)
      expect(response.status).toBe(200)
      const body = await response.json() as { handoff: Record<string, unknown> }
      expect(decodeHandoff(body)).toEqual(body.handoff)
      expect(body.handoff).toMatchObject({
        jobId: null,
        liveCheck: null,
        canCheck: false,
        checkBlock: 'not_open',
      })
    },
  )

  it.each(kinds)('records a loaded mismatch and a failed fetch for %s without verifying either', async kind => {
    await resetVersion(kind)
    await exportVersion()
    const mismatch = kind === 'jsonld_remove' ? 'found' : 'missing'
    expect(await recordDeliveryVerification(scope, hash, check(kind, mismatch)))
      .toEqual({ kind: 'recorded', outcome: mismatch, verified: false, createdDelivery: false })
    expect(await recordDeliveryVerification(scope, hash, check(kind, 'fetch_failed', { checkedAt: new Date(checkedAt.getTime() + 60_000) })))
      .toEqual({ kind: 'recorded', outcome: 'fetch_failed', verified: false, createdDelivery: false })
    expect(await checks()).toHaveLength(2)
    expect(await events()).toEqual([])
  })

  it('revalidates frozen identity and requires route evidence for that exact version', async () => {
    expect(await recordDeliveryVerification(scope, hash, check())).toEqual({ kind: 'ineligible' })
    await exportVersion()
    for (const [supplied, result] of [
      [pageHash, check()], [hash, check('meta')], [hash, check('jsonld', 'found', { targetUrl: 'https://www.bakery.hk/new' })],
    ] as const) {
      expect(await recordDeliveryVerification(scope, supplied, result)).toEqual({ kind: 'ineligible' })
    }
    const latest = randomUUID()
    const newer = await seedVersion('jsonld', latest, 2)
    expect(await recordDeliveryVerification(scope, hash, check())).toEqual({ kind: 'ineligible' })
    expect(await recordDeliveryVerification({ ...scope, versionId: latest }, newer.hash, check())).toEqual({ kind: 'ineligible' })
    expect(await readDeliveryVerification({ ...scope, versionId: latest })).toMatchObject({
      kind: 'ok', value: { latestVersionId: latest, exportedAt: null, activeAttestation: null, latestCheck: null },
    })
    expect(await checks()).toEqual([])
    expect(await events()).toEqual([])
  })

  it.each([[null, 'approved'], ['jsonld', ''], ['jsonld', 'changes_requested']] as const)(
    'blocks an edit spec %s with decision %s', async (kind, decision) => {
      await resetVersion(kind, decision)
      await exportVersion()
      expect(await recordDeliveryVerification(scope, hash, check())).toEqual({ kind: 'ineligible' })
      expect(await checks()).toEqual([])
      expect(await events()).toEqual([])
    },
  )

  it('blocks a withdrawn-only delivery and accepts a remaining export', async () => {
    const manual = await attest()
    if (manual.kind !== 'created') throw new Error('Expected manual attestation')
    expect((await withdraw(manual.value.eventId)).kind).toBe('created')
    expect(await readDeliveryVerification(scope)).toMatchObject({ kind: 'ok', value: { activeAttestation: null } })
    expect(await recordDeliveryVerification(scope, hash, check())).toEqual({ kind: 'ineligible' })
    expect(await checks()).toEqual([])
    expect(await events()).toHaveLength(2)
    await exportVersion()
    expect(await recordDeliveryVerification(scope, hash, check())).toMatchObject({ kind: 'recorded', createdDelivery: true })
    expect(await events()).toHaveLength(3)
  })

  it('rejects stale domain pins and verification loss before inserting rows', async () => {
    await exportVersion()
    expect(await recordDeliveryVerification(scope, hash, check('jsonld', 'found', { pin: { ...pin, verifiedDomain: 'other.example' } })))
      .toEqual({ kind: 'domain_unverified' })
    await q('update clients set domain = $1 where id = $2', ['other.example', clientId])
    expect(await recordDeliveryVerification(scope, hash, check())).toEqual({ kind: 'domain_unverified' })
    await q('update clients set domain = $1 where id = $2', [pin.clientDomain, clientId])
    await q('update client_domain_verifications set verified_at = null where account_id = $1', [accountId])
    expect(await recordDeliveryVerification(scope, hash, check())).toEqual({ kind: 'domain_unverified' })
    expect(await checks()).toEqual([])
    expect(await events()).toEqual([])
  })

  it('applies the 60-second boundary across legacy job checks', async () => {
    const job = await handoff('sent')
    await legacyCheck(job, new Date(checkedAt.getTime() - 59_999))
    expect(await recordDeliveryVerification(scope, hash, check())).toEqual({ kind: 'too_soon' })
    expect(await checks()).toHaveLength(1)
    expect(await events()).toEqual([])
    expect((await recordDeliveryVerification(scope, hash, check('jsonld', 'found', { checkedAt: new Date(checkedAt.getTime() + 1) }))).kind)
      .toBe('recorded')
  })

  it.each(['member', 'receipt'] as const)('refuses a %s check when the client domain changes during the fetch', async trigger => {
    vi.stubEnv('FEATURE_DELIVERY_VERIFICATION', '1')
    const job = trigger === 'member' ? await handoff('sent') : await handoff('claim', 'completed')
    state.fetchLivePage.mockImplementationOnce(async () => {
      await q('update clients set domain = $1 where id = $2', ['new.example', clientId])
      return { outcome: 'found', httpStatus: 200, pageSha256: pageHash, checkedAt }
    })
    if (trigger === 'member') {
      const request = new Request('https://aiso.example/handoff/live-check', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ contentHash: hash }),
      })
      const response = await checkAuthenticatedLivePage(clientId, itemId, versionId, request)
      expect(response.status).toBe(409)
      expect(await response.json()).toEqual({ error: 'HANDOFF_DOMAIN_UNVERIFIED' })
    } else {
      await expect(autoCheckAfterReceipt(job, accountId)).resolves.toBeUndefined()
    }
    expect(state.fetchLivePage).toHaveBeenCalledTimes(1)
    expect(await checks()).toEqual([])
    expect(await events()).toEqual([])
  })

  it('requires a matching, still-verified pin for both ledgers with the flag on', async () => {
    vi.stubEnv('FEATURE_DELIVERY_VERIFICATION', '1')
    await handoff('sent')
    for (const badPin of [undefined, { ...pin, clientDomain: pin.verifiedDomain }, { ...pin, verifiedDomain: 'other.example' }]) {
      expect(await recordLiveCheck(scope, hash, { ...check(), pin: badPin }))
        .toEqual({ kind: 'domain_unverified' })
    }
    await q('update client_domain_verifications set verified_at = null where account_id = $1', [accountId])
    expect(await recordLiveCheck(scope, hash, check())).toEqual({ kind: 'domain_unverified' })
    expect(await checks()).toEqual([])
    expect(await events()).toEqual([])
  })

  it('requires the full frozen target and edit kind before recording either ledger with the flag on', async () => {
    vi.stubEnv('FEATURE_DELIVERY_VERIFICATION', '1')
    await handoff('sent')
    expect(await recordLiveCheck(scope, hash, check('jsonld', 'found', { targetUrl: target('jsonld') + 'different' })))
      .toEqual({ kind: 'ineligible' })
    expect(await recordLiveCheck(scope, hash, check('meta'))).toEqual({ kind: 'ineligible' })
    expect(await checks()).toEqual([])
    expect(await events()).toEqual([])
  })

  it('records a stale claim only with the flag on', async () => {
    const job = await handoff('claim')
    vi.stubEnv('FEATURE_DELIVERY_VERIFICATION', '0')
    expect(await recordLiveCheck(scope, hash, check())).toEqual({ kind: 'ineligible' })
    expect(await checks()).toEqual([])
    expect(await events()).toEqual([])
    vi.stubEnv('FEATURE_DELIVERY_VERIFICATION', '1')
    expect(await recordLiveCheck(scope, hash, check())).toMatchObject({ kind: 'recorded', attested: true })
    expect(await checks()).toMatchObject([{ job_id: job, outcome: 'found', attestation_id: expect.any(String) }])
    expect(await events()).toMatchObject([{ site_edit_job_id: job, provenance: 'verified_live' }])
  })

  it.each(['fresh claim', 'failed', 'rejected', 'newer claim', 'no job'])('keeps a %s handoff ineligible with the flag on', async scenario => {
    vi.stubEnv('FEATURE_DELIVERY_VERIFICATION', '1')
    const now = new Date().toISOString()
    if (scenario === 'fresh claim') await handoff('claim', undefined, now)
    if (scenario === 'failed') await handoff('failed')
    if (scenario === 'rejected') await handoff('claim', 'rejected')
    if (scenario === 'newer claim') {
      const job = await handoff('sent')
      await q(`insert into site_edit_job_events (account_id, job_id, seq, kind, actor_id, created_at)
        values ($1, $2, 2, 'claim', $3, $4)`, [accountId, job, actorId, now])
    }
    expect(await recordLiveCheck(scope, hash, check())).toEqual({ kind: 'ineligible' })
    expect(await checks()).toEqual([])
    expect(await events()).toEqual([])
  })

  it.each([true, false])('shares cooldown across overlapping direct and handoff writes (direct locks first: %s)', async directFirst => {
    vi.stubEnv('FEATURE_DELIVERY_VERIFICATION', '1')
    const job = await handoff('sent', 'completed')
    const direct = () => recordDeliveryVerification(scope, hash, check('jsonld', 'missing'))
    const legacy = () => recordLiveCheck(scope, hash, { ...check(), trigger: 'receipt' })
    const [first, second] = directFirst ? await overlap(direct, legacy) : await overlap(legacy, direct)
    expect(first.kind).toBe('recorded')
    expect(second).toEqual({ kind: 'too_soon' })
    expect(await checks()).toMatchObject([{ job_id: directFirst ? null : job }])
    expect(await events()).toHaveLength(directFirst ? 0 : 1)
    expect(await readHandoff(scope)).toMatchObject({
      kind: 'ok', liveCheck: {
        outcome: directFirst ? 'missing' : 'found', attested: !directFirst, checkedAt: '2026-09-07T00:00:00.000000Z',
      },
    })

    const repeat = directFirst ? recordLiveCheck : recordDeliveryVerification
    const beforeBoundary = new Date(checkedAt.getTime() + LIVE_CHECK_SPACING_MS - 1)
    expect(await repeat(scope, hash, check('jsonld', 'missing', { checkedAt: beforeBoundary }))).toEqual({ kind: 'too_soon' })
    expect(await checks()).toHaveLength(1)
    const boundary = new Date(checkedAt.getTime() + LIVE_CHECK_SPACING_MS)
    expect((await repeat(scope, hash, check('jsonld', 'missing', { checkedAt: boundary }))).kind).toBe('recorded')
    expect(await checks()).toHaveLength(2)
    expect(await events()).toHaveLength(directFirst ? 0 : 1)
    expect(await readHandoff(scope)).toMatchObject({
      kind: 'ok', liveCheck: { outcome: 'missing', attested: false, checkedAt: '2026-09-07T00:01:00.000000Z' },
    })
  })

  it.each([undefined, '0', '1 '])('keeps job-only reads and unrestricted legacy writes with flag %s', async flag => {
    vi.stubEnv('FEATURE_DELIVERY_VERIFICATION', flag)
    const job = await handoff('sent')
    expect((await recordDeliveryVerification(scope, hash, check('jsonld', 'missing'))).kind).toBe('recorded')
    expect(await readHandoff(scope)).toMatchObject({ kind: 'ok', liveCheck: null })
    expect(await recordLiveCheck(scope, hash, check())).toEqual({
      kind: 'recorded', outcome: 'found', attested: true, alreadyAttested: false,
    })
    const oneMillisecondLater = new Date(checkedAt.getTime() + 1)
    expect(await recordLiveCheck(scope, hash, check('jsonld', 'found', { checkedAt: oneMillisecondLater }))).toEqual({
      kind: 'recorded', outcome: 'found', attested: false, alreadyAttested: true,
    })
    expect((await checks()).filter(row => row.job_id === job)).toHaveLength(2)
    expect(await events()).toHaveLength(1)
    expect(await readHandoff(scope)).toMatchObject({
      kind: 'ok', liveCheck: { outcome: 'found', attested: false, checkedAt: '2026-09-07T00:00:00.001000Z' },
    })
  })

  it.each([0, 59_999])('resolves overlapping attempts %d ms apart to one check', async offset => {
    await exportVersion()
    const [first, second] = await overlap(
      () => recordDeliveryVerification(scope, hash, check()),
      () => recordDeliveryVerification(scope, hash, check('jsonld', 'found', { checkedAt: new Date(checkedAt.getTime() + offset) })),
    )
    expect(first.kind).toBe('recorded')
    expect(second).toEqual({ kind: 'too_soon' })
    expect(await checks()).toHaveLength(1)
    expect(await events()).toHaveLength(1)
  })

  it.each([true, false])('preserves one active event in a manual race (manual locks first: %s)', async manualFirst => {
    await exportVersion()
    const verify = () => recordDeliveryVerification(scope, hash, check())
    const [manual, verification] = await (manualFirst
      ? overlap(attest, verify)
      : overlap(verify, attest).then(([result, manual]) => [manual, result] as const))
    expect(manual.kind).toBe(manualFirst ? 'created' : 'conflict')
    expect(verification).toMatchObject({ kind: 'recorded', verified: true, createdDelivery: !manualFirst })
    expect(await checks()).toHaveLength(1)
    expect(await events()).toMatchObject([{ provenance: manualFirst ? 'self_reported' : 'verified_live' }])
  })

  it.each([true, false])('rechecks withdrawal in lock order (withdrawal locks first: %s)', async withdrawalFirst => {
    const manual = await attest()
    if (manual.kind !== 'created') throw new Error('Expected manual attestation')
    const retract = () => withdraw(manual.value.eventId)
    const verify = () => recordDeliveryVerification(scope, hash, check())
    const [withdrawal, verification] = await (withdrawalFirst
      ? overlap(retract, verify)
      : overlap(verify, retract).then(([result, withdrawal]) => [withdrawal, result] as const))
    expect(withdrawal.kind).toBe('created')
    expect(verification).toEqual(withdrawalFirst
      ? { kind: 'ineligible' }
      : { kind: 'recorded', outcome: 'found', verified: true, createdDelivery: false })
    expect(await checks()).toHaveLength(withdrawalFirst ? 0 : 1)
    expect(await events()).toHaveLength(2)
    expect(await readDeliveryVerification(scope)).toMatchObject({ kind: 'ok', value: { activeAttestation: null } })
  })

  it('rolls back the whole write if either ledger insert fails', async () => {
    await exportVersion()
    await expect(recordDeliveryVerification(scope, hash, check('jsonld', 'found', { httpStatus: 503 }))).rejects.toThrow()
    expect(await checks()).toEqual([])
    expect(await events()).toEqual([])
    await state.pg!.exec(`alter table work_item_delivery_events add constraint test_reject_verified check (provenance <> 'verified_live')`)
    try {
      await expect(recordDeliveryVerification(scope, hash, check())).rejects.toThrow()
      expect(await checks()).toEqual([])
      expect(await events()).toEqual([])
    } finally {
      await state.pg!.exec('alter table work_item_delivery_events drop constraint test_reject_verified')
    }
  })

  it('denies app-role updates and deletes on both ledgers', async () => {
    await exportVersion()
    await state.pg!.exec('grant select on profiles, clients, evidence_work_items, work_item_versions, work_item_decisions, client_domain_verifications to aeo_app; grant update on profiles, clients, evidence_work_items, client_domain_verifications to aeo_app; set role aeo_app')
    try {
      expect(await recordDeliveryVerification(scope, hash, check())).toMatchObject({ kind: 'recorded', createdDelivery: true })
      for (const table of ['site_edit_live_checks', 'work_item_delivery_events']) {
        for (const sql of [`update ${table} set recorded_at = now()`, `delete from ${table}`]) {
          await expect(q(sql)).rejects.toMatchObject({ code: '42501' })
        }
      }
    } finally {
      await state.pg!.exec('reset role')
    }
    expect(await checks()).toHaveLength(1)
    expect(await events()).toHaveLength(1)
  })

  it('lets a database read error propagate', async () => {
    await state.pg!.exec('create role verification_read_denied; set role verification_read_denied')
    try {
      await expect(readDeliveryVerification(scope)).rejects.toMatchObject({ code: '42501' })
    } finally {
      await state.pg!.exec('reset role; drop role verification_read_denied')
    }
  })

  it('lists confirmed then later not_matched for the real task query while delivered and never crosses scope', async () => {
    vi.stubEnv('FEATURE_DELIVERY_VERIFICATION', '1')
    await resetVersion('jsonld_remove')
    expect((await attest()).kind).toBe('created')
    expect(await recordDeliveryVerification(scope, hash, check('jsonld_remove', 'missing')))
      .toEqual({ kind: 'recorded', outcome: 'missing', verified: true, createdDelivery: false })

    expect(await listTasks(accountId, clientId)).toMatchObject([{
      id: itemId,
      title: 'Bakery edit',
      status: 'delivered',
      versionNumber: 1,
      verification: { state: 'confirmed', checkedAt: checkedAt.toISOString() },
    }])

    const later = new Date(checkedAt.getTime() + LIVE_CHECK_SPACING_MS)
    expect(await recordDeliveryVerification(scope, hash, check('jsonld_remove', 'found', { checkedAt: later })))
      .toEqual({ kind: 'recorded', outcome: 'found', verified: false, createdDelivery: false })
    expect(await listTasks(accountId, clientId)).toMatchObject([{
      id: itemId,
      status: 'delivered',
      verification: { state: 'not_matched', checkedAt: later.toISOString() },
    }])
    expect(await events()).toMatchObject([{ kind: 'attest', provenance: 'self_reported' }])

    const otherItem = randomUUID()
    const foreignItem = randomUUID()
    const foreignClient = randomUUID()
    await q(`insert into clients (id, account_id, domain, brand_name)
      values ($1, $2, 'https://foreign.example/', 'Foreign')`, [foreignClient, otherAccount])
    try {
      await seedScopedTask({ accountId, clientId: otherClient, itemId: otherItem })
      await seedScopedTask({ accountId: otherAccount, clientId: foreignClient, itemId: foreignItem })
      expect((await listTasks(accountId, clientId)).map(row => row.id)).toEqual([itemId])
      expect((await listTasks(accountId, otherClient)).map(row => row.id)).toEqual([otherItem])
      expect((await listTasks(otherAccount, foreignClient)).map(row => row.id)).toEqual([foreignItem])
    } finally {
      const extraItems = [otherItem, foreignItem]
      await q('delete from site_edit_live_checks where work_item_id = any($1::uuid[])', [extraItems])
      await q('delete from work_item_decisions where work_item_id = any($1::uuid[])', [extraItems])
      await q('delete from work_item_versions where work_item_id = any($1::uuid[])', [extraItems])
      await q('delete from evidence_work_items where id = any($1::uuid[])', [extraItems])
      await q('delete from clients where id = $1', [foreignClient])
    }
  })
})
