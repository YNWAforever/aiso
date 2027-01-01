import type {ReferenceStatus} from './contract-recheck'
import type {pilotHandover} from './pilot-handover'
import type {Delivery} from './pilot-governance'
import {parseStrictJson} from '@/lib/security/strict-json'
import {matches,record} from './contract'
import {canCompare} from './contract-recheck'
import {fingerprint} from './intake'

type Snapshot=NonNullable<ReturnType<typeof pilotHandover>>

/** Local coordination only. A file match has no effect on independent review or live access. */
export function pilotChecklist(snapshot:Snapshot,result:ReferenceStatus|undefined,now:number){
  const current=Date.parse(snapshot.observedAt)<=now && now<Date.parse(snapshot.reviewUntil)
  // The receipt can lapse before the contract, even if no saved entry has pinned its deadline.
  const evidenceValid=snapshot.checks.pair && !snapshot.comparison &&
    (snapshot.provenance.status==='example'||snapshot.provenance.status==='missing')
  const comparison=!current || snapshot.provenance.status==='window'?'expired':
    result==='matched' && !evidenceValid?'unavailable':result??'unchecked'
  const next=!current?'renew':
    comparison!=='matched' && comparison!=='unchecked'?'recheck':
    snapshot.status!=='prepared'?'review':comparison==='unchecked'?'compare':'owners'
  const decisions=snapshot.decisions.map(({gate,owner,followUp})=>{
    const exception=snapshot.exceptions.find(item=>item.gate===gate)
    const recheck=snapshot.rechecks.find(item=>item.gate===gate)
    return {gate,owner,followUp,finding:exception?.finding??null,recheck:recheck?.status??null,decision:'pending'}
  })
  return {
    format:'weekly-pilot-checklist.v2',mode:'offline',observedAt:snapshot.observedAt,reviewUntil:snapshot.reviewUntil,
    next,comparison,handover:current?snapshot.next:'renew',independent:snapshot.independent,
    revision:snapshot.evidence.contract.revision,source:snapshot.evidence.contract.source,
    checks:current?snapshot.evidence.playback.passed.length:0,
    outstanding:snapshot.outstanding,exceptions:snapshot.exceptions.length,decisions,
    languages:{en:'pending','zh-HK':'pending'},humanSignoff:'pending',jointDecision:'pending',
    pilot:'hold',liveRelease:'blocked',liveApproval:false,providersEnabled:false,vendorContractVerified:false,
    sandboxVerified:false,externalSpend:0,
  } as const
}

export const checklistLimit=16*1024
export type ChecklistStatus='current'|'blocked'|'expired'|'future'|'changed'|'legacy'|'format'|'size'|'unavailable'
type Review={snapshot:Snapshot;files:Delivery;result?:ReferenceStatus;pairCheck?:string}

/** Only a prepared review with a fresh independent file comparison can be rechecked.
 * The comparison code covers the scoped file pair, receipt bytes and redacted review history.
 * This is an equality check, never an approval or proof of reviewer identity. */
async function reviewCode({snapshot,files,pairCheck}:Review,at:string){
  const previous={...snapshot,observedAt:at,evidence:{...snapshot.evidence,observedAt:at}}
  const receipt=files.origin?.status==='example'?files.origin.fileId():null
  return fingerprint(JSON.stringify(['weekly-pilot-checklist.v2',pairCheck,receipt,previous]))
}

function eligible(review:Review,now:number){
  return !!review.pairCheck && canCompare(review.files,now) &&
    pilotChecklist(review.snapshot,review.result,now).next==='owners'
}

export async function checklistFile(review:Review,clock=Date.now){
  const start=clock()
  const report=pilotChecklist(review.snapshot,review.result,start)
  const reviewKey=eligible(review,start)?await reviewCode(review,report.observedAt):null
  const end=clock()
  if(end<start || (report.next==='owners' && (!reviewKey || !eligible(review,end)))) return null
  return {...report,reviewKey}
}

function instant(value:unknown):value is string{
  return typeof value==='string' && Number.isFinite(Date.parse(value)) && new Date(value).toISOString()===value
}

export async function checkChecklist(text:string|null,review:Review,clock=Date.now):Promise<ChecklistStatus>{
  if(text===null || new TextEncoder().encode(text).length>checklistLimit) return 'size'
  const now=clock()
  try{
    const input=parseStrictJson(text)
    if(!record(input)) return 'format'
    if(input.format==='weekly-pilot-checklist.v1') return 'legacy'
    if(input.format!=='weekly-pilot-checklist.v2'||!instant(input.observedAt)||!instant(input.reviewUntil)) return 'format'
    if(Date.parse(input.observedAt)>now) return 'future'
    if(Date.parse(input.reviewUntil)<=now || Date.parse(review.snapshot.reviewUntil)<=now) return 'expired'
    if(input.observedAt>=input.reviewUntil) return 'format'
    if(input.reviewKey===null || !eligible(review,now)) return 'blocked'
    if(typeof input.reviewKey!=='string' || !/^[0-9a-f]{64}$/.test(input.reviewKey)) return 'format'
    const report=pilotChecklist(review.snapshot,review.result,now)
    const expected={...report,observedAt:input.observedAt,reviewKey:await reviewCode(review,input.observedAt)}
    const end=clock()
    if(end>=Date.parse(input.reviewUntil) || end>=Date.parse(report.reviewUntil)) return 'expired'
    if(end<now || !eligible(review,end)) return 'unavailable'
    return matches(expected,input)?'current':'changed'
  }catch{return 'format'}
}

export async function readChecklist(file:File,review:Review):Promise<ChecklistStatus>{
  if(file.size>checklistLimit) return 'size'
  try{
    const raw=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(await file.arrayBuffer())
    return await checkChecklist(raw,review)
  }catch{return 'format'}
}
