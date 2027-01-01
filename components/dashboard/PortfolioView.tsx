import Link from 'next/link'
import { ArrowRight } from 'lucide-react'
import type { ReactNode } from 'react'
import { portfolioSignal, type Portfolio } from '@/lib/view-models/portfolio'
import type { ActivationProgress as Progress } from '@/lib/view-models/activation-progress'
import { ActivationProgress } from '@/components/dashboard/ActivationProgress'
import { BrandCard } from '@/components/dashboard/BrandCard'
import { PortfolioBrandGrid } from '@/components/dashboard/PortfolioBrandGrid'
import { RecentScans } from '@/components/dashboard/RecentScans'
import { UpgradeCard } from '@/components/dashboard/UpgradeCard'
import { WeeklyFocus } from '@/components/dashboard/WeeklyFocus'
import { WeeklyCustomers } from '@/components/enterprise/WeeklyCustomers'
import { operatingBrandHref, type OperatingPickerDestination } from '@/lib/operating-nav'
import en from '@/messages/en.json'
import zhHK from '@/messages/zh-HK.json'

type Props = {
  portfolio: Portfolio
  lang: string
  creationControl: ReactNode
  activation: Progress
  firstRunScanId: string | null
  destination?: OperatingPickerDestination
  weeklyFocusEnabled?: boolean
  weeklyCustomersEnabled?: boolean
}

export function PortfolioView({ portfolio, lang, creationControl, activation, firstRunScanId, destination, weeklyFocusEnabled = false, weeklyCustomersEnabled = false }: Props) {
  const messages = lang === 'zh-HK' ? zhHK : en
  const copy = messages.portfolio
  const upgrade = messages.dashboard.upgrade
  const { capacity, history, clients } = portfolio
  const canCreate = capacity.state === 'known' && capacity.canCreate === true
  const firstRun = canCreate && capacity.count === 0 && clients.length === 0
  const compact = clients.length > 6
  const capacityLabel = capacity.state === 'unknown' || capacity.count === null ? copy.capacityUnknown
    : capacity.limit === null ? copy.capacityUnlimited.replace('{count}', String(capacity.count))
    : copy.capacityKnown.replace('{count}', String(capacity.count)).replace('{limit}', String(capacity.limit))
  const rows = clients.map(client => {
    const signal = portfolioSignal(client.visibility)
    return {
      id: client.id, name: client.brand_name, domain: client.domain, group: signal.group,
      card: <BrandCard client={client} signal={signal} lang={lang} compact={compact} href={destination
        ? operatingBrandHref(lang, client.id, { section: destination, item: null, clientId: null })
        : undefined} />,
    }
  })

  return <main className="mx-auto w-full min-w-0 max-w-6xl space-y-8 break-words px-4 py-8 sm:px-6">
    <header className="flex flex-wrap items-center justify-between gap-4">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-foreground">{copy.title}</h1>
        {!firstRun && <p className="mt-1 text-sm text-muted-foreground">{capacityLabel}</p>}
      </div>
      {canCreate && !firstRun && <div className="[&_a]:min-h-11 [&_button]:min-h-11">{creationControl}</div>}
    </header>
    {weeklyFocusEnabled && clients.length > 0 && <WeeklyFocus key={lang} lang={lang} />}
    {weeklyCustomersEnabled && clients.length > 0 && <WeeklyCustomers />}
    {capacity.state === 'known' && capacity.canCreate === false && capacity.limit !== null && <UpgradeCard
      title={copy.capacityLimit}
      body={upgrade.brandLimitBody.replace('{limit}', String(capacity.limit))}
      cta={upgrade.cta}
      href={`/${lang}/pricing`}
    />}
    <section id="portfolio-brands" aria-labelledby="portfolio-heading" className="scroll-mt-4">
      {firstRun ? <div className="rounded-2xl border border-primary/30 bg-card p-5 shadow-e2 sm:p-6">
        <h2 id="portfolio-heading" className="text-lg font-bold text-foreground">{copy.firstRunTitle}</h2>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">{firstRunScanId ? copy.firstRunScan : copy.firstRunBody}</p>
        <Link
          href={firstRunScanId ? `/${lang}/onboarding?scan=${encodeURIComponent(firstRunScanId)}` : `/${lang}/onboarding`}
          className="mt-4 inline-flex min-h-11 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground hover:bg-primary-accessible focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
        >
          {copy.firstRunAction}<ArrowRight aria-hidden="true" className="size-4" />
        </Link>
      </div> : <>
        <h2 id="portfolio-heading" className="sr-only">{copy.brands}</h2>
        {!rows.length ? <p className="rounded-2xl border border-border bg-card p-6 text-sm text-muted-foreground">{copy.emptyBrands}</p>
          : compact ? <PortfolioBrandGrid rows={rows} labels={{
            searchLabel: copy.searchLabel, searchPlaceholder: copy.searchPlaceholder, clearSearch: copy.clearSearch,
            showing: copy.showing, noMatches: copy.noMatches, filterLabel: copy.filterLabel, filters: copy.filters,
            resetFilters: copy.resetFilters, noResults: copy.noResults,
          }} />
          : <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {rows.map(row => <li key={row.id} className="min-w-0">{row.card}</li>)}
          </ul>}
        {rows.length > 0 && <p className="mt-3 text-xs leading-5 text-muted-foreground">{copy.freshnessNote}</p>}
      </>}
    </section>
    <ActivationProgress progress={activation} lang={lang} />
    <section aria-labelledby="portfolio-history">
      <h2 id="portfolio-history" className="mb-4 text-lg font-bold text-foreground">{copy.history}</h2>
      {history.state === 'ready' && history.data ? <RecentScans scans={history.data} lang={lang} />
        : <p className="rounded-2xl border border-border bg-card p-6 text-sm text-muted-foreground">
          {history.state === 'error' ? copy.historyError : copy.historyEmpty}
        </p>}
    </section>
  </main>
}
