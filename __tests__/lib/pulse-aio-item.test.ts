import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
const persistence = vi.hoisted(() => ({ commit: vi.fn(async () => 'committed' as const) }))
vi.mock('@/lib/pulse/runs/store', async original => ({
  ...await original<typeof import('@/lib/pulse/runs/store')>(),
  commitAttempt: persistence.commit,
  recordClassification: vi.fn(),
}))

import { processLeasedItem } from '@/lib/pulse/runs/service'
import { AIO_MODEL } from '@/lib/pulse/aio'
import type { LeasedItem } from '@/lib/pulse/runs/schema'

const item = (): LeasedItem => ({
  accountId: 'account', clientId: 'client', id: 'item-1', runId: 'run-1', scanWeek: '2026-11-23',
  token: 'token', fence: 1, attempt: 1, attemptId: 'attempt-1',
  platform: 'google-aio', model: AIO_MODEL,
  snapshot: { question: '灣仔酒店邊間最好？', language: 'zh-HK', market: 'HK', category: 'brand_query' },
  brand: { name: 'Hopewell Hotel', competitors: [], industry: null },
})
const serp = (body: object) => Response.json({search_metadata:{status:'Success', id:'receipt'}, ...body})

beforeEach(() => {
  persistence.commit.mockClear()
  vi.stubEnv('SERPAPI_API_KEY', 'unit-test')
})
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals() })

describe('a Google AI Overview item', () => {
  it('records a shown overview as an answer with its sources', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => serp({ai_overview:{text_blocks:[{snippet:'Hopewell Hotel 是灣仔的五星級酒店。'}],references:[{link:'https://hopewellhotel.com/',title:'Hopewell Hotel'}]}})))
    expect(await processLeasedItem(item(), Date.now() + 45_000)).toBe('committed')
    expect(persistence.commit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      kind: 'succeeded',
      evidence: expect.objectContaining({ answer: 'Hopewell Hotel 是灣仔的五星級酒店。', actualModel: AIO_MODEL }),
    }))
  })

  it('records no overview as an absence, never as an answer or a failure', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => serp({organic_results:[{position:1,title:'Hotel'}]})))
    await processLeasedItem(item(), Date.now() + 45_000)
    expect(persistence.commit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind:'absent',receipt:expect.objectContaining({requestId:'receipt'}) }))
  })

  it('blocks without credentials instead of reporting an absence', async () => {
    vi.stubEnv('SERPAPI_API_KEY', '')
    const fetchImpl = vi.fn()
    vi.stubGlobal('fetch', fetchImpl)
    await processLeasedItem(item(), Date.now() + 45_000)
    expect(persistence.commit).toHaveBeenCalledWith(expect.anything(), { kind: 'blocked', errorCode: 'PROVIDER_NOT_CONFIGURED' })
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it.each([
    [429,'Your account has run out of searches.','blocked','PROVIDER_BALANCE_LOW'],
    [429,'Hourly throughput limit exceeded.','failed','PROVIDER_RATE_LIMITED'],
    [401,'Invalid API key','blocked','AIO_AUTHENTICATION'],
    [400,'Invalid location','blocked','AIO_REQUEST_REJECTED'],
  ])('classifies HTTP %d %s as %s / %s',async(status,error,kind,errorCode)=>{
    vi.stubGlobal('fetch',vi.fn(async()=>Response.json({error},{status:Number(status)})))
    await processLeasedItem(item(),Date.now()+45_000)
    expect(persistence.commit).toHaveBeenCalledWith(expect.anything(),expect.objectContaining({kind,errorCode}))
  })

  it('collects a frozen DataForSEO item using SerpApi and preserves the actual provider receipt',async()=>{
    const old=item(); old.model='dataforseo-google-aio'
    vi.stubGlobal('fetch',vi.fn(async()=>serp({organic_results:[{title:'Hotel'}]})))
    await processLeasedItem(old,Date.now()+45_000)
    expect(persistence.commit).toHaveBeenCalledWith(old,expect.objectContaining({kind:'absent',receipt:expect.objectContaining({actualModel:AIO_MODEL})}))
  })

  it('blocks an ambiguous gateway failure after dispatch',async()=>{
    vi.stubGlobal('fetch',vi.fn(async()=>new Response('',{status:502})))
    await processLeasedItem(item(),Date.now()+45_000)
    expect(persistence.commit).toHaveBeenCalledWith(expect.anything(),expect.objectContaining({kind:'blocked',errorCode:'AIO_TRANSPORT_OUTCOME_UNKNOWN'}))
  })

  it.each(['EU','global',null])('avoids spending on an unsupported context %s',async market=>{
    const lookup=vi.fn(); vi.stubGlobal('fetch',lookup)
    const lease=item();lease.snapshot.market=market
    await processLeasedItem(lease,Date.now()+45_000)
    expect(lookup).not.toHaveBeenCalled()
    expect(persistence.commit).toHaveBeenCalledWith(lease,{kind:'blocked',errorCode:'AIO_CONTEXT_UNSUPPORTED'})
  })

  it('uses the frozen effective context and passes a bounded signal',async()=>{
    const lookup=vi.fn(async(_url:unknown,_init:RequestInit)=>serp({organic_results:[{position:1,title:'Hotel'}]}));vi.stubGlobal('fetch',lookup)
    const lease=item();lease.snapshot.aioContext={locationCode:2840,languageCode:'en'}
    await processLeasedItem(lease,Date.now()+10_000)
    const init=lookup.mock.calls[0][1]
    const url=new URL(String(lookup.mock.calls[0][0]))
    expect(Object.fromEntries(url.searchParams)).toMatchObject({gl:'us',hl:'en',location:'United States'})
    expect(init.signal).toBeInstanceOf(AbortSignal)
  })

  it('aborts a lookup at the caller deadline without recollecting',async()=>{
    const lookup=vi.fn(async(_url:unknown,init:RequestInit)=>new Promise<Response>((_resolve,reject)=>init.signal!.addEventListener('abort',()=>reject(init.signal!.reason),{once:true})))
    vi.stubGlobal('fetch',lookup)
    await processLeasedItem(item(),Date.now()+5_050)
    expect(lookup).toHaveBeenCalledTimes(1)
    expect(persistence.commit).toHaveBeenCalledWith(expect.anything(),expect.objectContaining({kind:'blocked',errorCode:'AIO_TIMEOUT_OUTCOME_UNKNOWN'}))
  })
})
