import { getProfile } from '@/lib/auth'
import { readLimitedJson } from '@/lib/approvals/request'
import { isLifecycleInAppMasterEnabled } from '@/lib/lifecycle/in-app'
import {
  loadOwnLifecyclePreferences,
  updateOwnLifecyclePreferences,
} from '@/lib/lifecycle/habit-service'
import { parseLifecyclePreferenceUpdate } from '@/lib/lifecycle/habit-state'

export const dynamic = 'force-dynamic'

const headers = { 'Cache-Control': 'no-store' }

function failure(error: string, status: number): Response {
  return Response.json({ error }, { status, headers })
}

async function authenticatedProfile() {
  try {
    return { profile: await getProfile(), unavailable: false as const }
  } catch {
    return { profile: null, unavailable: true as const }
  }
}

export async function GET(): Promise<Response> {
  if (!isLifecycleInAppMasterEnabled()) return failure('NOT_FOUND', 404)
  const auth = await authenticatedProfile()
  if (auth.unavailable) return failure('LIFECYCLE_UNAVAILABLE', 503)
  if (!auth.profile) return failure('UNAUTHENTICATED', 401)
  try {
    return Response.json({
      preferences: await loadOwnLifecyclePreferences(auth.profile),
    }, { headers })
  } catch (error) {
    if (error instanceof Error && error.message === 'LIFECYCLE_PROFILE_NOT_FOUND') return failure('NOT_FOUND', 404)
    console.error('[lifecycle] preference read failed', { name: error instanceof Error ? error.name : typeof error })
    return failure('LIFECYCLE_UNAVAILABLE', 503)
  }
}

export async function PUT(request: Request): Promise<Response> {
  if (!isLifecycleInAppMasterEnabled()) return failure('NOT_FOUND', 404)
  const auth = await authenticatedProfile()
  if (auth.unavailable) return failure('LIFECYCLE_UNAVAILABLE', 503)
  if (!auth.profile) return failure('UNAUTHENTICATED', 401)

  let raw: unknown
  try {
    raw = await readLimitedJson(request, 1024)
  } catch {
    return failure('INVALID_LIFECYCLE_PREFERENCE', 400)
  }
  const update = parseLifecyclePreferenceUpdate(raw)
  if (!update) return failure('INVALID_LIFECYCLE_PREFERENCE', 400)
  try {
    return Response.json({
      preferences: await updateOwnLifecyclePreferences(auth.profile, update),
    }, { headers })
  } catch (error) {
    if (error instanceof Error && error.message === 'LIFECYCLE_PROFILE_NOT_FOUND') return failure('NOT_FOUND', 404)
    console.error('[lifecycle] preference update failed', { name: error instanceof Error ? error.name : typeof error })
    return failure('LIFECYCLE_UNAVAILABLE', 503)
  }
}
