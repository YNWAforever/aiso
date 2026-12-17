'use client'
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { DIRECTORY_COLUMNS, directoryViewsFor, type DirectoryQuery, type DirectoryResult, type DirectoryRow } from '@/lib/admin/directory-schema'
import { decodeActivationPage } from '@/lib/admin/activation-health-model'
import { ActivationHealth } from '@/components/admin/ActivationHealth'
import { decodeActivationCohorts, type ActivationCohortsResponse } from '@/lib/admin/activation-cohorts-model'
import { ActivationCohorts, type ActivationCohortsState } from '@/components/admin/ActivationCohorts'

export function AdminDirectory({ lang, query, children, activationEnabled = false, cohortsEnabled = false }: { lang: string; query: DirectoryQuery; children?: React.ReactNode; activationEnabled?: boolean; cohortsEnabled?: boolean }) {
  const t = useTranslations('adminDirectory')
  const [revision, setRevision] = useState(0)
  const { view, q, accountId, page } = query
  const views = directoryViewsFor(accountId, activationEnabled)
  const activationAllowed = view === 'activation' && activationEnabled && !!accountId
  const params = new URLSearchParams({ view, q, page: String(page), ...(accountId ? { accountId } : {}) }).toString()
  const requestKey = [params, lang, activationEnabled ? '1' : '0', String(revision)].join(':')
  const [loadState, setLoadState] = useState<{ key: string; result: DirectoryResult | null; error: string }>({ key: requestKey, result: null, error: '' })
  const [cohortRetry, setCohortRetry] = useState(0)
  const [cohortState, setCohortState] = useState<{ key: string; status: 'loading' | 'ready' | 'unavailable'; result?: ActivationCohortsResponse }>({ key: '', status: 'loading' })
  const { result, error } = loadState.key === requestKey ? loadState : { result: null, error: '' }
  const cohortRequestKey = [requestKey, cohortsEnabled ? '1' : '0', String(cohortRetry)].join(':')
  const showCohorts = Boolean(activationAllowed && cohortsEnabled && page === 1 && q === '' && result && !error && accountId)
  useEffect(() => {
    if (view === 'activation' && !activationAllowed) return
    const controller = new AbortController()
    async function load() {
      try {
        const response = await fetch('/api/admin/directory?' + params, { cache: 'no-store', signal: controller.signal })
        if (controller.signal.aborted) return
        if (!response.ok) {
          const code = response.status === 403 || response.status === 401 ? 'denied'
            : view === 'activation' && response.status === 404 ? 'unknown'
            : 'unavailable'
          throw new Error(code)
        }
        const data = await response.json()
        if (controller.signal.aborted) return
        if (view === 'activation') {
          const decoded = accountId ? decodeActivationPage(data, accountId, page) : null
          if (!decoded) throw new Error('invalid')
          if (!controller.signal.aborted) setLoadState({ key: requestKey, result: decoded, error: '' })
          return
        }
        if (!Array.isArray(data.rows) || data.rows.length > 25 || data.view !== view || data.page !== page || typeof data.hasMore !== 'boolean' || data.rows.some((row: DirectoryRow) => !row || typeof row.id !== 'string')) throw new Error('unavailable')
        if (!controller.signal.aborted) setLoadState({ key: requestKey, result: data as DirectoryResult, error: '' })
      } catch (err) {
        if (!controller.signal.aborted) setLoadState({
          key: requestKey, result: null,
          error: err instanceof Error && ['denied', 'unknown', 'invalid'].includes(err.message) ? err.message : 'unavailable',
        })
      }
    }
    void load()
    return () => controller.abort()
  }, [params, view, page, requestKey, activationAllowed, accountId])
  useEffect(() => {
    if (!showCohorts || !accountId) {
      setCohortState(current => current.key === '' && current.status === 'loading' ? current : { key: '', status: 'loading' })
      return
    }
    const controller = new AbortController()
    const key = cohortRequestKey
    const scopedAccountId = accountId
    setCohortState({ key, status: 'loading' })
    async function load() {
      try {
        const response = await fetch('/api/admin/activation-cohorts?accountId=' + encodeURIComponent(scopedAccountId), { cache: 'no-store', signal: controller.signal })
        if (controller.signal.aborted) return
        if (!response.ok) throw new Error('unavailable')
        const data = await response.json()
        if (controller.signal.aborted) return
        const decoded = decodeActivationCohorts(data)
        if (!decoded) throw new Error('unavailable')
        if (!controller.signal.aborted) setCohortState({ key, status: 'ready', result: decoded })
      } catch {
        if (!controller.signal.aborted) setCohortState({ key, status: 'unavailable' })
      }
    }
    void load()
    return () => controller.abort()
  }, [showCohorts, accountId, cohortRequestKey])
  const href = (changes: Partial<DirectoryQuery> = {}) => {
    const next = { ...query, ...changes }
    return '/admin?' + new URLSearchParams({ lang, view: next.view, page: String(next.page), ...(next.q ? { q: next.q } : {}), ...(next.accountId ? { accountId: next.accountId } : {}) })
  }
  const control = 'inline-flex min-h-11 min-w-11 items-center rounded-lg border px-3 py-2 text-sm font-semibold hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-blue-600'
  const link = `${control} border-slate-300 bg-white text-slate-900`
  const allAccountsHref = view === 'activation' ? '/admin?' + new URLSearchParams({ lang, view: 'accounts', page: '1' }) : href({ accountId: null, page: 1 })
  const runsHref = accountId ? '/admin?' + new URLSearchParams({ lang, view: 'runs', page: '1', accountId }) : href({ view: 'runs', page: 1, q: '' })
  const accountsHome = '/admin?' + new URLSearchParams({ lang, view: 'accounts', page: '1' })
  const languageHref = '/admin?' + new URLSearchParams(view === 'activation' && !activationAllowed
    ? { lang: lang === 'en' ? 'zh-HK' : 'en', view: 'accounts', page: '1', ...(accountId ? { accountId } : {}) }
    : { ...Object.fromEntries(new URLSearchParams(params)), lang: lang === 'en' ? 'zh-HK' : 'en' })
  const blockedActivation = view === 'activation' && !activationAllowed
  const activationPage = view === 'activation' && result && accountId ? decodeActivationPage(result, accountId, result.page) : null
  const showRuns = activationAllowed
  const cohortsView: ActivationCohortsState | null = !showCohorts ? null
    : cohortState.key !== cohortRequestKey ? { status: 'loading' }
    : cohortState.status === 'ready' && cohortState.result ? { status: 'ready', result: cohortState.result }
    : { status: cohortState.status === 'unavailable' ? 'unavailable' : 'loading' }
  function cell(row: DirectoryRow, key: string) {
    const value = row[key]
    if (value === null || value === undefined || value === '') return <span className="text-slate-500">{t('unknown')}</span>
    if (key === 'excerpt') return <details className="min-w-56 max-w-lg"><summary className="cursor-pointer py-3 font-medium">{t('readExcerpt')}</summary><p className="whitespace-pre-wrap break-words">{String(value)}</p><p className="mt-2 text-xs text-slate-500">{t('excerptLimit')}</p></details>
    if (typeof value === 'boolean') return t(value ? 'yes' : 'no')
    if (['status', 'role'].includes(key) && t.has(`states.${value}`)) return t(`states.${value}`)
    return String(value)
  }
  const retry = <button type="button" onClick={() => setRevision(n => n + 1)} className={`${link} mt-3`}>{t('retry')}</button>
  return <div className="min-w-0 space-y-6 text-foreground">
    <header><p className="text-sm font-semibold text-blue-700 dark:text-blue-300">{t('eyebrow')}</p><h1 className="mt-2 text-3xl font-bold">{t('title')}</h1><p className="mt-3 max-w-3xl text-sm leading-relaxed text-muted-foreground">{t('intro')}</p></header>
    {children}
    <nav aria-label={t('controls')} className="flex flex-wrap gap-2">
      <Link href={allAccountsHref} className={link}>{t('allAccounts')}</Link>
      <Link href="/admin/billing" className={link}>{t('billing')}</Link>
      <Link href={languageHref} className={link}>{lang === 'en' ? '繁體中文' : 'English'}</Link>
    </nav>
    <p aria-live="polite" className="break-all text-sm">{t('currentScope')}: {accountId ?? t('allAccounts')}</p>
    {accountId && <div className="rounded-lg border border-blue-200 bg-blue-50 p-3 text-sm text-slate-900"><strong>{t('accountScope')}</strong><p className="break-all font-mono">{accountId}</p><Link href={`/admin/accounts/${encodeURIComponent(accountId)}/approvers?lang=${lang}`} className={`${link} mt-2`}>{t('approvers')}</Link></div>}
    <nav aria-label={t('datasets')} className="flex flex-wrap gap-2">{views.map(v => <Link key={v} href={href({ view: v, page: 1, q: '' })} aria-current={v === view ? 'page' : undefined} className={`${control} ${v === view ? 'border-blue-700 bg-blue-50 text-blue-800' : 'border-slate-300 bg-white text-slate-900'}`}>{t(`views.${v}`)}</Link>)}</nav>
    <form action="/admin" method="get" className="flex flex-wrap items-end gap-3">
      <input type="hidden" name="view" value={blockedActivation ? 'accounts' : view} /><input type="hidden" name="lang" value={lang} />{accountId && <input type="hidden" name="accountId" value={accountId} />}
      <label className="flex-1 text-sm font-medium" htmlFor="admin-search">{view === 'activation' ? t('activation.search') : t('search')}<input key={params} id="admin-search" name="q" defaultValue={q} maxLength={120} className="mt-1 block min-h-11 w-full min-w-44 rounded-lg border border-slate-300 bg-white px-3 text-slate-900" /></label>
      <button type="submit" className={link}>{t('searchButton')}</button>
      {showRuns && <Link href={runsHref} className={link}>{t('activation.accountRuns')}</Link>}
    </form>
    {blockedActivation || error === 'unknown' ? <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-5 text-slate-900"><p>{t('activation.unknownSelection')}</p><Link href={accountsHome} className={`${link} mt-3`}>{t('activation.backToAccounts')}</Link></div>
      : error === 'invalid' ? <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-5 text-slate-900"><p>{t('activation.invalid')}</p>{retry}</div>
      : error ? <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-5 text-slate-900"><p>{t(error)}</p>{retry}</div>
      : !result ? <p role="status">{t('loading')}</p>
      : <section aria-label={t(`views.${view}`)}>
        <p role="status" className="mb-3 text-sm text-muted-foreground">{t('pageSummary', { page: result.page, count: result.rows.length })}</p>
        {cohortsView && <ActivationCohorts state={cohortsView} onRetry={() => setCohortRetry(n => n + 1)} />}
        {result.rows.length === 0 ? <p className="rounded-xl border border-slate-200 bg-white p-6 text-slate-900">{t('empty')}</p>
          : view === 'activation' ? (activationPage ? <ActivationHealth result={activationPage} /> : <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-5 text-slate-900"><p>{t('activation.invalid')}</p>{retry}</div>)
          : <div className="max-w-full overflow-x-auto rounded-xl border border-slate-200 bg-white text-slate-900" tabIndex={0} role="region" aria-label={t('table')}>
          <table className="w-full text-left text-sm"><caption className="sr-only">{t(`views.${view}`)}</caption><thead><tr className="border-b bg-slate-50">{DIRECTORY_COLUMNS[view].map(key => <th scope="col" key={key} className="px-4 py-3 font-semibold">{t(`columns.${key}`)}</th>)}<th scope="col" className="px-4 py-3">{t('account')}</th></tr></thead>
            <tbody>{result.rows.map(row => <tr key={row.id} className="border-b last:border-0">{DIRECTORY_COLUMNS[view].map(key => <td key={key} className="min-w-28 max-w-sm break-words px-4 py-3 align-top">{cell(row, key)}</td>)}<td className="px-4 py-3 align-top">{row.account_id ? <Link href={href({ accountId: row.account_id, page: 1, q: '' })} className={link} aria-label={t('openAccountId', { id: row.account_id })}>{t('openAccount')}</Link> : t('unassigned')}
              {/* R3 A1: a brand row opens that brand's Studio in the read-only staff view. */}
              {view === 'brands' && <Link href={`/${lang}/dashboard/${encodeURIComponent(row.id)}/studio`} className={`${link} mt-2`} aria-label={t('openStudioFor', { name: String(row.name ?? row.id) })}>{t('openStudio')}</Link>}</td></tr>)}</tbody>
          </table>
        </div>}
        <nav aria-label={t('pagination')} className="mt-4 flex flex-wrap gap-3">{page > 1 && <Link href={href({ page: page - 1 })} className={link}>{t('previous')}</Link>}{result.hasMore && <Link href={href({ page: page + 1 })} className={link}>{t('next')}</Link>}</nav>
      </section>}
  </div>
}
