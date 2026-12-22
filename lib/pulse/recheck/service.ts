import 'server-only'
import { after } from 'next/server'
import { getProfile } from '@/lib/auth'
import { deliveryHash, deliveryId } from '@/lib/delivery/input'
import { isFeatureEnabled } from '@/lib/flags'
import { getServerSession } from '@/lib/neon-auth'
import {
  createAnswerRecheck,
  readAnswerRecheck,
  type RecheckCreateInput,
  type RecheckScope,
} from '@/lib/pulse/recheck/store'
import { wakeAcceptedPulse } from '@/lib/pulse/runs/continuation'
import { pulseExecutionGate } from '@/lib/pulse/pilot/gate'
import { readStrictJsonObject } from '@/lib/security/strict-json'

const BODY_LIMIT = 1024
const BODY_KEYS = ['contentHash', 'liveCheckId', 'planFingerprint', 'requestId'] as const

const statuses = {
  UNAUTHENTICATED: 401,
  INVALID_INPUT: 400,
  DENIED: 403,
  NOT_FOUND: 404,
  NOT_OPEN: 409,
  CONFLICT: 409,
  QUOTA_EXCEEDED: 429,
  UNAVAILABLE: 503,
} as const

type ErrorCode = keyof typeof statuses

function json(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } })
}

function failure(code: ErrorCode): Response {
  return json({ error: `ANSWER_RECHECK_${code}` }, statuses[code])
}

async function authenticate(
  clientId: string,
  itemId: string,
  versionId: string,
): Promise<RecheckScope | Response> {
  const profile = await getProfile()
  if (!profile) {
    const { data, error } = await getServerSession()
    if (error) throw error
    return failure(data?.user ? 'DENIED' : 'UNAUTHENTICATED')
  }
  const accountId = deliveryId(profile.account_id)
  const actorId = deliveryId(profile.id)
  try {
    return {
      accountId,
      actorId,
      clientId: deliveryId(clientId),
      itemId: deliveryId(itemId),
      versionId: deliveryId(versionId),
    }
  } catch {
    return failure('INVALID_INPUT')
  }
}

function parseInput(body: Record<string, unknown>): RecheckCreateInput {
  return {
    contentHash: deliveryHash(body.contentHash),
    liveCheckId: deliveryId(body.liveCheckId),
    planFingerprint: deliveryHash(body.planFingerprint),
    requestId: deliveryId(body.requestId),
  }
}

export async function getAuthenticatedAnswerRecheck(
  clientId: string,
  itemId: string,
  versionId: string,
): Promise<Response> {
  try {
    if (!isFeatureEnabled('pulse_answer_recheck')) return failure('NOT_FOUND')
    const scope = await authenticate(clientId, itemId, versionId)
    if (scope instanceof Response) return scope
    const result = await readAnswerRecheck(scope)
    switch (result.kind) {
      case 'ok':
        return json({ answerRecheck: result.value })
      case 'denied':
        return failure('DENIED')
      case 'not_found':
        return failure('NOT_FOUND')
      default:
        throw new Error('ANSWER_RECHECK_UNAVAILABLE')
    }
  } catch {
    console.error('ANSWER_RECHECK_UNAVAILABLE')
    return failure('UNAVAILABLE')
  }
}

export async function startAuthenticatedAnswerRecheck(
  clientId: string,
  itemId: string,
  versionId: string,
  request: Request,
): Promise<Response> {
  try {
    if (!isFeatureEnabled('pulse_answer_recheck')) return failure('NOT_FOUND')
    const gate = pulseExecutionGate()
    if (gate.state === 'blocked') return failure('UNAVAILABLE')
    if (gate.state === 'pilot') return failure('NOT_FOUND')
    const scope = await authenticate(clientId, itemId, versionId)
    if (scope instanceof Response) return scope

    let input: RecheckCreateInput
    try {
      input = parseInput(await readStrictJsonObject(request, { limit: BODY_LIMIT, keys: BODY_KEYS }))
    } catch {
      return failure('INVALID_INPUT')
    }

    const result = await createAnswerRecheck(scope, input)
    switch (result.kind) {
      case 'created': {
        try {
          after(() => wakeAcceptedPulse({
            accountId: scope.accountId,
            clientId: scope.clientId,
            runId: result.runId,
          }))
        } catch {
          console.error('ANSWER_RECHECK_WAKE_UNAVAILABLE')
        }
        return json({ answerRecheck: result.value }, 201)
      }
      case 'replayed':
        return json({ answerRecheck: result.value })
      case 'denied':
        return failure('DENIED')
      case 'not_found':
        return failure('NOT_FOUND')
      case 'not_open':
        return failure('NOT_OPEN')
      case 'conflict':
        return failure('CONFLICT')
      case 'quota_exceeded':
        return failure('QUOTA_EXCEEDED')
      default:
        throw new Error('ANSWER_RECHECK_UNAVAILABLE')
    }
  } catch {
    console.error('ANSWER_RECHECK_UNAVAILABLE')
    return failure('UNAVAILABLE')
  }
}
