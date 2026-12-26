import {describe,expect,it,vi} from 'vitest'
import independent from '../../tests/weekly-review/fixtures/independent-catalogue.json'
import {sampleProfile,mappedSample,checkMappedSample} from '@/lib/integrations/weekly-review/sandbox-mapping'
import {expectedCatalogue,validateCatalogue,catalogueLimit} from '@/lib/integrations/weekly-review/sandbox-catalogue'
import {inspectInterop,interopLimit} from '@/lib/integrations/weekly-review/sandbox-interop'
import {runLocalInterop} from '@/lib/integrations/weekly-review/sandbox-peer'
import {pilotReport,type PilotContext} from '@/lib/integrations/weekly-review/pilot'

const profile=structuredClone(sampleProfile)
profile.aliases.tools.submit='rehearse_start'
profile.aliases.counts.present='seen'
profile.aliases.reply.reference='ack_ticket'
profile.aliases.lookup.reference='read_ticket'
profile.aliases.states.running='processing'
profile.aliases.actions.CHECK_CLASSIFICATION='inspect_labels'
const declaration=JSON.stringify(expectedCatalogue(profile))
const contract=validateCatalogue(declaration,profile)
const binding={packet:'test-only-binding',acceptedAt:new Date(Date.now()-60000).toISOString(),
  validUntil:new Date(Date.now()+3600000).toISOString(),reviewVersion:3,runVersion:4,validationVersion:2}
const context:PilotContext={binding,activity:{pending:0,blocked:0,reconcile:0,drafts:0},
  externalSpend:0,liveRelease:'blocked',vendorConnected:false,humanSignoff:'pending'}
const parse=(text:string|null)=>validateCatalogue(text,profile)
const inspect=(value:unknown)=>inspectInterop(JSON.stringify(value),binding,profile)

describe('independent offline tool declarations',()=>{
  it('accepts the separately authored schema fixture with a different tool and property order',async()=>{
    const text=JSON.stringify(independent)
    expect(validateCatalogue(text,sampleProfile)).toEqual({passed:true,issues:[]})
    expect((await runLocalInterop(binding,sampleProfile,text)).verdict.passed).toBe(true)
    expect(validateCatalogue(text,profile).passed).toBe(false)
  })

  it('matches tools by name and treats only unordered schema keywords as sets',()=>{
    const doc=JSON.parse(declaration)
    const [submit,read]=doc.tools
    doc.tools.reverse()
    submit.inputSchema.required.reverse()
    submit.inputSchema.properties.seen.anyOf.reverse()
    read.outputSchema.oneOf[0].properties.phase.enum.reverse()
    read.outputSchema.oneOf.reverse()
    expect(parse(JSON.stringify(doc))).toEqual({passed:true,issues:[]})
    submit.inputSchema.required[0]=submit.inputSchema.required[1]
    expect(parse(JSON.stringify(doc)).issues).toEqual(['submitInput'])
  })

  it('identifies all four drifted schemas without echoing imported fields',()=>{
    const doc=JSON.parse(declaration)
    const [submit,read]=doc.tools
    submit.inputSchema.properties.seen.anyOf.pop()
    submit.outputSchema.properties.phase.const='private-value'
    read.inputSchema.additionalProperties=true
    read.outputSchema.oneOf[1].properties.proposal.properties.step.enum.pop()
    const result=parse(JSON.stringify(doc))
    expect(result).toEqual({passed:false,issues:['submitInput','submitOutput','readInput','readOutput']})
    expect(JSON.stringify(result)).not.toContain('private-value')
  })

  it('rejects ambiguous, extended, malformed, paid or unbounded catalogues',()=>{
    const doc=JSON.parse(declaration)
    for(const change of [{maxUnits:1},{mode:'live'},{protocol:'unverified'},{endpoint:'not-allowed'},
      {tools:[doc.tools[0],doc.tools[0]]},{tools:[...doc.tools,{}]},{tools:[{...doc.tools[0],extra:true},doc.tools[1]]}]){
      expect(parse(JSON.stringify({...doc,...change})).passed).toBe(false)
    }
    expect(parse(declaration.replace('"maxUnits":0','"maxUnits":5,"maxUnits":0')).issues).toEqual(['format'])
    expect(parse(null).issues).toEqual(['size'])
    expect(parse('界'.repeat(catalogueLimit)).issues).toEqual(['size'])
    expect(parse('{').passed).toBe(false)
    expect(validateCatalogue(declaration,sampleProfile).issues).toEqual(['tools'])
  })
})

it('exchanges only fixed probes across distinct local ports, reconnects and resumes in reverse order',async()=>{
  const fetch=vi.spyOn(globalThis,'fetch').mockRejectedValue(Error('No network'))
  try {
    const result=await runLocalInterop(binding,profile,declaration)
    expect(result.verdict).toEqual({passed:true,status:'matched',connections:2,submissions:2,reads:4})
    const wire=JSON.stringify(result.trace)
    expect(wire).not.toMatch(/https?:|clientId|accountId|customer|actorId|prompt|raw_answer/)
    const alternate=wire.replaceAll('sample-a','independent-ticket')
    expect(inspectInterop(alternate,binding,profile).passed).toBe(true)
    expect(inspectInterop(alternate,binding,sampleProfile).passed).toBe(false)
    expect(inspectInterop(alternate,{...binding,reviewVersion:4},profile).status).toBe('evidence')
    expect(inspectInterop(wire,binding,profile,Date.parse(binding.validUntil)).status).toBe('evidence')
    expect(inspectInterop(wire.replace('"mode":"offline"','"mode":"offline","mode":"offline"'),binding,profile).passed).toBe(false)
    expect(inspectInterop('x'.repeat(interopLimit+1),binding,profile).status).toBe('size')
    expect(fetch).not.toHaveBeenCalled()
  } finally {fetch.mockRestore()}
})

it('rejects crossed jobs, repeated submissions, changed tools, mismatched IDs and missing interruptions',async()=>{
  const {trace}=await runLocalInterop(binding,profile,declaration)
  const copy=()=>JSON.parse(JSON.stringify(trace))
  const first=copy()
  first.sessions[0].calls[0].request.params.arguments.raw='private-value'
  expect(inspect(first).status).toBe('submit')
  const replay=copy()
  replay.sessions[1].calls[0].request.params.name=profile.aliases.tools.submit
  expect(inspect(replay).status).toBe('resume')
  const dup=copy()
  dup.sessions[1].hello.request.id=dup.sessions[1].hello.response.id=dup.sessions[0].hello.request.id
  expect(inspect(dup).status).toBe('id')
  const cursor=copy()
  cursor.sessions[1].catalogue.response.result.nextCursor='more'
  expect(inspect(cursor).status).toBe('reconnect')
  const lost=copy()
  lost.sessions[0].calls[3].response.error.message='unapproved'
  expect(inspect(lost).status).toBe('interruption')
  const crossed=copy()
  const [b,a]=crossed.sessions[1].calls
  b.response.result.structuredContent.proposal=a.response.result.structuredContent.proposal
  expect(inspect(crossed).status).toBe('isolation')
  const wrong=copy()
  wrong.sessions[1].calls[0].response.result.structuredContent.ack_ticket='sample-a'
  expect(inspect(wrong).status).toBe('isolation')
  const extra=copy()
  extra.sessions[1].calls.push(extra.sessions[0].calls[0])
  expect(inspect(extra).status).toBe('sequence')
})

it('rejects expired evidence and schema changes before opening a port',async()=>{
  const ports=vi.fn(()=>{throw Error('Unexpected channel')})
  vi.stubGlobal('MessageChannel',ports)
  try {
    expect((await runLocalInterop({...binding,validUntil:binding.acceptedAt},profile,declaration)).verdict.status).toBe('evidence')
    expect((await runLocalInterop(binding,profile,'{}')).verdict.status).toBe('catalogue')
    expect(ports).not.toHaveBeenCalled()
  } finally {vi.unstubAllGlobals()}
})

it('closes both ports on timeout without retrying the conversation',async()=>{
  vi.useFakeTimers()
  const close=vi.fn(),send=vi.fn()
  vi.stubGlobal('MessageChannel',class {
    port1={close,postMessage:send}
    port2={close}
  })
  try {
    const run=runLocalInterop(binding,profile,declaration)
    await vi.advanceTimersByTimeAsync(4000)
    expect(await run).toMatchObject({trace:null,verdict:{passed:false,status:'timeout'}})
    expect(send).toHaveBeenCalledTimes(1)
    expect(close).toHaveBeenCalledTimes(2)
  } finally {vi.unstubAllGlobals();vi.useRealTimers()}
})

it('distinguishes missing evidence, replay drift and queue blockers while always holding the pilot',async()=>{
  const now=Date.now()
  const mapping=checkMappedSample(JSON.stringify(mappedSample(binding,profile)),binding,profile,now)
  const {trace,verdict:local}=await runLocalInterop(binding,profile,declaration)
  const replay=inspect(trace)
  expect(pilotReport(context,mapping,now,{catalogue:contract})?.localReview).toBe('runExchange')
  expect(pilotReport(context,mapping,now,{catalogue:contract,local})?.localReview).toBe('compareTrace')
  expect(pilotReport(context,mapping,now,{catalogue:contract,local,replay:{...replay,reads:5}})?.localReview).toBe('compareTrace')
  const evidence={catalogue:contract,local,replay}
  for(const key of Object.keys(context.activity)){
    const busy={...context,activity:{...context.activity,[key]:1}}
    expect(pilotReport(busy,mapping,now,evidence)).toMatchObject({pilot:'hold',localReview:'reviewQueue',queueClear:false})
  }
  const result=pilotReport(context,mapping,now,evidence)
  expect(result).toMatchObject({format:'weekly-pilot-readiness.v3',pilot:'hold',localReview:'runControls',
    humanSignoff:'pending',vendorContractVerified:false,sandboxVerified:false,liveRelease:'blocked',
    interoperability:{fileOrigin:'unverified'}})
  expect(JSON.stringify(result)).not.toMatch(/test-only-binding|sample-a|rehearse_start|ack_ticket|accountId|clientId/)
})
