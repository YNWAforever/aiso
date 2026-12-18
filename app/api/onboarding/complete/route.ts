import { NextRequest, NextResponse } from 'next/server'
import { getProfile } from '@/lib/auth'
import { readLimitedJson } from '@/lib/approvals/request'
import { completeOnboarding } from '@/lib/onboarding/service'
import { parseOnboardingInput } from '@/lib/onboarding/schema'
import { readOnboardingProgress, ownedOnboardingScan, readOnboardingScan, type OnboardingScan } from '@/lib/onboarding/store'
import { onboardingDomain } from '@/lib/onboarding/domain'
import { claimScanForAccount } from '@/app/api/scans/[id]/claim/route'
import { CLAIM_INTENT_COOKIE, authorizedScanClaimIntent } from '@/lib/security/scan-claim-intent'
import { consumeScanClaimAttempt } from '@/lib/security/scan-claim-attempt'

export const dynamic = 'force-dynamic'

function hasMatchingScanDomain(scan: OnboardingScan, input: ReturnType<typeof parseOnboardingInput>): boolean {
  const scanDomain = onboardingDomain(scan.domain ?? '')
  return Boolean(scanDomain && input.domain === scanDomain)
}

export async function POST(req: NextRequest) {
  let input: ReturnType<typeof parseOnboardingInput>
  let deferQuestions: boolean
  try {
    const raw = await readLimitedJson(req, 64 * 1024)
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Invalid JSON')
    const body = raw as Record<string, unknown>
    if (body.deferQuestions !== undefined && typeof body.deferQuestions !== 'boolean') throw new Error('Invalid onboarding input')
    deferQuestions = body.deferQuestions === true
    input = parseOnboardingInput(body)
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Invalid JSON' }, { status: 400 })
  }
  const profile = await getProfile()
  if (!profile) return NextResponse.json({ error: 'Unauthenticated' }, { status: 401 })
  const accountId = profile.account_id,
    scope = { accountId },
    scanId = input.scanId
  try {
    const saved = await readOnboardingProgress(scope, input.intentKey)
    if (scanId && !(saved?.scanId === scanId && (input.clientId === null || saved.clientId === input.clientId))) {
      const owned = await ownedOnboardingScan(scope, scanId)
      if (!owned) {
        const intent = authorizedScanClaimIntent(req.cookies.get(CLAIM_INTENT_COOKIE)?.value, scanId)
        if (!intent) {
          return NextResponse.json({ error: 'Claim unavailable' }, { status: 403 })
        }
        // The signed intent authorizes reading an unowned scan before claiming it.
        // A mismatched website must fail before the scan is attached or setup writes.
        const scan = await readOnboardingScan(scope, scanId, true)
        if (scan && !hasMatchingScanDomain(scan, input)) {
          return NextResponse.json({ error: 'SCAN_DOMAIN_MISMATCH' }, { status: 409 })
        }
        // Single-use (AC-03), spent before the effect. Both claim paths share one
        // cookie, so consuming in only one of them would leave the other as the
        // replay route. Same denial for a replayed, foreign or malformed intent.
        let attempt: Awaited<ReturnType<typeof consumeScanClaimAttempt>>
        try {
          attempt = await consumeScanClaimAttempt(intent.attemptId, scanId)
        } catch {
          return NextResponse.json({ error: 'Claim unavailable' }, { status: 503 })
        }
        if (attempt !== 'consumed') {
          return NextResponse.json({ error: 'Claim unavailable' }, { status: 403 })
        }
        const claim = await claimScanForAccount(scanId, accountId)
        if (claim.status === 'not-found') return NextResponse.json({ error: 'Scan not found' }, { status: 404 })
        if (claim.status === 'conflict')
          return NextResponse.json({ error: 'Scan belongs to another account' }, { status: 409 })
        if (claim.status === 'error') return NextResponse.json({ error: 'Failed to claim scan' }, { status: 500 })
      } else {
        const scan = await readOnboardingScan(scope, scanId, false)
        if (scan && !hasMatchingScanDomain(scan, input)) {
          return NextResponse.json({ error: 'SCAN_DOMAIN_MISMATCH' }, { status: 409 })
        }
      }
    }

    // The generation choice applies to this request. The saved profile keeps its immutable identity.
    const result = deferQuestions ? await completeOnboarding(scope, input, null) : await completeOnboarding(scope, input)
    if (!result) return NextResponse.json({ error: 'Onboarding target unavailable' }, { status: 404 })
    return NextResponse.json(result, { headers: { 'Cache-Control': 'no-store' } })
  } catch (error) {
    if (error instanceof Error && (error.message === 'ONBOARDING_INTENT_CONFLICT' || error.message === 'ONBOARDING_COMPETITORS_CHANGED' || error.message === 'SCAN_DOMAIN_MISMATCH')) {
      return NextResponse.json({ error: error.message }, { status: 409 })
    }
    if (error instanceof Error && error.message.includes('BRAND_LIMIT_REACHED')) {
      return NextResponse.json({ error: 'BRAND_LIMIT_REACHED' }, { status: 403 })
    }
    if (error instanceof Error && error.message === 'ONBOARDING_SCAN_CONFLICT') {
      return NextResponse.json({ error: 'SCAN_CONFLICT' }, { status: 409 })
    }
    return NextResponse.json({ error: 'ONBOARDING_UNAVAILABLE' }, { status: 503 })
  }
}
