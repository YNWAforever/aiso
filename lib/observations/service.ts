import 'server-only'

import { getProfile } from '@/lib/auth'
import { sanitizeDatabaseError } from '@/lib/observability/database-error'
import { parseObservationQuery } from '@/lib/observations/query'
import { loadObservationSnapshot,loadObservationDetail } from '@/lib/observations/store'
import type { ObservationList } from '@/lib/observations/types'

const statuses = {
  INVALID_OBSERVATION_QUERY: 400,
  UNAUTHENTICATED: 401,
  CLIENT_NOT_FOUND: 404,
  OBSERVATIONS_UNAVAILABLE: 503,
} as const

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

export class ObservationServiceError extends Error {
  readonly status: number

  constructor(readonly code: keyof typeof statuses) {
    super(code)
    this.name = 'ObservationServiceError'
    this.status = statuses[code]
  }
}

export async function loadAuthenticatedObservations(
  clientId: string,
  params: URLSearchParams,
): Promise<ObservationList> {
  try {
    const profile = await getProfile()
    if (!profile) throw new ObservationServiceError('UNAUTHENTICATED')
    if (!UUID.test(clientId)) throw new ObservationServiceError('INVALID_OBSERVATION_QUERY')

    let query
    try {
      query = parseObservationQuery(params)
    } catch {
      throw new ObservationServiceError('INVALID_OBSERVATION_QUERY')
    }

    const snapshot = await loadObservationSnapshot(profile.account_id, clientId, query)
    if (!snapshot) throw new ObservationServiceError('CLIENT_NOT_FOUND')
    return snapshot
  } catch (error) {
    if (error instanceof ObservationServiceError) throw error
    const diagnostic = sanitizeDatabaseError(error, {
      correlationId: crypto.randomUUID(),
      route: '/api/clients/[clientId]/observations',
    })
    console.error({
      event: 'observation_operation_failed',
      operation: 'load',
      correlationId: diagnostic.correlationId,
      database: { code: diagnostic.code, category: diagnostic.category },
    })
    throw new ObservationServiceError('OBSERVATIONS_UNAVAILABLE')
  }
}

export async function loadAuthenticatedObservationDetail(clientId: string, observationId: string, runId: string | null = null, version: string | null = null) {
  try{
    const profile=await getProfile()
    if(!profile)throw new ObservationServiceError('UNAUTHENTICATED')
    if (!UUID.test(clientId) || !UUID.test(observationId) || (runId !== null && !UUID.test(runId)) || (version !== null && version !== '1' && version !== '2')) {
      throw new ObservationServiceError('INVALID_OBSERVATION_QUERY')
    }
    const scope = [profile.account_id, clientId, observationId] as const
    const observation = version === '2' ? await loadObservationDetail(...scope, runId ?? undefined, 2) : runId === null
      ? await loadObservationDetail(...scope)
      : await loadObservationDetail(...scope, runId)
    if(!observation)throw new ObservationServiceError('CLIENT_NOT_FOUND')
    return observation
  }catch(error){
    if(error instanceof ObservationServiceError)throw error
    const diagnostic=sanitizeDatabaseError(error,{correlationId:crypto.randomUUID(),route:'/api/clients/[clientId]/observations/[observationId]'})
    console.error({event:'observation_operation_failed',operation:'detail',correlationId:diagnostic.correlationId,
      database:{code:diagnostic.code,category:diagnostic.category}})
    throw new ObservationServiceError('OBSERVATIONS_UNAVAILABLE')
  }
}

function observationJson(value: unknown, status = 200): Response {
  return Response.json(value, { status, headers: { 'Cache-Control': 'no-store' } })
}

export function observationErrorResponse(error: unknown): Response {
  const safe = error instanceof ObservationServiceError
    ? error
    : new ObservationServiceError('OBSERVATIONS_UNAVAILABLE')
  return observationJson({ error: safe.code }, safe.status)
}
