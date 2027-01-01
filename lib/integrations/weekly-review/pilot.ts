import { protocol } from './contract'
import type { CompatibilityBinding } from './compatibility'
import type { checkMappedSample } from './sandbox-mapping'
import { currentEvidence,type InteropVerdict } from './sandbox-interop'
import type { CatalogueVerdict,verifyContract } from './sandbox-catalogue'
import {controlNames,type ControlVerdict} from './sandbox-playback'

export type PilotContext={
  reviewers?:import('./pilot-governance').PilotReviewer[]
  history?:import('./pilot-governance').PilotEntry[]
  binding:CompatibilityBinding
  activity:Record<'pending'|'reconcile'|'blocked'|'drafts',number>
  humanSignoff:'pending';liveRelease:'blocked';vendorConnected:false;externalSpend:0
}
export const pilotGates=['vendorContract','sandboxAccess','dataScope','allowance','operations','humanSignoff'] as const

export type PilotEvidence={
  catalogue?:CatalogueVerdict|ReturnType<typeof verifyContract>
  local?:InteropVerdict
  replay?:InteropVerdict
  controls?:ControlVerdict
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
  const allowed=checked && validated && local.passed && replay.passed && quiet
  const controls=allowed ? evidence.controls : undefined
  const passed=controlNames.filter(name=>controls?.checks[name]===true)
  const verified=controls?.passed===true && passed.length===controlNames.length
  const localReview=!checked?'fixMapping':!validated?'checkContract':!local.passed?'runExchange':
    !replay.passed?'compareTrace':!quiet?'reviewQueue':!verified?'runControls':'complete'
  return {
    format:'weekly-pilot-readiness.v3',mode:'offline',protocol,observedAt:new Date(now).toISOString(),
    validUntil:binding.validUntil,reviewVersion:binding.reviewVersion,runVersion:binding.runVersion,
    validationVersion:binding.validationVersion,queue,queueClear:quiet,
    mapping:{status:trial.status,passed:checked,actions:trial.actions,recovery:trial.recovery,
      connections:trial.connections,controls:trial.controls,extraHolds:trial.extraHolds},
    localReview,catalogue:{passed:validated,issues:evidence.catalogue?.issues ?? ['missing']},
    interoperability:{local,replay,fileOrigin:'unverified'},
    controlledTest:{
      permitted:allowed,mode:'local-playback',jobsPerTrial:1,submissionLimit:1,readLimit:2,spendLimit:0,
      status:!allowed?'blocked':!controls?'pending':verified?'passed':'failed',
      passed,missing:controlNames.filter(name=>!passed.includes(name)),
    },
    pending:[...pilotGates],humanSignoff:'pending',vendorContractVerified:false,sandboxVerified:false,
    vendorConnected:false,liveVerified:false,liveRelease:'blocked',pilot:'hold',externalSpend:0,
  } as const
}
