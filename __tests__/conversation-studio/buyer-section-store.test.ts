import { PGlite } from '@electric-sql/pglite'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import type { Inspection } from '@/lib/conversation-studio/page-inspection'
import {
  approveImprovement,
  approveSection,
  chooseSectionSource,
  claimSectionRewrite,
  finishSectionRewrite,
  listImprovements,
  refreshReplacementDraft,
  startSectionReplacement,
  readImprovement,
  recordCheck,
  recordSectionCheck,
  saveSection,
  startImprovement,
} from '@/lib/conversation-studio/page-improvements'

const dbState = vi.hoisted(() => ({ pg: null as PGlite | null }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/db', () => ({
  db:
    () =>
    async (parts: TemplateStringsArray, ...values: unknown[]) =>
      (
        await dbState.pg!.query(
          parts.reduce((query, part, i) => query + (i ? `$${i}` : '') + part, ''),
          values,
        )
      ).rows,
}))

const scope = { accountId: randomUUID(), clientId: randomUUID() }
const foreign = { accountId: randomUUID(), clientId: randomUUID() }
const actor = randomUUID(),
  oldId = randomUUID(),
  approved116 = randomUUID()
const target = 'https://studio.example/buy',
  source = 'https://studio.example/offer'
const draft = { answer: 'The weekend trial costs HK$40.', linkLabel: 'Book a trial' }
const revision = { ...draft, answer: 'Reserve your weekend trial for HK$40.' }
const inspection: Inspection = {
  target,
  source,
  discovery: 'manual',
  heading: 'Weekend trial',
  facts: [draft.answer],
  existing: [],
  covered: [],
  findings: [],
  section: {
    placement: { heading: 'Weekend trial' },
    passages: [draft.answer],
    linkLabel: draft.linkLabel,
    reuseLink: false,
  },
}
const read = async (id: string) => (await readImprovement(scope, id))!
async function start(details: Inspection = inspection) {
  const id = randomUUID()
  await startImprovement(scope, id, 'trials', 'What does a trial cost?', details)
  return read(id)
}
const migration = (name: string) => readFileSync(`supabase/migrations/${name}`, 'utf8')

beforeAll(async () => {
  const pg = (dbState.pg = await PGlite.create())
  await pg.exec(`create role aeo_app bypassrls;
    create table clients (id uuid, account_id uuid, status text, unique (id, account_id)); grant select on clients to aeo_app;`)
  await pg.query("insert into clients values ($1,$2,'active'), ($3,$4,'active')", [
    scope.clientId,
    scope.accountId,
    foreign.clientId,
    foreign.accountId,
  ])
  await pg.exec(migration('115_studio_page_improvements.sql'))
  // A verified 115 row must survive the schema extension without a backfill.
  await pg.query(
    `insert into studio_page_improvements(id,client_id,account_id,goal,question,inspection,selection,approved_text,approved_at,approved_by,check_status,checked_at,first_verified_at)
    values ($1,$2,$3,'trials','Original?', $4,0,'Original answer',now(),$5,'found',now(),now())`,
    [oldId, scope.clientId, scope.accountId, JSON.stringify({ target, source, findings: [] }), actor],
  )
  await pg.exec(migration('116_studio_buyer_sections.sql'))
  await pg.query(
    `insert into studio_page_improvements(id,client_id,account_id,goal,question,inspection,draft_section,approved_section,selection,approved_text,approved_at,approved_by,section_check,check_status,checked_at,first_verified_at)
    values ($1,$2,$3,'trials','What does the trial cost?',$4,$5,$5,0,$6,'2026-01-01',$7,'found','found','2026-01-02T00:00Z','2026-01-02T00:00Z')`,
    [
      approved116,
      scope.clientId,
      scope.accountId,
      JSON.stringify(inspection),
      JSON.stringify(draft),
      draft.answer,
      actor,
    ],
  )
  await pg.exec(migration('117_studio_offer_reviews.sql'))
  await pg.exec('create table outcome_events(account_id uuid,client_id uuid,kind text,page_url text,occurred_at timestamptz,sessions integer,conversions integer)')
  await pg.exec(migration('118_studio_goal_results.sql'))
  await pg.exec('set role aeo_app')
})
afterAll(async () => {
  await dbState.pg?.close()
})

const changed = { state: 'changed' as const, passages: ['The weekend trial costs HK$55.'] }
const replacement = (id: string, passages = changed.passages): Inspection => ({
  ...inspection,
  section: { ...inspection.section!, passages },
  replaces: { id, answer: draft.answer },
})

async function changedParent() {
  const item = await start()
  await approveSection(scope, item, draft, actor)
  await recordSectionCheck(scope, await read(item.id), 'found', changed)
  return read(item.id)
}

it('preserves a pre-117 section approval and its original verified date', async () => {
  const prior = await read(approved116)
  expect(prior).toMatchObject({
    offer_review: null,
    replaces_id: null,
    replacement_id: null,
    approved_section: draft,
    section_check: 'found',
  })
  expect(prior.first_verified_at?.toISOString()).toBe('2026-01-02T00:00:00.000Z')
  await recordSectionCheck(scope, prior, 'found', changed)
  expect((await read(prior.id)).first_verified_at).toEqual(prior.first_verified_at)
})

it('requires a current offer and full landing page to start the verification clock', async () => {
  const item = await changedParent()
  expect(item).toMatchObject({
    offer_review: changed,
    section_check: 'found',
    check_status: 'found',
    first_verified_at: null,
  })
  expect((await listImprovements(scope)).find((r) => r.id === item.id)).toMatchObject({
    offer_state: 'changed',
    section_check: 'found',
    replaces_id: null,
  })
  for (const state of ['unavailable', 'unresolved'] as const) {
    await recordSectionCheck(scope, await read(item.id), 'found', { state })
    expect(await read(item.id)).toMatchObject({ first_verified_at: null, offer_review: { state } })
  }
  await recordSectionCheck(scope, await read(item.id), 'oldAnswerPresent', { state: 'current' })
  expect(await read(item.id)).toMatchObject({
    section_check: 'oldAnswerPresent',
    check_status: 'missing',
    first_verified_at: null,
  })
  await recordSectionCheck(scope, await read(item.id), 'found', { state: 'current' })
  const anchor = (await read(item.id)).first_verified_at
  expect(anchor).toBeInstanceOf(Date)
  await expect(recordSectionCheck(scope, item, 'missing', changed)).rejects.toThrow('CONFLICT')
  await recordSectionCheck(scope, await read(item.id), 'unavailable', changed)
  expect(await read(item.id)).toMatchObject({
    first_verified_at: anchor,
    section_check: 'unavailable',
    offer_review: changed,
  })
})

it('links concurrent and repeated replacement requests to the same child, preserving the parent', async () => {
  const verified = await start()
  await approveSection(scope, verified, draft, actor)
  await recordSectionCheck(scope, await read(verified.id), 'found', { state: 'current' })
  await recordSectionCheck(scope, await read(verified.id), 'found', changed)
  const parent = await read(verified.id)
  const details = replacement(parent.id)
  const ids = [randomUUID(), randomUUID()]
  const [first, second] = await Promise.all(
    ids.map((id) => startSectionReplacement(scope, parent, id, details)),
  )
  expect(ids).toContain(first)
  expect(first).toBe(second)
  expect(await startSectionReplacement(scope, parent, randomUUID(), details)).toBe(first)
  const child = await read(first)
  expect(child).toMatchObject({
    replaces_id: parent.id,
    replacement_id: null,
    inspection: details,
    approved_section: null,
    first_verified_at: null,
  })
  expect(await read(parent.id)).toMatchObject({
    approved_section: draft,
    first_verified_at: parent.first_verified_at,
    replacement_id: first,
    revision: parent.revision + 1,
  })
  expect((await listImprovements(scope)).find((r) => r.id === first)).toMatchObject({
    replaces_id: parent.id,
    offer_state: null,
    section_check: null,
  })
  expect(await readImprovement(foreign, first)).toBeUndefined()
  await expect(startSectionReplacement(foreign, parent, randomUUID(), details)).rejects.toThrow('CONFLICT')
})

it('rejects stale, unapproved, cross-scope, mismatched and colliding replacements without advancing the parent', async () => {
  const parent = await changedParent()
  const details = replacement(parent.id)
  const id = randomUUID()
  await expect(
    startSectionReplacement(scope, { ...parent, revision: parent.revision - 1 }, id, details),
  ).rejects.toThrow('CONFLICT')
  await expect(
    startSectionReplacement({ ...scope, clientId: foreign.clientId }, parent, id, details),
  ).rejects.toThrow('CONFLICT')
  for (const mismatched of [
    { ...details, source: target },
    { ...details, target: source },
    replacement(parent.id, ['Other terms']),
    replacement(randomUUID()),
    { ...details, replaces: { id: parent.id, answer: 'Different approved words' } },
  ]) {
    await expect(startSectionReplacement(scope, parent, id, mismatched)).rejects.toThrow('CONFLICT')
  }
  await expect(startSectionReplacement(scope, parent, oldId, details)).rejects.toThrow('CONFLICT')
  expect(await readImprovement(scope, id)).toBeUndefined()
  expect(await read(parent.id)).toMatchObject({ revision: parent.revision, replacement_id: null })
  await recordSectionCheck(scope, parent, 'found', { state: 'current' })
  await expect(startSectionReplacement(scope, await read(parent.id), id, details)).rejects.toThrow('CONFLICT')
  const unapproved = await start()
  await expect(startSectionReplacement(scope, unapproved, id, replacement(unapproved.id))).rejects.toThrow(
    'CONFLICT',
  )
})

it('refreshes the existing child and prevents a late rewrite from restoring stale terms', async () => {
  const parent = await changedParent()
  const details = replacement(parent.id)
  details.section!.warning = 'terms'
  const childId = await startSectionReplacement(scope, parent, randomUUID(), details)
  const child = await read(childId)
  const request = randomUUID()
  await saveSection(scope, child, revision)
  const saved = await read(childId)
  expect(await claimSectionRewrite(scope, saved, request, 'en')).toBe(true)
  const claimed = await read(childId)
  const latest = replacement(parent.id, ['Delivery fees may vary.'])
  latest.section!.warning = 'terms'
  await expect(refreshReplacementDraft(scope, saved, latest)).rejects.toThrow('CONFLICT')
  await expect(refreshReplacementDraft(foreign, claimed, latest)).rejects.toThrow('CONFLICT')
  for (const mismatched of [
    { ...latest, source: target },
    { ...latest, target: source },
    replacement(randomUUID()),
    { ...latest, replaces: { id: parent.id, answer: 'Other words' } },
  ]) {
    await expect(refreshReplacementDraft(scope, claimed, mismatched)).rejects.toThrow('CONFLICT')
  }
  await refreshReplacementDraft(scope, claimed, latest)
  await finishSectionRewrite(scope, saved, request, revision, 'done')
  const refreshed = await read(childId)
  expect(refreshed).toMatchObject({
    inspection: latest,
    draft_section: null,
    rewrite_state: null,
    rewrite_id: null,
    revision: claimed.revision + 1,
  })
  expect(await claimSectionRewrite(scope, refreshed, request, 'en')).toBe(false)
  expect(await read(parent.id)).toMatchObject({
    approved_section: draft,
    first_verified_at: parent.first_verified_at,
    replacement_id: childId,
    revision: parent.revision + 1,
  })
  await approveSection(scope, refreshed, revision, actor)
  await expect(refreshReplacementDraft(scope, await read(childId), details)).rejects.toThrow('CONFLICT')
})

it('enforces review shape, scope and immutable replacement identity in SQL', async () => {
  const parent = await changedParent()
  const pg = dbState.pg!
  for (const invalid of [
    {},
    { state: 'unknown' },
    { state: 'changed' },
    { state: 'changed', passages: [] },
    { state: 'changed', passages: [null] },
    { state: 'changed', passages: [1] },
    { state: 'changed', passages: [['nested']] },
    { state: 'changed', passages: [''] },
    { state: 'current', passages: ['extra'] },
    { state: 'changed', passages: ['x'], extra: true },
  ]) {
    await expect(
      pg.query('update studio_page_improvements set offer_review=$1 where id=$2', [
        JSON.stringify(invalid),
        parent.id,
      ]),
    ).rejects.toMatchObject({ code: '23514' })
  }
  await expect(
    pg.query(
      `insert into studio_page_improvements(id,client_id,account_id,goal,question,inspection,replaces_id)
    values($1,$2,$3,'trials','Question?',$4,$5)`,
      [randomUUID(), foreign.clientId, foreign.accountId, JSON.stringify(replacement(parent.id)), parent.id],
    ),
  ).rejects.toMatchObject({ code: '23503' })
  await expect(
    pg.query('update studio_page_improvements set replaces_id=null where id=$1', [parent.id]),
  ).rejects.toMatchObject({ code: '42501' })
})

it('preserves pre-migration approvals, checks and new single-finding approvals', async () => {
  const old = await read(oldId)
  expect(old).toMatchObject({
    approved_section: null,
    draft_section: null,
    section_check: null,
    rewrite_id: null,
    rewrite_state: null,
    check_status: 'found',
    approved_text: 'Original answer',
  })
  await recordCheck(scope, old, 'missing')
  expect((await read(oldId)).first_verified_at).toEqual(old.first_verified_at)
  await expect(recordSectionCheck(scope, await read(oldId), 'found', { state: 'current' })).rejects.toThrow(
    'CONFLICT',
  )
  const { section: _section, ...legacy } = inspection
  const item = await start(legacy)
  await expect(saveSection(scope, item, draft)).rejects.toThrow('CONFLICT')
  await approveImprovement(scope, item, 2, 'Approved finding', actor)
  expect(await read(item.id)).toMatchObject({
    selection: 2,
    approved_section: null,
    approved_text: 'Approved finding',
  })
})

it('saves an edited section, freezes the approved wording and records each partial result independently of first verification', async () => {
  const initial = await start()
  await saveSection(scope, initial, draft)
  await expect(approveSection(scope, initial, draft, actor)).rejects.toThrow('CONFLICT')
  await approveSection(scope, await read(initial.id), revision, actor)
  let item = await read(initial.id)
  expect(item).toMatchObject({
    draft_section: revision,
    approved_section: revision,
    selection: 0,
    approved_text: revision.answer,
    first_verified_at: null,
  })
  await expect(recordCheck(scope, item, 'found')).rejects.toThrow('CONFLICT')
  await expect(saveSection(scope, item, draft)).rejects.toThrow('CONFLICT')
  for (const status of ['answerOnly', 'linkOnly', 'placementMissing', 'missing', 'unavailable'] as const) {
    await recordSectionCheck(scope, item, status, { state: 'current' })
    item = await read(initial.id)
    expect(item).toMatchObject({
      section_check: status,
      check_status: status === 'unavailable' ? 'unavailable' : 'missing',
      first_verified_at: null,
    })
    expect(item.checked_at).toBeTruthy()
  }
  await recordSectionCheck(scope, item, 'found', { state: 'current' })
  const verified = await read(item.id)
  expect(verified.first_verified_at).toBeTruthy()
  await recordSectionCheck(scope, verified, 'linkOnly', { state: 'current' })
  expect((await read(item.id)).first_verified_at).toEqual(verified.first_verified_at)
})

it('resolves only a stored automatic choice once and replays the original intent after selection', async () => {
  const second = `${source}-b`
  const original: Inspection = {
    ...inspection,
    source: target,
    discovery: 'automatic',
    section: undefined,
    choices: [
      { url: source, label: 'Trial A' },
      { url: second, label: 'Trial B' },
    ],
  }
  const item = await start(original)
  const chosen: Inspection = { ...inspection, discovery: 'automatic', source: second }
  for (const altered of [
    { ...chosen, source: target },
    { ...chosen, target: source },
    { ...chosen, discovery: 'manual' as const },
  ]) {
    await expect(chooseSectionSource(scope, item, altered)).rejects.toThrow('CONFLICT')
  }
  await chooseSectionSource(scope, item, chosen)
  await expect(chooseSectionSource(scope, await read(item.id), chosen)).rejects.toThrow('CONFLICT')
  await startImprovement(scope, item.id, item.goal, item.question, original)
  expect((await read(item.id)).inspection).toEqual(chosen)
  await expect(startImprovement(scope, item.id, item.goal, item.question, inspection)).rejects.toThrow(
    'CONFLICT',
  )
  const manual = await start()
  await expect(
    startImprovement(scope, manual.id, manual.goal, manual.question, { ...inspection, source: second }),
  ).rejects.toThrow('CONFLICT')
})

it('claims a rewrite once, stores the typed baseline and rejects older ids after a later completed request', async () => {
  const item = await start(),
    first = randomUUID(),
    second = randomUUID()
  const race = await Promise.all(
    [first, first].map((id) => claimSectionRewrite(scope, item, id, 'zh-HK', draft)),
  )
  expect(race.sort()).toEqual([false, true])
  const pending = await read(item.id)
  expect(pending).toMatchObject({
    draft_section: draft,
    rewrite_state: 'claimed',
    rewrite_id: first,
    revision: 2,
  })
  expect(await claimSectionRewrite(scope, pending, second, 'zh-HK', revision)).toBe(false)
  await finishSectionRewrite(scope, item, first, null, 'allowance')
  const closed = await read(item.id)
  expect(closed).toMatchObject({ draft_section: draft, rewrite_state: 'allowance' })
  expect(await claimSectionRewrite(scope, closed, second, 'en')).toBe(true)
  await finishSectionRewrite(scope, closed, second, revision, 'done')
  const complete = await read(item.id)
  expect(complete).toMatchObject({ draft_section: revision, rewrite_state: 'done', rewrite_id: second })
  expect(await claimSectionRewrite(scope, complete, first, 'en', draft)).toBe(false)
  await finishSectionRewrite(scope, item, first, null, 'failed')
  expect(await read(item.id)).toEqual(complete)
  const rows = await dbState.pg!.query(
    'select language from studio_section_rewrite_requests where improvement_id=$1 order by language',
    [item.id],
  )
  expect(rows.rows).toEqual([{ language: 'en' }, { language: 'zh-HK' }])
})

it.each(['save', 'approve'] as const)(
  'preserves the owner’s %s while a provider completion is uncertain',
  async (action) => {
    const item = await start(),
      id = randomUUID()
    expect(await claimSectionRewrite(scope, item, id, 'en', draft)).toBe(true)
    const pending = await read(item.id)
    if (action === 'save') await saveSection(scope, pending, revision)
    else await approveSection(scope, pending, revision, actor)
    expect(await claimSectionRewrite(scope, await read(item.id), randomUUID(), 'en')).toBe(false)
    await finishSectionRewrite(scope, item, id, draft, 'done')
    const recovered = await read(item.id)
    expect(recovered).toMatchObject({
      draft_section: revision,
      approved_section: action === 'approve' ? revision : null,
      rewrite_id: null,
      rewrite_state: null,
    })
    expect(await claimSectionRewrite(scope, recovered, id, 'en')).toBe(false)
  },
)

it.each(['terms', 'failed'] as const)(
  'retains the typed draft after %s and does not replay the request',
  async (state) => {
    const item = await start(),
      id = randomUUID()
    await claimSectionRewrite(scope, item, id, 'en', draft)
    await finishSectionRewrite(scope, item, id, null, state)
    const current = await read(item.id)
    expect(current).toMatchObject({ draft_section: draft, rewrite_id: id, rewrite_state: state })
    expect(await claimSectionRewrite(scope, current, id, 'en')).toBe(false)
  },
)

it('enforces tenant and client scope, bounded JSON, immutable receipts and least-privilege updates', async () => {
  const item = await start(),
    id = randomUUID()
  for (const other of [
    foreign,
    { ...scope, clientId: foreign.clientId },
    { ...scope, accountId: foreign.accountId },
  ]) {
    expect(await readImprovement(other, item.id)).toBeUndefined()
    await expect(saveSection(other, item, draft)).rejects.toThrow('CONFLICT')
    await expect(approveSection(other, item, draft, actor)).rejects.toThrow('CONFLICT')
    expect(await claimSectionRewrite(other, item, id, 'en')).toBe(false)
  }
  const pg = dbState.pg!
  for (const invalid of [
    { answer: '', linkLabel: 'Book' },
    { answer: 'x'.repeat(1201), linkLabel: 'Book' },
    { answer: 'OK' },
    { answer: 'OK', linkLabel: null },
    { ...draft, extra: true },
  ]) {
    await expect(
      pg.query('update studio_page_improvements set draft_section=$2 where id=$1', [
        item.id,
        JSON.stringify(invalid),
      ]),
    ).rejects.toMatchObject({ code: '23514' })
  }
  await expect(
    pg.query('insert into studio_section_rewrite_requests values ($1,$2,$3,$4,$5)', [
      item.id,
      foreign.clientId,
      foreign.accountId,
      id,
      'en',
    ]),
  ).rejects.toMatchObject({ code: '23503' })
  await expect(pg.exec('delete from studio_section_rewrite_requests')).rejects.toMatchObject({
    code: '42501',
  })
  await expect(pg.exec("update studio_section_rewrite_requests set language='en'")).rejects.toMatchObject({
    code: '42501',
  })
  await expect(
    pg.query('update studio_page_improvements set goal=$2 where id=$1', [item.id, 'enquiries']),
  ).rejects.toMatchObject({ code: '42501' })
})
