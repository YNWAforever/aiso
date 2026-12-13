import {beforeEach,expect,it,vi}from'vitest'
const state=vi.hoisted(()=>({sql:vi.fn(),transaction:vi.fn()}))
vi.mock('server-only',()=>({}))
vi.mock('@/lib/db',()=>({db:()=>Object.assign(state.sql,{transaction:state.transaction})}))
import{applyPromptBatch}from'@/lib/prompts/bulk-store'
beforeEach(()=>vi.clearAllMocks())
it('rechecks the per-purpose active cap inside the apply statement and never updates a buying question',async()=>{
 const scope={accountId:'acc-1',clientId:'11111111-1111-4111-8111-111111111111'}
 const version='a'.repeat(32)
 const pro={plan:'pro',status:'active',stripe_subscription_id:'sub_1'}
 const prompts=[{id:'22222222-2222-4222-8222-222222222222',question:'Old',category:'brand_query',language:'en',market:'HK',is_active:false,purpose:'monitor'}]
 state.sql
  .mockResolvedValueOnce([])
  .mockResolvedValueOnce([pro])
  .mockResolvedValueOnce([{id:scope.clientId,prompts,version}])
  .mockResolvedValueOnce([])
  .mockImplementation((strings:TemplateStringsArray)=>({text:strings.join('?')}))
 state.transaction.mockResolvedValue([[],[],[],[{result:{ok:true}}]])
 const input={intentKey:'bulk-purpose-01',expectedVersion:version,changes:[{question:'New',category:'brand_query',language:'en',market:'HK',is_active:true}]}
 await applyPromptBatch(scope,input)
 const text=(state.transaction.mock.calls[0][0][2] as {text:string}).text
 expect(text).toMatch(/p\.purpose='monitor' and p\.is_active and p\.id not in/)
 expect(text).toMatch(/and p\.purpose='monitor' returning p\.id/)
})
