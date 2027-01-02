import { useLocale, useTranslations } from 'next-intl'
import { MAX_SITE_SAMPLE_INPUTS_PER_SOURCE, planSiteSample } from '@/lib/site-audit-sample'

export type ReviewTarget = { url: string; source: string }

type Props = {
  origin?: string | null
  sitemapUrls?: unknown
  homepageLinks?: unknown
  selectedUrl?: string
  onSelect?: (target: ReviewTarget) => void
}

export function SiteSamplePreview({ origin, sitemapUrls, homepageLinks, selectedUrl, onSelect }: Props) {
  const translate = useTranslations('siteSample')
  const locale = useLocale()
  const hasInputs = onSelect || sitemapUrls !== undefined || homepageLinks !== undefined
  const plan = origin && hasInputs ? planSiteSample({ origin, sitemapUrls, homepageLinks }) : null

  if (!plan || plan.state !== 'planned') {
    return (
      <section aria-labelledby="site-sample-title" data-testid="site-sample-preview" lang={locale} className="mt-5 rounded-xl border border-dash-border bg-dash-surface p-5 print:hidden">
        <h2 id="site-sample-title" className="text-base font-semibold text-dash-text">{translate('title')}</h2>
        <p role="status" className="mt-2 text-sm text-dash-muted">{translate('unavailable')}</p>
      </section>
    )
  }

  const inventory = plan.inventory
  const pages = plan.pages.filter(page => page.sources.some(source => source !== 'origin'))
  const seedOnly = plan.pages.length - pages.length
  const eligible = inventory.uniqueEligible - seedOnly
  const duplicates = inventory.duplicateReferences - (seedOnly ? 0 : 1)
  const excluded = Object.values(inventory.rejected).reduce((total, count) => total + count, 0)
  const status = (value: typeof inventory.sitemap) => value.state === 'not_supplied'
    ? translate('inventory.notSupplied')
    : value.state === 'invalid' ? translate('inventory.invalid')
      : value.state === 'truncated' ? translate('inventory.truncated', { count: value.inspected })
        : translate('inventory.examined', { count: value.inspected })

  return (
    <section aria-labelledby="site-sample-title" data-testid="site-sample-preview" lang={locale} className="mt-5 min-w-0 text-sm print:hidden">
      <h3 id="site-sample-title" className="text-base font-semibold">{translate('title')}</h3>
      <div role="status" className="mt-2">
        <p>{translate('summary', { selected: pages.length, eligible, omitted: inventory.omitted })}</p>
        <p className="mt-1 text-muted-foreground">{translate('notFetched')}</p>
        {!pages.length && <p className="mt-2 font-medium">{translate('lists.correct')}</p>}
      </div>
      {pages.length > 0 && (
        <ol className="mt-3 space-y-2">
          {pages.map(page => {
            const source = page.sources.filter(item => item !== 'origin').map(item => translate(`source.${item}`)).join(' · ')
            const description = (
              <span className="min-w-0">
                <bdi dir="ltr" className="block wrap-anywhere font-medium">{page.url}</bdi>
                <span className="mt-1 block text-xs text-muted-foreground">{translate(`type.${page.pageType}`)} · {source}</span>
              </span>
            )
            return (
              <li key={page.url}>
                {onSelect ? (
                  <label className="flex min-h-11 cursor-pointer items-start gap-3 rounded-lg border border-border p-3 has-checked:border-primary has-checked:bg-primary/5 has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-ring">
                    <input className="mt-1 size-4 shrink-0 accent-primary" name="review-page" type="radio"
                      checked={page.url === selectedUrl} onChange={() => onSelect({ url: page.url, source })} />
                    {description}
                  </label>
                ) : description}
              </li>
            )
          })}
        </ol>
      )}
      <dl className="mt-4 grid gap-x-4 gap-y-2 text-sm sm:grid-cols-2">
        <div><dt className="text-xs text-dash-muted">{translate('inventory.sitemap')}</dt><dd className="text-dash-text">{status(inventory.sitemap)}</dd></div>
        <div><dt className="text-xs text-dash-muted">{translate('inventory.homepageLinks')}</dt><dd className="text-dash-text">{status(inventory.homepageLinks)}</dd></div>
      </dl>
      <p className="mt-3 text-xs text-dash-muted">{translate('bounds', { inputs: MAX_SITE_SAMPLE_INPUTS_PER_SOURCE, pages: plan.maxPages })}</p>
      <p className="mt-1 text-xs text-dash-muted">{translate('duplicates', { count: duplicates })}</p>
      <p className="mt-1 text-xs text-dash-muted">{translate('excluded', { ...inventory.rejected, total: excluded })}</p>
    </section>
  )
}
