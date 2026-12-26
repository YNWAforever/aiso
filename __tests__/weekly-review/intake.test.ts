import {describe,expect,it,vi} from 'vitest'
import {createHash} from 'node:crypto'
import {intakeFixture} from '../../tests/weekly-review/intake-fixture'
import {sampleProfile} from '@/lib/integrations/weekly-review/sandbox-mapping'
import {checkIntake,checkCapture,deliveryReport} from '@/lib/integrations/weekly-review/intake'

const now=Date.parse('2026-12-25T12:00:00.000Z')
const {contract,capture}=intakeFixture(now)
const intake=(raw:string|null)=>checkIntake(raw,sampleProfile,now)
const json=JSON.stringify

describe('CreativeMax file intake',()=>{
  it('joins two ordered discovery pages, correlates the exact bytes and checks both sessions offline',async()=>{
    const network=vi.spyOn(globalThis,'fetch').mockRejectedValue(Error('Offline'))
    try {
      const result=await intake(contract)
      expect(result).toMatchObject({status:'matched',pages:2,revision:7,source:'fixture',digest:capture.contractSha256})
      const proof=checkCapture(json(capture),result,sampleProfile,now)
      expect(proof).toMatchObject({status:'matched',frames:22,sessions:2,submissions:2,reads:4})
      expect(network).not.toHaveBeenCalled()
      const report=deliveryReport(result,proof,now)
      expect(report).toMatchObject({status:'fixtureOnly',pilot:'hold',origin:'unverified',vendorContractVerified:false,
        sandboxVerified:false,externalSpend:0,humanSignoff:'pending'})
      expect(json(report)).not.toMatch(/sha256|digest|page-2|ticket|sample_start|capture-1|mentions|arguments/i)
    } finally {network.mockRestore()}
  })
  it('accepts one complete page and permits only a declaration of sanitised origin',async()=>{
    const candidate=JSON.parse(contract)
    const list=candidate.pages[0].response.result
    list.tools.push(candidate.pages.pop().response.result.tools[0])
    delete list.nextCursor
    candidate.source='sanitised'
    const raw=json(candidate)
    const result=await intake(raw)
    expect(result).toMatchObject({status:'matched',pages:1,source:'sanitised'})
    const proof=checkCapture(json({...capture,source:'sanitised',contractSha256:createHash('sha256').update(raw).digest('hex')}),result,sampleProfile,now)
    expect(deliveryReport(result,proof,now)).toMatchObject({status:'review',origin:'unverified',pilot:'hold',sandboxVerified:false})
  })
  it('blocks malformed, unbounded, duplicate-key and unsolicited metadata',async()=>{
    for(const raw of [null,'{}','[','界'.repeat(12000),contract.replace('"revision":','"revision":7,"revision":'),
      ...[{destination:'private'}, {maxUnits:1},{revision:1.1},{source:'verified'},{mode:'live'},{provider:'other'},
        {issuedAt:'2026-02-31T00:00:00.000Z'},{validUntil:new Date(now).toISOString()},
        {issuedAt:new Date(now+100).toISOString()}].map(delta=>json({...JSON.parse(contract),...delta}))]){
      const result=await intake(raw)
      expect(result.status).not.toBe('matched')
      expect(checkCapture(json(capture),result,sampleProfile,now).status).toBe('contract')
    }
  })
  it('refuses partial lists, switched cursors, duplicate IDs, extra properties, and schema drift',async()=>{
    for(const key of ['partial','cursor','reused','id','extra','wrong','duplicate','schema']){
      const doc=JSON.parse(contract)
      const [a,b]=doc.pages
      if(key==='partial') doc.pages.pop()
      if(key==='cursor') b.request.params.cursor='private-link'
      if(key==='reused') b.request.id=b.response.id=a.request.id
      if(key==='id') a.response.id++
      if(key==='extra') b.response.result.nextCursor='private-link'
      if(key==='wrong') b.request.method='tools/call'
      if(key==='duplicate') b.response.result.tools=a.response.result.tools
      if(key==='schema') b.response.result.tools[0].inputSchema.additionalProperties=true
      const result=await intake(json(doc))
      expect(result.status).not.toBe('matched')
      expect(json(result)).not.toMatch(/private-link|sample_start/)
      if(key==='schema') expect(result.findings).toContainEqual({boundary:'submitInput',field:'root',rule:'closed'})
    }
  })
  it('checks byte identity, revision, origin, evidence scope and expiry even after a successful match',async()=>{
    const result=await intake(contract)
    const text=json(capture)
    expect(checkCapture(text,await intake(contract+' '),sampleProfile,now).status).toBe('binding')
    for(const delta of [{revision:8},{source:'sanitised'},{contractSha256:'no'},{maxUnits:1},{approved:true}]){
      expect(checkCapture(json({...capture,...delta}),result,sampleProfile,now).status).not.toBe('matched')
    }
    const expired=now+30*86400000
    expect(checkCapture(text,result,sampleProfile,expired).status).toBe('expired')
    expect(deliveryReport(result,checkCapture(text,result,sampleProfile,now),expired).status).toBe('expired')
  })
  it('rejects extra events, clock reversals, session swaps, crossed replies and operational identifiers',async()=>{
    const result=await intake(contract)
    const text=json(capture)
    for(const item of [null,'','界'.repeat(34000),text.replace('"frames":','"frames":[],"frames":'),
      text.replaceAll('capture-1','private-id'),text.replace('review_labels','review_omissions'),
      text.replace('"session":1','"session":2'),text.replace('"id":101','"id":105'),
      text.replace('"code":-32603','"code":0'),text.replace('"labelled":30','"labelled":31'),
      text.replaceAll('"listChanged":false','"listChanged":true'),
      text.replace(capture.frames[1].at,capture.frames[5].at),text.replace(capture.frames[0].at,new Date(now-86400000).toISOString()),
      text.replace(capture.frames[21].at,new Date(now+1).toISOString()),
      json({...capture,frames:capture.frames.slice(1)}),json({...capture,frames:[...capture.frames,capture.frames[0]]})]){
      const verdict=checkCapture(item,result,sampleProfile,now)
      expect(verdict.status).not.toBe('matched')
      expect(JSON.stringify(verdict)).not.toMatch(/private-id/)
    }
  })
})
