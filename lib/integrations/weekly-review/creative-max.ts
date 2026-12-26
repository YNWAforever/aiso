import 'server-only'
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

async function offlineCall(params: OfflineCall) {
  const structuredContent = params.name === 'offline_weekly_submit'
    ? await simulation.submit(params.arguments)
    : await simulation.read(params.arguments.reference)
  return { structuredContent }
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
export function creativeMaxPreview(entries: unknown): ReviewAdapter | null {
  const available = () => checkCreativeMaxMapping(entries, simulation) === 'ready'
  if (!available()) return null
  return {
    ...simulation,
    async submit(counts) {
      const input = approvedInput(counts)
      if (!available() || !validCounts(input) || !isDeepStrictEqual(counts, input)) throw Error('INVALID_PROJECTION')
      return decodeStructuredResult(await offlineCall({ name: 'offline_weekly_submit', arguments: input }))
    },
    async read(reference) {
      // This format belongs only to the local simulator, including Sprint 1 receipts.
      if (!available() || !/^[a-f0-9-]{36}\.[0-3]$/.test(reference)) throw Error('INVALID_RECEIPT')
      return decodeStructuredResult(await offlineCall({ name: 'offline_weekly_read', arguments: { reference } }))
    },
  }
}

export const offlineReview = creativeMaxPreview([structuredClone(offlineMapping)])
