import { readLimitedJson } from '@/lib/approvals/request'
import { loadAuthenticatedEntityPage, EntityServiceError } from '@/lib/entities/service'
import { readReviewRun } from '@/lib/entities/review-run'
import { suggestNames } from '@/lib/entities/suggest-names'
import { reassessIdentity } from '@/lib/pulse/runs/identity-repair'
import { authorizeUserPulse } from '@/lib/pulse/runs/user-access'
import { consumeAssistantLimit } from '@/lib/onboarding/assistant-limit'
import { db } from '@/lib/db'

export const maxDuration = 60
const uuid = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i
const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } })
type Context = { params: Promise<{ clientId: string }> }
function failure(error: unknown) {
  if (error instanceof EntityServiceError) return json({ error: error.code }, error.status)
  if (error instanceof Error && error.message === 'IDENTITY_CHANGED')
    return json({ error: 'IDENTITY_CHANGED' }, 409)
  if (error instanceof Error && error.message === 'RUN_NOT_FOUND')
    return json({ error: 'RUN_NOT_FOUND' }, 404)
  return json({ error: 'REVIEW_UNAVAILABLE' }, 503)
}
export async function GET(request: Request, { params }: Context) {
  try {
    const { clientId } = await params,
      { client } = await loadAuthenticatedEntityPage(clientId)
    const runId = new URL(request.url).searchParams.get('run')
    if (runId && !uuid.test(runId)) return json({ error: 'INVALID_RUN' }, 400)
    const {
      runId: selected,
      runs,
      affected,
      identity,
      answers,
    } = await readReviewRun({ clientId, accountId: client.account_id }, runId)
    return json({
      runId: selected,
      runs,
      affected,
      revision: identity.revision,
      mentioned: answers.filter((a) => a.ready && a.verdict.brandMentioned === true).length,
    })
  } catch (error) {
    return failure(error)
  }
}
export async function POST(request: Request, { params }: Context) {
  try {
    const { clientId } = await params,
      { client } = await loadAuthenticatedEntityPage(clientId),
      scope = { clientId, accountId: client.account_id }
    let body
    try {
      body = (await readLimitedJson(request, 2048)) as Record<string, unknown>
    } catch {
      return json({ error: 'INVALID_INPUT' }, 400)
    }
    if (
      !body ||
      typeof body !== 'object' ||
      (body.runId != null && (typeof body.runId !== 'string' || !uuid.test(body.runId)))
    )
      return json({ error: 'INVALID_INPUT' }, 400)
    if (body.action === 'suggest') {
      if (body.lang !== 'en' && body.lang !== 'zh-HK') return json({ error: 'INVALID_INPUT' }, 400)
      if (!(await consumeAssistantLimit(scope.accountId)).allowed)
        return json({ error: 'ASSISTANT_LIMIT' }, 429)
      const review = await readReviewRun(scope, body.runId ?? null)
      const refs =
        await db()`select name,aliases from competitors where account_id=${scope.accountId} and client_id=${clientId}::uuid and archived_at is null`
      return json({
        suggestions: await suggestNames(review, body.lang, [
          ...review.competitors,
          ...refs.flatMap((r) => [r.name, ...(r.aliases ?? [])]),
        ]),
      })
    }
    if (
      body.action !== 'reassess' ||
      typeof body.runId !== 'string' ||
      typeof body.observation !== 'string' ||
      !uuid.test(body.observation) ||
      typeof body.revision !== 'number' ||
      !Number.isInteger(body.revision) ||
      body.revision < 1
    )
      return json({ error: 'INVALID_INPUT' }, 400)
    const access = await authorizeUserPulse(clientId)
    if (!access.ok) return access.response
    const result = await reassessIdentity(access.scope, body.runId, body.observation, body.revision)
    return json({ result })
  } catch (error) {
    return failure(error)
  }
}
