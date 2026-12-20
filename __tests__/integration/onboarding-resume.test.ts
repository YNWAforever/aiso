import { beforeAll, describe, expect, it, vi } from 'vitest'
import { neon } from '@neondatabase/serverless'
import { randomUUID } from 'node:crypto'
import { completeOnboarding, resumeOnboardingQuestions } from '@/lib/onboarding/service'
import { claimOnboardingSeed, commitOnboardingSeed, initializeOnboarding, readOnboardingProgress } from '@/lib/onboarding/store'
import { parseOnboardingInput } from '@/lib/onboarding/schema'
import { PROMPT_CATEGORIES } from '@/lib/prompts/categories'
vi.mock('server-only', () => ({}))
const auth = vi.hoisted(() => ({ profile: vi.fn() }))
vi.mock('@/lib/auth', () => ({ getProfile: auth.profile, requireAuth: auth.profile }))
vi.mock('next-intl/server', () => ({ getTranslations: async () => (key: string) => key }))
import { GET as readPrompts, POST as addPrompt } from '@/app/api/dashboard/clients/[clientId]/prompts/route'
import { PATCH as editPrompt } from '@/app/api/dashboard/clients/[clientId]/prompts/[promptId]/route'
const sql = neon(process.env.TEST_DATABASE_URL!)
beforeAll(async () => {
  const [identity] = await sql`select current_setting('neon.project_id') as project, current_setting('neon.branch_id') as branch, current_user as role`
  expect(identity.project).toBe(process.env.EXPECTED_NEON_PROJECT_ID)
  vi.stubEnv('DATABASE_URL', process.env.TEST_DATABASE_URL!)
  vi.stubEnv('EXPECTED_NEON_BRANCH_ID', identity.branch)
  vi.stubEnv('EXPECTED_DB_ROLE', identity.role)
})
const prompts = Array.from({ length: 24 }, (_, n) => ({ category: 'brand_query', question: `Synthetic question ${n + 1}?`, language: 'en', region: 'HK', market: 'HK' }))
async function fixture(run: (accountId: string) => Promise<void>) {
  const accountId = randomUUID()
  await sql`insert into accounts (id, plan, status) values (${accountId}, 'basic', 'active')`
  try { await run(accountId) }
  finally {
    await sql`delete from onboarding_progress where account_id = ${accountId}`
    await sql`delete from clients where account_id = ${accountId}`
    await sql`delete from accounts where id = ${accountId}`
  }
}
describe('T10 persistent onboarding resume through guarded HTTP SQL', () => {
  it('T17 concurrent manual additions and onboarding seed respect the same fifty-question cap',async()=>fixture(async accountId=>{
    auth.profile.mockResolvedValue({id:randomUUID(),account_id:accountId,accounts:{plan:'pro',status:'active',stripe_subscription_id:'synthetic'}})
    const input=parseOnboardingInput({intentKey:randomUUID(),brandName:'Synthetic cap brand',website:'https://example.test',industry:'technology',region:'HK',language:'en'})
    const progress=(await initializeOnboarding({accountId},input))!
    const clientId=progress.clientId
    await sql`insert into prompt_bank(client_id,question,language,is_active)select ${clientId},'Existing '||n,'en',true from generate_series(1,49)n`
    const add=(n:number)=>addPrompt(new Request('http://localhost',{method:'POST',body:JSON.stringify({category:'brand_query',question:`Concurrent ${n}?`,language:'en',market:'HK'})}),{params:Promise.resolve({clientId})})
    const responses=await Promise.all(Array.from({length:8},(_,n)=>add(n)))
    expect(responses.filter(r=>r.status===201)).toHaveLength(1)
    expect(responses.filter(r=>r.status===409)).toHaveLength(7)
    expect((await sql`select count(*)::int as total from prompt_bank where client_id=${clientId}`)[0].total).toBe(50)
    await sql`delete from prompt_bank where client_id=${clientId} and question like 'Concurrent %'`
    const lease=(await claimOnboardingSeed({accountId},input.intentKey))!
    await Promise.all([add(99),commitOnboardingSeed({accountId},input.intentKey,lease.token,prompts)])
    expect((await sql`select count(*)::int as total from prompt_bank where client_id=${clientId}`)[0].total).toBe(50)
  }))
  it.each(['en', 'zh-HK'] as const)('T11 API context round trip and legacy preservation %s', async language => fixture(async accountId => {
    const input = parseOnboardingInput({ intentKey: randomUUID(), brandName: 'Context synthetic', language, region: 'HK', market: 'HK' })
    const generated = prompts.map((p, index) => ({ ...p, category:PROMPT_CATEGORIES[Math.floor(index / 6)], language }))
    const result = await completeOnboarding({ accountId }, input, async confirmed => {
      expect(confirmed).toMatchObject({ language, market: 'HK' })
      return JSON.stringify(generated)
    })
    expect(result?.progress).toMatchObject({ prompts: 'ready', promptCount: 24 })
    const active = await sql`select category, count(*)::int as n from prompt_bank p join clients c on c.id=p.client_id
      where c.account_id=${accountId} and c.id=${result!.clientId} and is_active group by category order by category`
    expect(active).toEqual(PROMPT_CATEGORIES.map((category, index) => ({ category, n:index < 2 ? 3 : 2 })))
    const params = { params: Promise.resolve({ clientId: result!.clientId }) }
    // Synthetic Pro entitlement adapter; no actual account upgrade/role change.
    auth.profile.mockResolvedValue({ account_id: accountId, accounts: { plan: 'pro', status: 'active', stripe_subscription_id: 'synthetic' } })
    const created = await addPrompt(new Request('http://synthetic', { method: 'POST', body: JSON.stringify({ category: 'brand_query', question: 'Context round trip?', language, market: 'HK' }) }), params)
    expect(created.status).toBe(201)
    const prompt = (await created.json()).prompt
    const fetched = (await (await readPrompts(new Request('http://synthetic'), params)).json()).prompts
    expect(fetched).toHaveLength(25)
    expect(fetched.every((p: { language: string; market: string }) => p.language === language && p.market === 'HK')).toBe(true)
    const item = { params: Promise.resolve({ clientId: result!.clientId, promptId: prompt.id }) }
    expect((await editPrompt(new Request('http://synthetic', { method: 'PATCH', body: JSON.stringify({ language: 'en', market: 'US' }) }), item)).status).toBe(200)
    const [readback] = await sql`select language,market,question from prompt_bank where id=${prompt.id} and client_id=${result!.clientId}`
    expect(readback).toMatchObject({ language: 'en', market: 'US', question: 'Context round trip?' })
    await sql`update prompt_bank set language='legacy-ambiguous' where id=${prompt.id}`
    expect((await editPrompt(new Request('http://synthetic', { method: 'PATCH', body: JSON.stringify({ question: 'Legacy edited?' }) }), item)).status).toBe(200)
    expect((await sql`select language from prompt_bank where id=${prompt.id}`)[0].language).toBe('legacy-ambiguous')
    auth.profile.mockResolvedValue({ account_id: randomUUID(), accounts: { plan: 'pro', status: 'active', stripe_subscription_id: 'synthetic' } })
    expect((await readPrompts(new Request('http://synthetic'), params)).status).toBe(404)
    expect((await editPrompt(new Request('http://synthetic', { method: 'PATCH', body: JSON.stringify({ market: 'HK' }) }), item)).status).toBe(404)
  }))
  it('resumes a deferred brand after a refresh and retains the chosen market for later questions', async () => fixture(async accountId => {
    const scope = { accountId }
    const input = parseOnboardingInput({ intentKey:randomUUID(), brandName:'Deferred synthetic', region:'HK' })
    const { clientId } = (await completeOnboarding(scope, input, null))!
    const { loadOwnedWorkspace } = await import('@/lib/workspace/load-owned-workspace')
    const basic = { account_id:accountId, accounts:{ plan:'basic', status:'active', stripe_subscription_id:'synthetic' } }
    auth.profile.mockResolvedValue(basic)
    const { saveEntity } = await import('@/lib/entities/store')
    const identity = await saveEntity(accountId, clientId, null, { displayName:'New display name', aliases:['新品牌'], expectedRevision:0 })
    expect(identity).toMatchObject({ displayName:'New display name', aliases:['新品牌'], revision:1 })
    const { default: Page } = await import('@/app/[lang]/dashboard/[clientId]/monitor/questions/page')
    const { renderToStaticMarkup } = await import('react-dom/server')
    const { createElement } = await import('react')
    const { NextIntlClientProvider } = await import('next-intl')
    const { default: messages } = await import('@/messages/en.json')
    const page = await Page({ params:Promise.resolve({ lang:'en', clientId }), searchParams:Promise.resolve({}) })
    const html = renderToStaticMarkup(createElement(NextIntlClientProvider, { locale:'en', messages, timeZone:'UTC', children:page }))
    expect(html).toContain('New display name')
    expect(html).toContain(messages.pulse.starter.start)
    expect((await readOnboardingProgress(scope, input.intentKey))?.progress.prompts).toBe('pending')
    const workspace = await loadOwnedWorkspace({ clientId, profile:basic })
    expect(workspace?.setup?.data).toMatchObject({ active:0, canEditPrompts:false, unfinishedOnboarding:true })
    const context = { language:'zh-HK' as const, market:'TW' }
    const generate = vi.fn(async () => JSON.stringify([{ category:'brand_query', question:'品牌提供甚麼服務？', language:context.language }]))
    await Promise.all([1,2].map(() => resumeOnboardingQuestions(scope, clientId, input.intentKey, context, generate)))
    expect(generate).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ ...context, region:'HK', brandName:'New display name', brandAliases:['新品牌'] }))
    expect((await readOnboardingProgress(scope, input.intentKey))?.progress).toMatchObject({ prompts:'ready', promptCount:1 })
    auth.profile.mockResolvedValue({ account_id: accountId, accounts: { plan:'pro', status:'active', stripe_subscription_id:'synthetic' } })
    const added = await addPrompt(new Request('http://synthetic', { method:'POST', body:JSON.stringify({ category:'brand_query', question:'還有哪些服務？' }) }), { params:Promise.resolve({ clientId }) })
    expect(added.status).toBe(201)
    expect((await added.json()).prompt).toMatchObject(context)
  }))
  it('T11 missing confirmed language saves progress but spends no provider call', async () => fixture(async accountId => {
    const generate = vi.fn(async () => JSON.stringify(prompts))
    const result = await completeOnboarding({ accountId }, parseOnboardingInput({ brandName: 'Legacy without context', intentKey: randomUUID() }), generate)
    expect(result?.progress).toMatchObject({ prompts: 'pending', promptCount: 0, retryable: true })
    expect(generate).not.toHaveBeenCalled()
  }))
  it('rolls back the entire seed insertion after a mid-write failure and resumes the saved brand', async () => fixture(async accountId => {
    const input = parseOnboardingInput({ intentKey: randomUUID(), brandName: 'Rollback synthetic', language: 'en', region: 'HK', market: 'HK' })
    await sql`create function public.t10_fail_seed_fixture() returns trigger language plpgsql as $$
      begin if new.question = 'T10_FAIL_INSERT_SENTINEL' then raise exception 'Synthetic seed write failure'; end if; return new; end $$`
    await sql`create trigger t10_fail_seed_fixture before insert on prompt_bank for each row execute function public.t10_fail_seed_fixture()`
    let first: Awaited<ReturnType<typeof completeOnboarding>>
    try {
      first = await completeOnboarding({ accountId }, input, async () => JSON.stringify([prompts[0], {...prompts[1],question:'T10_FAIL_INSERT_SENTINEL'}]))
      expect(first?.progress).toMatchObject({ prompts: 'failed', promptCount: 0, retryable: true })
    } finally {
      await sql`drop trigger t10_fail_seed_fixture on prompt_bank`
      await sql`drop function public.t10_fail_seed_fixture()`
    }
    const next = await completeOnboarding({ accountId }, input, async () => JSON.stringify(prompts))
    expect(next?.clientId).toBe(first!.clientId)
    expect(next?.trialEndsAt).toBe(first!.trialEndsAt)
    expect(next?.progress.promptCount).toBe(24)
  }))
  it('seed_failure_resumes_same_client and trial without losing draft or manual questions', async () => fixture(async accountId => {
    const input = parseOnboardingInput({ intentKey: randomUUID(), brandName: 'Synthetic Brand', description: 'Persistent draft', language: 'en', region: 'HK', market: 'HK' })
    const first = await completeOnboarding({ accountId }, input, async () => { throw new Error('synthetic timeout') })
    expect(first?.progress).toMatchObject({ prompts: 'failed', promptCount: 0, retryable: true, errorCode: 'ONBOARDING_SEED_FAILED' })
    await sql`insert into prompt_bank (client_id, question) values (${first!.clientId}, 'Manual question survives?')`
    const next = await completeOnboarding({ accountId }, input, async () => JSON.stringify(prompts))
    expect(next?.clientId).toBe(first?.clientId)
    expect(next?.trialEndsAt).toBe(first?.trialEndsAt)
    expect(next?.progress).toMatchObject({ prompts: 'ready', promptCount: 25, retryable: false })
    const [counts] = await sql`select count(*)::int as n from clients where account_id = ${accountId}`
    expect(counts.n).toBe(1)
    const [draft] = await sql`select draft from onboarding_progress where account_id = ${accountId}`
    expect(draft.draft.description).toBe('Persistent draft')
  }))
  it('two concurrent retries seed exactly once and do not create extra trials or brands', async () => fixture(async accountId => {
    const input = parseOnboardingInput({ intentKey: randomUUID(), brandName: 'Concurrent synthetic', language: 'en', region: 'HK', market: 'HK' })
    const generate = vi.fn(async () => JSON.stringify(prompts))
    const results = await Promise.all([completeOnboarding({ accountId }, input, generate), completeOnboarding({ accountId }, input, generate)])
    expect(new Set(results.map(r => r?.clientId)).size).toBe(1)
    expect(generate).toHaveBeenCalledTimes(1)
    expect((await readOnboardingProgress({ accountId }, input.intentKey))?.progress.promptCount).toBe(24)
    const again = await completeOnboarding({ accountId }, { ...input, intentKey: randomUUID(), clientId: results[0]!.clientId }, generate)
    expect(again?.progress.promptCount).toBe(24)
    expect(generate).toHaveBeenCalledTimes(1)
  }))
  it('rejects account B requested client and unrelated scan before starting a trial', async () => fixture(async accountId => {
    const otherId = randomUUID()
    await sql`insert into accounts (id, plan, status) values (${otherId}, 'basic', 'active')`
    const [other] = await sql`insert into clients (account_id, brand_name) values (${otherId}, 'Other fixture') returning id`
    try {
      const input = parseOnboardingInput({ intentKey: randomUUID(), brandName: 'Foreign', clientId: other.id })
      expect(await initializeOnboarding({ accountId }, input)).toBeNull()
      const [account] = await sql`select trial_started_at from accounts where id = ${accountId}`
      expect(account.trial_started_at).toBeNull()
    } finally {
      await sql`delete from clients where account_id = ${otherId}`
      await sql`delete from accounts where id = ${otherId}`
    }
  }))
  it('caps generated insertion at 50 while preserving manual rows', async () => fixture(async accountId => {
    const input = parseOnboardingInput({ intentKey: randomUUID(), brandName: 'Capped fixture', language: 'en', region: 'HK', market: 'HK' })
    const initialized = await initializeOnboarding({ accountId }, input)
    await sql`insert into prompt_bank (client_id, question) select ${initialized!.clientId}, 'Manual ' || n from generate_series(1,49) n`
    await completeOnboarding({ accountId }, input, async () => JSON.stringify(prompts))
    const [counts] = await sql`select count(*)::int as total, count(*) filter (where onboarding_seed_key is null)::int as manual
      from prompt_bank where client_id = ${initialized!.clientId}`
    expect(counts).toMatchObject({ total: 50, manual: 49 })
    // Generated questions are labelled as profile-derived; the operator's own
    // rows carry no recorded source, which is not the same as "manual".
    const [sources] = await sql`select
      count(*) filter (where source = 'profile')::int as profile,
      count(*) filter (where source is null)::int as unrecorded
      from prompt_bank where client_id = ${initialized!.clientId}`
    expect(sources).toEqual({ profile: 1, unrecorded: 49 })
  }))
  it('saves approved names before seeding and preserves later settings edits on replay', async () => fixture(async accountId => {
    const input=parseOnboardingInput({intentKey:randomUUID(),brandName:'Wynn',brandAliases:['Wynn Macau','永利皇宮']})
    const first=(await initializeOnboarding({accountId},input))!
    const read=()=>sql`select aliases,revision from client_entities where account_id=${accountId} and client_id=${first.clientId}`
    expect(await read()).toEqual([{aliases:['Wynn Macau','永利皇宮'],revision:1}])
    await sql`update client_entities set aliases='["Wynn Palace"]'::jsonb,revision=2 where account_id=${accountId} and client_id=${first.clientId}`
    await initializeOnboarding({accountId},input)
    expect(await read()).toEqual([{aliases:['Wynn Palace'],revision:2}])
  }))
  it('stores competitor websites as entities so citations can be attributed', async () => fixture(async accountId => {
    const input = parseOnboardingInput({ intentKey: randomUUID(), brandName: 'Synthetic competitors',
      language: 'en', region: 'HK', market: 'HK', competitors: ['Acme', 'Globex'],
      competitorDomains: [
        { name: 'Acme', domain: 'https://www.Acme.com/pricing' },
        { name: 'Globex', domain: 'globex.example' },
      ] })
    const progress = (await initializeOnboarding({ accountId }, input))!
    const rows = await sql`select name, domains from competitors
      where client_id = ${progress.clientId}::uuid and account_id = ${accountId}::uuid order by name`
    expect(rows).toEqual([
      { name: 'Acme', domains: ['acme.com'] },
      { name: 'Globex', domains: ['globex.example'] },
    ])
    const [client] = await sql`select competitors from clients where id = ${progress.clientId}::uuid`
    expect([...client.competitors].sort()).toEqual(['Acme', 'Globex'])
  }))
  it('fences a late seed worker after lease expiry and preserves the new lease', async () => fixture(async accountId => {    const input = parseOnboardingInput({ intentKey: randomUUID(), brandName: 'Fenced fixture', language: 'en', region: 'HK', market: 'HK' })
    await initializeOnboarding({ accountId }, input)
    const old = await claimOnboardingSeed({ accountId }, input.intentKey)
    await sql`update onboarding_progress set lease_until = now() - interval '1 second' where account_id = ${accountId}`
    const current = await claimOnboardingSeed({ accountId }, input.intentKey)
    await commitOnboardingSeed({ accountId }, input.intentKey, old!.token, prompts)
    expect((await readOnboardingProgress({ accountId }, input.intentKey))?.progress).toMatchObject({ prompts: 'running', promptCount: 0 })
    await commitOnboardingSeed({ accountId }, input.intentKey, current!.token, prompts)
    expect((await readOnboardingProgress({ accountId }, input.intentKey))?.progress).toMatchObject({ prompts: 'ready', promptCount: 24 })
  }))
})
