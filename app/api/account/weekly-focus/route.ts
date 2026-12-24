import { getProfile } from '@/lib/auth'
import { readLimitedJson } from '@/lib/approvals/request'
import { isLifecycleLocale } from '@/lib/lifecycle/contract'
import { isLifecycleInAppMasterEnabled } from '@/lib/lifecycle/in-app'
import { readWeeklyHistory, settleWeeklyFocus, visitWeeklyFocus } from '@/lib/lifecycle/weekly-focus-service'
import { isUuid } from '@/lib/operating-loop/links'
import type { ProfileWithAccount } from '@/lib/types'

export const dynamic = 'force-dynamic'

const headers = { 'Cache-Control': 'private, no-store' }

function failure(status: number, error: string) {
  return Response.json({ error }, { status, headers })
}

async function authenticated(handle: (profile: ProfileWithAccount) => Promise<Response>) {
  if (!isLifecycleInAppMasterEnabled()) return failure(404, 'NOT_FOUND')
  try {
    const profile = await getProfile()
    if (!profile) return failure(401, 'UNAUTHENTICATED')
    return await handle(profile)
  } catch {
    return failure(503, 'LIFECYCLE_UNAVAILABLE')
  }
}

export async function GET() {
  return authenticated(async profile => Response.json({ history: await readWeeklyHistory(profile) }, { headers }))
}

async function mutate(request: Request, visit: boolean) {
  return authenticated(async profile => {
    const origin = request.headers.get('origin')
    if (origin !== null && origin !== new URL(request.url).origin) return failure(403, 'INVALID_ORIGIN')
    const invalid = () => failure(400, 'INVALID_WEEKLY_REQUEST')
    if (request.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() !== 'application/json') return invalid()
    let input: unknown
    try {
      input = await readLimitedJson(request, 1024)
    } catch (error) {
      return error instanceof Error && error.message === 'APPROVAL_BODY_TOO_LARGE'
        ? failure(413, 'BODY_TOO_LARGE') : invalid()
    }
    if (!input || typeof input !== 'object' || Array.isArray(input)
      || !('intent' in input) || !('locale' in input) || !isLifecycleLocale(input.locale)) return invalid()
    const { intent, locale } = input
    if (visit) {
      if (intent !== 'visit' || Object.keys(input).length !== 2) return invalid()
      return Response.json({ focus: await visitWeeklyFocus(profile, locale) }, { headers })
    }
    if ((intent !== 'open' && intent !== 'dismiss') || Object.keys(input).length !== 3
      || !('id' in input) || !isUuid(input.id)) return invalid()
    const result = await settleWeeklyFocus(profile, { intent, locale, id: input.id })
    if (result.status === 'not_found') return failure(404, 'NOT_FOUND')
    if (result.status === 'stale') return failure(409, 'WEEKLY_FOCUS_CHANGED')
    return Response.json({ href: result.href }, { headers })
  })
}

export async function POST(request: Request) {
  return mutate(request, true)
}

export async function PUT(request: Request) {
  return mutate(request, false)
}
