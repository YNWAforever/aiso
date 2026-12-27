import {parseStrictJson} from '@/lib/security/strict-json'
import {record} from './contract'
import {checkIntake,deliveryReport,intakeLimits,intakeText,readCapture} from './intake'
import {checkOrigin,originReview} from './provenance'
import type {MappingProfile} from './sandbox-mapping'
import type {Delivery} from './pilot-governance'

export type SetIssue='count'|'size'|'format'|'duplicate'|'missing'|'contract'|'capture'|'origin'|'expired'|'playback'
type Selection={status:SetIssue}|{status:'matched';files:Delivery}

function kindOf(value:unknown){
  if(!record(value)) return null
  switch(value.format){
    case 'weekly-contract-intake.v1':return 'contract'
    case 'weekly-sandbox-evidence.v1':return 'capture'
    case 'weekly-pair-origin.v1':return 'origin'
    default:return null
  }
}

/** Apply one complete selection or nothing. Filenames never select the role or enter a report. */
export async function readDelivery(selected:readonly File[],profile:MappingProfile,clock=Date.now):Promise<Selection>{
  if(selected.length<2 || selected.length>3) return {status:'count'}
  const files=[...selected]
  const total=intakeLimits.contract+intakeLimits.capture+intakeLimits.origin
  if(files.some(file=>file.size>intakeLimits.capture) || files.reduce((n,file)=>n+file.size,0)>total) return {status:'size'}
  const input:Partial<Record<keyof typeof intakeLimits,string>>={}
  const start=clock()
  try {
    const mapping=structuredClone(profile)
    for(const file of files){
      const raw=await intakeText(file,'capture')
      if(!raw) return {status:'format'}
      const kind=kindOf(parseStrictJson(raw))
      if(!kind) return {status:'format'}
      if(file.size>intakeLimits[kind]) return {status:'size'}
      if(input[kind]!==undefined) return {status:'duplicate'}
      input[kind]=raw
    }
    if(!input.contract || !input.capture) return {status:'missing'}
    const contract=await checkIntake(input.contract,mapping,start)
    if(contract.status!=='matched') return {status:contract.status==='expired'?'expired':'contract'}
    const capture=await readCapture(input.capture,contract,mapping,start)
    if(capture.status!=='matched') return {status:'capture'}
    if(deliveryReport(contract,capture,start).playback.status!=='passed') return {status:'playback'}
    const origin=input.origin?await checkOrigin(input.origin,contract,capture,start):undefined
    if(origin && origin.status!=='example') return {status:'origin'}
    const end=clock()
    if(!(end>=start && end<Date.parse(contract.validUntil)) ||
      (origin && originReview(contract,capture,origin,end).status!=='example')) return {status:'expired'}
    if(!contract.sameProfile(profile)) return {status:'contract'}
    return {status:'matched',files:{contract,capture,origin}}
  } catch {return {status:'format'}}
}

/** Recompute for every view and export. Even complete examples leave vendor approval outstanding. */
export function intakePlan(files:Delivery,now=Date.now()){
  const report=deliveryReport(files.contract,files.capture,now)
  const proof=originReview(files.contract,files.capture,files.origin,now)
  const next=report.contract.status!=='matched'?'contract':files.candidate?'revision':
    report.capture.status!=='matched'?'capture':report.playback.status!=='passed'?'playback':
    report.contract.source==='sanitised'?'vendor':proof.status==='example'?'example':'origin'
  const until=proof.status==='example'?proof.validUntil:report.contract.validUntil
  return {
    next,owner:next==='capture'||next==='playback'?'sandboxAdmin':'integration',
    revision:report.contract.revision,source:report.contract.source,checks:report.playback.passed.length,
    reviewUntil:until,provenance:proof.status,pilot:'hold',vendorContractVerified:false,sandboxVerified:false,
    humanSignoff:'pending',externalSpend:0,
  } as const
}
