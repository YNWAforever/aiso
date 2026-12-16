import 'server-only'
import { getProfile } from '@/lib/auth'
import { isFeatureEnabled } from '@/lib/flags'
import { getServerSession } from '@/lib/neon-auth'
import { checkEditSpecDomainPinned } from '@/lib/site-edit/domain'
import { fetchLivePage } from '@/lib/site-edit/live-check'
import { deliveryHash, deliveryId } from './input'
import type { DeliveryScope } from './types'
import { buildDeliveryVerification, type VerificationBlock } from './verification'
import { readDeliveryVerification, recordDeliveryVerification, type VerificationFacts, type VerificationWrite } from './verification-store'

const statuses = {
  UNAUTHENTICATED: 401,
  INVALID_INPUT: 400,
  NOT_FOUND: 404,
  DENIED: 403,
  NOT_OPEN: 409,
  DOMAIN_UNVERIFIED: 409,
  TOO_SOON: 429,
  CONFLICT: 409,
  UNAVAILABLE: 503,
} as const

const blockErrors = {
  not_approved: 'NOT_OPEN',
  superseded: 'NOT_OPEN',
  no_edit_spec: 'NOT_OPEN',
  no_delivery: 'NOT_OPEN',
  domain_unverified: 'DOMAIN_UNVERIFIED',
  too_soon: 'TOO_SOON',
} satisfies Record<NonNullable<VerificationBlock>, keyof typeof statuses>

const writeErrors = {
  not_found: 'NOT_FOUND',
  denied: 'DENIED',
  ineligible: 'CONFLICT',
  domain_unverified: 'DOMAIN_UNVERIFIED',
  too_soon: 'TOO_SOON',
} satisfies Record<Exclude<VerificationWrite['kind'], 'recorded'>, keyof typeof statuses>

function json(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } })
}

function failure(code: keyof typeof statuses): Response {
  return json({ error: `DELIVERY_VERIFICATION_${code}` }, statuses[code])
}

function parseStrictJson(text: string): unknown {
  const value: unknown = JSON.parse(text)
  const objectKeys: Set<string>[] = []
  // JSON.parse validates the grammar. Scan the original tokens to catch duplicate
  // decoded keys before using its result. Whole string tokens hide braces in values.
  for (const [token, string, colon] of text.matchAll(/("(?:[^"\\]|\\[\s\S])*")([ \t\r\n]*:)?|[{}]/gu)) {
    if (token === '{') {
      objectKeys.push(new Set())
    } else if (token === '}') {
      objectKeys.pop()
    } else if (colon) {
      const key = JSON.parse(string) as string
      const keys = objectKeys.at(-1)
      if (!keys || keys.has(key)) throw new Error('DELIVERY_VERIFICATION_INVALID_INPUT')
      keys.add(key)
    }
  }
  return value
}

async function readContentHash(request: Request): Promise<string> {
  if (!request.body || request.signal.aborted) throw new Error('DELIVERY_VERIFICATION_INVALID_INPUT')
  const reader = request.body.getReader()
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
  let bytes = 0
  let text = ''
  const cancel = () => reader.cancel().catch(() => {})
  request.signal.addEventListener('abort', cancel, { once: true })
  try {
    for (;;) {
      const chunk = await reader.read()
      if (request.signal.aborted) throw new Error('DELIVERY_VERIFICATION_INVALID_INPUT')
      if (chunk.done) break
      bytes += chunk.value.byteLength
      if (bytes > 1024) {
        await cancel()
        throw new Error('DELIVERY_VERIFICATION_INVALID_INPUT')
      }
      text += decoder.decode(chunk.value, { stream: true })
    }
    text += decoder.decode()
    const body = parseStrictJson(text)
    if (!body || typeof body !== 'object' || Object.getPrototypeOf(body) !== Object.prototype ||
      Object.keys(body).length !== 1 || !Object.hasOwn(body, 'contentHash')) {
      throw new Error('DELIVERY_VERIFICATION_INVALID_INPUT')
    }
    return deliveryHash((body as { contentHash: unknown }).contentHash)
  } finally {
    request.signal.removeEventListener('abort', cancel)
    reader.releaseLock()
  }
}

async function currentView(scope: DeliveryScope, facts: VerificationFacts) {
  const spec = facts.version.editSpec
  const domain = spec && await checkEditSpecDomainPinned(scope.accountId, scope.clientId, spec)
  const pin = domain && domain.result === 'ok' ? domain.pin : null
  const verification = buildDeliveryVerification({ ...facts, domainReady: pin !== null, now: new Date() })
  return { verification, spec, pin }
}

async function authenticatedVerification(clientId: string, itemId: string, versionId: string, request?: Request): Promise<Response> {
  if (!isFeatureEnabled('delivery_verification')) return failure('NOT_FOUND')

  try {
    const profile = await getProfile()
    if (!profile) {
      const { data, error } = await getServerSession()
      if (error) throw error
      return failure(data?.user ? 'DENIED' : 'UNAUTHENTICATED')
    }
    const accountId = deliveryId(profile.account_id)
    const actorId = deliveryId(profile.id)

    let scope: DeliveryScope
    let contentHash: string | undefined
    try {
      scope = { accountId, actorId, clientId: deliveryId(clientId), itemId: deliveryId(itemId), versionId: deliveryId(versionId) }
      if (request) contentHash = await readContentHash(request)
    } catch {
      return failure('INVALID_INPUT')
    }

    const read = await readDeliveryVerification(scope)
    if (read.kind !== 'ok') return failure(writeErrors[read.kind])
    if (contentHash !== undefined && contentHash !== read.value.version.contentHash) return failure('CONFLICT')
    const { verification, spec, pin } = await currentView(scope, read.value)
    if (contentHash === undefined) return json({ verification })
    if (verification.block !== null) return failure(blockErrors[verification.block])
    if (!verification.canCheck || !spec || !pin) return failure('UNAVAILABLE')

    const fetched = await fetchLivePage(spec.targetUrl, spec)
    const recorded = await recordDeliveryVerification(scope, contentHash, {
      ...fetched, structuredData: fetched.structuredData ?? null, targetUrl: spec.targetUrl, kind: spec.kind, pin,
    })
    if (recorded.kind !== 'recorded') return failure(writeErrors[recorded.kind])

    const { outcome, verified, createdDelivery } = recorded
    const checkedAt = fetched.checkedAt.toISOString()
    const refreshed = await readDeliveryVerification(scope).catch(() => null)
    // The write already rechecked the pin. A failed refresh still leaves enough
    // information to report the committed result from the pre-fetch snapshot.
    const committedFacts: VerificationFacts = refreshed?.kind === 'ok' ? refreshed.value : {
      ...read.value,
      activeAttestation: createdDelivery
        ? { provenance: 'verified_live', deliveredAt: checkedAt, recordedAt: checkedAt }
        : read.value.activeAttestation,
      latestCheck: { outcome, checkedAt, structuredData: fetched.structuredData?.status ?? null },
    }
    const committedView = buildDeliveryVerification({
      ...committedFacts,
      domainReady: true,
      now: new Date(),
    })
    return json({
      verification: committedView,
      check: { outcome, verified, createdDelivery },
    }, 201)
  } catch {
    console.error('DELIVERY_VERIFICATION_UNAVAILABLE')
    return failure('UNAVAILABLE')
  }
}

export function getAuthenticatedDeliveryVerification(clientId: string, itemId: string, versionId: string): Promise<Response> {
  return authenticatedVerification(clientId, itemId, versionId)
}

export function verifyAuthenticatedDelivery(clientId: string, itemId: string, versionId: string, request: Request): Promise<Response> {
  return authenticatedVerification(clientId, itemId, versionId, request)
}
