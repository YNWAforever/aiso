import 'server-only'
import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { fields, recommend, type Counts, type Proposal } from './project'
import { classifyRead } from './read-decision'

/** Internal port only. No discovery, caller-selected targets, secrets or network transport. */
export interface ReviewAdapter {
  readonly capability: string
  readonly fields: readonly string[]
  readonly units: number
  readonly remaining: number
  submit(input: Counts): Promise<unknown>
  read(reference: string): Promise<unknown>
}

const actions: Proposal['action'][] = [
  'CHECK_CLASSIFICATION', 'CHECK_SAMPLE', 'REVIEW_UNMENTIONED_ANSWERS', 'REVIEW_CITATION_EVIDENCE',
]

// Stateless offline receipt. The suffix allows the simulator to finish after a process restart.
// Only the simulator interprets this value. It is never accepted from an API caller.
export const simulation: ReviewAdapter = {
  capability: 'weekly-review-v1', fields, units: 0, remaining: 1,
  async submit(input) {
    return { status: 'accepted', reference: randomUUID() + '.' + actions.indexOf(recommend(input).action) }
  },
  async read(reference) {
    const action = actions[Number(reference.split('.')[1])]
    return { status: 'done', reference, result: { action, evidence: ['visibility'], owner: 'search_editor' } }
  },
}

export function readiness(adapter: ReviewAdapter | null) {
  if (!adapter || adapter.capability !== 'weekly-review-v1' || !isDeepStrictEqual(adapter.fields, fields)) return 'unavailable'
  // No spend authorised in this sprint, even if a future adapter returns a positive balance.
  if (adapter.units !== 0 || !Number.isSafeInteger(adapter.remaining) || adapter.remaining < 1) return 'budget'
  return 'ready'
}

export function approvedInput({ present, classified, unknown, included, available }: Counts): Counts {
  return { present, classified, unknown, included, available }
}

export function receipt(raw: unknown) {
  const reference = (raw as { reference?: unknown } | null)?.reference
  if (typeof reference !== 'string' || !/^[!-~]{1,128}$/.test(reference) ||
    !isDeepStrictEqual(raw, { status: 'accepted', reference })) return null
  return reference
}

export function readDecision(raw: unknown, reference: string | null, expected: Proposal, polls: number) {
  return raw === null || !reference ? { state:'reconcile', reason:'timeout' } as const :
    observe(raw, reference, expected, polls)
}

export function observe(raw: unknown, reference: string, expected: Proposal, polls: number) {
  return classifyRead(raw,reference,expected,polls,isDeepStrictEqual)
}
