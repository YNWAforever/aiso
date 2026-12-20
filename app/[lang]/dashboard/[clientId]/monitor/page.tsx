import { notFound, redirect } from 'next/navigation'
import { getTranslations } from 'next-intl/server'
import { LoadError } from '@/components/dashboard/states/LoadError'
import { WhatAiSaysPage } from '@/components/dashboard/sme/WhatAiSaysPage'
import { MonitorStep } from '@/components/dashboard/MonitorStep'
import { requireAuth } from '@/lib/auth'
import { isFeatureEnabled, isGuidedOperatingLoopEnabled, isGuidedRolloutRestricted, isSmeCopilotUiEnabled } from '@/lib/flags'
import { loadOwnedPulse } from '@/lib/workspace/load-owned-pulse'
import { buildPulseView } from '@/lib/view-models/pulse'
import { readAnswerEvidence } from '@/lib/pulse/answer-evidence'
import { currentScanWeek } from '@/lib/pulse/schedule'
import { withVerifiedCurrentRate } from '@/lib/view-models/visibility-summary'
import { brandBase, guidedMonitorHref, isUuid } from '@/lib/operating-loop/links'
import { resolveCommercialEntitlement } from '@/lib/tier'

export default async function MonitorPage({
  params,
  searchParams,
}: {
  params: Promise<{ lang: string; clientId: string }>
  searchParams: Promise<{ run?: string | string[] }>
}) {
  const { lang: requestedLang, clientId } = await params
  const lang = requestedLang === 'zh-HK' ? 'zh-HK' : 'en'
  const profile = await requireAuth(lang)
  const t = await getTranslations('dashboard')
  const features = resolveCommercialEntitlement(profile.accounts).features
  const { run } = await searchParams
  const requestedRun = typeof run === 'string' && isUuid(run) ? run.toLowerCase() : undefined
  const guided = isGuidedOperatingLoopEnabled({ clientId, accountId: profile.account_id })
  if (!guided && isGuidedRolloutRestricted()) redirect(`${brandBase(lang, clientId)}?step=monitor${requestedRun ? `&run=${requestedRun}` : ''}`)
  let owned
  try {
    owned = await loadOwnedPulse({ clientId, profile, withSignals: true })
  } catch {
    return <LoadError title={t('workspace_load_error_title')} body={t('workspace_load_error_body')} retryHref={guidedMonitorHref(lang, clientId, requestedRun ? { run: requestedRun } : {})} backHref={`/${lang}/dashboard`} />
  }
  if (!owned) notFound()
  const now = new Date()
  const week = currentScanWeek(now)
  let view = buildPulseView(owned)
  const smeCopilot = isSmeCopilotUiEnabled({ clientId, accountId: profile.account_id })
  if (smeCopilot && isFeatureEnabled('pulse_first_answer') && view.observations.latestWeek === week && view.observations.latestKpi) {
    const evidence = await readAnswerEvidence({ clientId, accountId: profile.account_id }, week).catch(() => null)
    view = withVerifiedCurrentRate(view, evidence)
  }
  return (
    <WhatAiSaysPage
      title={t(smeCopilot ? 'step_monitor_sme_title' : 'step_monitor_title')}
      description={t(smeCopilot ? 'step_monitor_sme_body' : 'step_monitor_body')}
    >
      <MonitorStep
        features={features}
        lang={lang}
        clientId={clientId}
        view={view}
        now={now}
        requestedRun={requestedRun}
        brandIdentity={owned.brandIdentity ?? { name: owned.client.brand_name, aliases: [] }}
        smeCopilot={smeCopilot}
        guided={guided}
      />
    </WhatAiSaysPage>
  )
}
