import {expect,it} from 'vitest'
import {signedExample} from '../../tests/weekly-review/intake-fixture'
import proofs from '../../tests/weekly-review/fixtures/origin-examples.json'
import catalogue from '../../tests/weekly-review/fixtures/independent-catalogue.json'
import {sampleProfile} from '@/lib/integrations/weekly-review/sandbox-mapping'
import {readDelivery} from '@/lib/integrations/weekly-review/delivery-set'
import {checkReference,createReference,referenceLimit} from '@/lib/integrations/weekly-review/contract-recheck'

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
it('rechecks expiry after asynchronous processing',async()=>{
  const files=await selection()
  const ref=(await createReference(files,()=>now))!
  const end=Date.parse(ref.reviewUntil)
  const clock=()=>{let tick=0;return ()=>tick++?end:now}
  expect(await createReference(files,clock())).toBeNull()
  expect(await checkReference(JSON.stringify(ref),files,clock())).not.toBe('matched')
})
