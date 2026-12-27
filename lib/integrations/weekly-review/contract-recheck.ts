import {parseStrictJson} from '@/lib/security/strict-json'
import {matches,record} from './contract'
import {intakePlan} from './delivery-set'
import {fingerprint} from './intake'
import type {Delivery} from './pilot-governance'

export const referenceLimit=4096
export type ReferenceStatus='matched'|'changed'|'future'|'expired'|'format'|'size'|'unavailable'
const legacy='weekly-contract-comparison.v1'
const format='weekly-contract-comparison.v2'
const roles=['discovery','capture','catalogue','origin'] as const
type Role=typeof roles[number]
type Difference={role:Role;change:'missing'|'added'|'different'}
export type ReferenceCheck={status:ReferenceStatus;differences:Difference[]}
type Checks=Record<Role,string|null>
type Selection=NonNullable<ReturnType<typeof selection>>
const result=(status:ReferenceStatus,differences:Difference[]=[]):ReferenceCheck=>({status,differences})
const code=(value:unknown)=>typeof value==='string' && /^[0-9a-f]{64}$/.test(value)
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

function metadata(version:string,at:number,fields:Selection['fields'],nonce:string){
  return {format:version,mode:'offline',checkedAt:new Date(at).toISOString(),...fields,
    nonce,pilot:'hold',humanSignoff:'pending',liveApproval:false,vendorContractVerified:false,
    sandboxVerified:false,providersEnabled:false,externalSpend:0} as const
}

// Each file comparison belongs to a single export. Never expose a reusable file identifier.
async function fileChecks(selected:Selection,nonce:string):Promise<Checks>{
  const values=await Promise.all(roles.map((role,index)=>{
    const part=selected.parts[index]
    return part?fingerprint(JSON.stringify([format,nonce,role,part])):null
  }))
  return {discovery:values[0],capture:values[1],catalogue:values[2],origin:values[3]}
}

async function assemble(fields:ReturnType<typeof metadata>,checks:Checks){
  return {...fields,checks,comparison:await fingerprint(JSON.stringify([fields,checks]))}
}

export async function createReference(files:Delivery,clock=Date.now){
  try{
    const start=clock()
    const selected=selection(files,start)
    if(!selected) return null
    const webCrypto=globalThis.crypto
    const fields=metadata(format,start,selected.fields,webCrypto.randomUUID())
    const output=await assemble(fields,await fileChecks(selected,fields.nonce))
    const end=clock()
    return start<=end && end<Date.parse(output.reviewUntil) && canCompare(files,end)?output:null
  }catch{return null}
}

function parseChecks(input:unknown,catalogue:boolean,origin:boolean):Checks|null{
  if(!record(input) || !code(input.discovery) || !code(input.capture) ||
    !(catalogue?code(input.catalogue):input.catalogue===null) ||
    !(origin?code(input.origin):input.origin===null)) return null
  return {discovery:input.discovery,capture:input.capture,catalogue:input.catalogue,origin:input.origin} as Checks
}

export async function inspectReference(text:string|null,files:Delivery,clock=Date.now):Promise<ReferenceCheck>{
  if(text===null || new TextEncoder().encode(text).length>referenceLimit) return result('size')
  const start=clock()
  let data:unknown
  try{data=parseStrictJson(text)}catch{return result('format')}
  if(!record(data) || (data.format!==format && data.format!==legacy) || !timestamp(data.checkedAt) || !timestamp(data.reviewUntil) ||
    data.checkedAt>=data.reviewUntil || typeof data.nonce!=='string' ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(data.nonce) ||
    !code(data.comparison)) return result('format')
  const at=Date.parse(data.checkedAt),until=Date.parse(data.reviewUntil)
  if(at>start) return result('future')
  if(start>=until) return result('expired')
  const current=selection(files,start)
  if(!current) return result('unavailable')
  try{
    const original=selection(files,at)
    let verdict:ReferenceCheck
    if(data.format===legacy){
      // Old comparison files had one combined value. They cannot locate a difference.
      if(!original) return result('changed')
      const fields=metadata(legacy,at,original.fields,data.nonce)
      const comparison=await fingerprint(JSON.stringify([fields,original.parts]))
      verdict=result(matches({...fields,comparison},data)?'matched':'changed')
    } else {
      if((data.source!=='fixture' && data.source!=='sanitised') || typeof data.revision!=='number' ||
        !Number.isSafeInteger(data.revision) || data.revision<1 || typeof data.catalogue!=='boolean' ||
        typeof data.origin!=='boolean') return result('format')
      const fields=metadata(format,at,{source:data.source,revision:data.revision,reviewUntil:data.reviewUntil,
        catalogue:data.catalogue,origin:data.origin},data.nonce)
      const saved=parseChecks(data.checks,data.catalogue,data.origin)
      // Reject edited or incomplete reports before attributing any difference to a supplied file.
      if(!saved || !matches(await assemble(fields,saved),data)) return result('format')
      const loaded=await fileChecks(current,data.nonce)
      const differences:Difference[]=[]
      for(const role of roles){
        if(loaded[role]===saved[role]) continue
        differences.push({role,change:loaded[role]===null?'missing':saved[role]===null?'added':'different'})
      }
      const same=original && matches(metadata(format,at,original.fields,data.nonce),fields)
      verdict=same && !differences.length?result('matched'):result('changed',differences)
    }
    const end=clock()
    if(end>=until) return result('expired')
    if(end<start || !canCompare(files,end)) return result('unavailable')
    return verdict
  }catch{return result('unavailable')}
}

export async function checkReference(text:string|null,files:Delivery,clock=Date.now):Promise<ReferenceStatus>{
  return (await inspectReference(text,files,clock)).status
}

export async function readReference(file:File,files:Delivery):Promise<ReferenceCheck>{
  if(file.size>referenceLimit) return result('size')
  try{
    const raw=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(await file.arrayBuffer())
    return await inspectReference(raw,files)
  }catch{return result('format')}
}
