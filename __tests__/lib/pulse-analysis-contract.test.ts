import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest'

const provider=vi.hoisted(()=>({reply:'',fails:false}))
vi.mock('@/lib/openrouter',()=>({
  callOpenRouter:vi.fn(async(options:Parameters<typeof import('@/lib/openrouter').callOpenRouter>[0])=>{
    if(provider.fails)throw new Error('PRIVATE provider failure')
    options.onEvidence?.({answer:provider.reply,actualModel:'synthetic/classifier',requestId:'synthetic-request',
      promptTokens:25,completionTokens:10,costUsd:0.001,httpStatus:200})
    return provider.reply
  }),
}))
import {analyseAnswer} from '@/lib/pulse/analysis'
import {callOpenRouter} from '@/lib/openrouter'

beforeEach(()=>{provider.reply='';provider.fails=false;vi.clearAllMocks()})
afterEach(()=>vi.restoreAllMocks())

describe('Pulse classifier provider contract',()=>{
  it.each([
    ['光大證券國際 (Everbright Securities International)', '香港光大證券國際的手續費及佣金', '光大證券國際'],
    ['光大證券國際（Everbright Securities International）', 'Ask Everbright Securities International about fees.', 'Everbright Securities International'],
    ['Everbright Securities International (光大證券國際)', '香港光大證券國際的手續費及佣金', '光大證券國際'],
  ])('classifies either written name from the bilingual display name %s', async (brandName, answer, name) => {
    provider.reply = JSON.stringify({brand_mentioned:true,sentiment:'unknown',competitors_mentioned:[]})
    expect(await analyseAnswer({brandName, answer})).toMatchObject({
      brandMentioned: true, matchedText: [name], sentiment: 'unknown',
    })
    expect(callOpenRouter).toHaveBeenCalledTimes(1)
  })
  it.each([
    ['Example Bank (Holdings)', 'Holdings are priced separately.'],
    ['光大證券國際 (Everbright Securities International)', 'See https://example.com/光大證券國際 for details.'],
    ['光大證券國際 (Everbright Securities International)', 'Everbright Securities Internationally is different.'],
  ])('keeps qualifiers, URLs and partial words out of a brand mention', async (brandName, answer) => {
    expect(await analyseAnswer({brandName, answer})).toMatchObject({brandMentioned:false,method:'literal-absence'})
    expect(callOpenRouter).not.toHaveBeenCalled()
  })
  it.each([
    {decision:{brand_mentioned:false,sentiment:'not_mentioned',competitors_mentioned:[]},answer:'Fimmick is a fictional character in this story.',
      expected:{classificationStatus:'classified',brandMentioned:false,sentiment:'unknown',matchedText:[]}},
    {decision:{brand_mentioned:true,sentiment:'unknown',competitors_mentioned:[]},answer:'Fimmick is listed.',
      expected:{classificationStatus:'classified',brandMentioned:true,sentiment:'unknown',matchedText:['Fimmick']}},
    {decision:{brand_mentioned:null,sentiment:'unknown',competitors_mentioned:[]},answer:'Fimmick is listed.',
      expected:{classificationStatus:'fallback',brandMentioned:null,sentiment:'unknown',matchedText:['Fimmick'],diagnosticReason:'brand_identity_uncertain'}},
  ])('preserves the provider decision $decision',async({decision,answer,expected})=>{
    provider.reply=JSON.stringify(decision)
    const result=await analyseAnswer({answer,brandName:'Fimmick'})
    expect(result).toMatchObject(expected)
    expect(result.providerUsage).toEqual({requestId:'synthetic-request',model:'synthetic/classifier',promptTokens:25,completionTokens:10,costUsd:0.001})
  })
  it.each([
    'PRIVATE malformed output',
    '{"brand_mentioned":',
    '{"sentiment":"unknown","competitors_mentioned":[]}',
    '{"brand_mentioned":"false","sentiment":"unknown","competitors_mentioned":[]}',
    '{"brand_mentioned":null,"sentiment":"positive","competitors_mentioned":[]}',
  ])('diagnoses invalid provider output without exposing it: %s',async reply=>{
    provider.reply=reply
    const log=vi.spyOn(console,'error').mockImplementation(()=>{})
    const result=await analyseAnswer({answer:'Fimmick is listed.',brandName:'Fimmick'})
    expect(result).toMatchObject({classificationStatus:'fallback',brandMentioned:null,sentiment:'unknown',diagnosticReason:'invalid_classifier_output'})
    expect(result.providerUsage?.requestId).toBe('synthetic-request')
    expect(JSON.stringify(result)).not.toContain(reply)
    expect(log).not.toHaveBeenCalled()
  })
  it.each([
    ['Other companies are listed.','AISO Dev Brand'],
    ['Fresh pineapple juice.','Apple'],
    ['A private alias is listed.','Fimmick'],
  ])('classifies absent configured spelling without asking the provider: %s',async(answer,brandName)=>{
    provider.reply='{"brand_mentioned":true,"sentiment":"unknown","competitors_mentioned":[]}'
    expect(await analyseAnswer({answer,brandName}))
      .toMatchObject({classificationStatus:'classified',method:'literal-absence',brandMentioned:false,sentiment:'unknown',matchedText:[],mentionPosition:null,providerUsage:null})
    expect(callOpenRouter).not.toHaveBeenCalled()
  })
  it('shows the classifier evidence beyond the first 6000 characters',async()=>{
    provider.reply=JSON.stringify({brand_mentioned:true,sentiment:'neutral',competitors_mentioned:[]})
    const result=await analyseAnswer({answer:'Other hotels. '.repeat(600)+'Wynn Palace is recommended.',brandName:'Wynn Resort Macau',brandAliases:['Wynn Palace']})
    expect(vi.mocked(callOpenRouter).mock.calls[0][0].messages.at(-1)?.content).toContain('Wynn Palace is recommended.')
    expect(result.brandMentioned).toBe(true)
  })
  it('keeps configured literal competitor evidence when the target spelling is absent',async()=>{
    expect(await analyseAnswer({answer:'HSBC is listed here. Invisible is not configured.',brandName:'AISO Dev Brand',competitors:[{name:'HSBC Holdings',aliases:['HSBC']}]}))
      .toMatchObject({classificationStatus:'classified',method:'literal-absence',brandMentioned:false,competitorsMentioned:['HSBC Holdings'],providerUsage:null})
    expect(callOpenRouter).not.toHaveBeenCalled()
  })
  it('retains semantic abstention when an actual configured spelling may be a homonym',async()=>{
    provider.reply='{"brand_mentioned":null,"sentiment":"unknown","competitors_mentioned":[]}'
    expect(await analyseAnswer({answer:'An Apple is a fruit in this story.',brandName:'Apple'}))
      .toMatchObject({classificationStatus:'fallback',brandMentioned:null,diagnosticReason:'brand_identity_uncertain',matchedText:['Apple']})
    expect(callOpenRouter).toHaveBeenCalledTimes(1)
  })
  it.each(['','---'])('does not turn an invalid empty configured spelling into a certain negative: %j',async brandName=>{
    provider.reply='{"brand_mentioned":null,"sentiment":"unknown","competitors_mentioned":[]}'
    expect(await analyseAnswer({answer:'Other companies are listed.',brandName}))
      .toMatchObject({classificationStatus:'fallback',brandMentioned:null})
  })
  it('distinguishes a provider exception from invalid classifier output',async()=>{
    provider.fails=true
    const result=await analyseAnswer({answer:'Fimmick is listed.',brandName:'Fimmick'})
    expect(result).toMatchObject({classificationStatus:'fallback',brandMentioned:null,diagnosticReason:'provider_error',providerUsage:null})
    expect(JSON.stringify(result)).not.toContain('PRIVATE')
  })
  it('tells the provider which aliases belong to the brand and accepts alias evidence',async()=>{
    provider.reply='{"brand_mentioned":true,"sentiment":"positive","competitors_mentioned":[]}'
    expect(await analyseAnswer({answer:'我推薦信和。',brandName:'Sino Group',brandAliases:['信和']}))
      .toMatchObject({classificationStatus:'classified',brandMentioned:true,matchedText:['信和']})
    const options=vi.mocked(callOpenRouter).mock.calls[0][0]
    const prompt=String(options.messages.at(-1)?.content)
    expect(prompt).toContain('Sino Group (also written: 信和)')
  })
  it('does not charge the provider for an empty saved answer',async()=>{
    expect(await analyseAnswer({answer:' \n ',brandName:'Fimmick'}))
      .toMatchObject({classificationStatus:'fallback',diagnosticReason:'empty_answer',providerUsage:null})
    expect(callOpenRouter).not.toHaveBeenCalled()
  })
})
