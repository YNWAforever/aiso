import { acceptanceExample, inspectAcceptance } from './acceptance'
import { inspectContract, matches, protocol, record, template } from './contract'
import { exampleSession, exampleSuite, inspectSession, inspectSuite } from './replay'

export type PacketBinding = {
  packet:string; acceptedAt:string; validUntil:string; reviewVersion:number; runVersion:number
}

export const onboardingBytes=512*1024

/** The only variable fields are the server-issued evidence binding. No client, manager or provider settings. */
export function onboardingPacket(binding:PacketBinding) {
  return {
    format:'weekly-sandbox-onboarding.v1',mode:'offline',protocol,externalSpend:0,
    liveRelease:'blocked',vendorConnected:false,liveVerified:false,
    evidence:{packet:binding.packet,acceptedAt:binding.acceptedAt,validUntil:binding.validUntil,
      reviewVersion:binding.reviewVersion,runVersion:binding.runVersion},
    contract:template,actions:exampleSuite,session:exampleSession,recovery:acceptanceExample(),
  } as const
}

type Issue='size'|'format'|'evidence'|'contract'|'actions'|'session'|'recovery'|'matched'

/** Parse in memory only. Never replay an arbitrary endpoint or echo the submitted data. */
export function verifyOnboarding(text:string|null,binding:PacketBinding,now=Date.now()) {
  const verdict=(status:Issue)=>({
    format:'weekly-onboarding-result.v1',mode:'offline',protocol,status,passed:status==='matched',
    externalSpend:0,liveRelease:'blocked',liveVerified:false,vendorConnected:false,
  })
  if (text===null || new TextEncoder().encode(text).length>onboardingBytes) return verdict('size')
  try {
    const value:unknown=JSON.parse(text)
    if (!record(value)) return verdict('format')
    const expected=onboardingPacket(binding)
    if (Object.keys(value).length!==Object.keys(expected).length ||
      !Object.keys(expected).every(key=>Object.hasOwn(value,key)) ||
      value.format!==expected.format || value.mode!=='offline' || value.externalSpend!==0 ||
      value.protocol!==protocol || value.liveRelease!=='blocked' || value.liveVerified!==false ||
      value.vendorConnected!==false) return verdict('format')
    if (!matches(expected.evidence,value.evidence) || !(Date.parse(binding.acceptedAt)<=now &&
      now<Date.parse(binding.validUntil))) return verdict('evidence')
    if (inspectContract(JSON.stringify(value.contract))!=='matched') return verdict('contract')
    if (!matches(expected.actions,value.actions) || !inspectSuite(JSON.stringify(value.actions))?.passed) return verdict('actions')
    if (!matches(expected.session,value.session) || inspectSession(JSON.stringify(value.session)).status!=='matched') return verdict('session')
    if (!matches(expected.recovery,value.recovery) || !inspectAcceptance(JSON.stringify(value.recovery))?.passed) return verdict('recovery')
    return verdict('matched')
  } catch { return verdict('format') }
}
