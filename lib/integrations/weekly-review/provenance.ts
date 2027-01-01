import {parseStrictJson} from '@/lib/security/strict-json'
import {matches,record} from './contract'
import {fingerprint,intakeLimits,type Intake,type Capture} from './intake'

// This key authenticates only the examples in the local kit. No vendor key or trust-on-import path exists.
const examplePublicKey='746efe83c523d6adc04e38da7fcfc9ce46a9ebeab35a6b2e1d62ea601b889db6'
const bytes=(hex:string)=>Uint8Array.from(hex.match(/../g)!,pair=>parseInt(pair,16))
const encoder=new TextEncoder()
type Failure='size'|'format'|'untrusted'|'pair'|'window'|'invalid'|'unavailable'
export type Origin={status:Failure}|{status:'example';issuedAt:string;validUntil:string;
  applies:(contract:Intake,capture:Capture)=>boolean;fileId:()=>string}

export async function checkOrigin(text:string|null,contract:Intake,capture:Capture,now=Date.now()):Promise<Origin>{
  if(text===null || encoder.encode(text).length>intakeLimits.origin) return {status:'size'}
  if(contract.status!=='matched' || capture.status!=='matched' || !capture.captureDigest ||
    capture.digest!==contract.digest) return {status:'pair'}
  if(contract.source!=='fixture') return {status:'untrusted'}
  try{
    const input=parseStrictJson(text)
    if(!record(input)) return {status:'format'}
    const {signature,issuedAt,validUntil,...header}=input
    if(header.issuer!=='aiso-offline-example' || header.source!=='fixture') return {status:'untrusted'}
    if(typeof signature!=='string' || !/^[0-9a-f]{128}$/.test(signature) ||
      typeof issuedAt!=='string' || typeof validUntil!=='string') return {status:'format'}
    const expected={format:'weekly-pair-origin.v1',issuer:'aiso-offline-example',source:'fixture',
      revision:contract.revision,contractSha256:contract.digest,captureSha256:capture.captureDigest}
    if(!matches(expected,header)) return {status:'pair'}
    const issued=Date.parse(issuedAt),until=Date.parse(validUntil)
    if(!(Date.parse(capture.finishedAt)<=issued && issued<=now && now<until && until<=Date.parse(contract.validUntil)) ||
      new Date(issued).toISOString()!==issuedAt || new Date(until).toISOString()!==validUntil) return {status:'window'}
    const payload=encoder.encode(JSON.stringify({...expected,issuedAt,validUntil}))
    try{
      const key=await crypto.subtle.importKey('raw',bytes(examplePublicKey),'Ed25519',false,['verify'])
      if(!await crypto.subtle.verify('Ed25519',key,bytes(signature),payload)) return {status:'invalid'}
    }catch{return {status:'unavailable'}}
    const id=await fingerprint(text)
    return {status:'example',issuedAt,validUntil,fileId:()=>id,applies:(a,b)=>a.status==='matched' && b.status==='matched' &&
      a.digest===expected.contractSha256 && b.digest===a.digest && b.captureDigest===expected.captureSha256}
  }catch{return {status:'format'}}
}

export function originReview(contract?:Intake,capture?:Capture,origin?:Origin,now=Date.now()){
  if(!origin) return {status:'missing' as const}
  if(origin.status!=='example') return {status:origin.status}
  if(!contract || !capture || !origin.applies(contract,capture)) return {status:'pair' as const}
  if(!(Date.parse(origin.issuedAt)<=now && now<Date.parse(origin.validUntil))) return {status:'window' as const}
  return {status:'example' as const,issuedAt:origin.issuedAt,validUntil:origin.validUntil}
}

export function compareRevision(active:Intake,candidate:Intake,now=Date.now()){
  if(active.status!=='matched') return {status:'baseline' as const}
  if(candidate.status!=='matched') return {status:'rejected' as const,reason:candidate.status,findings:candidate.findings}
  const status=!(Date.parse(active.issuedAt)<=now && now<Date.parse(active.validUntil) &&
    Date.parse(candidate.issuedAt)<=now && now<Date.parse(candidate.validUntil))?'expired':
    candidate.source!==active.source?'source':
    candidate.digest===active.digest?'same':
    candidate.revision===active.revision?'conflict':
    candidate.revision<active.revision?'rollback':
    Date.parse(candidate.issuedAt)<Date.parse(active.issuedAt)?'backdated':'newer'
  return {status,from:active.revision,to:candidate.revision,
    pagesChanged:active.pages!==candidate.pages,expiryChanged:active.validUntil!==candidate.validUntil,
    candidateUntil:candidate.validUntil} as const
}
