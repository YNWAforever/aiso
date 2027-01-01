import { matches, protocol, record } from './contract'
import { recommend } from './project'
import { classifyRead, scenarios } from './read-decision'
import { exchange, negotiation } from './replay'

export const acceptanceBytes = 256 * 1024
const counts = { present:1, classified:2, unknown:0, included:2, available:2 }
const proposal = recommend(counts)
type Scenario = typeof scenarios[number][0]
const format = 'weekly-acceptance.v1'

function sample(scenario: Scenario, read: number, reference: string) {
  if (!read) return { status:'accepted',reference }
  if (scenario==='wrongReference') return { status:'done',reference:'different',result:proposal }
  if (scenario==='wrongResult') return { status:'done',reference,result:recommend({ ...counts,present:2 }) }
  if (scenario==='progress' && read===2) return { status:'done',reference,result:proposal }
  if (scenario==='rpcError') return null
  const status = { progress:'running',pollLimit:'running',budget:'budget-exceeded',unknown:'unknown',failed:'failed' }[scenario]
  return { status,reference }
}

function step(scenario: Scenario, index: number, reference: string, id: number) {
  const result = sample(scenario,index,reference)
  const call = exchange(id,index===0 ? 0 : 1,index===0 ? counts : { reference },result ?? {})
  if (result) return call
  return { request:call.request,response:{ jsonrpc:'2.0',id,error:{ code:-32603,message:'offline' } } }
}

/** Generate on request only. No customer inputs or connection settings are used. */
export function acceptanceExample() {
  let id = 0
  return { format,mode:'offline',maxUnits:0,tests:scenarios.map(([name,expected],n) => ({
    name, connections:Array.from({length:expected.length+1},(_,i) => ({
      ...negotiation(++id,++id),call:step(name,i,'test-'+(n+1),++id),
    })),
  })) }
}

type Verdict = 'matched' | 'sequence' | 'negotiation' | 'call' | 'decision'
function validate(entry: unknown, [name,expected]: typeof scenarios[number], refs: Set<string>): Verdict {
  if (!record(entry) || Object.keys(entry).length!==2 || !Array.isArray(entry.connections)
    || entry.connections.length!==expected.length+1) return 'sequence'
  const ids = new Set<number>()
  let ref = ''
  for (const [i,row] of entry.connections.entries()) {
    if (!record(row) || Object.keys(row).length!==4) return 'sequence'
    const numbers = []
    for (const item of [row.hello,row.catalogue,row.call]) {
      if (!record(item) || !record(item.request) || typeof item.request.id!=='number' ||
          !Number.isSafeInteger(item.request.id) || ids.has(item.request.id)) return 'sequence'
      numbers.push(item.request.id)
      ids.add(item.request.id)
    }
    const handshake = negotiation(numbers[0],numbers[1])
    if (!matches(handshake.hello,row.hello) || !matches(handshake.initialized,row.initialized)
      || !matches(handshake.catalogue,row.catalogue)) return 'negotiation'
    if (!record(row.call) || !record(row.call.response)) return 'call'
    const envelope = row.call.response.result
    const payload = record(envelope) ? envelope.structuredContent : null
    if (i===0) {
      if (!record(payload) || typeof payload.reference!=='string' || !/^[!-~]{1,128}$/.test(payload.reference) ||
          refs.has(payload.reference)) return 'sequence'
      ref = payload.reference
      refs.add(ref)
    }
    // Pin every field, including the intentional failure. A different failure is not a pass.
    if (!matches(step(name,i,ref,numbers[2]),row.call)) return 'call'
    if (i>0) {
      const state = payload===null ? 'reconcile' : classifyRead(payload,ref,proposal,i,matches).state
      if (state!==expected[i-1]) return 'decision'
    }
  }
  return 'matched'
}

/** Only allowlisted scenario labels and verdicts leave the browser parser. */
export function inspectAcceptance(text: string) {
  if (new TextEncoder().encode(text).length>acceptanceBytes) return null
  try {
    const input: unknown = JSON.parse(text)
    if (!record(input) || Object.keys(input).length!==4 || input.format!==format || input.mode!=='offline' ||
        input.maxUnits!==0 || !Array.isArray(input.tests) || input.tests.length!==scenarios.length) return null
    const tests: unknown[] = input.tests
    const refs = new Set<string>()
    const checks = scenarios.map(scenario => {
      const name = scenario[0]
      const entries = tests.filter(test => record(test) && test.name===name)
      const verdict = entries.length===1 ? validate(entries[0],scenario,refs) : 'sequence'
      return { name,verdict }
    })
    return { format:'weekly-acceptance-result.v1',mode:'offline',protocol,liveVerified:false,externalSpend:0,
      passed:checks.every(c=>c.verdict==='matched'),checks }
  } catch { return null }
}
