import { contractBytes, matches, record, template, validCounts } from './contract'
import { fields, recommend, type Counts } from './project'

const example = { present: 18, classified: 30, unknown: 2, included: 32, available: 32 }
const reference = 'sample-run-1'

function exchange(id: number, operation: 0 | 1, args: object, result: object) {
  return {
    request: { jsonrpc: '2.0', id, method: 'tools/call', params: { name: template.tools[operation].name, arguments: args } },
    response: { jsonrpc: '2.0', id, result: { content: [], isError: false, structuredContent: result } },
  }
}

// A normalized export can be prepared by a future sandbox without exposing its
// credentials, URLs, prompts or operational receipt identifiers to this app.
export const suiteCases = [
  { name: 'CHECK_CLASSIFICATION', counts: { present: null, classified: 0, unknown: 3, included: 3, available: 3 } },
  { name: 'CHECK_SAMPLE', counts: { present: 2, classified: 4, unknown: 0, included: 4, available: 8 } },
  { name: 'REVIEW_UNMENTIONED_ANSWERS', counts: example },
  { name: 'REVIEW_CITATION_EVIDENCE', counts: { present: 4, classified: 4, unknown: 0, included: 4, available: 4 } },
] as const

export const exampleSuite = {
  format: 'weekly-offline-suite.v1',
  cases: suiteCases.map(({ name, counts }, i) => {
    const reference = 'example-' + (i + 1)
    return { name, transcript: { contract: template, exchanges: [
      exchange(1, 0, counts, { status: 'accepted', reference }),
      exchange(2, 1, { reference }, { status: 'done', reference, result: recommend(counts) }),
    ] } }
  }),
}

export const exampleReplay = {
  contract: template,
  exchanges: [
    exchange(1, 0, example, { status: 'accepted', reference }),
    exchange(2, 1, { reference }, { status: 'running', reference }),
    exchange(3, 1, { reference }, { status: 'done', reference, result: recommend(example) }),
  ],
}

function exact(value: unknown, keys: readonly string[]): value is Record<string,unknown> {
  return record(value) && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key))
}

/** Compare data in memory. Never execute a tool, upload the file or echo an input field. */
export function replayTranscript(text: string) {
  if (new TextEncoder().encode(text).byteLength > contractBytes) return 'size'
  let input: unknown
  try { input = JSON.parse(text) } catch { return 'invalid' }
  if (!exact(input, ['contract','exchanges']) || !matches(template, input.contract)) return 'contract'
  if (!Array.isArray(input.exchanges) || input.exchanges.length < 2 || input.exchanges.length > 7) return 'limit'
  const ids = new Set<number>()
  let token = ''
  let expected: ReturnType<typeof recommend> | undefined
  for (const [index, step] of input.exchanges.entries()) {
    if (!exact(step, ['request','response'])) return 'invalid'
    const { request, response } = step
    if (!exact(request, ['jsonrpc','id','method','params']) || !exact(response, ['jsonrpc','id','result']) ||
      request.jsonrpc !== '2.0' || response.jsonrpc !== '2.0' || typeof request.id !== 'number' ||
      !Number.isSafeInteger(request.id) || ids.has(request.id) || request.id !== response.id) return 'id'
    ids.add(request.id)
    if (request.method !== 'tools/call' || !exact(request.params, ['name','arguments']) ||
      request.params.name !== template.tools[index ? 1 : 0].name) return 'sequence'
    const args = request.params.arguments
    const result = response.result
    if (!exact(result, ['content','isError','structuredContent']) || result.isError !== false ||
      !matches([],result.content) || !record(result.structuredContent)) return 'invalid'
    const reply = result.structuredContent
    if (!index) {
      if (!exact(args, fields) || !validCounts(args as Counts)) return 'counts'
      expected = recommend(args as Counts)
      if (!exact(reply, ['reference','status']) || reply.status !== 'accepted' ||
        typeof reply.reference !== 'string' || !/^[!-~]{1,128}$/.test(reply.reference)) return 'reference'
      token = reply.reference
    } else {
      if (!matches({ reference: token }, args) || reply.reference !== token) return 'reference'
      if (index < input.exchanges.length-1) {
        if (!exact(reply, ['reference','status']) || (reply.status !== 'accepted' && reply.status !== 'running')) return 'sequence'
      } else if (!matches({ status: 'done', reference: token, result: expected }, reply)) return 'proposal'
    }
  }
  return 'matched'
}

export const suiteBytes = contractBytes * suiteCases.length

/** Only fixed labels and verdicts cross the boundary into the downloadable receipt. */
export function inspectSuite(text: string) {
  if (new TextEncoder().encode(text).byteLength > suiteBytes) return null
  let bundle: unknown
  try { bundle = JSON.parse(text) } catch { return null }
  if (!exact(bundle, ['format','cases']) || bundle.format !== exampleSuite.format ||
      !Array.isArray(bundle.cases) || bundle.cases.length !== suiteCases.length) return null
  const cases = bundle.cases
  const refs = new Set<string>()
  const checks = suiteCases.map(({ name }) => {
    const selected = cases.filter(entry => exact(entry,['name','transcript']) && entry.name === name)
    if (selected.length !== 1) return { name, verdict: 'invalid' } as const
    const candidate = selected[0].transcript
    let verdict: ReturnType<typeof replayTranscript>
    try { verdict = replayTranscript(JSON.stringify(candidate)) } catch { verdict = 'invalid' }
    if (verdict !== 'matched') return { name, verdict }
    // The replay validator has checked the complete envelope and local proposal.
    const first = candidate.exchanges[0]
    const token = first.response.result.structuredContent.reference
    if (refs.has(token)) return { name, verdict: 'reference' } as const
    refs.add(token)
    if (recommend(first.request.params.arguments).action !== name) return { name, verdict: 'proposal' } as const
    return { name, verdict } as const
  })
  return {
    format: 'weekly-offline-receipt.v1', protocol: template.protocol, mode: 'offline',
    liveVerified: false, externalSpend: 0, checks,
    passed: checks.every(check => check.verdict === 'matched'),
  }
}
