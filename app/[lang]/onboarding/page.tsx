import { getProfile } from '@/lib/auth'
import { redirect } from 'next/navigation'
import { authLocale, safeReturnTo } from '@/lib/auth-return-to'
import { redactSecrets } from '@/lib/security/redact-secrets'
import { cookies } from 'next/headers'
import { CLAIM_INTENT_COOKIE, authorizedScanClaimIntent } from '@/lib/security/scan-claim-intent'
import { readOnboardingScan, readVerifiedOnboardingContinuation, type OnboardingScan } from '@/lib/onboarding/store'
import { workspaceAfterSetup } from '@/lib/onboarding/continuation'
import { isFeatureEnabled } from '@/lib/flags'
import { OnboardingWizard } from '@/components/onboarding/OnboardingWizard'
import { UUID } from '@/lib/onboarding/schema'

export default async function OnboardingPage({
  params,
  searchParams,
}: {
  params: Promise<{ lang: string }>
  searchParams: Promise<{ scan?: string | string[] }>
}) {
  const { lang: requestedLang } = await params
  const lang = authLocale(requestedLang)
  const continuity = isFeatureEnabled('activation_continuity')
  const { scan } = await searchParams
  const scanId = typeof scan === 'string' && UUID.test(scan) ? scan : undefined
  const profile = await getProfile()
  if (!profile) {
    const destination = safeReturnTo(`/${lang}/onboarding${scanId ? `?scan=${encodeURIComponent(scanId)}` : ''}`, lang)
    redirect(`/${lang}/auth/login?next=${encodeURIComponent(destination)}`)
  }

  let scanData: OnboardingScan | null = null
  let lookupFailed = false
  let validIntent = false
  if (scanId) {
    try {
      const scope = { accountId: profile.account_id }
      scanData = await readOnboardingScan(scope, scanId, false)
      if (!scanData) {
        const jar = await cookies()
        validIntent = !!authorizedScanClaimIntent(jar.get(CLAIM_INTENT_COOKIE)?.value, scanId)
        if (validIntent) scanData = await readOnboardingScan(scope, scanId, true)
      }
    } catch (err) {
      lookupFailed = true
      // Pre-fill is a convenience, not the page's core function — a failed
      // lookup must not block onboarding. Degrade to blank fields.
      console.error('[onboarding] scan pre-fill lookup failed:', redactSecrets((err as Error)?.message ?? String(err)))
    }
  }

  if (continuity && scanData?.clientId && scanId) {
    redirect(workspaceAfterSetup(lang, scanData.clientId, scanId))
  }

  let verified: Awaited<ReturnType<typeof readVerifiedOnboardingContinuation>> = null
  if (continuity && scanId && !scanData?.clientId) {
    try {
      verified = await readVerifiedOnboardingContinuation({ accountId: profile.account_id }, scanId)
    } catch (err) {
      console.error('[onboarding] verified scan continuation lookup failed:', redactSecrets((err as Error)?.message ?? String(err)))
    }
  }

  const scanState: 'available' | 'missing' | 'unavailable' | undefined = continuity && scanId
    ? lookupFailed ? 'unavailable' : scanData ? 'available' : validIntent ? 'missing' : 'unavailable'
    : undefined

  return (
    <OnboardingWizard
      lang={lang}
      accountId={profile.account_id}
      scanId={scanId}
      scanState={scanState}
      continuity={continuity}
      verifiedClientId={verified?.clientId}
      verifiedScanId={verified?.scanId}
      initialBrand=""
      initialDomain={scanData?.domain ?? ''}
      initialIndustry={scanData?.industry ?? ''}
      initialRegion={scanData?.region ?? ''}
    />
  )
}
