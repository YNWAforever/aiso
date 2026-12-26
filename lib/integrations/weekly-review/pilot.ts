import { protocol } from './contract'
import type { CompatibilityBinding } from './compatibility'
import type { checkMappedSample } from './sandbox-mapping'
import { currentEvidence,type InteropVerdict } from './sandbox-interop'
import type { CatalogueVerdict } from './sandbox-catalogue'

export type PilotContext={
  binding:CompatibilityBinding
  activity:Record<'pending'|'reconcile'|'blocked'|'drafts',number>
  humanSignoff:'pending';liveRelease:'blocked';vendorConnected:false;externalSpend:0
}
export const pilotGates=['vendorContract','sandboxAccess','dataScope','allowance','operations','humanSignoff'] as const

export type PilotEvidence={
  catalogue?:CatalogueVerdict
  local?:InteropVerdict
  replay?:InteropVerdict
}

function exchangeSummary(verdict?:InteropVerdict) {
  const passed=!!verdict?.passed && verdict.status==='matched' && verdict.connections===2 &&
    verdict.submissions===2 && verdict.reads===4
  return {status:verdict?.status ?? 'missing',passed,connections:passed?2:0,submissions:passed?2:0,reads:passed?4:0}
}

/** A redacted observation, never a permission. Reports include neither alias values nor opaque evidence identifiers. */
export function pilotReport(context:PilotContext,trial:ReturnType<typeof checkMappedSample>,now=Date.now(),
  evidence:PilotEvidence={}) {
  const {binding,activity}=context
  if (!currentEvidence(binding,now) ||
      context.humanSignoff!=='pending' || context.liveRelease!=='blocked' || context.vendorConnected!==false ||
      context.externalSpend!==0) return null
  const queue={pending:activity.pending,reconcile:activity.reconcile,blocked:activity.blocked,drafts:activity.drafts}
  if (!Object.values(queue).every(n=>Number.isSafeInteger(n) && n>=0)) return null
  const quiet=Object.values(queue).every(n=>n===0)
  const checked=trial.passed && trial.status==='matched' && trial.actions===4 && trial.recovery===8 &&
    trial.controls===8 && trial.extraHolds===3 && Number.isInteger(trial.connections) && trial.connections>=3 && trial.connections<=7
  const validated=!!evidence.catalogue?.passed && evidence.catalogue.issues.length===0
  const local=exchangeSummary(evidence.local)
  const replay=exchangeSummary(evidence.replay)
  const localReview=!checked?'fixMapping':!validated?'checkContract':!local.passed?'runExchange':
    !replay.passed?'compareTrace':!quiet?'reviewQueue':'complete'
  return {
    format:'weekly-pilot-readiness.v2',mode:'offline',protocol,observedAt:new Date(now).toISOString(),
    validUntil:binding.validUntil,reviewVersion:binding.reviewVersion,runVersion:binding.runVersion,
    validationVersion:binding.validationVersion,queue,queueClear:quiet,
    mapping:{status:trial.status,passed:checked,actions:trial.actions,recovery:trial.recovery,
      connections:trial.connections,controls:trial.controls,extraHolds:trial.extraHolds},
    localReview,catalogue:{passed:validated,issues:evidence.catalogue?.issues ?? ['missing']},
    interoperability:{local,replay,fileOrigin:'unverified'},
    pending:[...pilotGates],humanSignoff:'pending',vendorContractVerified:false,sandboxVerified:false,
    vendorConnected:false,liveVerified:false,liveRelease:'blocked',pilot:'hold',externalSpend:0,
  } as const
}
