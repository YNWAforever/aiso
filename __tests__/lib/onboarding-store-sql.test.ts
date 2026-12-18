import { PGlite } from '@electric-sql/pglite'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { parseOnboardingInput } from '@/lib/onboarding/schema'
import { completeOnboarding, generateOnboardingSeed, resumeOnboardingQuestions } from '@/lib/onboarding/service'
import { callOpenRouter } from '@/lib/openrouter'
import { initializeOnboarding, readOnboardingScan, readVerifiedOnboardingContinuation } from '@/lib/onboarding/store'

const local = vi.hoisted(() => ({ pg: null as PGlite | null }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/openrouter', () => ({ callOpenRouter:vi.fn() }))
vi.mock('@/lib/db', () => {
  type Statement = { text: string; values: unknown[] }
  const tag = (parts: TemplateStringsArray, ...values: unknown[]) => {
    const text = parts.reduce((sql, part, i) => sql + (i ? `$${i}` : '') + part, '')
    return { text, values, then: (ok: (rows: unknown[]) => unknown, fail: (error: unknown) => unknown) =>
      local.pg!.query(text, values).then(result => result.rows).then(ok, fail) }
  }
  const transaction = (statements: Statement[]) => local.pg!.transaction(async tx => {
    const results = []
    for (const stmt of statements) results.push((await tx.query(stmt.text, stmt.values)).rows)
    return results
  })
  return { db: () => Object.assign(tag, { transaction }) }
})

const account = { accountId: '' }
const input = (fields: Record<string, unknown> = {}) => parseOnboardingInput({ intentKey: randomUUID(), brandName: 'Studio', ...fields })
const save = (fields: ReturnType<typeof input>) => initializeOnboarding(account, fields)
const rows = async (sql: string) => (await local.pg!.query<Record<string, unknown>>(sql, [account.accountId])).rows
const identity = () => rows('select display_name,aliases,revision from client_entities where account_id=$1')
const competitors = () => rows('select id,name,domains,aliases from competitors where account_id=$1 and archived_at is null order by name')

beforeAll(async () => {
  local.pg = await PGlite.create()
  await local.pg.exec(`create role aeo_app;
    create table accounts(id uuid primary key, trial_started_at timestamptz, trial_ends_at timestamptz);
    create table clients(id uuid primary key default gen_random_uuid(), account_id uuid references accounts,
      brand_name text, domain text, industry text, region text, description text, competitors text[], status text, created_at timestamptz default now());
    create table profiles(id uuid primary key, account_id uuid references accounts, unique(id,account_id));
    create table scans(id uuid primary key, account_id uuid references accounts, client_id uuid references clients,
      domain text, industry text, region text);
    create table prompt_bank(id uuid primary key default gen_random_uuid(), client_id uuid references clients,
      category text, question text, language text, market text, is_active boolean, source text, purpose text not null default 'monitor');`)
  for (const name of ['040_client_entities', '056_onboarding_progress', '061_competitors', '064_onboarding_intent_hash',
    '070_onboarding_recovery_intent_aliases', '114_onboarding_profile_limits']) {
    await local.pg.exec(readFileSync(`supabase/migrations/${name}.sql`, 'utf8'))
  }
})
afterAll(async () => { await local.pg?.close() })
beforeEach(async () => {
  account.accountId = randomUUID()
  await local.pg!.query('insert into accounts(id) values ($1)', [account.accountId])
})

describe('onboarding persistence in local PostgreSQL', () => {
  it('applies only the newest correction, including alias removal and a later addition', async () => {
    const original = input({ brandAliases: ['First'] })
    const { clientId } = (await save(original))!
    const correction = input({ clientId, brandName: 'Studio HK', brandAliases: ['學堂'] })
    const cleared = input({ clientId, brandName: 'Studio Hong Kong' })
    await save(correction)
    expect(await identity()).toEqual([{ display_name: 'Studio HK', aliases: ['學堂'], revision: 2 }])
    await save(cleared)
    await save(correction)
    await save(original)
    await expect(save({ ...correction, brandName: 'Conflicting retry' })).rejects.toThrow('ONBOARDING_INTENT_CONFLICT')
    expect(await identity()).toEqual([{ display_name: 'Studio Hong Kong', aliases: [], revision: 3 }])
    expect(await rows(`select c.brand_name, p.draft->>'brandName' as draft_name from clients c
      join onboarding_progress p on c.id=p.client_id and c.account_id=p.account_id where c.account_id=$1`))
      .toEqual([{ brand_name: 'Studio Hong Kong', draft_name: 'Studio Hong Kong' }])
    // The same brand and website can also be resumed from a tab without a client id.
    const added = input({ brandName: 'Studio Hong Kong', brandAliases: ['Studio'], description: 'Updated description' })
    expect((await save(added))?.clientId).toBe(clientId)
    expect(await identity()).toEqual([{ display_name: 'Studio Hong Kong', aliases: ['Studio'], revision: 4 }])
    expect(await rows('select description from clients where account_id=$1')).toEqual([{ description: 'Updated description' }])
  })

  it('keeps names managed in Settings when onboarding later changes the profile', async () => {
    const { clientId } = (await save(input({ brandAliases: ['First'] })))!
    const profile = randomUUID()
    await local.pg!.query('insert into profiles(id,account_id) values ($1,$2)', [profile, account.accountId])
    await local.pg!.query('update client_entities set updated_by=$2, revision=revision+1 where account_id=$1', [account.accountId, profile])
    await save(input({ clientId, brandName: 'Changed brand', brandAliases: ['Second'] }))
    expect(await identity()).toEqual([{ display_name: 'Studio', aliases: ['First'], revision: 2 }])
  })

  it('updates competitor websites and archives removed competitors while keeping their history', async () => {
    const initial = input({ competitors: ['Rival'], competitorDomains: [{ name: 'Rival', domain: 'old.test' }] })
    const { clientId } = (await save(initial))!
    const [first] = await competitors()
    const correction = input({ clientId, competitors: ['Rival'], competitorDomains: [{ name: 'Rival', domain: 'new.test' }] })
    await save(correction)
    expect(await competitors()).toEqual([{ ...first, domains: ['new.test'] }])
    await save(input({ clientId, competitors: ['Rival'] }))
    expect(await competitors()).toEqual([{ ...first, domains: [] }])
    await save(input({ clientId }))
    await save(initial)
    await save(correction)
    expect(await competitors()).toEqual([])
    expect(await rows('select id from competitors where account_id=$1 and archived_at is not null')).toEqual([{ id: first.id }])
    expect(await rows('select competitors from clients where account_id=$1')).toEqual([{ competitors: [] }])
  })

  it('preserves competitors edited or archived in Settings, including on a conflicting retry', async () => {
    const initial = input({ competitors: ['Edited','Archived'], competitorDomains: [
      { name: 'Edited', domain: 'old.test' }, { name: 'Archived', domain: 'archived.test' }] })
    const { clientId } = (await save(initial))!
    await local.pg!.query("update competitors set aliases=array['From Settings'],domains=array['settings.test'] where account_id=$1 and name='Edited'",[account.accountId])
    await local.pg!.query("update competitors set archived_at=now() where account_id=$1 and name='Archived'",[account.accountId])
    const before = await competitors()
    await save({ ...initial, clientId, intentKey: randomUUID(), competitorDomains: [
      { name: 'Edited', domain: 'changed.test' }, { name: 'Archived', domain: 'archived.test' }] })
    await expect(save({ ...initial, competitors:['New'], competitorDomains:[{ name:'New', domain:'never.test' }] })).rejects.toThrow('ONBOARDING_INTENT_CONFLICT')
    expect(await competitors()).toEqual(before)
    expect(await rows('select competitors from clients where account_id=$1')).toEqual([{ competitors: ['Edited'] }])
  })

  it('keeps the Settings list for an unrelated edit and detects simultaneous competitor changes', async () => {
    const initial = input({ competitors: ['Rival'] })
    const { clientId } = (await save(initial))!
    const { createCompetitor, archiveCompetitor } = await import('@/lib/competitors/store')
    const { db } = await import('@/lib/db')
    await createCompetitor(db(), account.accountId, clientId, {name:'Added in Settings', aliases:[], domains:['settings.test']})
    const rival = (await competitors()).find(row => row.name === 'Rival')!
    await archiveCompetitor(db(), account.accountId, clientId, String(rival.id))
    const unchanged = { ...initial, clientId, intentKey:randomUUID(), description:'New description' }
    await save(unchanged)
    const changed = input({ clientId, competitors:['Another rival'], description:'Conflicting edit' })
    await expect(save(changed)).rejects.toThrow('ONBOARDING_COMPETITORS_CHANGED')
    expect(await rows('select description,competitors from clients where account_id=$1'))
      .toEqual([{ description:'New description', competitors:['Added in Settings'] }])
    const generate = vi.fn(async () => '[{"category":"brand_query","question":"Where?","language":"en"}]')
    await completeOnboarding(account, { ...unchanged, intentKey:randomUUID(), language:'en', market:'HK' }, generate)
    expect(generate).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({competitors:['Added in Settings']}))
  })

  it('keeps another account’s partial setup separate when the intent key and brand match', async () => {
    const first = input({ brandAliases:['My studio'] })
    const { clientId } = (await save(first))!
    const other = { accountId: randomUUID() }
    await local.pg!.query('insert into accounts(id) values ($1)', [other.accountId])
    expect(await initializeOnboarding(other, { ...first, clientId })).toBeNull()
    const theirs = await initializeOnboarding(other, { ...first, brandAliases:['Their studio'] })
    expect(theirs?.clientId).toEqual(expect.any(String))
    expect(theirs?.clientId).not.toBe(clientId)
    expect(await identity()).toEqual([{display_name:'Studio', aliases:['My studio'], revision:1}])
  })

  it('saves and restores full-length Chinese descriptions and aliases with a 160-character display name', async () => {
    const sample = (length: number, start: number) => Array.from({ length }, (_, i) => String.fromCharCode(0x4e00 + (start + i * 3229) % 18000)).join('')
    const long = input({ brandName: sample(160, 23), description: sample(4000, 0), brandAliases: Array.from({ length: 20 }, (_, i) => sample(120, i + 1)) })
    const first = await save(long)
    expect((await save(long))?.clientId).toBe(first?.clientId)
    expect(await identity()).toEqual([{ display_name: long.brandName, aliases: long.brandAliases, revision: 1 }])
    expect(await rows('select draft from onboarding_progress where account_id=$1')).toEqual([{ draft: long }])
    await expect(local.pg!.query("update onboarding_progress set draft=to_jsonb(repeat('x',70000)) where account_id=$1",[account.accountId])).rejects.toMatchObject({ code: '23514' })
  })

  it('finishes deferred questions from a fresh workspace using the selected market and current brand details', async () => {
    const saved = input({ region:'HK', brandAliases:['學堂'], competitors:['Rival'], competitorDomains:[{name:'Rival',domain:'rival.test'}] })
    const { clientId } = (await completeOnboarding(account, saved, null))!
    await local.pg!.query('update clients set description=$2 where id=$1', [clientId, 'Edited after onboarding'])
    await local.pg!.query('update client_entities set display_name=$2,aliases=$3::jsonb where client_id=$1', [clientId, 'Studio HK', '["工作室"]'])
    const context = { language:'zh-HK' as const, market:'TW' }
    vi.mocked(callOpenRouter).mockResolvedValueOnce('[{"category":"brand_query","question":"工作室在哪裏？","language":"zh-HK"}]')
    const generate = vi.fn(generateOnboardingSeed)
    expect(await resumeOnboardingQuestions({accountId:randomUUID()}, clientId, saved.intentKey, context, generate)).toBeNull()
    expect(await resumeOnboardingQuestions(account, clientId, 'older-tab', context, generate)).toBe('changed')
    expect(generate).not.toHaveBeenCalled()
    await Promise.all([1, 2].map(() => resumeOnboardingQuestions(account, clientId, saved.intentKey, context, generate)))
    expect(await resumeOnboardingQuestions(account, clientId, saved.intentKey, context, generate)).toBe('ready')
    expect(generate).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ ...context, region:'HK', description:'Edited after onboarding',
      brandName:'Studio HK', brandAliases:['工作室'] }))
    const request = vi.mocked(callOpenRouter).mock.calls[0][0]
    expect(request.messages.find(message => message.role === 'system')?.content).toContain('Keep generic discovery questions unbranded')
    expect(JSON.parse(request.messages.find(message => message.role === 'user')!.content)).toMatchObject({
      brand:'Studio HK', aliases:['工作室'], ...context,
    })
    expect(await rows('select region,description from clients where account_id=$1')).toEqual([{ region:'HK', description:'Edited after onboarding' }])
    expect(await rows('select p.language,p.market from prompt_bank p join clients c on c.id=p.client_id where c.account_id=$1')).toEqual([context])
    expect(await rows('select draft from onboarding_progress where account_id=$1')).toEqual([{ draft:expect.objectContaining(context) }])
    expect(await identity()).toEqual([{ display_name:'Studio HK', aliases:['工作室'], revision:1 }])
  })

  it('gives each supplied question category active slots when the AI groups its response by category', async () => {
    const categories = ['brand_query', 'category_query', 'intent_query', 'pain_point']
    const grouped = categories.flatMap(category => Array.from({ length:6 }, (_, index) => ({
      category, language:'en', question:`${category} ${index + 1}?`,
    })))
    await completeOnboarding(account, input({ language:'en', market:'HK' }), async () => JSON.stringify(grouped))
    const counts = await rows(`select category, count(*)::int as total, count(*) filter (where is_active)::int as active
      from prompt_bank p join clients c on c.id=p.client_id where c.account_id=$1 group by category order by category`)
    expect(counts).toEqual(categories.map((category, i) => ({ category, total:6, active:i < 2 ? 3 : 2 })))
  })

  it('seeds monitor questions active even when ten buying questions already are', async () => {
    const saved = input({ language:'en', market:'HK' })
    const { clientId } = (await completeOnboarding(account, saved, null))!
    for (let i = 0; i < 10; i++) {
      await local.pg!.query("insert into prompt_bank(client_id, category, question, language, market, is_active, purpose) values ($1,'category_query',$2,'en','HK',true,'outreach')", [clientId, `buy ${i}`])
    }
    const context = { language:'en' as const, market:'HK' }
    const generate = vi.fn(async () => JSON.stringify([1, 2, 3].map(n => ({ category:'brand_query', question:`Q${n}?`, language:'en' }))))
    expect(await resumeOnboardingQuestions(account, clientId, saved.intentKey, context, generate)).toBe('ready')
    expect(await rows(`select purpose, count(*)::int as total, count(*) filter (where is_active)::int as active
      from prompt_bank p join clients c on c.id=p.client_id where c.account_id=$1 group by purpose order by purpose`)).toEqual([
      { purpose:'monitor', total:3, active:3 }, { purpose:'outreach', total:10, active:10 }])
  })

  it('rejects a generator response for the wrong market and retries the saved choices after a new visit', async () => {
    const saved = input({ language:'en', market:'HK' })
    const { clientId } = (await completeOnboarding(account, saved, null))!
    const context = { language:'en' as const, market:'TW' }
    const question = { category:'brand_query', question:'What does Studio do?', language:'en' }
    const generate = vi.fn().mockResolvedValueOnce(JSON.stringify([{ ...question, market:'HK' }])).mockResolvedValueOnce(JSON.stringify([question]))
    expect(await resumeOnboardingQuestions(account, clientId, saved.intentKey, context, generate)).toBe('failed')
    expect(await resumeOnboardingQuestions(account, clientId, saved.intentKey, context, generate)).toBe('changed')
    const [current] = await rows("select draft->>'intentKey' as key from onboarding_progress where account_id=$1")
    expect(await resumeOnboardingQuestions(account, clientId, String(current.key), context, generate)).toBe('ready')
    expect(generate).toHaveBeenCalledTimes(2)
  })

  it('saves without calling AI, then generates once for the explicitly requested current profile', async () => {
    const original = input({ language:'en', market:'HK' })
    const first = await completeOnboarding(account, original, null)
    const current = input({ clientId: first!.clientId, brandName: 'Corrected', language:'zh-HK', market:'TW' })
    expect((await completeOnboarding(account, current, null))?.progress.prompts).toBe('pending')
    const generate = vi.fn(async () => JSON.stringify([{ category: 'brand_query', question:'這個品牌是甚麼？', language:'zh-HK' }]))
    expect((await completeOnboarding(account, original, generate))?.progress.prompts).toBe('pending')
    expect(generate).not.toHaveBeenCalled()
    expect((await completeOnboarding(account, current, generate))?.progress.prompts).toBe('ready')
    await completeOnboarding(account, current, generate)
    expect(generate).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ brandName:'Corrected', market:'TW', language:'zh-HK' }))
  })

  it('reads session-owned scans and only exposes unowned scans when explicitly allowed', async () => {
    const scanId = randomUUID()
    await local.pg!.query("insert into scans(id,account_id,domain,industry,region) values ($1,$2,'studio.example','technology','HK')", [scanId, account.accountId])
    expect(await readOnboardingScan(account, scanId, false)).toEqual({
      clientId: null, domain: 'studio.example', industry: 'technology', region: 'HK',
    })
    const other = { accountId: randomUUID() }
    await local.pg!.query('insert into accounts(id) values ($1)', [other.accountId])
    expect(await readOnboardingScan(other, scanId, false)).toBeNull()
    expect(await readOnboardingScan(other, scanId, true)).toBeNull()

    const unowned = randomUUID()
    await local.pg!.query("insert into scans(id,account_id,domain,industry,region) values ($1,null,'unowned.example','retail_ecommerce','TW')", [unowned])
    expect(await readOnboardingScan(account, unowned, false)).toBeNull()
    expect(await readOnboardingScan(account, unowned, true)).toEqual({
      clientId: null, domain: 'unowned.example', industry: 'retail_ecommerce', region: 'TW',
    })
  })

  it('attaches a matching owned scan once and keeps its brand association on replay', async () => {
    const scanId = randomUUID()
    await local.pg!.query("insert into scans(id,account_id,domain,industry,region) values ($1,$2,'studio.example','technology','HK')", [scanId, account.accountId])
    const first = input({ scanId, domain: 'studio.example' })
    const saved = await save(first)
    expect(saved?.scanId).toBe(scanId)
    expect(saved?.clientId).toEqual(expect.any(String))
    await save(first)
    expect(await readOnboardingScan(account, scanId, false)).toMatchObject({ clientId: saved!.clientId, domain: 'studio.example' })
    expect(await rows('select id from clients where account_id=$1')).toHaveLength(1)
    const [stored] = (await local.pg!.query<{ client_id: string | null }>('select client_id from scans where id=$1', [scanId])).rows
    expect(stored?.client_id).toBe(saved?.clientId)
  })

  it('rejects a mismatched or missing website before trial or brand effects', async () => {
    const scanId = randomUUID()
    await local.pg!.query("insert into scans(id,account_id,domain,industry,region) values ($1,$2,'studio.example','technology','HK')", [scanId, account.accountId])
    await expect(save(input({ scanId, domain: 'other.example' }))).rejects.toThrow('SCAN_DOMAIN_MISMATCH')
    await expect(save(input({ scanId }))).rejects.toThrow('SCAN_DOMAIN_MISMATCH')
    expect(await rows('select id from clients where account_id=$1')).toEqual([])
    expect(await rows('select trial_started_at,trial_ends_at from accounts where id=$1')).toEqual([{ trial_started_at: null, trial_ends_at: null }])
    expect((await local.pg!.query<{ client_id: string | null }>('select client_id from scans where id=$1', [scanId])).rows).toEqual([{ client_id: null }])
  })

  it('refuses to give an already associated scan to a second brand', async () => {
    const scanId = randomUUID()
    await local.pg!.query("insert into scans(id,account_id,domain,industry,region) values ($1,$2,'studio.example','technology','HK')", [scanId, account.accountId])
    const saved = await save(input({ scanId, domain: 'studio.example' }))
    await expect(save(input({ brandName: 'Second Studio', scanId, domain: 'studio.example' }))).resolves.toBeNull()
    expect(await rows('select id from clients where account_id=$1')).toEqual([{ id: saved!.clientId }])
    const [stored] = (await local.pg!.query<{ client_id: string | null }>('select client_id from scans where id=$1', [scanId])).rows
    expect(stored?.client_id).toBe(saved?.clientId)
  })

  it('compares scanned hosts with the same www normalization as onboarding input', async () => {
    const scanId = randomUUID()
    await local.pg!.query("insert into scans(id,account_id,domain,industry,region) values ($1,$2,'www.studio.example','technology','HK')", [scanId, account.accountId])
    const saved = await save(input({ scanId, domain: 'studio.example' }))
    expect(saved?.scanId).toBe(scanId)
    expect((await local.pg!.query<{ client_id: string | null }>('select client_id from scans where id=$1', [scanId])).rows)
      .toEqual([{ client_id: saved?.clientId }])
  })

  it('does not collapse multi-digit www prefixes into the scanned host', async () => {
    const scanId = randomUUID()
    await local.pg!.query("insert into scans(id,account_id,domain,industry,region) values ($1,$2,'www10.studio.example','technology','HK')", [scanId, account.accountId])
    await expect(save(input({ scanId, domain: 'studio.example' }))).rejects.toThrow('SCAN_DOMAIN_MISMATCH')
    expect((await local.pg!.query<{ client_id: string | null }>('select client_id from scans where id=$1', [scanId])).rows)
      .toEqual([{ client_id: null }])
  })

  it('rejects changing a linked brand website while retaining its original scan', async () => {
    const scanId = randomUUID()
    await local.pg!.query("insert into scans(id,account_id,domain,industry,region) values ($1,$2,'studio.example','technology','HK')", [scanId, account.accountId])
    const saved = await save(input({ scanId, domain: 'studio.example' }))
    await expect(save(input({ clientId: saved!.clientId, brandName: 'Studio', domain: 'other.example', scanId })))
      .rejects.toThrow('SCAN_DOMAIN_MISMATCH')
    expect(await rows('select domain from clients where account_id=$1')).toEqual([{ domain: 'studio.example' }])
    expect((await local.pg!.query<{ client_id: string | null }>('select client_id from scans where id=$1', [scanId])).rows)
      .toEqual([{ client_id: saved?.clientId }])
  })

  it('rejects attaching a second scan to a brand with existing progress', async () => {
    const firstScan = randomUUID(), secondScan = randomUUID()
    for (const id of [firstScan, secondScan]) {
      await local.pg!.query("insert into scans(id,account_id,domain,industry,region) values ($1,$2,'studio.example','technology','HK')", [id, account.accountId])
    }
    const saved = await save(input({ scanId: firstScan, domain: 'studio.example' }))
    await expect(save(input({ clientId: saved!.clientId, brandName: 'Studio', domain: 'studio.example', scanId: secondScan })))
      .rejects.toThrow('ONBOARDING_SCAN_CONFLICT')
    expect((await local.pg!.query<{ scan_id: string | null }>('select scan_id from onboarding_progress where account_id=$1', [account.accountId])).rows)
      .toEqual([{ scan_id: firstScan }])
    expect((await local.pg!.query<{ client_id: string | null }>('select client_id from scans where id=$1', [secondScan])).rows)
      .toEqual([{ client_id: null }])
  })

  it('returns a saved scan association only to the account that owns the linked brand', async () => {
    const scanId = randomUUID()
    await local.pg!.query("insert into scans(id,account_id,domain,industry,region) values ($1,$2,'studio.example','technology','HK')", [scanId, account.accountId])
    const saved = await save(input({ scanId, domain: 'studio.example' }))
    expect(await readVerifiedOnboardingContinuation(account, scanId)).toEqual({ clientId: saved!.clientId, scanId })
    const other = { accountId: randomUUID() }
    await local.pg!.query('insert into accounts(id) values ($1)', [other.accountId])
    expect(await readVerifiedOnboardingContinuation(other, scanId)).toBeNull()
  })
})
