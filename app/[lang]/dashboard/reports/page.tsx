import Link from 'next/link'
import { getTranslations } from 'next-intl/server'
import { redirect } from 'next/navigation'
import { CalendarDays, FileDown, LockKeyhole, Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { EmptyState } from '@/components/ui/empty-state'
import { requireAuth } from '@/lib/auth'
import { isFeatureEnabled, isGuidedOperatingLoopEnabled, isGuidedRolloutRestricted } from '@/lib/flags'
import { GuidedReportLibraryViewed } from '@/components/operating/GuidedBeacons'
import { resolveCommercialEntitlement } from '@/lib/tier'
import { listOwnedBrands } from '@/lib/workspace/list-owned-brands'
import { listAuthenticatedClientReports } from '@/lib/reports/service'
import { listMonthlyReports } from '@/lib/monthly-report/store'
import {
  guidedCombinedReportHref, guidedExecutiveReportHref, guidedMonthlyReportHref,
  guidedReportHref, guidedReportNewHref, guidedReportsHref, isMonthKey, isOpaqueId,
} from '@/lib/operating-loop/links'
import { readReportType } from '@/lib/operating-loop/reports'
import MonthQueuePage from '../this-month/page'

export const dynamic = 'force-dynamic'

type Search = {
  brand?: string | string[]
  type?: string | string[]
  period?: string | string[]
  view?: string | string[]
  scanId?: string | string[]
}

function single(value: string | string[] | undefined): string | undefined {
  return typeof value === 'string' ? value : undefined
}

export default async function GuidedReportsPage({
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
  let brands: Awaited<ReturnType<typeof listOwnedBrands>> | null = null
  try {
    brands = await listOwnedBrands(profile.account_id)
  } catch {
    brands = null
  }
  const guided = isGuidedOperatingLoopEnabled({ accountId: profile.account_id, ownedClientIds: brands?.map(brand => brand.id) })
  if (!guided && isGuidedRolloutRestricted()) redirect(`/${lang}/dashboard`)
  if (single(raw.view) === 'this-month') {
    return MonthQueuePage({ params: Promise.resolve({ lang }), canonical: true })
  }
  if (brands !== null && brands.length === 0) {
    return (
      <main className="mx-auto w-full min-w-0 max-w-5xl space-y-6 px-4 py-8 sm:px-6">
        <header>
          <h1 className="text-2xl font-black tracking-tight text-foreground sm:text-3xl">{t('reports.title')}</h1>
          <p className="mt-1 max-w-3xl text-sm leading-6 text-muted-foreground">{t('reports.noBrandBody')}</p>
        </header>
        <EmptyState
          illustration="tasks"
          title={t('reports.noBrandTitle')}
          description={t('reports.noBrandBody')}
          action={<Link href={`/${lang}/onboarding`} className="inline-flex min-h-11 items-center rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground">{t('reports.noBrandAction')}</Link>}
        />
      </main>
    )
  }
  const brandParam = single(raw.brand)
  const selected = brands?.find(brand => brand.id.toLowerCase() === brandParam?.toLowerCase())
    ?? brands?.[0]
    ?? null
  const typeParam = single(raw.type)
  const type = typeParam === 'all' ? 'all' : readReportType(typeParam) ?? 'all'
  const periodParam = single(raw.period)
  const period = periodParam && isMonthKey(periodParam) ? periodParam : undefined
  const scanParam = single(raw.scanId)
  const scanId = scanParam && isOpaqueId(scanParam) ? scanParam : undefined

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

  type Row = {
    id: string
    kind: 'scan' | 'monthly' | 'combined' | 'executive'
    title: string
    period?: string
    state: 'draft' | 'ready' | 'published' | 'shared' | 'approved'
    href: string
  }
  const rows: Row[] = []
  let unavailable = false
  if (selected) {
    if (type === 'all' || type === 'scan') {
      try {
        const result = await listAuthenticatedClientReports(selected.id)
        for (const item of result.reports as unknown as Record<string, unknown>[]) {
          if (typeof item.id !== 'string') continue
          if (item.status !== 'draft' && item.status !== 'published' && item.status !== 'revoked') continue
          const publishedAt = typeof item.publishedAt === 'string' ? item.publishedAt : null
          const periodLabel = publishedAt ? publishedAt.slice(0, 10) : undefined
          if (period && !periodLabel?.startsWith(period)) continue
          rows.push({
            id: item.id, kind: 'scan',
            title: t('reports.rows.scanTitle', { brand: selected.name }),
            ...(periodLabel ? { period: periodLabel } : {}),
            state: item.status === 'published' ? 'published' : 'draft',
            href: guidedReportHref(lang, item.id),
          })
        }
      } catch {
        unavailable = true
      }
    }
    if (type === 'all' || type === 'monthly') {
      try {
        const monthly = await listMonthlyReports(profile.account_id, selected.id)
        for (const item of monthly) {
          if (period && item.month !== period) continue
          const monthLabel = new Intl.DateTimeFormat(lang, { year: 'numeric', month: 'long', timeZone: 'UTC' })
            .format(new Date(`${item.month}-01T00:00:00Z`))
          rows.push({
            id: item.reportId, kind: 'monthly',
            title: t('reports.rows.monthlyTitle', { month: monthLabel, brand: selected.name }),
            period: item.month,
            state: item.status === 'published' ? 'published' : 'draft',
            href: guidedMonthlyReportHref(lang, selected.id, item.month, { view: 'report' }),
          })
        }
      } catch {
        unavailable = true
      }
    }
    if (type === 'all' || type === 'combined') {
      rows.push({
        id: 'combined', kind: 'combined',
        title: t('reports.rows.combinedTitle', { brand: selected.name }),
        state: 'ready',
        href: guidedCombinedReportHref(lang, selected.id),
      })
    }
    if ((type === 'all' || type === 'executive') && isFeatureEnabled('enterprise_os') && entitlement.features.enterprise_workflows) {
      rows.push({
        id: 'executive', kind: 'executive',
        title: t('reports.rows.executiveTitle', { brand: selected.name }),
        state: 'ready',
        href: guidedExecutiveReportHref(lang, selected.id),
      })
    }
  }

  return (
    <main className="mx-auto w-full min-w-0 max-w-5xl space-y-6 break-words px-4 py-8 sm:px-6">
      <GuidedReportLibraryViewed locale={lang} filterType={type} enabled={guided} />
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-2xl font-black tracking-tight text-foreground sm:text-3xl">{t('reports.title')}</h1>
          <p className="mt-1 max-w-3xl text-sm leading-6 text-muted-foreground">{t('reports.subtitle')}</p>
        </div>
        {selected && (
          <Link
            href={guidedReportNewHref(lang, { brand: selected.id, ...(scanId ? { scanId } : {}) })}
            className="inline-flex min-h-11 items-center gap-1.5 rounded-lg bg-primary px-4 text-sm font-bold text-primary-foreground hover:bg-primary-accessible focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          >
            <Plus aria-hidden="true" className="size-4" />
            {t('reports.create')}
          </Link>
        )}
      </header>

      {brands && brands.length > 0 && selected && (
        <form method="get" action={`/${lang}/dashboard/reports`} className="flex flex-wrap items-end gap-3 rounded-2xl border border-border bg-card p-4">
          <label className="min-w-0 flex-1 space-y-1 text-xs font-semibold text-muted-foreground">
            <span>{t('reports.filters.brand')}</span>
            <select name="brand" defaultValue={selected.id}
              className="block min-h-11 w-full rounded-lg border border-border bg-background px-3 text-sm font-normal text-foreground">
              {brands.map(brand => <option key={brand.id} value={brand.id}>{brand.name}</option>)}
            </select>
          </label>
          <label className="min-w-0 flex-1 space-y-1 text-xs font-semibold text-muted-foreground">
            <span>{t('reports.filters.type')}</span>
            <select name="type" defaultValue={type}
              className="block min-h-11 w-full rounded-lg border border-border bg-background px-3 text-sm font-normal text-foreground">
              <option value="all">{t('reports.filters.allTypes')}</option>
              {(['scan', 'monthly', 'combined', 'executive'] as const).map(key => (
                <option key={key} value={key}>{t(`reports.types.${key}`)}</option>
              ))}
            </select>
          </label>
          <label className="min-w-0 flex-1 space-y-1 text-xs font-semibold text-muted-foreground">
            <span>{t('reports.filters.period')}</span>
            <input type="month" name="period" defaultValue={period ?? ''}
              className="block min-h-11 w-full rounded-lg border border-border bg-background px-3 text-sm font-normal text-foreground" />
          </label>
          <button type="submit" className="inline-flex min-h-11 items-center rounded-lg border border-border bg-background px-4 text-sm font-semibold text-foreground hover:bg-secondary">
            {t('reports.filters.apply')}
          </button>
        </form>
      )}

      <nav aria-label={t('reports.shortcutsLabel')} className="flex flex-wrap gap-2">
        <Link href={guidedReportsHref(lang, selected ? { brand: selected.id, view: 'this-month' } : { view: 'this-month' })}
          className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-border bg-card px-3 text-sm font-semibold text-foreground hover:bg-secondary">
          <CalendarDays aria-hidden="true" className="size-4 text-muted-foreground" />
          {t('operating.thisMonth')}
        </Link>
        {selected && (
          <Link href={guidedCombinedReportHref(lang, selected.id)}
            className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-border bg-card px-3 text-sm font-semibold text-foreground hover:bg-secondary">
            <FileDown aria-hidden="true" className="size-4 text-muted-foreground" />
            {t('reports.types.combined')}
          </Link>
        )}
      </nav>

      {unavailable && (
        <p role="alert" className="rounded-xl border border-tone-warning/40 bg-tone-warning-soft p-3 text-sm text-tone-warning-fg">
          {t('reports.unavailable')}{' '}
          <Link href={guidancedReportsRetry(lang, selected, type, period)} className="font-semibold underline">{t('reports.filters.apply')}</Link>
        </p>
      )}

      {rows.length === 0 && !unavailable ? (
        <EmptyState
          illustration="tasks"
          title={t('reports.emptyTitle')}
          description={t('reports.emptyBody')}
          action={selected
            ? <Link href={guidedReportNewHref(lang, { brand: selected.id })} className="inline-flex min-h-11 items-center rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground">{t('reports.create')}</Link>
            : undefined}
        />
      ) : rows.length > 0 ? (
        <section aria-labelledby="reports-library-heading" className="min-w-0 space-y-3">
          <h2 id="reports-library-heading" className="text-sm font-bold uppercase tracking-[0.12em] text-muted-foreground">
            {selected ? t('reports.forBrand', { brand: selected.name }) : t('reports.title')}
          </h2>
          <ul className="divide-y divide-border rounded-2xl border border-border bg-card">
            {rows.map(row => (
              <li key={`${row.kind}:${row.id}`} className="min-w-0">
                <Link
                  href={row.href}
                  className="flex min-h-14 flex-wrap items-center gap-3 px-4 py-3 transition-colors hover:bg-neutral-2 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block break-words text-sm font-semibold text-foreground">{row.title}</span>
                    <span className="mt-0.5 block text-xs text-muted-foreground">
                      {t(`reports.types.${row.kind}`)}
                      {row.period ? ` · ${row.period}` : ''}
                    </span>
                  </span>
                  <span className="inline-flex shrink-0 items-center rounded-full border border-border bg-background px-2.5 py-0.5 text-xs font-semibold text-foreground">
                    {t(`reports.states.${row.state}`)}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </main>
  )
}

function guidancedReportsRetry(lang: string, brand: { id: string } | null, type: string, period: string | undefined): string {
  return guidedReportsHref(lang, {
    ...(brand ? { brand: brand.id } : {}),
    ...(type !== 'all' ? { type: type as 'scan' | 'monthly' | 'combined' | 'executive' } : {}),
    ...(period ? { period } : {}),
  })
}
