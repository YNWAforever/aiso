import 'server-only'
import { readDecision, receipt } from './adapter'
import { creativeMaxPreview, fixtureExchange, offlineMapping, protocol, type OfflineExchange } from './creative-max'
import { recommend } from './project'
import type { Connection } from './types'

type Release = NonNullable<Connection['releaseReview']>
const inputs = [
  { present:1,classified:2,unknown:0,included:2,available:2 },
  { present:null,classified:0,unknown:2,included:2,available:2 },
]

/** Fixed, in-process rehearsal. No endpoint, transport, receipt or payload is supplied by the caller. */
export async function rehearseSandbox(release: Release) {
  const checks={ distinct:false,pending:false,reconcile:false,reconnected:false,isolated:false,
    noResubmit:false,negotiated:false,driftBlocked:false }
  let closed=false, submissions=0, reads=0, negotiations=0
  const valid=()=>release.offlinePassed && release.validUntil!==null && Date.parse(release.validUntil)>Date.now()
  const snapshot=()=>({
    format:'weekly-sandbox-rehearsal.v1',protocol,mode:'in-process',externalSpend:0,
    vendorConnected:false,liveVerified:false,liveRelease:'blocked',
    ranAt:new Date().toISOString(),validUntil:release.validUntil,
    passed:valid() && Object.values(checks).every(Boolean),checks:{...checks},submissions,reads,negotiations,
  })
  if (!valid()) return snapshot()
  const exchange:OfflineExchange=async message=>{
    if (closed || !valid()) throw Error('REHEARSAL_CLOSED')
    if (message.method==='initialize') negotiations++
    if (message.method==='tools/call') {
      if (message.params.name==='offline_weekly_submit') {
        if (++submissions>2) throw Error('REHEARSAL_LIMIT')
      } else {
        if (++reads>4) throw Error('REHEARSAL_LIMIT')
        if (reads===1) return {jsonrpc:'2.0',id:message.id,result:{content:[],isError:false,
          structuredContent:{status:'running',reference:message.params.arguments.reference}}}
        if (reads===2) return {jsonrpc:'2.0',id:message.id,error:{code:-32603,message:'offline'}}
      }
    }
    return fixtureExchange(message)
  }
  async function run() {
    const port=creativeMaxPreview([offlineMapping],exchange)
    if (!port) return
    const a=receipt(await port.submit(inputs[0]))
    if (!a) return
    const b=receipt(await port.submit(inputs[1]))
    if (!b || a===b) return
    checks.distinct=true
    const first=recommend(inputs[0]), second=recommend(inputs[1])
    checks.pending=readDecision(await port.read(a),a,first,1).state==='waiting'
    checks.reconcile=readDecision(await port.read(b),b,second,1).state==='reconcile'
    // Discard the original adapter. Complete in reverse order using only the two existing receipts.
    const resumed=creativeMaxPreview([structuredClone(offlineMapping)],exchange)
    if (!resumed) return
    const doneB=await resumed.read(b),doneA=await resumed.read(a)
    checks.reconnected=readDecision(doneB,b,second,2).state==='draft' && readDecision(doneA,a,first,2).state==='draft'
    checks.isolated=readDecision(doneB,a,first,2).reason==='wrong_reference' &&
      readDecision(doneA,b,second,2).reason==='wrong_reference'
    checks.noResubmit=submissions===2 && reads===4
    checks.negotiated=negotiations===submissions+reads
    let dispatched=false
    const drift=creativeMaxPreview([offlineMapping],async message=>{
      if (message.method==='tools/list') return {jsonrpc:'2.0',id:message.id,result:{tools:[],nextCursor:'unexpected'}}
      if (message.method==='tools/call') dispatched=true
      return fixtureExchange(message)
    })
    if (!drift) return
    try { await drift.read(a) } catch (err) {
      checks.driftBlocked=!dispatched && err instanceof Error && err.message==='OFFLINE_MAPPING_UNAVAILABLE'
    }
  }
  let timer:ReturnType<typeof setTimeout>|undefined
  try {
    await Promise.race([run(),new Promise<void>(resolve=>{timer=setTimeout(resolve,4000)})])
  } catch { /* expose only the completed checks */ }
  finally { closed=true;clearTimeout(timer) }
  return snapshot()
}
