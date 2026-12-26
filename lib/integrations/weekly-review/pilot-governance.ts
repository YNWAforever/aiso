import {deliveryReport,type Intake,type Capture} from './intake'
import {pilotGates,type pilotReport} from './pilot'

export const followUps=['request','correct','escalate'] as const
type Gate=typeof pilotGates[number]
export type FollowUps=Partial<Record<Gate,typeof followUps[number]>>
export type Delivery={contract?:Intake;capture?:Capture}
const owners={
  vendorContract:'integration',sandboxAccess:'sandboxAdmin',dataScope:'privacy',
  allowance:'finance',operations:'operations',humanSignoff:'reviewers',
} as const

/** Manager triage only. No outcome in this register can authorise a connection, spend or sign-off. */
export function governanceReport(local:ReturnType<typeof pilotReport>,files:Delivery,actions:FollowUps={},now=Date.now()){
  if(!local || local.localReview!=='complete' || !local.queueClear || local.controlledTest.status!=='passed' ||
    !(Date.parse(local.observedAt)<=now && now<Date.parse(local.validUntil))) return null
  const review=deliveryReport(files.contract,files.capture,now)
  const until=review.contract.validUntil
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
    review,rows,pending:[...pilotGates],escalations:rows.filter(item=>item.followUp==='escalate').length,
    humanSignoff:'pending',languages:{en:'pending','zh-HK':'pending'},pilot:'hold',liveRelease:'blocked',
    vendorConnected:false,vendorContractVerified:false,sandboxVerified:false,liveVerified:false,externalSpend:0,
  } as const
}
