import { fields, type Counts } from './project'

export const protocol = '2025-06-18'
export const clientHello = {
  protocolVersion:protocol, capabilities:{}, clientInfo:{ name:'weekly-review', version:'1' },
}
export const serverHello = {
  protocolVersion:protocol, capabilities:{ tools:{ listChanged:false } }, serverInfo:{ name:'weekly-offline',version:'1' },
}
export function validCounts(v: Counts) {
  const count = (n: number) => Number.isSafeInteger(n) && n >= 0
  return [v.classified, v.unknown, v.included, v.available].every(count) &&
    v.included <= 500 && v.included <= v.available && v.classified + v.unknown === v.included &&
    (v.classified === 0 ? v.present === null : v.present !== null && count(v.present) && v.present <= v.classified)
}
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


export const template = { protocol, ...offlineMapping }
export const contractBytes = 32 * 1024

export function record(v: unknown): v is Record<string,unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v)
}

// Traverse only the fields in the local template. A candidate cannot add a tool,
// authorize spending, supply a destination or change the runtime mapping.
export function matches(expected: unknown, candidate: unknown): boolean {
  if (Array.isArray(expected)) return Array.isArray(candidate) && expected.length === candidate.length &&
    expected.every((item, index) => matches(item, candidate[index]))
  if (!record(expected)) return expected === candidate
  return record(candidate) && Object.keys(expected).length === Object.keys(candidate).length &&
    Object.keys(expected).every(key => Object.hasOwn(candidate, key) && matches(expected[key], candidate[key]))
}

export function inspectContract(text: string) {
  if (new TextEncoder().encode(text).byteLength > contractBytes) return 'size'
  let input: unknown
  try { input = JSON.parse(text) } catch { return 'invalid' }
  if (!record(input) || Object.keys(input).some(key => !Object.hasOwn(template, key))) return 'invalid'
  if (input.mode !== 'offline' || input.maxUnits !== 0) return 'allowance'
  if (input.protocol !== template.protocol) return 'protocol'
  if (input.capability !== template.capability || input.output !== template.output) return 'mapping'
  if (!Array.isArray(input.tools) || input.tools.length !== template.tools.length) return 'tools'
  if (!matches(template.tools[0], input.tools[0])) return 'submit'
  if (!matches(template.tools[1], input.tools[1])) return 'read'
  return 'matched'
}
