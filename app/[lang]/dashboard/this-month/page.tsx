import Link from 'next/link'
import { getTranslations } from 'next-intl/server'
import { redirect } from 'next/navigation'
import { LockKeyhole } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { MonthQueue } from '@/components/brand-month/MonthQueue'
import { requireAuth } from '@/lib/auth'
import { isFeatureEnabled, isGuidedOperatingLoopEnabled, guidedRolloutConfigured } from '@/lib/flags'
import { listOwnedBrands } from '@/lib/workspace/list-owned-brands'
import { logLegacyRedirect } from '@/lib/operating-loop/redirect-telemetry'
import { resolveCommercialEntitlement } from '@/lib/tier'
import { readMonthQueue } from '@/lib/brand-month/queue'
import { SITE_EDIT_MONTHLY_SENDS_PER_BRAND } from '@/lib/site-edit/handoff'
import { guidedMonthlyReportHref, guidedReportsHref } from '@/lib/operating-loop/links'

export const dynamic = 'force-dynamic'

/** Retainer OS Slice B: this Hong Kong month's open items across the account's brands. Reads only. */
export default async function MonthQueuePage({ params, canonical = false }: { params: Promise<{ lang: string }>; canonical?: boolean }) {
  const { lang } = await params
  const locale = lang === 'zh-HK' ? 'zh-HK' : 'en'
  const profile = await requireAuth(locale)
  if (!canonical && isFeatureEnabled('guided_operating_loop')) {
    let guided = true
    if (guidedRolloutConfigured()) {
      const owned = await listOwnedBrands(profile.account_id).catch(() => null)
      guided = isGuidedOperatingLoopEnabled({ accountId: profile.account_id, ownedClientIds: owned?.map(brand => brand.id) })
    }
    if (guided) {
      const target = guidedReportsHref(locale, { view: 'this-month' })
      logLegacyRedirect({ locale, legacySegment: 'this-month', target })
      redirect(target)
    }
  }
  if (!resolveCommercialEntitlement(profile.accounts).features.client_reports_online) {
    const r = await getTranslations('reports')
    return (
      <main className="mx-auto w-full max-w-3xl px-4 py-8 sm:px-6">
        <Card><CardContent className="p-8 text-center">
          <LockKeyhole className="mx-auto size-8 text-muted-foreground" aria-hidden="true" />
          <h1 className="mt-4 text-xl font-semibold">{r('upgrade_title')}</h1>
          <p className="mx-auto mt-2 max-w-lg text-sm leading-6 text-muted-foreground">{r('upgrade_body')}</p>
          <Button asChild className="mt-6 min-h-11"><Link href={`/${locale}/pricing`}>{r('upgrade_cta')}</Link></Button>
        </CardContent></Card>
      </main>
    )
  }
  const t = await getTranslations('monthQueue')
  const rows = await readMonthQueue(profile.account_id)
  return (
    <MonthQueue lang={locale} rows={rows} sendCap={SITE_EDIT_MONTHLY_SENDS_PER_BRAND}
      monthHref={clientId => canonical ? guidedMonthlyReportHref(locale, clientId) : `/${locale}/dashboard/${clientId}/month`}
      copy={{ title: t('title'), brand: t('brand'), approvals: t('approvals'), editsUnverified: t('edits_unverified'), sends: t('sends'),
        pulse: t('pulse'), searchConsole: t('search_console'), monthRecord: t('month_record'), overdue: t('overdue'), notEnabled: t('not_enabled'),
        notConnected: t('not_connected'), stale: t('stale'), recorded: t('recorded'), notRecorded: t('not_recorded'), none: t('none'), allClear: t('all_clear'), empty: t('empty') }} />
  )
}
