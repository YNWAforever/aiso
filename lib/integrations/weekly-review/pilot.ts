import { protocol } from './contract'
import type { CompatibilityBinding } from './compatibility'
import type { checkMappedSample } from './sandbox-mapping'

export type PilotContext={
  binding:CompatibilityBinding
  activity:Record<'pending'|'reconcile'|'blocked'|'drafts',number>
  humanSignoff:'pending';liveRelease:'blocked';vendorConnected:false;externalSpend:0
}
export const pilotGates=['vendorContract','sandboxAccess','dataScope','allowance','operations','humanSignoff'] as const

/** A redacted observation, never a permission. Reports include neither alias values nor opaque evidence identifiers. */
export function pilotReport(context:PilotContext,trial:ReturnType<typeof checkMappedSample>,now=Date.now()) {
  const {binding,activity}=context
  if (!(Date.parse(binding.acceptedAt)<=now && now<Date.parse(binding.validUntil)) ||
      context.humanSignoff!=='pending' || context.liveRelease!=='blocked' || context.vendorConnected!==false ||
      context.externalSpend!==0 || !Number.isSafeInteger(binding.validationVersion) || binding.validationVersion<1) return null
  const queue={pending:activity.pending,reconcile:activity.reconcile,blocked:activity.blocked,drafts:activity.drafts}
  if (!Object.values(queue).every(n=>Number.isSafeInteger(n) && n>=0)) return null
  const quiet=Object.values(queue).every(n=>n===0)
  const checked=trial.passed && trial.status==='matched' && trial.actions===4 && trial.recovery===8 &&
    trial.controls===8 && trial.extraHolds===3 && trial.connections>=3 && trial.connections<=7
  return {
    format:'weekly-pilot-readiness.v1',mode:'offline',protocol,observedAt:new Date(now).toISOString(),
    validUntil:binding.validUntil,reviewVersion:binding.reviewVersion,runVersion:binding.runVersion,
    validationVersion:binding.validationVersion,queue,queueClear:quiet,
    mapping:{status:trial.status,passed:checked,actions:trial.actions,recovery:trial.recovery,
      connections:trial.connections,controls:trial.controls,extraHolds:trial.extraHolds},
    localReview:!checked?'fixMapping':!quiet?'reviewQueue':'complete',
    pending:[...pilotGates],humanSignoff:'pending',vendorContractVerified:false,sandboxVerified:false,
    vendorConnected:false,liveVerified:false,liveRelease:'blocked',pilot:'hold',externalSpend:0,
  } as const
}
