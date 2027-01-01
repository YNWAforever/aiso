import {parseStrictJson} from '@/lib/security/strict-json'
import {matches,record} from './contract'
import {currentEvidence,evidenceFor} from './sandbox-interop'
import type {CompatibilityBinding} from './compatibility'
import type {Delivery} from './pilot-governance'
import type {pilotHandover} from './pilot-handover'
import {controlNames} from './sandbox-playback'

const encoder=new TextEncoder()
export const handoverLimit=64*1024

// Scoped to this validation, never a reusable file hash. The server only compares client declarations.
// The origin receipt is checked independently on every browser that prepares a handover.
export async function pairComparison(binding:CompatibilityBinding,files:Delivery,now=Date.now()){
  const {contract,capture}=files
  if(!currentEvidence(binding,now) || contract?.status!=='matched' || capture?.status!=='matched' ||
    !capture.playback?.passed || !controlNames.every(name=>capture.playback?.checks[name]===true) ||
    capture.digest!==contract.digest || !capture.captureDigest ||
    !(Date.parse(contract.issuedAt)<=now && Date.parse(capture.finishedAt)<=now && now<Date.parse(contract.validUntil))) return
  const catalogue=files.catalogue?.(contract.digest,capture.captureDigest)
  if(files.catalogue && !catalogue) return
  // Preserve the exact v1 input for previously saved pairs without a supplemental catalogue.
  const input=JSON.stringify([catalogue?'weekly-pair-check.v2':'weekly-pair-check.v1',evidenceFor(binding),
    contract.source,contract.revision,contract.digest,capture.captureDigest,...(catalogue?[catalogue]:[])])
  const bytes=await crypto.subtle.digest('SHA-256',encoder.encode(input))
  return Array.from(new Uint8Array(bytes),value=>value.toString(16).padStart(2,'0')).join('')
}

type Snapshot=ReturnType<typeof pilotHandover>
export type Freshness='current'|'expired'|'future'|'changed'|'format'|'size'|'unavailable'

function timestamp(value:unknown):value is string{
  return typeof value==='string' && Number.isFinite(Date.parse(value)) && new Date(value).toISOString()===value
}

// Compare the entire redacted report with a new observation. Never import file values into live state.
export function compareHandover(text:string|null,current:Snapshot,now=Date.now()):Freshness{
  if(!current || !(Date.parse(current.observedAt)<=now && now<Date.parse(current.reviewUntil))) return 'unavailable'
  if(text===null || encoder.encode(text).length>handoverLimit) return 'size'
  try{
    const input=parseStrictJson(text)
    if(!record(input) || input.format!==current.format || !timestamp(input.observedAt) ||
      !timestamp(input.reviewUntil) || !record(input.evidence) || input.evidence.observedAt!==input.observedAt ||
      input.observedAt>=input.reviewUntil) return 'format'
    if(Date.parse(input.observedAt)>now) return 'future'
    if(Date.parse(input.reviewUntil)<=now) return 'expired'
    const previous={...input,observedAt:current.observedAt,evidence:{...input.evidence,observedAt:current.observedAt}}
    return matches(current,previous)?'current':'changed'
  }catch{return 'format'}
}
