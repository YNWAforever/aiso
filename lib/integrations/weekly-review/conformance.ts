import { inspectAcceptance } from './acceptance'
import { compareCompatibility, type compatibilitySample, type CompatibilityBinding } from './compatibility'
import { inspectContract, protocol } from './contract'
import { inspectSession, inspectSuite } from './replay'

type Export=ReturnType<typeof compatibilitySample>

/** Run controlled negative examples only after the complete positive export passes.
 * Each check expects the specific rejection from the local parser, not just any failure. */
export function inspectConformance(text:string|null,binding:CompatibilityBinding,now=Date.now()) {
  const report=compareCompatibility(text,binding,now)
  if (!report.passed || !text) return {report,proof:null}
  const sample:Export=JSON.parse(text)
  const session=(test:'handshake'|'catalogue')=>{
    const copy=structuredClone(sample.session)
    const resumed=copy.connections[1]
    if (test==='handshake') Object.assign(resumed.hello.request.params,{protocolVersion:'different'})
    else Object.assign(resumed.catalogue.response.result,{nextCursor:'more'})
    return inspectSession(JSON.stringify(copy)).status===test
  }
  const action=(test:'id'|'sequence'|'reference'|'counts')=>{
    const copy=structuredClone(sample.actions)
    const {name,transcript}=copy.cases[0]
    const [submit,read]=transcript.exchanges
    if (test==='id') read.response.id=submit.request.id
    if (test==='sequence') read.request.params.name=submit.request.params.name
    if (test==='reference') Object.assign(read.request.params.arguments,{reference:''})
    if (test==='counts') Object.assign(submit.request.params.arguments,{included:501})
    return inspectSuite(JSON.stringify(copy))?.checks.find(c=>c.name===name)?.verdict===test
  }
  const recovery=structuredClone(sample.recovery)
  const budget=recovery.tests.find(row=>row.name==='budget')!
  // A missing budget hold must never count as successful recovery.
  Object.assign(budget.connections.at(-1)!.call.response,{result:{}})
  const checks={
    allowance:inspectContract(JSON.stringify({...sample.contract,maxUnits:1}))==='allowance',
    handshake:session('handshake'),catalogue:session('catalogue'),
    responseId:action('id'),resubmit:action('sequence'),receipt:action('reference'),scope:action('counts'),
    budget:inspectAcceptance(JSON.stringify(recovery))?.checks.find(c=>c.name==='budget')?.verdict==='call',
  }
  const proof={format:'weekly-sandbox-conformance.v1',protocol,mode:'offline',externalSpend:0,
    vendorConnected:false,liveVerified:false,liveRelease:'blocked',checks,passed:Object.values(checks).every(Boolean)}
  return {report,proof}
}
