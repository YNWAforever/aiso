import Link from 'next/link'
import type { ReactNode } from 'react'
import type { Portfolio } from '@/lib/view-models/portfolio'
import type { ActivationProgress as Progress } from '@/lib/view-models/activation-progress'
import { ActivationProgress } from '@/components/dashboard/ActivationProgress'
import { PortfolioBrandGrid } from '@/components/dashboard/PortfolioBrandGrid'
import { RecentScans } from '@/components/dashboard/RecentScans'
import { UpgradeCard } from '@/components/dashboard/UpgradeCard'
import en from '@/messages/en.json'
import zhHK from '@/messages/zh-HK.json'

/** Pure projection rendering; the server page supplies the existing creation control. */
export function PortfolioView({portfolio,lang,creationControl,activation,firstRunScanId}: {portfolio:Portfolio;lang:string;creationControl:ReactNode;activation:Progress;firstRunScanId:string|null}) {
  const copy = (lang === 'zh-HK' ? zhHK : en).portfolio
  const upgrade = (lang === 'zh-HK' ? zhHK : en).dashboard.upgrade
  const {capacity,history} = portfolio
  const capacityLabel = capacity.limit === null
    ? copy.capacityUnlimited.replace('{count}', String(capacity.count ?? 0))
    : copy.capacityKnown.replace('{count}', String(capacity.count ?? 0)).replace('{limit}', String(capacity.limit))
  return <main className="mx-auto w-full min-w-0 max-w-5xl space-y-8 break-words px-4 py-8 sm:px-6">
    <header><h1 className="text-2xl font-bold text-foreground">{copy.title}</h1><p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted-foreground">{copy.intro}</p><p className="mt-1 text-xs text-muted-foreground">{copy.freshnessNote}</p></header>
    <section aria-labelledby="portfolio-brands">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3"><h2 id="portfolio-brands" className="text-lg font-bold text-foreground">{copy.brands}</h2>{capacity.state === 'known' && capacity.canCreate === true && <div className="[&_button]:min-h-11">{creationControl}</div>}</div>
      {capacity.state === 'unknown' ? <p className="mb-4 rounded-lg border border-border p-4 text-sm text-muted-foreground">{copy.capacityUnknown}</p> : <div className="mb-4 text-sm text-muted-foreground"><p>{capacityLabel}</p>{capacity.canCreate === false && <div className="mt-3"><UpgradeCard title={copy.capacityLimit} body={upgrade.brandLimitBody.replace('{limit}', String(capacity.limit))} cta={upgrade.cta} href={`/${lang}/pricing`} /></div>}</div>}
      {portfolio.clients.length
        ? <PortfolioBrandGrid clients={portfolio.clients} lang={lang} labels={{
            searchLabel: copy.searchLabel,
            searchPlaceholder: copy.searchPlaceholder,
            clearSearch: copy.clearSearch,
            showing: copy.showing,
            noMatches: copy.noMatches,
          }} />
        : <div className="rounded-xl border border-border bg-card p-6"><p className="text-sm text-muted-foreground">{copy.emptyBrands}</p><h3 className="mt-4 text-base font-bold text-foreground">{copy.firstRunTitle}</h3><p className="mt-2 max-w-2xl text-sm text-muted-foreground">{copy.firstRunBody}</p><Link href={firstRunScanId ? `/${lang}/onboarding?scan=${encodeURIComponent(firstRunScanId)}` : `/${lang}/onboarding`} className="mt-3 inline-flex min-h-11 items-center font-semibold text-primary-accessible underline underline-offset-4">{copy.firstRunAction}</Link></div>}
    </section>
    {/* Account-level, so it sits on the portfolio rather than inside one brand,
        and shown from the first visit: for a new owner it names the step the
        first-run link above performs, which is the one moment it is most useful. */}
    <ActivationProgress progress={activation} lang={lang}/>
    <section aria-labelledby="portfolio-history"><h2 id="portfolio-history" className="mb-4 text-lg font-bold text-foreground">{copy.history}</h2>{history.state === 'ready' && history.data ? <RecentScans scans={history.data} lang={lang}/> : <p className="rounded-xl border border-border bg-card p-6 text-sm text-muted-foreground">{history.state === 'error'?copy.historyError:copy.historyEmpty}</p>}</section>
  </main>
}
