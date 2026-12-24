import { getProfile } from '@/lib/auth'
import { readLimitedJson } from '@/lib/approvals/request'
import { isLifecycleLocale } from '@/lib/lifecycle/contract'
import { isLifecycleInAppMasterEnabled } from '@/lib/lifecycle/in-app'
import { isUuid } from '@/lib/operating-loop/links'
import { isNudgeTouchpoint } from '@/lib/lifecycle/nudges'
import { readInAppReminderHistory, settleInAppNudge, visitInAppNudge } from '@/lib/lifecycle/nudge-service'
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
  return authenticated(async profile =>
    Response.json({ history: await readInAppReminderHistory(profile) }, { headers }))
}

async function readBody(request: Request): Promise<Record<string, unknown> | Response> {
  const origin = request.headers.get('origin')
  if (origin !== null && origin !== new URL(request.url).origin) return failure(403, 'INVALID_ORIGIN')
  if (request.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() !== 'application/json') {
    return failure(400, 'INVALID_REMINDER_REQUEST')
  }
  try {
    const body = await readLimitedJson(request, 1024)
    if (!body || typeof body !== 'object' || Array.isArray(body)) return failure(400, 'INVALID_REMINDER_REQUEST')
    return body as Record<string, unknown>
  } catch (error) {
    return error instanceof Error && error.message === 'APPROVAL_BODY_TOO_LARGE'
      ? failure(413, 'BODY_TOO_LARGE') : failure(400, 'INVALID_REMINDER_REQUEST')
  }
}

export async function POST(request: Request) {
  return authenticated(async profile => {
    const body = await readBody(request)
    if (body instanceof Response) return body
    const keys = Object.keys(body)
    const touchpoint = body.touchpoint
    const clientId = body.clientId
    const locale = body.locale
    const workId = body.workId
    if (!isNudgeTouchpoint(touchpoint) || !isUuid(clientId) || !isLifecycleLocale(locale)
      || body.intent !== 'visit') {
      return failure(400, 'INVALID_REMINDER_REQUEST')
    }
    if (touchpoint === 'monthly_close') {
      if (keys.length !== 4 || Object.hasOwn(body, 'workId')) return failure(400, 'INVALID_REMINDER_REQUEST')
    } else if (keys.length !== 5 || !isUuid(workId)) {
      return failure(400, 'INVALID_REMINDER_REQUEST')
    }
    const nudge = await visitInAppNudge(profile, {
      touchpoint,
      clientId: clientId as string,
      ...(touchpoint === 'monthly_close' ? {} : { workId: workId as string }),
      locale,
    })
    return Response.json({ nudge }, { headers })
  })
}

export async function PUT(request: Request) {
  return authenticated(async profile => {
    const body = await readBody(request)
    if (body instanceof Response) return body
    if (Object.keys(body).length !== 3 || !('intent' in body) || !('id' in body) || !('locale' in body)
      || (body.intent !== 'open' && body.intent !== 'dismiss')
      || !isUuid(body.id) || !isLifecycleLocale(body.locale)) {
      return failure(400, 'INVALID_REMINDER_REQUEST')
    }
    const result = await settleInAppNudge(profile, {
      id: body.id, intent: body.intent, locale: body.locale,
    })
    if (result.status === 'not_found') return failure(404, 'NOT_FOUND')
    if (result.status === 'stale') return failure(409, 'REMINDER_CHANGED')
    return Response.json({ href: result.href }, { headers })
  })
}
