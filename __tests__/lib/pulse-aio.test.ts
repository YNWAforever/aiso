import { describe, expect, it, vi } from 'vitest'
vi.mock('server-only', () => ({}))
import { aiOverviewCollectorConfig, collectAiOverview } from '@/lib/pulse/aio'
import { remainingSearches } from '@/lib/integrations/serpapi/ai-overview'

const config = { apiKey:'fixture', locationCode:2344, languageCode:'zh-TW' }
const page = (id:string, body:object) => Response.json({search_metadata:{id,status:'Success'}, ...body})

describe('SerpApi Google AI Overviews', () => {
  it('uses a token only at the fixed overview endpoint and retains text, citations and the overview search ID', async () => {
    const lookup = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(page('first',{ai_overview:{page_token:'a+b/c',serpapi_link:'https://example.invalid/'}}))
      .mockResolvedValueOnce(page('second',{ai_overview:{text_blocks:[{type:'paragraph',snippet:'Overview'},{type:'list',list:[{title:'Hotel',snippet:'Wan Chai'}]}], references:[{title:'Source',link:'https://example.com/'},{title:'Duplicate',link:'https://example.com/'}]}}))
    const result = await collectAiOverview('灣仔酒店？',config,lookup)
    expect(lookup).toHaveBeenCalledTimes(2)
    const [google,overview] = lookup.mock.calls.map(([url])=>new URL(String(url)))
    expect(Object.fromEntries(google.searchParams)).toMatchObject({q:'灣仔酒店？',location:'Hong Kong',gl:'hk',hl:'zh-TW',engine:'google'})
    expect(overview.origin+overview.pathname).toBe('https://serpapi.com/search')
    expect(Object.fromEntries(overview.searchParams)).toEqual({engine:'google_ai_overview',page_token:'a+b/c',api_key:'fixture',output:'json'})
    expect(lookup.mock.calls[0][1]?.signal).toBe(lookup.mock.calls[1][1]?.signal)
    expect(result).toMatchObject({kind:'present', evidence:{actualModel:'serpapi-google-aio', requestId:'second',costUsd:null, answer:'Overview\nHotel\nWan Chai',providerCitations:[{url:'https://example.com/',title:'Source'}]}})
  })

  it.each([{}, {ai_overview:{}}, {ai_overview:{error:'unavailable'}}, {search_metadata:{status:'Processing'}}, {error:'invalid'}, {ai_overview:{text_blocks:[]}}])('requires a readable completed search before confirming an absence', async body => {
    expect((await collectAiOverview('q',config,async()=>page('id',body))).kind).toBe('unavailable')
  })

  it('keeps a failed token fetch from causing an automatic replay of the first search', async()=>{
    const lookup=vi.fn<typeof fetch>().mockResolvedValueOnce(page('first',{ai_overview:{page_token:'abc'}})).mockResolvedValueOnce(Response.json({error:'hourly throughput limit'},{status:429}))
    expect(await collectAiOverview('q',config,lookup)).toMatchObject({kind:'unavailable',reason:'followup_unavailable',receipt:{requestId:'first'}})
    expect(lookup).toHaveBeenCalledTimes(2)
  })

  it('reads only SerpApi credentials and skips dispatch if missing', async()=>{
    const lookup=vi.fn<typeof fetch>()
    expect(aiOverviewCollectorConfig({DATAFORSEO_LOGIN:'legacy',DATAFORSEO_PASSWORD:'legacy'})).toBeNull()
    expect(aiOverviewCollectorConfig({SERPAPI_API_KEY:' fixture '})).toEqual(config)
    expect(await collectAiOverview('q',null,lookup)).toEqual({kind:'unavailable',reason:'credentials_missing'})
    expect(lookup).not.toHaveBeenCalled()
  })

  it('uses the account endpoint for repair and requires a reported allowance',async()=>{
    const lookup=vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({total_searches_left:3})).mockResolvedValueOnce(Response.json({total_searches_left:0})).mockResolvedValueOnce(Response.json({error:'invalid'}))
    expect(await remainingSearches(config,lookup)).toBe(3)
    expect(await remainingSearches(config,lookup)).toBe(0)
    expect(await remainingSearches(config,lookup)).toBeNull()
    expect(new URL(String(lookup.mock.calls[0][0])).pathname).toBe('/account.json')
  })
})
