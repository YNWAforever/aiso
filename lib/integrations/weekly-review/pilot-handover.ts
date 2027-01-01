import {pilotGates,type pilotReport} from './pilot'
import {pilotAcceptance,reviewFindings,type Delivery,type Finding,type FollowUps,type PilotEntry,type Recheck} from './pilot-governance'

type Assessment=NonNullable<ReturnType<typeof pilotAcceptance>>
type Check='missing'|'stale'|'inactive'|'waiting'|'returned'|'checked'

export function reviewState(entry?:PilotEntry):Check{
  if(!entry) return 'missing'
  if(!entry.current) return 'stale'
  if(!entry.authorActive) return 'inactive'
  if(!entry.review) return 'waiting'
  if(!entry.review.active) return 'inactive'
  if(entry.prior && entry.review.recheckOf!==entry.prior.version) return 'inactive'
  const {findings}=entry.review
  return findings.length===pilotGates.length && findings.every(value=>value==='clear') &&
    entry.actions.length===pilotGates.length && entry.actions.every(value=>value==='request')?'checked':'returned'
}

export function canReview(entry:PilotEntry|undefined,assessment:Assessment){
  const {contract}=assessment.register.review
  const task=entry?.assignment
  if(task && task.state!=='released' && (task.state!=='assigned' || !task.mine)) return false
  if(Date.parse(assessment.observedAt)>=Date.parse(assessment.reviewUntil)) return false
  return !!entry && !entry.renewing && entry.authored===false && entry.pair==='matched' && assessment.checks.pair &&
    reviewState(entry)==='waiting' && !assessment.comparison &&
    contract.status==='matched' && contract.revision===entry.contractRevision && contract.source===entry.source
}

export function requiredRecheck(entry:PilotEntry):Recheck|undefined{
  if(!entry.prior) return
  const indices=entry.prior.findings.flatMap((value,i)=>value==='clear'?[]:[i])
  if(indices.length) return {version:entry.prior.version,indices}
}

export function validFindings(entry:PilotEntry,findings:readonly (Finding|'')[],confirmed:readonly number[]=[]):findings is Finding[]{
  const expected=requiredRecheck(entry)?.indices??[]
  if(expected.length!==confirmed.length || !expected.every((value,i)=>confirmed[i]===value)) return false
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
  const selected=entry?.current && entry.contractRevision===assessment.register.review.contract.revision &&
    entry.source===assessment.register.review.contract.source
  const pair=!selected?'missing':!assessment.checks.pair?'required':entry.pair??'unbound'
  // A new validation invalidates the evidence and assignment, never the unresolved finding.
  const prior=entry?.current?entry.prior:entry?.review?
    {version:entry.version,findings:entry.review.findings,carried:true}:
    entry?.prior?{...entry.prior,carried:true}:null
  const linked=!!prior && !!entry.current && !!entry.review?.active && entry.review.recheckOf===prior.version && state!=='inactive'
  const rechecks=prior?prior.findings.flatMap((value,i)=>{
    if(value==='clear') return []
    const result=linked?entry.review!.findings[i]:null
    return [{gate:pilotGates[i],fromVersion:prior.version,previous:value,result,carried:!!prior.carried,
      status:!linked?'pending':result==='clear'?'resolved':'open'}]
  }):[]
  const exceptions=assessment.register.rows.flatMap((row,i)=>{
    const inherited=!linked && prior && prior.findings[i]!=='clear'
    const finding=inherited?prior.findings[i]:entry?.current?entry.review?.findings[i]:undefined
    const followUp=entry?.current?entry.actions[i]:row.followUp
    if((!finding || finding==='clear') && followUp==='request' && row.followUp==='request') return []
    return [{gate:row.gate,owner:row.owner,followUp,selected:row.followUp,
      finding:finding && finding!=='clear'?finding:null,fromVersion:finding && finding!=='clear'?(inherited?prior.version:entry.version):null}]
  })
  const next=entry?.renewing && entry.renewalOwner==='vacant'?'takeOver':
    entry?.renewing && entry.renewalOwner==='other'?'owned':
    entry?.current && entry.renewing?'renewing':
    Date.parse(assessment.reviewUntil)<=now?'renew':
    !assessment.checks.revision?'revision':
    pair==='different' || pair==='required'?'match':
    state==='inactive'?'replace':
    !assessment.checks.saved?'save':
    state==='waiting' && entry.assignment?.state==='inactive'?'reassign':
    state==='returned'?'correct':
    state!=='checked'?'independent':
    assessment.exercise!=='complete' || exceptions.length?'evidence':'handover'
  const reviews=history.map(item=>({
    version:item.version,contractRevision:item.contractRevision,source:item.source,current:item.current,
    recordedAt:item.recordedAt,actions:item.actions,state:reviewState(item),
    review:item.review?{recordedAt:item.review.recordedAt,active:item.review.active,findings:item.review.findings,
      recheckOf:item.review.recheckOf??null}:null,
  }))
  return {
    format:'weekly-pilot-handover.v2',mode:'offline',observedAt:assessment.observedAt,reviewUntil:assessment.reviewUntil,
    renewal:{pending:!!entry?.renewing,fromVersion:entry?.renewedFrom??null},
    pair,rechecks,
    assignment:entry?.current && entry.assignment?{version:entry.assignment.version,state:entry.assignment.state,
      ...(entry.assignment.backup && {backup:entry.assignment.backup.active?'available':'inactive'})}:null,
    status:next==='handover'?'prepared':'blocked',next,version:entry?.version??null,independent:state,
    checks:assessment.checks,outstanding:assessment.outstanding,exceptions,reviews,
    evidence:assessment.register.review,provenance:assessment.provenance,comparison:assessment.comparison,
    ...(files.catalogue && {catalogue:assessment.register.intake.catalogue}),
    local:assessment.register.local,limits:assessment.register.limits,decisions:assessment.register.rows,
    pending:[...pilotGates],languages:assessment.languages,humanSignoff:'pending',acceptance:'held',
    pilot:'hold',liveRelease:'blocked',vendorConnected:false,vendorContractVerified:false,sandboxVerified:false,
    liveVerified:false,externalSpend:0,
  } as const
}
