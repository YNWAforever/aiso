import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { neon } from '@neondatabase/serverless'
import { savePitchBrief } from '@/lib/outreach/pitch-brief'
import {
  claimPitchDraftSlot, loadDismissedUrls, loadPitchDrafts, pitchDraftAttemptsUsed, savePitchDraft, setTargetDismissed, updatePitchDraft,
} from '@/lib/outreach/pitch-store'

/**
 * Pitch drafts and the weekly draft slot (122) against real Postgres. Unit tests prove the SQL text;
 * only the database proves that concurrent claims stop at the cap, that a redraft keeps a member
 * address and the pitched state, that dismissal belongs to the target (drafted or not) and stays
 * inside its account, and that the brief upsert bumps its version and stores text[].
 */

const sql = neon(process.env.TEST_DATABASE_URL!)
const ACCOUNT = 'd1220000-0000-4000-8000-000000000001'
const OTHER = 'd1220000-0000-4000-8000-000000000002'
const CLIENT = 'd1220000-0000-4000-8000-000000000003'
const SCOPE = { accountId: ACCOUNT, clientId: CLIENT }
const ACTOR = 'd1220000-0000-4000-8000-0000000000aa'
const WEEK = '2026-12-14' // a Monday
const URL_ = 'https://reviews.example/best-crm'
const draft = (over: Partial<Parameters<typeof savePitchDraft>[2]> = {}) => ({
  url: URL_, contactEmail: 'editor@reviews.example', contactSource: 'page' as const, contactFoundOn: URL_, subject: 'Hello',
  body: 'Body text', language: 'en' as const, usedClaims: ['fact'], briefVersion: 1, pageRead: true, model: 'm', costUsd: 0.001, ...over,
})

beforeAll(async () => {
  const [identity] = await sql`select current_setting('neon.project_id') as project`
  expect(identity.project).toBe(process.env.EXPECTED_NEON_PROJECT_ID)
})

beforeEach(async () => {
  await sql`delete from outreach_pitch_draft_slots where account_id in (${ACCOUNT}::uuid, ${OTHER}::uuid)`
  await sql`delete from outreach_pitch_drafts where account_id in (${ACCOUNT}::uuid, ${OTHER}::uuid)`
  await sql`delete from outreach_target_dismissals where account_id in (${ACCOUNT}::uuid, ${OTHER}::uuid)`
  await sql`delete from outreach_pitch_briefs where account_id in (${ACCOUNT}::uuid, ${OTHER}::uuid)`
  await sql`delete from clients where account_id in (${ACCOUNT}::uuid, ${OTHER}::uuid)`
  for (const account of [ACCOUNT, OTHER]) {
    await sql`delete from accounts where id = ${account}::uuid`
    await sql`insert into accounts (id, plan, status) values (${account}::uuid, 'pro', 'active')`
  }
  await sql`insert into clients (id, account_id, brand_name, domain, competitors)
            values (${CLIENT}::uuid, ${ACCOUNT}::uuid, 'C4 fixture', 'example.com', '{}'::text[])`
})

describe('claimPitchDraftSlot', () => {
  it('21 concurrent claims yield exactly 20 true', async () => {
    const grants = await Promise.all(Array.from({ length: 21 }, () => claimPitchDraftSlot(sql as never, SCOPE, WEEK)))
    expect(grants.filter(Boolean)).toHaveLength(20)
    expect(grants.filter(g => !g)).toHaveLength(1)
    const [row] = await sql`select claimed from outreach_pitch_draft_slots where client_id = ${CLIENT}::uuid and week_start = ${WEEK}::date`
    expect(row.claimed).toBe(20)
    expect(await pitchDraftAttemptsUsed(sql as never, SCOPE, WEEK)).toBe(20)
  })
})

describe('savePitchDraft', () => {
  it('a redraft keeps a member-typed address and the pitched state', async () => {
    await savePitchDraft(sql as never, SCOPE, draft())
    await updatePitchDraft(sql as never, SCOPE, ACTOR, URL_, { contactEmail: 'me@typed.example' })
    await updatePitchDraft(sql as never, SCOPE, ACTOR, URL_, { action: 'pitch' })
    const redraft = await savePitchDraft(sql as never, SCOPE, draft({ subject: 'New subject', contactEmail: 'other@found.example', briefVersion: 2 }))
    expect(redraft).toMatchObject({
      subject: 'New subject', briefVersion: 2, contactEmail: 'me@typed.example', contactSource: 'member', contactFoundOn: null,
      status: 'pitched', editedAt: null,
    })
    expect(redraft.pitchedAt).not.toBeNull()
    const [row] = await sql`select pitched_by from outreach_pitch_drafts where client_id = ${CLIENT}::uuid`
    expect(row.pitched_by).toBe(ACTOR)
    expect((await loadPitchDrafts(sql as never, SCOPE, [URL_])).size).toBe(1)
  })

  it('a redraft replaces a found address, and unpitch reverses the pitched state', async () => {
    await savePitchDraft(sql as never, SCOPE, draft())
    const next = await savePitchDraft(sql as never, SCOPE, draft({ contactEmail: 'new@found.example', contactSource: 'contact_page' }))
    expect(next).toMatchObject({ contactEmail: 'new@found.example', contactSource: 'contact_page' })
    await updatePitchDraft(sql as never, SCOPE, ACTOR, URL_, { action: 'pitch' })
    const back = await updatePitchDraft(sql as never, SCOPE, ACTOR, URL_, { action: 'unpitch' })
    expect(back).toMatchObject({ status: 'drafted', pitchedAt: null })
    const cleared = await updatePitchDraft(sql as never, SCOPE, ACTOR, URL_, { contactEmail: null })
    expect(cleared).toMatchObject({ contactEmail: null, contactSource: null, contactFoundOn: null })
    expect(cleared?.editedAt).not.toBeNull()
  })

  it('does not touch another account, and a miss is null', async () => {
    await savePitchDraft(sql as never, SCOPE, draft())
    expect(await updatePitchDraft(sql as never, { accountId: OTHER, clientId: CLIENT }, ACTOR, URL_, { action: 'pitch' })).toBeNull()
    expect(await updatePitchDraft(sql as never, SCOPE, ACTOR, 'https://nope.example/x', { action: 'pitch' })).toBeNull()
  })
})

describe('target dismissal', () => {
  const UNDRAFTED = 'https://never-drafted.example/list'

  it('dismissing a url with no draft records it, and restore clears it', async () => {
    await setTargetDismissed(sql as never, SCOPE, ACTOR, UNDRAFTED, true)
    expect(await loadDismissedUrls(sql as never, SCOPE, [UNDRAFTED, URL_])).toEqual(new Set([UNDRAFTED]))
    const [row] = await sql`select dismissed_at, dismissed_by from outreach_target_dismissals where client_id = ${CLIENT}::uuid and url = ${UNDRAFTED}`
    expect(row.dismissed_at).not.toBeNull()
    expect(row.dismissed_by).toBe(ACTOR)
    expect((await loadPitchDrafts(sql as never, SCOPE, [UNDRAFTED])).size).toBe(0)

    await setTargetDismissed(sql as never, SCOPE, ACTOR, UNDRAFTED, false)
    expect(await loadDismissedUrls(sql as never, SCOPE, [UNDRAFTED])).toEqual(new Set())
    const [restored] = await sql`select dismissed_at, dismissed_by from outreach_target_dismissals where client_id = ${CLIENT}::uuid and url = ${UNDRAFTED}`
    expect(restored).toMatchObject({ dismissed_at: null, dismissed_by: null })
  })

  it('another account cannot dismiss, restore or read it', async () => {
    const other = { accountId: OTHER, clientId: CLIENT }
    await setTargetDismissed(sql as never, SCOPE, ACTOR, UNDRAFTED, true)
    // The row exists: the conflict WHERE leaves it untouched.
    await setTargetDismissed(sql as never, other, ACTOR, UNDRAFTED, false)
    expect(await loadDismissedUrls(sql as never, SCOPE, [UNDRAFTED])).toEqual(new Set([UNDRAFTED]))
    expect(await loadDismissedUrls(sql as never, other, [UNDRAFTED])).toEqual(new Set())
    // No row yet: the composite FK refuses a brand that is not the account's.
    await expect(setTargetDismissed(sql as never, other, ACTOR, 'https://fresh.example/x', true)).rejects.toThrow()
    const rows = await sql`select 1 from outreach_target_dismissals where account_id = ${OTHER}::uuid`
    expect(rows).toHaveLength(0)
  })
})

describe('savePitchBrief', () => {
  it('twice bumps version to 2 and stores points as text[]', async () => {
    const brief = { offer: 'An offer', points: ['one', 'two'], signerName: 'Sam', signerRole: 'Founder', link: null }
    expect((await savePitchBrief(sql as never, SCOPE, ACTOR, brief)).version).toBe(1)
    const second = await savePitchBrief(sql as never, SCOPE, ACTOR, { ...brief, points: ['only'] })
    expect(second).toMatchObject({ version: 2, points: ['only'] })
    const [row] = await sql`select version, points, pg_typeof(points)::text as type from outreach_pitch_briefs where client_id = ${CLIENT}::uuid`
    expect(row).toMatchObject({ version: 2, points: ['only'], type: 'text[]' })
  })
})
