import {parseStrictJson} from '@/lib/security/strict-json'
import {matches,record} from './contract'
import {intakePlan} from './delivery-set'
import {fingerprint} from './intake'
import type {Delivery} from './pilot-governance'

export const referenceLimit=4096
export type ReferenceStatus='matched'|'changed'|'future'|'expired'|'format'|'size'|'unavailable'
const format='weekly-contract-comparison.v1'
function timestamp(value:unknown):value is string{
  return typeof value==='string' && Number.isFinite(Date.parse(value)) && new Date(value).toISOString()===value
}

// Compare the supplied set only. A comparison is neither a signature nor evidence of vendor identity.
function selection(files:Delivery,now:number){
  const {contract,capture,catalogue,origin,candidate}=files
  if(candidate || contract?.status!=='matched' || capture?.status!=='matched' || !capture.captureDigest) return null
  const plan=intakePlan(files,now)
  if(!['example','origin','vendor'].includes(plan.next) || !plan.reviewUntil || plan.checks!==8 ||
    (origin && plan.provenance!=='example')) return null
  const extra=catalogue?.(contract.digest,capture.captureDigest)
  if(catalogue && !extra) return null
  return {
    fields:{source:contract.source,revision:contract.revision,reviewUntil:plan.reviewUntil,
      catalogue:!!extra,origin:!!origin},
    parts:[contract.digest,capture.captureDigest,extra??null,origin?.status==='example'?origin.fileId():null],
  }
}
export const canCompare=(files:Delivery,now:number)=>!!selection(files,now)

async function reference(files:Delivery,at:number,nonce:string){
  const selected=selection(files,at)
  if(!selected) return null
  const fields={format,mode:'offline',checkedAt:new Date(at).toISOString(),...selected.fields,
    nonce,pilot:'hold',humanSignoff:'pending',liveApproval:false,vendorContractVerified:false,
    sandboxVerified:false,providersEnabled:false,externalSpend:0} as const
  // A new nonce on export prevents the output acting as a stable per-file identifier.
  const comparison=await fingerprint(JSON.stringify([fields,selected.parts]))
  return {...fields,comparison}
}

export async function createReference(files:Delivery,clock=Date.now){
  try{
    const start=clock()
    const webCrypto=globalThis.crypto
    const output=await reference(files,start,webCrypto.randomUUID())
    const end=clock()
    return output && start<=end && end<Date.parse(output.reviewUntil) && canCompare(files,end)?output:null
  }catch{return null}
}

export async function checkReference(text:string|null,files:Delivery,clock=Date.now):Promise<ReferenceStatus>{
  if(text===null || new TextEncoder().encode(text).length>referenceLimit) return 'size'
  const start=clock()
  let data:unknown
  try{data=parseStrictJson(text)}catch{return 'format'}
  if(!record(data) || data.format!==format || !timestamp(data.checkedAt) || !timestamp(data.reviewUntil) ||
    data.checkedAt>=data.reviewUntil || typeof data.nonce!=='string' ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(data.nonce) ||
    typeof data.comparison!=='string' || !/^[0-9a-f]{64}$/.test(data.comparison)) return 'format'
  const at=Date.parse(data.checkedAt),until=Date.parse(data.reviewUntil)
  if(at>start) return 'future'
  if(start>=until) return 'expired'
  if(!canCompare(files,start)) return 'unavailable'
  try{
    const expected=await reference(files,at,data.nonce)
    const end=clock()
    if(end>=until) return 'expired'
    if(end<start || !canCompare(files,end)) return 'unavailable'
    return expected && matches(expected,data)?'matched':'changed'
  }catch{return 'unavailable'}
}

export async function readReference(file:File,files:Delivery):Promise<ReferenceStatus>{
  if(file.size>referenceLimit) return 'size'
  try{
    const raw=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(await file.arrayBuffer())
    return await checkReference(raw,files)
  }catch{return 'format'}
}
