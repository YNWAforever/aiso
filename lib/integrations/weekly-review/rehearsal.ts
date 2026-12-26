import 'server-only'
import { readDecision, receipt } from './adapter'
import { creativeMaxPreview, fixtureExchange, offlineMapping, type OfflineExchange } from './creative-max'
import { recommend } from './project'

const counts = { present:1, classified:2, unknown:0, included:2, available:2 }
const scenarios = [
  ['progress', ['waiting','draft']],
  ['pollLimit', ['waiting','waiting','waiting','waiting','waiting','reconcile']],
  ['unknown', ['reconcile']],
  ['wrongReference', ['held']],
  ['failed', ['failed']],
  ['budget', ['budget']],
  ['wrongResult', ['held']],
  ['rpcError', ['reconcile']],
] as const
export const rehearsalSize = scenarios.length

/** Fixed in-process failures. Exercise negotiation, projection, reference continuity and the worker's decision rule. */
async function exercise([scenario, expected]: typeof scenarios[number]) {
  let submissions = 0, reads = 0, original = ''
  const exchange: OfflineExchange = async message => {
    if (message.method !== 'tools/call') return fixtureExchange(message)
    if (message.params.name === 'offline_weekly_submit') {
      submissions++
      return fixtureExchange(message)
    }
    if (!original || message.params.arguments.reference !== original) throw Error('REFERENCE_CHANGED')
    reads++
    const envelope = { jsonrpc:'2.0', id:message.id }
    if (scenario === 'rpcError') return { ...envelope, error:{ code:-32603, message:'offline' } }
    if (scenario === 'progress' && reads === 2) return fixtureExchange(message)
    const status = { progress:'running', pollLimit:'running', unknown:'unknown', wrongReference:'done',
      failed:'failed', budget:'budget-exceeded', wrongResult:'done' }[scenario]
    const structuredContent = {
      reference:scenario === 'wrongReference' ? 'different' : original, status,
      ...(status === 'done' && { result:recommend(scenario === 'wrongResult' ? { ...counts, present:2 } : counts) }),
    }
    return { ...envelope, result:{ structuredContent, content:[], isError:false } }
  }
  const adapter = creativeMaxPreview([offlineMapping], exchange)
  if (!adapter) return false
  const ref = receipt(await adapter.submit(counts))
  if (!ref) return false
  original = ref
  for (const [index, state] of expected.entries()) {
    const result = readDecision(await adapter.read(ref), ref, recommend(counts), index + 1)
    if (result.state !== state) return false
  }
  return submissions === 1 && reads === expected.length
}

export async function rehearseRecovery() {
  const checks = []
  for (const entry of scenarios) {
    let passed = false
    try { passed = await exercise(entry) } catch { /* keep only a fixed verdict */ }
    checks.push({ scenario:entry[0], passed })
  }
  return { passed:checks.filter(row => row.passed).length, checks }
}
