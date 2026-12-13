import {it,expect,vi} from 'vitest'
vi.mock('server-only',()=>({}))
const m=vi.hoisted(()=>({calls:[] as {text:string;values:unknown[]}[],conflict:false}));vi.mock('@/lib/db',()=>{const sql=(strings:TemplateStringsArray,...values:unknown[])=>{const text=strings.join('?');m.calls.push({text,values});return Promise.resolve(text.includes('with previous')?[{progress:null,reason:'intent_conflict'}]:[])};Object.assign(sql,{transaction:(q:Promise<unknown>[])=>Promise.all(q)});return {db:()=>sql}})
import {initializeOnboarding} from '@/lib/onboarding/store'
import {parseOnboardingInput,onboardingInputHash} from '@/lib/onboarding/schema'
it('hashes immutable payload but permits retry with the returned owned client id',()=>{const a=parseOnboardingInput({brandName:'Acme',intentKey:'intent',language:'en',market:'HK'});expect(onboardingInputHash(a)).toBe(onboardingInputHash({...a,clientId:'11111111-1111-4111-8111-111111111111'}));expect(onboardingInputHash(a)).not.toBe(onboardingInputHash({...a,brandName:'Other'}))})
it('retains the legacy request hash after PostgreSQL reorders draft keys', async () => {
  const { createHash } = await import('node:crypto')
  const original = parseOnboardingInput({ brandName:'Brand', brandAliases:['公司'], competitors:['Rival'], competitorDomains:[{name:'Rival',domain:'rival.test'}] })
  const { intentKey, clientId, ...legacy } = original
  const stored = Object.fromEntries(Object.entries(legacy).reverse())
  expect(onboardingInputHash({ ...stored, intentKey, clientId, competitorDomains:[{domain:'rival.test',name:'Rival'}] } as typeof original))
    .toBe(createHash('sha256').update(JSON.stringify(legacy)).digest('hex'))
})
it('detects hash conflict in the locked transaction before seed work',async()=>{await expect(initializeOnboarding({accountId:'account-a'},parseOnboardingInput({brandName:'Acme',intentKey:'intent'}))).rejects.toThrow('ONBOARDING_INTENT_CONFLICT');expect(m.calls[0].text).toContain('for no key update');expect(m.calls[1].text).toContain('request_hash <>');expect(m.calls[1].values).not.toContain('foreign')})
it('starts only as many seeded questions active as the brand has free slots in the weekly budget',async()=>{const {commitOnboardingSeed}=await import('@/lib/onboarding/store');m.calls.length=0;await commitOnboardingSeed({accountId:'account-a'},'intent','11111111-1111-4111-8111-111111111111',[{category:'category_query',question:'q',language:'en',market:'HK'} as never]);const insert=m.calls.find(c=>c.text.includes('insert into prompt_bank'))!;expect(insert.text).toMatch(/input\.n <= greatest\(0, \? - \(select count\(\*\) from prompt_bank where client_id = leased\.client_id and is_active and purpose = 'monitor'\)\)/);expect(insert.values).toContain(10);expect(insert.text).not.toMatch(/input\.market, true,/)})
