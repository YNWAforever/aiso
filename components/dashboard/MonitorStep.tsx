import Link from 'next/link'
import { OutcomePreview } from '@/components/integrations/OutcomePreview'
import { isFeatureEnabled } from '@/lib/flags'
import { useTranslations } from 'next-intl'
import { ObservedPulseView } from '@/components/pulse/ObservedPulseView'
import { VisibilityView } from '@/components/pulse/VisibilityView'
import { AlertsTab } from '@/components/pulse/AlertsTab'
import { LockedFeature } from '@/components/dashboard/LockedFeature'
import { CollectionPausedNotice } from '@/components/operating/CollectionPausedNotice'
import { guidedActionsHref } from '@/lib/operating-loop/links'
import { PLAN_CATALOG } from '@/lib/plans/catalog'
import type { PlanFeatures } from '@/lib/types'
import type { PulseView } from '@/lib/view-models/pulse'
import en from '@/messages/en.json'
import zhHK from '@/messages/zh-HK.json'

type Props = {
  features: PlanFeatures
  lang: string
  clientId: string
  view: PulseView
  now: Date
  requestedRun?: string
  brandIdentity: { name: string; aliases: string[] }
  collectionPaused?: boolean
}

export function MonitorStep({ features, lang, clientId, view, now, brandIdentity, requestedRun, collectionPaused = false }: Props) {
  const t = useTranslations('dashboard')
  const tp = useTranslations('pulse')
  const copy = (lang === 'zh-HK' ? zhHK : en).pulseView
  const recognized = [brandIdentity.name, ...brandIdentity.aliases].filter(Boolean).join(lang === 'zh-HK' ? '、' : ', ')
  const identity = <section className="rounded-xl border border-border bg-card p-5" aria-labelledby="brand-mention-names">
    <h2 id="brand-mention-names" className="font-semibold text-foreground">{copy.brandNamesTitle}</h2>
    {recognized && <p className="mt-2 text-sm text-muted-foreground">{copy.brandNamesCurrent.replace('{names}', recognized)}</p>}
    <p className="mt-2 text-sm leading-6 text-muted-foreground">{copy.brandNamesBody}</p>
    <Link href={`/${lang}/dashboard/${clientId}/entities`} className="mt-3 inline-flex min-h-11 items-center font-semibold text-primary-accessible underline underline-offset-4">{copy.brandNamesEdit}</Link>
  </section>
  const links = <>
    <nav className="flex flex-wrap gap-3"><Link href={`/${lang}/dashboard/${clientId}/monitor/questions`} className="inline-flex min-h-11 items-center text-sm font-semibold text-primary-accessible underline">{tp('nav_questions')}</Link></nav>
    {isFeatureEnabled('outcome_integrations') && features.outcome_integrations && <OutcomePreview clientId={clientId} lang={lang} />}
    {isFeatureEnabled('closed_loop_visibility') && <Link className="inline-flex min-h-11 items-center underline" href={`/${lang}/dashboard/${clientId}/actions?view=results&layer=visibility`}>{(lang === 'zh-HK' ? zhHK : en).closedLoopVisibility.nav}</Link>}
    {isFeatureEnabled('enterprise_os') && features.enterprise_workflows && <Link className="inline-flex min-h-11 items-center underline" href={`/${lang}/dashboard/reports/executive/${encodeURIComponent(clientId)}`}>{(lang === 'zh-HK' ? zhHK : en).enterpriseOS.nav}</Link>}
  </>
  const alerts = features.alerts
    ? <section className="rounded-xl border border-border bg-card p-5"><AlertsTab clientId={clientId} /></section>
    : <LockedFeature feature={t('feature_alerts')} requiredPlan="Pro" price={`$${PLAN_CATALOG.pro.monthlyPriceUsd}/month`} />
  return <div className="min-w-0 space-y-6">
    {collectionPaused && <CollectionPausedNotice lang={lang} href={guidedActionsHref(lang, clientId)} />}
    <VisibilityView view={view} lang={lang} now={now} requestedRun={requestedRun} syncRunProgress canEditPrompts={features.edit_prompts} />
    {alerts}
    <details className="rounded-2xl border border-border bg-card p-5 sm:p-6">
      <summary className="min-h-11 cursor-pointer text-sm font-semibold">{(lang === 'zh-HK' ? zhHK : en).operatingLoop.monitor.rawDetail}</summary>
      <div className="space-y-5 pt-3">{identity}{links}<ObservedPulseView view={view} lang={lang} requestedRun={requestedRun} /></div>
    </details>
  </div>
}
