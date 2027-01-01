import 'server-only'
import { acceptanceExample, inspectAcceptance } from './acceptance'
import { inspectContract, protocol, template } from './contract'
import { exampleSession, exampleSuite, inspectSession, inspectSuite } from './replay'
import type { Connection } from './types'

/** A point-in-time review of local evidence. The report has no authority to enable a transport. */
export function reviewRelease(view:Connection, now=Date.now()) {
  const diagnostic=view.diagnostic
  const checked=Date.parse(diagnostic?.checkedAt ?? '')
  const expires=Date.parse(view.expires ?? '')
  const validUntil=Math.min(checked+86400000,expires)
  const suite=inspectSuite(JSON.stringify(exampleSuite))
  const session=inspectSession(JSON.stringify(exampleSession))
  const recovery=inspectAcceptance(JSON.stringify(acceptanceExample()))
  const drift=structuredClone(exampleSession)
  Object.assign(drift.connections[1].catalogue.response.result,{nextCursor:'unapproved'})
  const checks={
    permission:view.active && view.manager && expires>now,
    negotiation:view.preflight==='ready' && inspectContract(JSON.stringify(template))==='matched',
    diagnostic:!!diagnostic && diagnostic.matches && diagnostic.protocol===protocol &&
      diagnostic.status==='ready' && diagnostic.passed===4 && diagnostic.total===4 &&
      diagnostic.guards===3 && diagnostic.recoveryPassed===8 && diagnostic.recoveryTotal===8,
    recent:Number.isFinite(checked) && checked<=now && checked+86400000>now,
    actions:suite?.passed===true && suite.checks.length===4,
    reconnect:session.status==='matched' && session.checked===3,
    recovery:recovery?.passed===true && recovery.checks.length===8,
    rejections:inspectSession(JSON.stringify(drift)).status==='catalogue' &&
      inspectContract(JSON.stringify({...template,maxUnits:1}))==='allowance' &&
      inspectAcceptance(JSON.stringify({...acceptanceExample(),mode:'live'}))===null,
  }
  const passed=Object.values(checks).every(Boolean)
  return { format:'weekly-release-review.v1',protocol,mode:'offline',externalSpend:0,
    reviewedAt:new Date(now).toISOString(),validUntil:passed ? new Date(validUntil).toISOString() : null,
    offlinePassed:passed,checks,liveVerified:false,liveRelease:'blocked' } as const
}
