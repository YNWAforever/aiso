import {expect,it,vi} from 'vitest'
import {compatibilitySample} from '@/lib/integrations/weekly-review/compatibility'
import {inspectProfile,mappedSample,checkMappedSample,sampleProfile,profileLimit,mappedLimit} from '@/lib/integrations/weekly-review/sandbox-mapping'
import {pilotReport,type PilotContext} from '@/lib/integrations/weekly-review/pilot'
import {template} from '@/lib/integrations/weekly-review/contract'

const now=Date.parse('2026-12-27T08:00:00Z')
const binding={packet:'opaque-local-evidence',acceptedAt:new Date(now-1000).toISOString(),
  validUntil:new Date(now+3600000).toISOString(),reviewVersion:3,runVersion:4,validationVersion:2}
const context:PilotContext={binding,activity:{pending:0,blocked:0,reconcile:0,drafts:0},
  externalSpend:0,liveRelease:'blocked',vendorConnected:false,humanSignoff:'pending'}
const text=JSON.stringify(mappedSample(binding,sampleProfile))
const verify=(s:string|null)=>checkMappedSample(s,binding,sampleProfile,now)

it('translates every catalogue, five-count call, ticket, status and proposal without mutating the runtime',()=>{
  const fetch=vi.spyOn(globalThis,'fetch').mockRejectedValue(Error('offline'))
  const canonical=JSON.stringify(compatibilitySample(binding))
  try {
    const profile=structuredClone(sampleProfile)
    profile.aliases.tools.submit='alias_begin'
    profile.aliases.lookup.reference='lookup_id'
    profile.aliases.reply.reference='response_id'
    profile.aliases.counts.present='mentioned_count'
    profile.aliases.actions.REVIEW_UNMENTIONED_ANSWERS='review_missing_mentions'
    const parsed=inspectProfile(JSON.stringify(profile))
    expect(parsed.profile).toEqual(profile)
    const kit=mappedSample(binding,profile)
    const packet=JSON.parse(JSON.stringify(kit)).packet
    expect(packet.contract.tools[0].name).toBe('alias_begin')
    expect(packet.session.connections[2].catalogue.response.result.tools).toEqual(packet.contract.tools)
    expect(packet.session.connections[0].call.request.params.arguments).toEqual(
      {mentioned_count:18,labelled:30,unlabelled:2,sample_size:32,population:32})
    expect(packet.session.connections[1].call.request.params.arguments).toEqual({lookup_id:'sample-run-1'})
    expect(packet.session.connections[2].call.response.result.structuredContent).toEqual({phase:'completed',
      response_id:'sample-run-1',proposal:{step:'review_missing_mentions',basis:['visibility'],review_role:'search_editor'}})
    expect(packet.actions.cases[0].transcript.exchanges[0].request.params.arguments.mentioned_count).toBeNull()
    const body=JSON.stringify(kit,null,2)
    expect(new TextEncoder().encode(body).length).toBeLessThan(mappedLimit)
    expect(checkMappedSample(body,binding,profile,now)).toEqual({status:'matched',passed:true,actions:4,
      connections:3,recovery:8,controls:8,extraHolds:3})
    expect(verify(body).status).toBe('profile')
    expect(JSON.stringify(compatibilitySample(binding))).toBe(canonical)
    expect(template.tools[0].name).toBe('offline_weekly_submit')
    expect(fetch).not.toHaveBeenCalled()
  } finally {fetch.mockRestore()}
})

it('rejects missing, extra, ambiguous, unsafe and oversized mapping fields',()=>{
  for(const [key,patch] of Object.entries({
    tools:{read:'SAMPLE_START'},counts:{present:'labelled'},reply:{result:'constructor'},
    states:{running:'https://example.invalid'},actions:{CHECK_SAMPLE:'a'.repeat(49)},lookup:{reference:'__proto__'},
    proposal:{owner:'password'},
  })){
    const profile=JSON.parse(JSON.stringify(sampleProfile))
    Object.assign(profile.aliases[key],patch)
    expect(inspectProfile(JSON.stringify(profile))).toEqual({issue:key,profile:null})
    expect(()=>mappedSample(binding,profile)).toThrow()
  }
  for (const patch of [{maxUnits:1},{mode:'connected'},{protocol:'unknown'},{target:'not-allowed'},{aliases:{}}]){
    expect(inspectProfile(JSON.stringify({...sampleProfile,...patch})).profile).toBeNull()
  }
  expect(inspectProfile('{').issue).toBe('format')
  expect(inspectProfile('界'.repeat(profileLimit)).issue).toBe('size')
  expect(inspectProfile(null).issue).toBe('size')
})

it('refuses repeated decoded keys in either file even when the last value would pass',()=>{
  const twice=(s:string)=>s.replace('"maxUnits":0','"max\\u0055nits":12,"maxUnits":0')
  expect(inspectProfile(twice(JSON.stringify(sampleProfile))).issue).toBe('format')
  expect(verify(twice(text)).status).toBe('format')
})

it('rejects drift in each independently mapped section and extra destinations',()=>{
  const kit=()=>JSON.parse(text)
  const contract=kit()
  contract.packet.contract.tools[0].inputSchema.properties.extra={type:'string'}
  expect(verify(JSON.stringify(contract)).status).toBe('contract')
  const actions=kit()
  actions.packet.actions.cases[0].transcript.exchanges[0].request.params.arguments.extra=1
  expect(verify(JSON.stringify(actions)).status).toBe('actions')
  const altered=kit()
  altered.packet.actions.cases[2].transcript.exchanges[0].request.params.arguments.mentions=17
  expect(verify(JSON.stringify(altered)).status).toBe('actions')
  const duplicate=kit()
  duplicate.packet.session.connections[1].call.request.params.name=sampleProfile.aliases.tools.submit
  expect(verify(JSON.stringify(duplicate)).status).toBe('reconnect')
  const changed=kit()
  changed.packet.session.connections[0].call.request.params.arguments.mentions=17
  expect(verify(JSON.stringify(changed)).status).toBe('reconnect')
  const drift=kit()
  drift.packet.session.connections[2].catalogue.response.result.nextCursor='extra'
  expect(verify(JSON.stringify(drift)).status).toBe('reconnect')
  const recovery=kit()
  recovery.packet.recovery.tests.pop()
  expect(verify(JSON.stringify(recovery)).status).toBe('recovery')
  const hold=kit()
  hold.holds[0].phase=sampleProfile.aliases.states.done
  expect(verify(JSON.stringify(hold)).status).toBe('allowance')
  expect(verify(JSON.stringify({...kit(),endpoint:'forbidden'})).status).toBe('format')
  expect(verify(text.replaceAll('sample-run-1','example-1')).status).toBe('distinct')
  expect(verify(text.replaceAll('sample-run-1','new-unique-ticket')).passed).toBe(true)
})

it('binds comparisons to the exact validation and fails closed on malformed, expired or unbounded data',()=>{
  expect(verify(null).status).toBe('size')
  expect(verify('界'.repeat(mappedLimit)).status).toBe('size')
  expect(verify('bad json').passed).toBe(false)
  for(const patch of [{validationVersion:1},{reviewVersion:1},{runVersion:1},{packet:'foreign'}]){
    expect(checkMappedSample(text,{...binding,...patch},sampleProfile,now).status).toBe('evidence')
  }
  expect(checkMappedSample(text,binding,sampleProfile,Date.parse(binding.validUntil)).status).toBe('evidence')
  expect(checkMappedSample(text,binding,sampleProfile,now-2000).passed).toBe(false)
})

it('keeps a clean synthetic run on hold, separates operational blockers and redacts reports',()=>{
  const pass=verify(text)
  expect(pilotReport(context,pass,now)).toMatchObject({localReview:'checkContract',queueClear:true,pilot:'hold',
    liveRelease:'blocked',externalSpend:0,humanSignoff:'pending',vendorContractVerified:false,sandboxVerified:false})
  for (const key of Object.keys(context.activity)){
    const result=pilotReport({...context,activity:{...context.activity,[key]:1}},pass,now)
    expect(result).toMatchObject({queueClear:false,localReview:'checkContract',pilot:'hold'})
  }
  expect(pilotReport(context,verify('invalid'),now)?.localReview).toBe('fixMapping')
  expect(pilotReport(context,pass,Date.parse(binding.validUntil))).toBeNull()
  expect(pilotReport({...context,activity:{...context.activity,drafts:-1}},pass,now)).toBeNull()
  expect(JSON.stringify(pilotReport(context,pass,now))).not.toMatch(/sample_start|opaque-local|sample-run|mentions|https?:|packet|customerId|accountId|actorId/)
})
