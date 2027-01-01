import 'server-only'
import { onboardingPacket, verifyOnboarding, type PacketBinding } from './onboarding'
import { rehearseSandbox } from './sandbox'
import type { Connection } from './types'

/** Exercise only our own built-in packet and transport. The caller supplies no test data. */
export async function validateSandbox(binding:PacketBinding,release:NonNullable<Connection['releaseReview']>) {
  const packet=onboardingPacket(binding)
  const inspect=(value:unknown,now=Date.now())=>verifyOnboarding(JSON.stringify(value),binding,now).status
  const drift=structuredClone(packet.session)
  Object.assign(drift.connections[1].catalogue.response.result,{nextCursor:'unexpected'})
  const reused=structuredClone(packet.actions)
  for (const call of reused.cases[1].transcript.exchanges) {
    Object.assign(call.response.result.structuredContent,{reference:'example-1'})
  }
  Object.assign(reused.cases[1].transcript.exchanges[1].request.params.arguments,{reference:'example-1'})
  const rehearsal=await rehearseSandbox(release)
  const checks={
    canonical:release.validUntil===binding.validUntil && inspect(packet)==='matched',
    binding:inspect({...packet,evidence:{...packet.evidence,reviewVersion:binding.reviewVersion+1}})==='evidence',
    expiry:inspect(packet,Date.parse(binding.validUntil))==='evidence',
    allowance:inspect({...packet,contract:{...packet.contract,maxUnits:1}})==='contract',
    catalogue:inspect({...packet,session:drift})==='session',
    receipt:inspect({...packet,actions:reused})==='actions',
    recovery:inspect({...packet,recovery:{...packet.recovery,tests:packet.recovery.tests.slice(1)}})==='recovery',
    isolation:rehearsal.passed && rehearsal.submissions===2 && rehearsal.reads===4 && rehearsal.negotiations===6,
  }
  return {passed:Object.values(checks).every(Boolean),checks}
}
