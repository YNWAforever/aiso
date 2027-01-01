import {expect,it,vi} from 'vitest'
import {exerciseControls,openPlayback,controlNames} from '@/lib/integrations/weekly-review/sandbox-playback'
import {pilotReport,type PilotContext} from '@/lib/integrations/weekly-review/pilot'
import {governanceReport} from '@/lib/integrations/weekly-review/pilot-governance'
import {checkCapture,checkIntake} from '@/lib/integrations/weekly-review/intake'
import {intakeFixture} from '../../tests/weekly-review/intake-fixture'
import {currentEvidence,inspectInterop,probeCounts} from '@/lib/integrations/weekly-review/sandbox-interop'
import {runLocalInterop} from '@/lib/integrations/weekly-review/sandbox-peer'
import {expectedCatalogue,verifyContract} from '@/lib/integrations/weekly-review/sandbox-catalogue'
import {checkMappedSample,mappedSample,sampleProfile} from '@/lib/integrations/weekly-review/sandbox-mapping'

const profile=structuredClone(sampleProfile)
profile.aliases.reply.reference='private_ref'
profile.aliases.counts.unknown='private_unknown'
profile.aliases.proposal.action='private_action'
const catalogue=JSON.stringify(expectedCatalogue(profile))
const binding={packet:'fixture-binding',acceptedAt:new Date(Date.now()-1000).toISOString(),
  validUntil:new Date(Date.now()+3600000).toISOString(),reviewVersion:1,runVersion:2,validationVersion:1}
const context:PilotContext={binding,activity:{pending:0,reconcile:0,drafts:0,blocked:0},
  humanSignoff:'pending',vendorConnected:false,liveRelease:'blocked',externalSpend:0}
const mapping=checkMappedSample(JSON.stringify(mappedSample(binding,profile)),binding,profile)
const trace=async()=>JSON.stringify((await runLocalInterop(binding,profile,catalogue)).trace)

it('reports field-level contract drift even for reordered alternatives without disclosing imported names',()=>{
  const doc=JSON.parse(catalogue)
  const [submit,read]=doc.tools
  doc.tools.reverse()
  delete submit.inputSchema.properties.private_unknown
  submit.inputSchema.properties.intruder={value:'private-value'}
  submit.inputSchema.properties.sample_size.maximum=999
  submit.outputSchema.properties.phase.const='different'
  read.inputSchema.additionalProperties=true
  read.outputSchema.oneOf.reverse()
  read.outputSchema.oneOf[0].properties.proposal.properties.private_action.enum.pop()
  const report=verifyContract(JSON.stringify(doc),profile)
  expect(report.passed).toBe(false)
  expect(report.findings).toEqual(expect.arrayContaining([
    {boundary:'submitInput',field:'root.unknown',rule:'missing'},
    {boundary:'submitInput',field:'root',rule:'unexpected'},
    {boundary:'submitInput',field:'root.included',rule:'bounds'},
    {boundary:'submitOutput',field:'root.status',rule:'values'},
    {boundary:'readInput',field:'root',rule:'closed'},
    {boundary:'readOutput',field:'complete.result.action',rule:'values'},
  ]))
  expect(JSON.stringify(report)).not.toMatch(/private|intruder|different|999/)
})

it('does not credit schema boundaries for an invalid envelope or aliases',()=>{
  for(const invalid of [null,'{}','bad',catalogue.replace('"maxUnits":0','"maxUnits":1'),
    catalogue.replace('"tools":','"tools":[],"tools":')]){
    const report=verifyContract(invalid,profile)
    expect(report.boundaries.every(row=>row.status==='unchecked')).toBe(true)
    expect(report.findings).toEqual([])
  }
  const good=verifyContract(catalogue,profile)
  expect(good.boundaries.filter(row=>row.status==='matched')).toHaveLength(4)
  expect(good).toMatchObject({passed:true,vendorContractVerified:false,humanSignoff:'pending',pilot:'hold'})
})

it('refuses mismatched, expired or invalid evidence before opening the playback',async()=>{
  const text=await trace()
  expect(openPlayback(binding,profile,'{}',text,0)).toBeNull()
  expect(openPlayback(binding,sampleProfile,catalogue,text,0)).toBeNull()
  expect(openPlayback({...binding,packet:'elsewhere'},profile,catalogue,text,0)).toBeNull()
  expect(openPlayback(binding,profile,catalogue,text.replace('sample-a','unknown'),0)).toBeNull()
  expect(openPlayback(binding,profile,catalogue,text,0,()=>Date.parse(binding.validUntil))).toBeNull()
  expect((await exerciseControls(binding,profile,catalogue,'{}')).passed).toBe(false)
})

it('stops on evidence expiry, wrong projections and receipt mismatch with no further consumption',async()=>{
  const text=await trace()
  let now=Date.now()
  const open=()=>openPlayback(binding,profile,catalogue,text,0,()=>now)!
  const invalid=open()
  expect(await invalid.adapter.submit(probeCounts[1])).toBeNull()
  expect(await invalid.adapter.submit(probeCounts[0])).toBeNull()
  const run=open()
  const other=open()
  await other.adapter.submit(probeCounts[0])
  expect(await other.adapter.read('sample-b')).toBeNull()
  expect(await other.adapter.read('sample-a')).toBeNull()
  expect(other.stats().reads).toBe(0)
  const responses=await Promise.all(Array.from({length:6},()=>run.adapter.submit(probeCounts[0])))
  expect(responses.filter(Boolean)).toHaveLength(1)
  now=Date.parse(binding.validUntil)
  expect(currentEvidence(binding,now)).toBe(false)
  expect(await run.adapter.read('sample-a')).toBeNull()
  expect(run.stats()).toEqual({phase:'stopped',reads:0,submissions:1})
})

it('requires all eight checks, rechecks queue state, and never authorises a pilot',async()=>{
  const text=await trace()
  const now=Date.now()
  const local=inspectInterop(text,binding,profile,now)
  const base={catalogue:verifyContract(catalogue,profile),local,replay:local}
  const network=vi.spyOn(globalThis,'fetch').mockRejectedValue(Error('Offline'))
  try{
    const controls=await exerciseControls(binding,profile,catalogue,text,now)
    expect(controls.passed).toBe(true)
    expect(network).not.toHaveBeenCalled()
    const evidence={...base,controls}
    const report=pilotReport(context,mapping,now,evidence)!
    expect(governanceReport(pilotReport(context,mapping,now,base),{}, {},now)).toBeNull()
    expect(governanceReport(report,{}, {},Date.parse(binding.validUntil))).toBeNull()
    expect(report).toMatchObject({localReview:'complete',pilot:'hold',liveRelease:'blocked',vendorConnected:false,
      humanSignoff:'pending',externalSpend:0,controlledTest:{status:'passed',jobsPerTrial:1,submissionLimit:1,
        readLimit:2,passed:controlNames,missing:[]}})
    for(const key of controlNames){
      const partial={...controls,checks:{...controls.checks,[key]:false}}
      expect(pilotReport(context,mapping,now,{...base,controls:partial})).toMatchObject({
        localReview:'runControls',controlledTest:{status:'failed',missing:[key]}})
    }
    for(const key of Object.keys(context.activity)){
      const busy={...context,activity:{...context.activity,[key]:1}}
      expect(governanceReport(pilotReport(busy,mapping,now,evidence),{}, {},now)).toBeNull()
      expect(pilotReport(busy,mapping,now,evidence)).toMatchObject({localReview:'reviewQueue',
        controlledTest:{permitted:false,status:'blocked',passed:[]}})
    }
    expect(JSON.stringify(report)).not.toMatch(/private_|fixture-binding|sample-a|sample-b|ticket|https?:/)
  }finally{network.mockRestore()}
})

it('separates owner follow-ups from decisions and binds the register to the shorter evidence window',async()=>{
  const now=Date.now()
  const {contract:input,capture:sample}=intakeFixture(now)
  const contract=await checkIntake(input,sampleProfile,now)
  const capture=checkCapture(JSON.stringify(sample),contract,sampleProfile,now)
  const sampleTools=JSON.stringify(expectedCatalogue(sampleProfile))
  const sampleTrace=JSON.stringify((await runLocalInterop(binding,sampleProfile,sampleTools)).trace)
  const local=inspectInterop(sampleTrace,binding,sampleProfile,now)
  const trial=checkMappedSample(JSON.stringify(mappedSample(binding,sampleProfile)),binding,sampleProfile)
  const ready=pilotReport(context,trial,now,{catalogue:verifyContract(sampleTools,sampleProfile),local,replay:local,
    controls:await exerciseControls(binding,sampleProfile,sampleTools,sampleTrace,now)})
  expect(governanceReport(ready,{}, {},now)?.review.status).toBe('contract')
  const report=governanceReport(ready,{contract,capture},{operations:'escalate',sandboxAccess:'correct',
    humanSignoff:'approve' as never},now)!
  expect(report).toMatchObject({reviewUntil:binding.validUntil,review:{status:'fixtureOnly'},escalations:1,
    pilot:'hold',humanSignoff:'pending',languages:{en:'pending','zh-HK':'pending'},externalSpend:0})
  expect(report.rows.map(row=>row.followUp)).toEqual(['request','correct','request','request','escalate','request'])
  expect(report.rows.every(row=>row.decision==='pending')).toBe(true)
  expect(JSON.stringify(report)).not.toMatch(/approve|capture-1|page-2|ticket|sample_start|packet|sha256|digest/i)
  const earlier=new Date(now+500).toISOString()
  const changed=await checkIntake(JSON.stringify({...JSON.parse(input),validUntil:earlier}),sampleProfile,now)
  expect(governanceReport(ready,{contract:changed,capture},{},now)).toMatchObject({reviewUntil:earlier,
    review:{capture:{status:'binding'}}})
  expect(governanceReport(ready,{contract:changed,capture},{},now+500)?.review.status).toBe('expired')
})
