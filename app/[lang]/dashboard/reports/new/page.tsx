import Link from 'next/link'
import { getTranslations } from 'next-intl/server'
import { redirect } from 'next/navigation'
import { LockKeyhole } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { EmptyState } from '@/components/ui/empty-state'
import { ReportWizard, type ReportWizardBrand, type ReportWizardScan } from '@/components/reports/ReportWizard'
import NewClientReportPage from '@/app/[lang]/dashboard/[clientId]/reports/new/page'
import { requireAuth } from '@/lib/auth'
import { resolveCommercialEntitlement } from '@/lib/tier'
import { listOwnedBrands } from '@/lib/workspace/list-owned-brands'
import { loadOwnedScanChoices } from '@/lib/workspace/scan-choices'
import { isMonthKey, isOpaqueId } from '@/lib/operating-loop/links'
import { readReportType } from '@/lib/operating-loop/reports'
import { isFeatureEnabled, isGuidedOperatingLoopEnabled, isGuidedRolloutRestricted } from '@/lib/flags'
import type { ReportType } from '@/lib/operating-loop/reports'

export const dynamic = 'force-dynamic'

type Search = {
  brand?: string | string[]
  scanId?: string | string[]
  type?: string | string[]
  period?: string | string[]
}

function single(value: string | string[] | undefined): string | undefined {
  return typeof value === 'string' ? value : undefined
}

export default async function GuidedNewReportPage({
  params, searchParams,
}: {
  params: Promise<{ lang: string }>
  searchParams: Promise<Search>
}) {
  const { lang: requestedLang } = await params
  const lang = requestedLang === 'zh-HK' ? 'zh-HK' : 'en'
  const raw = await searchParams
  const profile = await requireAuth(lang)
  const t = await getTranslations({ locale: lang, namespace: 'operatingLoop' })
  const reportsT = await getTranslations({ locale: lang, namespace: 'reports' })
  const entitlement = resolveCommercialEntitlement(profile.accounts)
  let owned: Awaited<ReturnType<typeof listOwnedBrands>> | null = null
  try {
    owned = await listOwnedBrands(profile.account_id)
  } catch {
    owned = null
  }
  const guided = isGuidedOperatingLoopEnabled({ accountId: profile.account_id, ownedClientIds: owned?.map(item => item.id) })
  if (!guided && isGuidedRolloutRestricted()) {
    const brandParam = single(raw.brand)
    const legacyBrand = owned?.find(item => item.id.toLowerCase() === brandParam?.toLowerCase()) ?? owned?.[0]
    if (legacyBrand) {
      const scan = single(raw.scanId)
      redirect(`/${lang}/dashboard/${encodeURIComponent(legacyBrand.id)}/reports/new${scan && isOpaqueId(scan) ? `?scanId=${encodeURIComponent(scan)}` : ''}`)
    }
    redirect(`/${lang}/dashboard`)
  }
  if (owned !== null && owned.length === 0) {
    return (
      <main className="mx-auto w-full max-w-5xl space-y-6 px-4 py-8 sm:px-6">
        <h1 className="text-2xl font-black tracking-tight text-foreground sm:text-3xl">{t('reports.wizard.title')}</h1>
        <EmptyState
          illustration="tasks"
          title={t('reports.noBrandTitle')}
          description={t('reports.noBrandBody')}
          action={<Link href={`/${lang}/onboarding`} className="inline-flex min-h-11 items-center rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground">{t('reports.noBrandAction')}</Link>}
        />
      </main>
    )
  }
  if (!entitlement.features.client_reports_online) {
    return (
      <main className="mx-auto w-full max-w-3xl px-4 py-8 sm:px-6">
        <Card><CardContent className="p-8 text-center">
          <LockKeyhole className="mx-auto size-8 text-muted-foreground" aria-hidden="true" />
          <h1 className="mt-4 text-xl font-semibold">{reportsT('upgrade_title')}</h1>
          <p className="mx-auto mt-2 max-w-lg text-sm leading-6 text-muted-foreground">{reportsT('upgrade_body')}</p>
          <Button asChild className="mt-6 min-h-11"><Link href={`/${lang}/pricing`}>{reportsT('upgrade_cta')}</Link></Button>
        </CardContent></Card>
      </main>
    )
  }
  const brandParam = single(raw.brand)
  const brand = owned?.find(item => item.id.toLowerCase() === brandParam?.toLowerCase())
    ?? owned?.[0]
    ?? null
  if (!brand) {
    return (
      <main className="mx-auto w-full max-w-5xl space-y-6 px-4 py-8 sm:px-6">
        <h1 className="text-2xl font-black tracking-tight text-foreground sm:text-3xl">{t('reports.wizard.title')}</h1>
        <p role="alert" className="rounded-xl border border-tone-danger/40 bg-tone-danger-soft p-3 text-sm text-tone-danger-fg">{t('reports.unavailable')}</p>
      </main>
    )
  }
  const scanParam = single(raw.scanId)
  if (scanParam && isOpaqueId(scanParam)) {
    const built = await NewClientReportPage({
      params: Promise.resolve({ lang, clientId: brand.id }),
      searchParams: Promise.resolve({ scanId: scanParam }),
      canonical: true,
    })
    return built
  }
  const scansByBrand: Record<string, ReportWizardScan[]> = {}
  await Promise.all((owned ?? []).map(async item => {
    try {
      const scans = await loadOwnedScanChoices({ accountId: profile.account_id, clientId: item.id })
      scansByBrand[item.id] = scans.map(scan => ({ id: scan.id, domain: scan.domain, score: scan.score }))
    } catch {
      scansByBrand[item.id] = []
    }
  }))
  const brands: ReportWizardBrand[] = (owned ?? []).map(item => ({ id: item.id, name: item.name, domain: item.domain }))
  const periodParam = single(raw.period)
  const initialType = readReportType(single(raw.type))
  const availableTypes: ReportType[] = [
    'scan', 'monthly', 'combined',
    ...(isFeatureEnabled('enterprise_os') && entitlement.features.enterprise_workflows ? ['executive' as const] : []),
  ]
  return (
    <main className="mx-auto w-full min-w-0 max-w-5xl space-y-6 break-words px-4 py-8 sm:px-6">
      <header>
        <h1 className="text-2xl font-black tracking-tight text-foreground sm:text-3xl">{t('reports.wizard.title')}</h1>
        <p className="mt-1 max-w-3xl text-sm leading-6 text-muted-foreground">{t('reports.wizard.subtitle')}</p>
      </header>
      <ReportWizard
        locale={lang}
        brands={brands}
        scansByBrand={scansByBrand}
        initialBrandId={brand.id}
        initialScanId={scanParam && isOpaqueId(scanParam) ? scanParam : undefined}
        initialPeriod={periodParam && isMonthKey(periodParam) ? periodParam : undefined}
        initialType={initialType}
        availableTypes={availableTypes}
        telemetry={guided}
      />
    </main>
  )
}
