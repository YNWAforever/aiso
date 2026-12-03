import { useTranslations } from 'next-intl'
import type { loadPageResults } from '@/lib/conversation-studio/page-results'

type Results = Awaited<ReturnType<typeof loadPageResults>>
type Metric = 'clicks' | 'impressions' | 'days' | 'query_clicks' | 'query_impressions' | 'query_days'

export function StudioSearchResults({ results }: { results: Results }) {
  const t = useTranslations('studioImprovements')
  const { periods, originalQuery, queryStatus } = results
  const metric = (key: Metric, label: string) => (
    <tr className="border-b border-border">
      <th scope="row" className="py-1.5 pe-2 text-start font-normal">{label}</th>
      {periods.map(({ search, start }) => (
        <td key={start} className="text-end tabular-nums">
          {search?.[key] == null ? t('unknown') : t('queryResults.number', { value: search[key] })}
        </td>
      ))}
    </tr>
  )
  return (
    <section aria-labelledby="studio-search-results" className="space-y-2">
      <h3 id="studio-search-results" className="font-semibold">{t('queryResults.title')}</h3>
      <p className="as-small">{t('queryResults.calendar')}</p>
      {queryStatus === 'differentPage' || queryStatus === 'originalUnavailable' ? (
        <p className="as-small">{t(`queryResults.${queryStatus}`)}</p>
      ) : null}
      <table aria-labelledby="studio-search-results" className="w-full table-fixed text-sm">
        <thead>
          <tr>
            <td className="w-2/5" />
            {periods.map(({ searchWindow }, index) => (
              <th key={searchWindow.start} scope="col" className="align-top text-end">
                {t(index ? 'after' : 'before')}
                <span className="as-muted block font-normal">{searchWindow.start} – {searchWindow.end}</span>
                {!searchWindow.elapsed && <span className="block font-normal">{t('inProgress')}</span>}
              </th>
            ))}
          </tr>
        </thead>
        {originalQuery && (
          <tbody>
            <tr><th scope="rowgroup" colSpan={3} className="break-words pt-3 text-start">{t('queryResults.original', { query: originalQuery })}</th></tr>
            {metric('query_clicks', t('clicks'))}
            {metric('query_impressions', t('impressions'))}
            {metric('query_days', t('queryResults.days'))}
          </tbody>
        )}
        <tbody>
          <tr><th scope="rowgroup" colSpan={3} className="pt-3 text-start">{t('queryResults.page')}</th></tr>
          {metric('clicks', t('clicks'))}
          {metric('impressions', t('impressions'))}
          {metric('days', t('queryResults.days'))}
        </tbody>
      </table>
      {originalQuery && <p className="as-small">{t('queryResults.coverage')}</p>}
    </section>
  )
}
