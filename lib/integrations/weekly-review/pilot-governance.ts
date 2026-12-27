import {deliveryReport,type Intake,type Capture} from './intake'
import {pilotGates,type pilotReport} from './pilot'
import {compareRevision,originReview,type Origin} from './provenance'
import {intakePlan,type CatalogueCheck} from './delivery-set'

export const followUps=['request','correct','escalate'] as const
type Gate=typeof pilotGates[number]
export type FollowUps=Partial<Record<Gate,typeof followUps[number]>>
export type PilotChoice={contractRevision:number;source:'fixture'|'sanitised';actions:(typeof followUps[number])[];reviewUntil?:string;renewalVersion?:number|null}
export type PilotReviewer={id:string;name:string;assigned:number;urgent:number;work:number;
  maximum:number|null;full:boolean;suggested:boolean;current:boolean}
export type Assignment={version:number;state:'assigned'|'released'|'inactive';mine:boolean;name:string|null;recordedAt:string;
  backup?:{name:string|null;mine:boolean;active:boolean}|null}
export const reviewFindings=['clear','missing','mismatch','expired','escalate'] as const
export type Finding=typeof reviewFindings[number]
export type PeerReview={recordedAt:string;active:boolean;findings:Finding[];recheckOf?:number|null}
export type Recheck={version:number;indices:number[]}
export type PairState='unbound'|'required'|'different'|'matched'
export type PilotEntry=PilotChoice & {version:number;current:boolean;recordedAt:string;
  renewedFrom?:number|null;renewing?:boolean
  renewalOwner?:'mine'|'other'|'vacant'|null
  pair?:PairState;prior?:{version:number;findings:Finding[];carried?:boolean}|null
  assignment?:Assignment|null
  authored?:boolean;authorActive?:boolean;review?:PeerReview|null}
export type Delivery={contract?:Intake;capture?:Capture;origin?:Origin;candidate?:Intake;catalogue?:CatalogueCheck}
const owners={
  vendorContract:'integration',sandboxAccess:'sandboxAdmin',dataScope:'privacy',
  allowance:'finance',operations:'operations',humanSignoff:'reviewers',
} as const

/** Manager triage only. No outcome in this register can authorise a connection, spend or sign-off. */
export function governanceReport(local:ReturnType<typeof pilotReport>,files:Delivery,actions:FollowUps={},now=Date.now()){
  if(!local || local.localReview!=='complete' || !local.queueClear || local.controlledTest.status!=='passed' ||
    !(Date.parse(local.observedAt)<=now && now<Date.parse(local.validUntil))) return null
  const review=deliveryReport(files.contract,files.capture,now)
  const intake=intakePlan(files,now)
  const until=intake.reviewUntil
  const reviewUntil=until && Date.parse(until)<Date.parse(local.validUntil)?until:local.validUntil
  const rows=pilotGates.map(gate=>{
    const action=actions[gate]
    const evidence=gate==='vendorContract'?review.contract.status:gate==='sandboxAccess'?review.capture.status:
      gate==='operations'?'localOnly':'missing'
    return {gate,owner:owners[gate],evidence,decision:'pending',
      followUp:action && followUps.includes(action)?action:'request'}
  })
  return {
    format:'weekly-pilot-governance.v1',mode:'offline',observedAt:review.observedAt,reviewUntil,
    local:{reviewVersion:local.reviewVersion,runVersion:local.runVersion,validationVersion:local.validationVersion,
      controls:local.controlledTest.passed.length,queueClear:true},
    limits:{data:'simulated',jobsPerTrial:1,submissions:1,reads:2,spend:0},
    review,intake,rows,pending:[...pilotGates],escalations:rows.filter(item=>item.followUp==='escalate').length,
    humanSignoff:'pending',languages:{en:'pending','zh-HK':'pending'},pilot:'hold',liveRelease:'blocked',
    vendorConnected:false,vendorContractVerified:false,sandboxVerified:false,liveVerified:false,externalSpend:0,
  } as const
}

export function pendingChoice(files:Delivery,actions:FollowUps,now=Date.now()):PilotChoice|null {
  const contract=files.contract
  if(contract?.status!=='matched' || files.candidate ||
    !(Date.parse(contract.issuedAt)<=now && now<Date.parse(contract.validUntil))) return null
  return {source:contract.source,contractRevision:contract.revision,
    actions:pilotGates.map(gate=>actions[gate]??'request')}
}

export const criteria=['local','pair','origin','revision','saved','followUps'] as const

/** A successful exercise is only a rehearsal. All real decisions, including both language reviews, stay open. */
export function pilotAcceptance(local:ReturnType<typeof pilotReport>,files:Delivery,actions:FollowUps,
  history:PilotEntry[],now=Date.now()){
  const register=governanceReport(local,files,actions,now)
  if(!register || !local) return null
  const provenance=originReview(files.contract,files.capture,files.origin,now)
  const comparison=files.candidate && files.contract?compareRevision(files.contract,files.candidate,now):null
  const latest=history[0]
  const deadline=Math.min(Date.parse(register.reviewUntil),
    provenance.status==='example'?Date.parse(provenance.validUntil):Infinity,
    latest?.current && latest.reviewUntil && latest.contractRevision===register.review.contract.revision &&
      latest.source===register.review.contract.source?Date.parse(latest.reviewUntil):Infinity)
  if(!Number.isFinite(deadline)) return null
  const choice=pendingChoice(files,actions,now)
  const paired=register.intake.catalogue.status!=='stale' && register.review.playback.status==='passed' &&
    (register.review.status==='fixtureOnly' || register.review.status==='review')
  const saved=now<deadline && !!choice && !!latest?.current && !latest.renewing && latest.pair==='matched' && paired &&
    latest.source===choice.source &&
    latest.contractRevision===choice.contractRevision && latest.actions.length===pilotGates.length &&
    latest.actions.every((value,i)=>value===choice.actions[i])
  const checks={
    local:local.controlledTest.passed.length===8 && local.controlledTest.missing.length===0,
    pair:paired,
    origin:provenance.status==='example',
    revision:!!choice && !history.some(row=>row.current && row.source===choice.source &&
      row.contractRevision>choice.contractRevision),
    saved,followUps:register.rows.every(row=>row.followUp==='request'),
  }
  const outstanding=criteria.filter(key=>!checks[key])
  return {
    format:'weekly-pilot-acceptance.v1',mode:'offline',observedAt:register.observedAt,
    reviewUntil:new Date(deadline).toISOString(),
    exercise:outstanding.length?'incomplete':'complete',checks,outstanding,provenance,comparison,
    history:history.map(({version,contractRevision,source,current,actions,recordedAt})=>
      ({version,contractRevision,source,current,actions,recordedAt})),
    register,acceptance:'held',pending:[...pilotGates],humanSignoff:'pending',languages:register.languages,
    pilot:'hold',liveRelease:'blocked',vendorConnected:false,vendorContractVerified:false,sandboxVerified:false,
    externalSpend:0,
  } as const
}
