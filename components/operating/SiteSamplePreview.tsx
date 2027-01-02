import { useLocale, useTranslations } from 'next-intl'
import { MAX_SITE_SAMPLE_INPUTS_PER_SOURCE, planSiteSample } from '@/lib/site-audit-sample'

type Props = {
  origin?: string | null
  sitemapUrls?: unknown
  homepageLinks?: unknown
}

export function SiteSamplePreview({ origin, sitemapUrls, homepageLinks }: Props) {
  const translate = useTranslations('siteSample')
  const locale = useLocale()
  const hasInputs = sitemapUrls !== undefined || homepageLinks !== undefined
  const plan = origin && hasInputs ? planSiteSample({ origin, sitemapUrls, homepageLinks }) : null

  if (!plan || plan.state !== 'planned') {
    return (
      <section aria-labelledby="site-sample-title" data-testid="site-sample-preview" lang={locale} className="mt-5 rounded-xl border border-dash-border bg-dash-surface p-5">
        <h2 id="site-sample-title" className="text-base font-semibold text-dash-text">{translate('title')}</h2>
        <p role="status" className="mt-2 text-sm text-dash-muted">{translate('unavailable')}</p>
      </section>
    )
  }

  const inventory = plan.inventory
  const status = (value: typeof inventory.sitemap) => value.state === 'not_supplied'
    ? translate('inventory.notSupplied')
    : value.state === 'invalid' ? translate('inventory.invalid')
      : value.state === 'truncated' ? translate('inventory.truncated', { count: value.inspected })
        : translate('inventory.examined', { count: value.inspected })

  return (
    <section aria-labelledby="site-sample-title" data-testid="site-sample-preview" lang={locale} className="mt-5 rounded-xl border border-dash-border bg-dash-surface p-5">
      <h2 id="site-sample-title" className="text-base font-semibold text-dash-text">{translate('title')}</h2>
      <p role="status" className="mt-2 text-sm text-dash-text">
        {translate('summary', { selected: plan.pages.length, eligible: inventory.uniqueEligible, omitted: inventory.omitted })}
      </p>
      <p className="mt-1 text-sm text-dash-muted">{translate('notFetched', { pages: plan.maxPages })}</p>
      <ol className="mt-2 space-y-2">
        {plan.pages.map(page => (
          <li key={page.url} className="min-w-0 rounded-lg border border-dash-border p-3">
            <p className="break-all text-sm font-medium text-dash-text">{page.url}</p>
            <p className="mt-1 text-xs text-dash-muted">
              {translate('sourcesLabel')}: {page.sources.map(source => translate(`source.${source}`)).join(' · ')}
            </p>
          </li>
        ))}
      </ol>
      <dl className="mt-4 grid gap-x-4 gap-y-2 text-sm sm:grid-cols-2">
        <div><dt className="text-xs text-dash-muted">{translate('inventory.sitemap')}</dt><dd className="text-dash-text">{status(inventory.sitemap)}</dd></div>
        <div><dt className="text-xs text-dash-muted">{translate('inventory.homepageLinks')}</dt><dd className="text-dash-text">{status(inventory.homepageLinks)}</dd></div>
      </dl>
      <p className="mt-3 text-xs text-dash-muted">{translate('bounds', { inputs: MAX_SITE_SAMPLE_INPUTS_PER_SOURCE, pages: plan.maxPages })}</p>
      <p className="mt-1 text-xs text-dash-muted">{translate('duplicates', { count: inventory.duplicateReferences })}</p>
      <p className="mt-1 text-xs text-dash-muted">{translate('excluded', inventory.rejected)}</p>
    </section>
  )
}
