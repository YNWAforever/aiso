import {pilotGates,type pilotReport} from './pilot'
import {pilotAcceptance,reviewFindings,type Delivery,type Finding,type FollowUps,type PilotEntry} from './pilot-governance'

type Assessment=NonNullable<ReturnType<typeof pilotAcceptance>>
type Check='missing'|'stale'|'inactive'|'waiting'|'returned'|'checked'

export function reviewState(entry?:PilotEntry):Check{
  if(!entry) return 'missing'
  if(!entry.current) return 'stale'
  if(!entry.authorActive) return 'inactive'
  if(!entry.review) return 'waiting'
  if(!entry.review.active) return 'inactive'
  const {findings}=entry.review
  return findings.length===pilotGates.length && findings.every(value=>value==='clear') &&
    entry.actions.length===pilotGates.length && entry.actions.every(value=>value==='request')?'checked':'returned'
}

export function canReview(entry:PilotEntry|undefined,assessment:Assessment){
  const {contract}=assessment.register.review
  return !!entry && entry.authored===false && reviewState(entry)==='waiting' && !assessment.comparison &&
    contract.status==='matched' && contract.revision===entry.contractRevision && contract.source===entry.source
}

export function validFindings(entry:PilotEntry,findings:readonly (Finding|'')[]):findings is Finding[]{
  return findings.length===pilotGates.length && pilotGates.every((_,i)=>{
    const value=findings[i]
    return !!value && reviewFindings.includes(value) && (entry.actions[i]==='request' || value!=='clear')
  })
}

// Return only controlled labels. Earlier reviews are evidence of what happened, never permission.
export function pilotHandover(local:ReturnType<typeof pilotReport>,files:Delivery,actions:FollowUps,
  history:PilotEntry[],now=Date.now()){
  const assessment=pilotAcceptance(local,files,actions,history,now)
  if(!assessment) return null
  const entry=history[0]
  const state=reviewState(entry)
  const previous=history.find(row=>row.current && !!row.review)
  const open=previous && reviewState(previous)==='returned'?previous:undefined
  const exceptions=assessment.register.rows.flatMap((row,i)=>{
    const finding=open?.review?.findings[i]
    const followUp=entry?.current?entry.actions[i]:row.followUp
    if((!finding || finding==='clear') && followUp==='request' && row.followUp==='request') return []
    return [{gate:row.gate,owner:row.owner,followUp,selected:row.followUp,
      finding:finding && finding!=='clear'?finding:null,fromVersion:finding && finding!=='clear'?open?.version:null}]
  })
  const next=!assessment.checks.revision?'revision':
    state==='inactive'?'replace':
    !assessment.checks.saved?'save':
    state==='returned'?'correct':
    state!=='checked'?'independent':
    assessment.exercise!=='complete' || exceptions.length?'evidence':'handover'
  const reviews=history.map(item=>({
    version:item.version,contractRevision:item.contractRevision,source:item.source,current:item.current,
    recordedAt:item.recordedAt,actions:item.actions,state:reviewState(item),
    review:item.review?{recordedAt:item.review.recordedAt,active:item.review.active,findings:item.review.findings}:null,
  }))
  return {
    format:'weekly-pilot-handover.v1',mode:'offline',observedAt:assessment.observedAt,reviewUntil:assessment.reviewUntil,
    status:next==='handover'?'prepared':'blocked',next,version:entry?.version??null,independent:state,
    checks:assessment.checks,outstanding:assessment.outstanding,exceptions,reviews,
    evidence:assessment.register.review,provenance:assessment.provenance,comparison:assessment.comparison,
    local:assessment.register.local,limits:assessment.register.limits,decisions:assessment.register.rows,
    pending:[...pilotGates],languages:assessment.languages,humanSignoff:'pending',acceptance:'held',
    pilot:'hold',liveRelease:'blocked',vendorConnected:false,vendorContractVerified:false,sandboxVerified:false,
    liveVerified:false,externalSpend:0,
  } as const
}
