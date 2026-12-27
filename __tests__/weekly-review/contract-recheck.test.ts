import {expect,it} from 'vitest'
import {signedExample} from '../../tests/weekly-review/intake-fixture'
import proofs from '../../tests/weekly-review/fixtures/origin-examples.json'
import catalogue from '../../tests/weekly-review/fixtures/independent-catalogue.json'
import {sampleProfile} from '@/lib/integrations/weekly-review/sandbox-mapping'
import {readDelivery} from '@/lib/integrations/weekly-review/delivery-set'
import {checkReference,createReference,inspectReference,referenceLimit} from '@/lib/integrations/weekly-review/contract-recheck'
import {createHash} from 'node:crypto'

const now=Date.UTC(2026,11,20)
const example=signedExample()
const originals=[example.contract,JSON.stringify(example.capture,null,2),JSON.stringify(catalogue),JSON.stringify(proofs.default7)]
async function selection(input=originals){
  const r=await readDelivery(input.map(raw=>new File([raw],'private.json')),sampleProfile,()=>now)
  if(r.status!=='matched') throw Error(r.status)
  return r.files
}

it('matches freshly validated originals in any order and exports no raw identifiers',async()=>{
  const files=await selection()
  const first=await createReference(files,()=>now)
  const raw=JSON.stringify(first)
  expect(first).toMatchObject({mode:'offline',revision:7,source:'fixture',catalogue:true,origin:true,liveApproval:false,
    vendorContractVerified:false,humanSignoff:'pending',pilot:'hold'})
  expect(raw).not.toMatch(/digest|sha256|signature|capture-1|sample_start|private|ticket|packet/i)
  expect(raw).not.toContain(example.capture.contractSha256)
  expect(await createReference(files,()=>now)).not.toEqual(first)
  expect(await checkReference(raw,await selection([...originals].reverse()),()=>now+1)).toBe('matched')
  expect(await checkReference(raw,files,()=>now-1)).toBe('future')
  expect(await checkReference(raw,files,()=>Date.parse(first!.reviewUntil))).toBe('expired')
})
it('detects omitted or reformatted optional evidence and a different but valid capture',async()=>{
  const raw=JSON.stringify(await createReference(await selection(),()=>now))
  for(const input of [originals.slice(0,2),originals.slice(0,3),originals.filter((_,i)=>i!==2),
    originals.map((s,i)=>i===2?s+' ':s),originals.map((s,i)=>i===3?s+' ':s)]){
    expect(await checkReference(raw,await selection(input),()=>now)).toBe('changed')
  }
  const pair=originals.slice(0,2)
  const previous=JSON.stringify(await createReference(await selection(pair),()=>now))
  expect(await checkReference(previous,await selection([pair[0],pair[1]+' ']),()=>now)).toBe('changed')
})
it('refuses invalid or edited reports, stale playback and unresolved comparisons',async()=>{
  const files=await selection()
  const reference=await createReference(files,()=>now)
  const raw=JSON.stringify(reference)
  for(const invalid of [null,'x'.repeat(referenceLimit+1),raw.replace('{','{"revision":7,'),'\uFEFF'+raw,
    JSON.stringify({...reference,liveApproval:true}),JSON.stringify({...reference,extra:true}),
    JSON.stringify({...reference,checkedAt:new Date(now-1000).toISOString()})])
    expect(await checkReference(invalid,files,()=>now)).not.toBe('matched')
  for(const blocked of [{...files,candidate:files.contract},{...files,capture:undefined},{...files,origin:{status:'invalid' as const}}]){
    expect(await createReference(blocked,()=>now)).toBeNull()
    expect(await checkReference(raw,blocked,()=>now)).toBe('unavailable')
  }
})
it('identifies missing, extra and changed files without exposing identifiers or giving partial credit',async()=>{
  const files=await selection()
  const ref=(await createReference(files,()=>now))!
  expect(ref.format).toBe('weekly-contract-comparison.v2')
  const raw=JSON.stringify(ref)
  const compare=async(input:string[])=>inspectReference(raw,await selection(input),()=>now)
  expect(await compare(originals.slice(0,2))).toEqual({status:'changed',differences:[
    {role:'catalogue',change:'missing'},{role:'origin',change:'missing'},
  ]})
  expect(await compare(originals.map((s,i)=>i>1?s+' ':s))).toEqual({status:'changed',differences:[
    {role:'catalogue',change:'different'},{role:'origin',change:'different'},
  ]})
  const pair=await selection(originals.slice(0,2))
  const plain=JSON.stringify(await createReference(pair,()=>now))
  expect((await inspectReference(plain,files,()=>now)).differences).toEqual([
    {role:'catalogue',change:'added'},{role:'origin',change:'added'},
  ])
  const different=await selection([originals[0],originals[1]+' '])
  expect((await inspectReference(plain,different,()=>now)).differences).toEqual([{role:'capture',change:'different'}])
  const next=(await createReference(files,()=>now))!
  expect(next.checks.discovery).not.toBe(ref.checks.discovery)
  for(const value of [{...ref,checks:next.checks},{...ref,checks:{...ref.checks,extra:'x'}},{...ref,origin:false}]){
    expect(await inspectReference(JSON.stringify(value),files,()=>now)).toEqual({status:'format',differences:[]})
  }
})

it('reads a v1 comparison without inventing individual mismatch reasons',async()=>{
  const pair=await selection(originals.slice(0,2))
  const fields={format:'weekly-contract-comparison.v1',mode:'offline',checkedAt:new Date(now).toISOString(),
    source:'fixture',revision:7,reviewUntil:'2030-01-01T00:00:00.000Z',catalogue:false,origin:false,
    nonce:'87acb422-eaf8-41ff-8441-5cfc29c242a9',pilot:'hold',humanSignoff:'pending',liveApproval:false,
    vendorContractVerified:false,sandboxVerified:false,providersEnabled:false,externalSpend:0}
  const hash=(s:string)=>createHash('sha256').update(s).digest('hex')
  const comparison=hash(JSON.stringify([fields,[hash(originals[0]),hash(originals[1]),null,null]]))
  const raw=JSON.stringify({...fields,comparison})
  expect(await inspectReference(raw,pair,()=>now)).toEqual({status:'matched',differences:[]})
  expect(await inspectReference(raw,await selection(),()=>now)).toEqual({status:'changed',differences:[]})
})

it('rechecks expiry after asynchronous processing',async()=>{
  const files=await selection()
  const ref=(await createReference(files,()=>now))!
  const end=Date.parse(ref.reviewUntil)
  const clock=()=>{let tick=0;return ()=>tick++?end:now}
  expect(await createReference(files,clock())).toBeNull()
  expect(await checkReference(JSON.stringify(ref),files,clock())).not.toBe('matched')
})
