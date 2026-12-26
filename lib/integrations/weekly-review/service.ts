import 'server-only'
import { authorizeEnterprise, enterpriseHeaders, enterpriseErrorResponse } from '@/lib/enterprise/guard'
import { conflict, missing } from '@/lib/enterprise/store'
import { canonicalOutcomeUrl, object, OutcomeError, text, uuid } from '@/lib/outcome-integrations/input'
import { readOutcomeJson } from '@/lib/outcome-integrations/request'
import { inspect, weeklyEnabled } from './policy'
import { changeGrant, connection, recordDecision, type Actor } from './store'
import { decisions, type GrantInput } from './types'
import { readiness, type ReviewAdapter } from './adapter'
import { step } from './worker'

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: enterpriseHeaders })
function invalid(): never { throw new OutcomeError('INVALID_WEEKLY_INPUT') }
function revision(n: unknown) {
  if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 0 || n >= 2147483647) invalid()
  return n
}
function parseSettings(raw: unknown, domain: string): GrantInput {
  const input = object(raw, ['pages', 'currency', 'simulate'])
  if (!Array.isArray(input.pages) || !input.pages.length || input.pages.length > 100 ||
    typeof input.simulate !== 'boolean') invalid()
  const currency = text(input.currency, 3).toUpperCase()
  const pages = input.pages.map(url => canonicalOutcomeUrl(url, domain))
  if (!/^[A-Z]{3}$/.test(currency) || new Set(pages).size !== pages.length) invalid()
  return { pages, currency, simulate: input.simulate }
}

export async function weeklyRequest(clientId: string, request: Request, adapter: ReviewAdapter | null) {
  try {
    if (!weeklyEnabled()) return missing()
    const { scope, profile, role, client } = await authorizeEnterprise(clientId)
    if (client.status !== 'active') return missing()
    const actor: Actor = { ...scope, actor: profile.id, domain: client.domain ?? '' }
    const params = new URL(request.url).searchParams
    if (request.method === 'GET' && !params.size) return json(await connection(actor))
    let input: Record<string, unknown>
    if (request.method === 'GET') {
      if (params.size !== 2 || !params.has('artifactId') || !params.has('hash')) invalid()
      input = { op: 'read', artifactId: params.get('artifactId'), hash: params.get('hash') }
    } else {
      if (params.size || request.headers.get('content-type')?.split(';')[0] !== 'application/json') invalid()
      const raw = await readOutcomeJson(request)
      const { op } = object(raw, ['op','revision','settings','artifactId','hash','version','decision'])
      if (op === 'grant' || op === 'revoke') {
        if (role !== 'manager') throw new OutcomeError('ENTERPRISE_FORBIDDEN', 403)
        const data = object(raw, op === 'grant' ? ['op','settings','revision'] : ['op','revision'])
        await changeGrant(actor, revision(data.revision), op === 'grant' ? parseSettings(data.settings, actor.domain) : null)
        return json(await connection(actor))
      }
      if (op !== 'decide' && op !== 'request' && op !== 'advance') invalid()
      input = object(raw, ['op','artifactId','hash','revision', ...(op === 'decide' ? ['decision','version'] : [])])
    }
    if (typeof input.hash !== 'string' || !/^[a-f0-9]{64}$/.test(input.hash)) invalid()
    const release = { artifactId: uuid(input.artifactId), hash: input.hash }
    const { view, key } = await inspect(actor, release)
    if (input.op === 'read') {
      if (key && view.simulate && view.status === 'ready' && readiness(adapter) === 'unavailable') {
        return json({ hold: 'unavailable' })
      }
      return json(view)
    }
    if (!key || key.revision !== revision(input.revision)) return conflict()
    if (input.op === 'decide') {
      if (!view.canDecide) throw new OutcomeError('ENTERPRISE_FORBIDDEN', 403)
      if (!view.proposal) return conflict()
      const decision = decisions.find(d => d === input.decision)
      if (!decision) invalid()
      await recordDecision(key, revision(input.version), decision)
    } else if (input.op === 'request' || input.op === 'advance') {
      if (input.op === 'request' && !view.canRequest) throw new OutcomeError('ENTERPRISE_FORBIDDEN', 403)
      await step(key, input.op, adapter)
    }
    const updated = await inspect(actor, release)
    if (!updated.key || updated.key.revision !== key.revision || !updated.job) return conflict()
    return json(updated.view, ['submitting', 'reading', 'waiting'].includes(updated.job.state) ? 202 : 200)
  } catch (error) { return enterpriseErrorResponse(error) }
}
