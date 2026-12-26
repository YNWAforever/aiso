import { inspectAcceptance } from './acceptance'
import { inspectContract, matches, protocol, record } from './contract'
import { onboardingBytes, onboardingPacket, type PacketBinding } from './onboarding'
import { inspectSession, inspectSuite } from './replay'

export type CompatibilityBinding=PacketBinding & {validationVersion:number}
const format='weekly-sandbox-compatibility.v1'

/** Normalised offline export. A local check never installs a mapping or executes an exchange. */
export function compatibilitySample(binding:CompatibilityBinding) {
  const sample=onboardingPacket(binding)
  return {...sample,format,evidence:{...sample.evidence,validationVersion:binding.validationVersion}}
}

type Status='size'|'format'|'evidence'|'mismatch'|'compatible'
export function compareCompatibility(text:string|null,binding:CompatibilityBinding,now=Date.now()) {
  const checks={contract:false,actions:false,reconnect:false,recovery:false,distinct:false}
  const counts={actions:0,connections:0,recovery:0}
  const result=(status:Status)=>({
    format:'weekly-compatibility-result.v1',mode:'offline',protocol,externalSpend:0,vendorConnected:false,
    liveVerified:false,liveRelease:'blocked',status,passed:status==='compatible',checks,counts,
  })
  if (text===null || new TextEncoder().encode(text).length>onboardingBytes) return result('size')
  try {
    const input:unknown=JSON.parse(text)
    if (!record(input)) return result('format')
    const {contract,actions,session,recovery,evidence,...envelope}=input
    if (!matches({format,mode:'offline',protocol,externalSpend:0,vendorConnected:false,
      liveVerified:false,liveRelease:'blocked'},envelope)) return result('format')
    if (!matches(compatibilitySample(binding).evidence,evidence) || binding.validationVersion<1 ||
      !(Date.parse(binding.acceptedAt)<=now && now<Date.parse(binding.validUntil))) return result('evidence')
    if (![contract,actions,session,recovery].every(record)) return result('format')

    // Reuse the protocol validators rather than comparing bytes with the example packet.
    checks.contract=inspectContract(JSON.stringify(contract))==='matched'
    const suite=inspectSuite(JSON.stringify(actions))
    const reconnect=inspectSession(JSON.stringify(session))
    const failures=inspectAcceptance(JSON.stringify(recovery))
    counts.actions=suite?.checks.filter(c=>c.verdict==='matched').length ?? 0
    counts.connections=reconnect.checked
    counts.recovery=failures?.checks.filter(c=>c.verdict==='matched').length ?? 0
    checks.actions=suite?.passed===true
    checks.reconnect=reconnect.status==='matched' && reconnect.checked>=3
    checks.recovery=failures?.passed===true
    if (checks.actions && checks.reconnect && checks.recovery) {
      // All three validators pin submit envelopes. Also reject reuse across different suites.
      const validated=input as ReturnType<typeof compatibilitySample>
      const references=[
        ...validated.actions.cases.map(c=>submitReference(c.transcript.exchanges[0])),
        submitReference(validated.session.connections[0].call),
        ...validated.recovery.tests.map(c=>submitReference(c.connections[0].call)),
      ]
      checks.distinct=references.every(Boolean) && new Set(references).size===references.length
    }
    return result(Object.values(checks).every(Boolean)?'compatible':'mismatch')
  } catch { return result('format') }
}

function submitReference(call:unknown) {
  if (!record(call) || !record(call.response) || !record(call.response.result)) return null
  const content=call.response.result.structuredContent
  return record(content) && typeof content.reference==='string' ? content.reference : null
}
