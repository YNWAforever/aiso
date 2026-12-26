import 'server-only'
import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { approvedInput, readiness, simulation, type ReviewAdapter } from './adapter'
import { fields, type Counts } from './project'

/**
 * Normalized local requirements for a future CreativeMax MCP connection.
 * These identifiers describe our port, not a vendor catalogue or wire protocol.
 * There is intentionally no URL, token, discovery client or live transport here.
 */
export type OfflineMapping = {
  mode: 'offline'
  capability: 'weekly-review-v1'
  tools: readonly [
    { name: 'offline_weekly_submit'; inputSchema: typeof countsSchema },
    { name: 'offline_weekly_read'; inputSchema: typeof referenceSchema },
  ]
  output: 'weekly-proposal-v1'
  maxUnits: 0
}

const count = { type: 'integer', minimum: 0 } as const
const countsSchema = {
  type: 'object', required: fields, additionalProperties: false,
  properties: {
    present: { anyOf: [count, { type: 'null' }] }, classified: count, unknown: count,
    included: { ...count, maximum: 500 }, available: count,
  },
} as const
const referenceSchema = {
  type: 'object', required: ['reference'], additionalProperties: false,
  properties: { reference: { type: 'string', minLength: 1, maxLength: 128 } },
} as const
export const offlineMapping: OfflineMapping = {
  mode: 'offline', capability: 'weekly-review-v1',
  tools: [
    { name: 'offline_weekly_submit', inputSchema: countsSchema },
    { name: 'offline_weekly_read', inputSchema: referenceSchema },
  ],
  output: 'weekly-proposal-v1', maxUnits: 0,
}

export function checkCreativeMaxMapping(entries: unknown, port: ReviewAdapter) {
  if (!Array.isArray(entries) || entries.length !== 1 || !isDeepStrictEqual(entries[0], offlineMapping)) {
    return 'unavailable'
  }
  return readiness(port)
}

function validCounts(v: Counts) {
  const count = (n: number) => Number.isSafeInteger(n) && n >= 0
  return [v.classified, v.unknown, v.included, v.available].every(count) &&
    v.included <= 500 && v.included <= v.available && v.classified + v.unknown === v.included &&
    (v.classified === 0 ? v.present === null : v.present !== null && count(v.present) && v.present <= v.classified)
}

// Typed tools/call parameters for the in-process fixture. A read takes only the
// receipt. Neither operation can receive a free-form target from a caller.
type OfflineCall =
  | { name: 'offline_weekly_submit'; arguments: Counts }
  | { name: 'offline_weekly_read'; arguments: { reference: string } }

const protocol = '2025-06-18'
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
  if (rpc.jsonrpc !== '2.0' || rpc.id !== id || Object.hasOwn(rpc, 'error') ||
    !rpc.result || typeof rpc.result !== 'object' || Array.isArray(rpc.result)) return null
  return rpc.result as Record<string, unknown>
}

export async function preflight(exchange: OfflineExchange = fixtureExchange, entries: unknown = [offlineMapping]): Promise<Preflight> {
  const mapping = checkCreativeMaxMapping(entries, simulation)
  if (mapping !== 'ready') return mapping === 'budget' ? 'allowance' : 'catalogue'
  try {
    const hello = randomUUID()
    const handshake = resultOf(await exchange({ jsonrpc: '2.0', id: hello, method: 'initialize', params: {
      protocolVersion: protocol, capabilities: {}, clientInfo: { name: 'weekly-review', version: '1' },
    } }), hello)
    if (handshake?.protocolVersion !== protocol ||
      !isDeepStrictEqual(handshake.capabilities, { tools: { listChanged: false } }) ||
      !isDeepStrictEqual(handshake.serverInfo, { name: 'weekly-offline', version: '1' })) return 'protocol'
    await exchange({ jsonrpc: '2.0', method: 'notifications/initialized' })
    const list = randomUUID()
    const catalogue = resultOf(await exchange({ jsonrpc: '2.0', id: list, method: 'tools/list', params: {} }), list)
    // Reject partial pages, ambiguous names, new parameters and additional capabilities.
    return isDeepStrictEqual(catalogue, { tools: offlineMapping.tools }) ? 'ready' : 'catalogue'
  } catch { return 'unavailable' }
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
    const reply = await exchange({ jsonrpc: '2.0', id, method: 'tools/call', params })
    return decodeStructuredResult(resultOf(reply, id))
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
      if (!available() || !/^[a-f0-9-]{36}\.[0-3]$/.test(reference)) throw Error('INVALID_RECEIPT')
      return invoke({ name: 'offline_weekly_read', arguments: { reference } })
    },
  }
}

export const offlineReview = creativeMaxPreview([structuredClone(offlineMapping)])
