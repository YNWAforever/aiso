import 'server-only'
import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { approvedInput, observe, readiness, receipt, simulation, type ReviewAdapter } from './adapter'
import { recommend, type Counts, type Proposal } from './project'

import { clientHello, serverHello, offlineMapping, protocol, validCounts } from './contract'
export { offlineMapping, protocol, type OfflineMapping } from './contract'

export function checkCreativeMaxMapping(entries: unknown, port: ReviewAdapter) {
  if (!Array.isArray(entries) || entries.length !== 1 || !isDeepStrictEqual(entries[0], offlineMapping)) {
    return 'unavailable'
  }
  return readiness(port)
}

// Typed tools/call parameters for the in-process fixture. A read takes only the
// receipt. Neither operation can receive a free-form target from a caller.
type OfflineCall =
  | { name: 'offline_weekly_submit'; arguments: Counts }
  | { name: 'offline_weekly_read'; arguments: { reference: string } }

type Request = { jsonrpc: '2.0'; id: string } & (
  | { method: 'initialize'; params: { protocolVersion: string; capabilities: Record<string, never>; clientInfo: { name: string; version: string } } }
  | { method: 'tools/list'; params: Record<string, never> }
  | { method: 'tools/call'; params: OfflineCall }
)
type Notification = { jsonrpc: '2.0'; method: 'notifications/initialized' }
export type OfflineExchange = (message: Request | Notification) => Promise<unknown>
export type Preflight = 'ready' | 'protocol' | 'catalogue' | 'allowance' | 'unavailable'

// In-process JSON-RPC fixture. There is no listener and no production transport.
export const fixtureExchange: OfflineExchange = async message => {
  if (message.method === 'notifications/initialized') return
  const envelope = { jsonrpc: '2.0', id: message.id }
  if (message.method === 'initialize') return { ...envelope, result: {
    protocolVersion: protocol, capabilities: { tools: { listChanged: false } },
    serverInfo: { name: 'weekly-offline', version: '1' },
  } }
  if (message.method === 'tools/list') return { ...envelope, result: { tools: structuredClone(offlineMapping.tools) } }
  const params = message.params
  const structuredContent = params.name === 'offline_weekly_submit'
    ? await simulation.submit(params.arguments) : await simulation.read(params.arguments.reference)
  return { ...envelope, result: { structuredContent, content: [], isError: false } }
}

function resultOf(response: unknown, id: string) {
  if (!response || typeof response !== 'object' || Array.isArray(response)) return null
  const rpc = response as Record<string, unknown>
  if (rpc.jsonrpc !== '2.0' || rpc.id !== id || Object.keys(rpc).some(key => !['id','jsonrpc','result'].includes(key)) ||
    !rpc.result || typeof rpc.result !== 'object' || Array.isArray(rpc.result)) return null
  return rpc.result as Record<string, unknown>
}

async function negotiate(exchange: OfflineExchange, entries: unknown): Promise<Preflight> {
  const mapping = checkCreativeMaxMapping(entries, simulation)
  if (mapping !== 'ready') return mapping === 'budget' ? 'allowance' : 'catalogue'
  try {
    const hello = randomUUID()
    const handshake = resultOf(await exchange({ jsonrpc:'2.0', id:hello, method:'initialize', params:structuredClone(clientHello) }), hello)
    if (!isDeepStrictEqual(handshake,serverHello)) return 'protocol'
    if (await exchange({ jsonrpc:'2.0', method:'notifications/initialized' }) !== undefined) return 'protocol'
    const list = randomUUID()
    const catalogue = resultOf(await exchange({ jsonrpc: '2.0', id: list, method: 'tools/list', params: {} }), list)
    // Reject partial pages, ambiguous names, new parameters and additional capabilities.
    return isDeepStrictEqual(catalogue, { tools: offlineMapping.tools }) ? 'ready' : 'catalogue'
  } catch { return 'unavailable' }
}

const negotiationMs = 1500
const toolMs = 2500

export async function preflight(exchange: OfflineExchange = fixtureExchange, entries: unknown = [offlineMapping]): Promise<Preflight> {
  let timer: ReturnType<typeof setTimeout> | undefined
  let closed = false
  // An awaited response can resume before an overdue timer gets a turn.
  const deadline = performance.now() + negotiationMs
  const current = () => !closed && performance.now() < deadline && checkCreativeMaxMapping(entries, simulation) === 'ready'
  const guarded: OfflineExchange = async message => {
    if (!current()) throw Error('CHECK_ENDED')
    const reply = await exchange(message)
    if (!current()) throw Error('CHECK_ENDED')
    return reply
  }
  try {
    const result = await Promise.race([negotiate(guarded, entries), new Promise<'unavailable'>(resolve => {
      timer = setTimeout(() => resolve('unavailable'), negotiationMs)
    })])
    return performance.now() < deadline ? result : 'unavailable'
  } finally {
    closed = true
    clearTimeout(timer)
  }
}

/** Never parse a model response out of descriptive text or use an MCP error as a receipt. */
export function decodeStructuredResult(reply: unknown): unknown {
  if (!reply || typeof reply !== 'object' || Array.isArray(reply)) return null
  const envelope = reply as Record<string, unknown>
  if (envelope.isError !== undefined && envelope.isError !== false) return null
  if (!Object.hasOwn(envelope, 'structuredContent')) return null
  return envelope.structuredContent
}

// Only the in-process simulator can be bound. No external library is imported.
// Recheck the normalized mapping at each call, including recovery reads.
export function creativeMaxPreview(entries: unknown, exchange: OfflineExchange = fixtureExchange): ReviewAdapter | null {
  const available = () => checkCreativeMaxMapping(entries, simulation) === 'ready'
  if (!available()) return null
  async function invoke(params: OfflineCall) {
    if (await preflight(exchange, entries) !== 'ready' || !available()) throw Error('OFFLINE_MAPPING_UNAVAILABLE')
    const id = randomUUID()
    // The worker allows four seconds total, including the 1.5 second preflight.
    // An uncertain submission must reconcile. Do not retry or consume a late acknowledgement.
    const deadline = performance.now() + toolMs
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      const reply = await Promise.race([
        exchange({ jsonrpc: '2.0', id, method: 'tools/call', params }),
        new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), toolMs) }),
      ])
      if (performance.now() >= deadline || !available()) return null
      const result = resultOf(reply,id)
      if (!result || !isDeepStrictEqual(result, { structuredContent:result.structuredContent, content:[], isError:false })) return null
      return decodeStructuredResult(result)
    } finally { clearTimeout(timer) }
  }
  return {
    ...simulation,
    async submit(counts) {
      const input = approvedInput(counts)
      if (!available() || !validCounts(input) || !isDeepStrictEqual(counts, input)) throw Error('INVALID_PROJECTION')
      return invoke({ name: 'offline_weekly_submit', arguments: input })
    },
    async read(reference) {
      // This format belongs only to the local simulator, including Sprint 1 receipts.
      if (!available() || typeof reference!=='string' ||
        !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}\.[0-3]$/.test(reference)) throw Error('INVALID_RECEIPT')
      return invoke({ name: 'offline_weekly_read', arguments: { reference } })
    },
  }
}

export const offlineReview = creativeMaxPreview([structuredClone(offlineMapping)])

const examples: [Counts, Proposal['action']][] = [
  [{ present: null, classified: 0, unknown: 3, included: 3, available: 3 }, 'CHECK_CLASSIFICATION'],
  [{ present: 2, classified: 4, unknown: 0, included: 4, available: 8 }, 'CHECK_SAMPLE'],
  [{ present: 3, classified: 5, unknown: 1, included: 6, available: 6 }, 'REVIEW_UNMENTIONED_ANSWERS'],
  [{ present: 4, classified: 4, unknown: 0, included: 4, available: 4 }, 'REVIEW_CITATION_EVIDENCE'],
]
export type Diagnostic = {
  status: Preflight | 'receipt' | 'proposal'; passed: number; total: number; protocol: string
}

/** An offline conformance check. The route never passes a tenant, release, provider or custom input. */
export async function diagnoseFixture(exchange: OfflineExchange = fixtureExchange): Promise<Diagnostic> {
  let passed = 0
  const result = (status: Diagnostic['status']): Diagnostic => ({ status, passed, total: examples.length, protocol })
  let closed = false
  const guarded: OfflineExchange = message => {
    if (closed) throw Error('CHECK_ENDED')
    return exchange(message)
  }
  async function check() {
    const status = await preflight(guarded)
    if (status !== 'ready') return result(status)
    const adapter = creativeMaxPreview([structuredClone(offlineMapping)], guarded)
    if (!adapter) return result('catalogue')
    const seen = new Set<string>()
    for (const [input, action] of examples) {
      const ref = receipt(await adapter.submit(input))
      if (!ref || seen.has(ref)) return result('receipt')
      seen.add(ref)
      const verdict = observe(await adapter.read(ref), ref, recommend(input), 1)
      if (verdict.state !== 'draft' || verdict.proposal.action !== action) return result('proposal')
      passed++
    }
    return result('ready')
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([check(), new Promise<Diagnostic>(resolve => {
      timer = setTimeout(() => resolve(result('unavailable')), 4000)
    })])
  } catch { return result('unavailable') }
  finally { closed = true; clearTimeout(timer) }
}
