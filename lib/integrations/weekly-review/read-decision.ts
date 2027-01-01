import type { Proposal } from './project'

// Both the worker and offline acceptance checks use this state machine.
export function classifyRead(raw: unknown, reference: string, expected: Proposal, polls: number,
  equal: (expected: unknown, actual: unknown) => boolean) {
  const reply = raw as { status?: unknown; reference?: unknown; result?: unknown } | null
  if (!reply || reply.reference !== reference) return { state: 'held', reason: 'wrong_reference' } as const
  switch (reply.status) {
    case 'accepted':
    case 'running':
      return polls >= 6 ? { state: 'reconcile', reason: 'poll_limit' } as const :
        { state: 'waiting', reason: 'pending' } as const
    case 'failed': return { state: 'failed', reason: 'failed' } as const
    case 'account-paused':
    case 'window-full':
    case 'limit-reached':
    case 'budget-exceeded': return { state: 'budget', reason: 'allowance' } as const
    case 'done':
      return equal(expected,reply.result)
        ? { state: 'draft', reason: 'verified', proposal: expected } as const
        : { state: 'held', reason: 'invalid_result' } as const
    default: return { state: 'reconcile', reason: 'unknown_status' } as const
  }
}

export const scenarios = [
  ['progress', ['waiting','draft']],
  ['pollLimit', ['waiting','waiting','waiting','waiting','waiting','reconcile']],
  ['unknown', ['reconcile']],
  ['wrongReference', ['held']],
  ['failed', ['failed']],
  ['budget', ['budget']],
  ['wrongResult', ['held']],
  ['rpcError', ['reconcile']],
] as const
