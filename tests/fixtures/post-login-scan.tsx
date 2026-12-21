import { NextIntlClientProvider } from 'next-intl'
import { ScanPicker } from '@/components/dashboard/ScanPicker'
import { OperatingSectionTabs } from '@/components/dashboard/shell/OperatingSectionTabs'
import { ResultsStep } from '@/components/dashboard/ResultsStep'
import { ScanStep } from '@/components/dashboard/ScanStep'
import { ReportBuilder } from '@/components/reports/ReportBuilder'
import LogoutPage from '@/app/[lang]/auth/logout/page'
import { safeReturnTo } from '@/lib/auth-return-to'
import { resolveCommercialEntitlement } from '@/lib/tier'
import { sampleReportSnapshot } from '@/lib/reports/sample'
import type { Scan } from '@/lib/types'
import en from '@/messages/en.json'
import zh from '@/messages/zh-HK.json'

export const fixtureBrand = '11111111-1111-4111-8111-111111111111'
export const fixtureScans = [
  { id: 'latest-scan', score: 70, created_at: '2026-10-20T08:00:00.000Z' },
  { id: 'older-scan', score: 52, created_at: '2026-10-01T08:00:00.000Z' },
].map(scan => ({ ...scan, account_id: 'synthetic-account', url: 'https://example.invalid/guide', domain: 'example.invalid', industry: 'technology', region: 'HK', grade: 'C', results: {} } as Scan))

/** Presentation-only fixture: real components, synthetic navigation and API boundaries. */
export function PostLoginScanFixture({ href }: { href: string }) {
  const url = new URL(href)
  const lang = url.pathname.startsWith('/zh-HK/') ? 'zh-HK' : 'en'
  const base = `/${lang}/dashboard/${fixtureBrand}`
  const scanFromPath = /\/actions\/scans\/([^/]+)$/.exec(url.pathname)?.[1]
  const selected = url.searchParams.get('scanId') ?? (scanFromPath ? decodeURIComponent(scanFromPath) : null)
  const scan = fixtureScans.find(item => item.id === selected) ?? fixtureScans[0]!
  const features = resolveCommercialEntitlement({ plan: 'pro', status: 'active', stripe_subscription_id: 'synthetic-subscription' }).features
  const pathStep = url.pathname.endsWith('/actions/scan') ? 'scan'
    : url.pathname.includes('/actions') ? (url.searchParams.get('view') === 'opportunities' ? 'improve' : 'results')
      : null
  const step = url.searchParams.get('step') ?? pathStep ?? 'results'
  const copy = lang === 'en' ? en : zh
  return <NextIntlClientProvider locale={lang} timeZone="UTC" messages={copy}>
    <main className="mx-auto max-w-3xl p-4">
      <h1>Post-login component fixture</h1>
      {url.pathname.endsWith('/auth/logout') ? <LogoutPage /> : url.pathname.endsWith('/auth/login') ?
        <a href={safeReturnTo(url.searchParams.get('next'), lang)}>Synthetic sign-in continuation</a> : <>
          <OperatingSectionTabs lang={lang} brands={[{ id: fixtureBrand }]} features={features} />
          <nav aria-label="Fixture workspace">
            <a href={`/${lang}/auth/logout?next=${encodeURIComponent(url.pathname + url.search)}`}>Fixture sign out</a>
          </nav>
          {url.pathname.includes('/reports') ? <>
            <ScanPicker lang={lang} action={`/${lang}/dashboard/reports/new`} params={{ brand: fixtureBrand }} scans={fixtureScans} selectedScanId={selected} />
            {selected && <ReportBuilder key={selected} lang={lang} clientId={fixtureBrand} scanId={scan.id} initialReport={null}
              initialSnapshot={sampleReportSnapshot(lang, { agency: 'Synthetic agency', brand: 'Synthetic brand', summary: 'Synthetic saved scan summary.', method: 'Synthetic evidence only.' })} />}
          </> : step === 'scan' ? <ScanStep lang={lang} clientId={fixtureBrand} scan={url.searchParams.has('first') ? null : scan} scanHistory={url.searchParams.has('first') ? [] : fixtureScans} client={{ domain: 'example.invalid', industry: 'energy_utilities', region: 'SG' }} /> : <>
              <ScanPicker lang={lang} action={base} step="results" scans={fixtureScans} selectedScanId={scan.id} />
              <ResultsStep scan={scan} lang={lang} clientId={fixtureBrand} />
            </>}
        </>}
    </main>
  </NextIntlClientProvider>
}
