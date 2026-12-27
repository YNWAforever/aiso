import type {ReferenceStatus} from './contract-recheck'
import type {pilotHandover} from './pilot-handover'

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
    format:'weekly-pilot-checklist.v1',mode:'offline',observedAt:snapshot.observedAt,reviewUntil:snapshot.reviewUntil,
    next,comparison,handover:current?snapshot.next:'renew',independent:snapshot.independent,
    revision:snapshot.evidence.contract.revision,source:snapshot.evidence.contract.source,
    checks:current?snapshot.evidence.playback.passed.length:0,
    outstanding:snapshot.outstanding,exceptions:snapshot.exceptions.length,decisions,
    languages:{en:'pending','zh-HK':'pending'},humanSignoff:'pending',jointDecision:'pending',
    pilot:'hold',liveRelease:'blocked',liveApproval:false,providersEnabled:false,vendorContractVerified:false,
    sandboxVerified:false,externalSpend:0,
  } as const
}
