import { getTranslations } from 'next-intl/server'
import { ReportBrandingForm } from '@/components/reports/ReportBrandingForm'
import { listOwnedBrands } from '@/lib/workspace/list-owned-brands'
import { requireAuth } from '@/lib/auth'
import { loadReportBranding } from '@/lib/reports/store'
import Link from 'next/link'
import { SettingsView, normalizeSettingsStatus } from '@/components/dashboard/SettingsView'
import { MembersPanel } from '@/components/dashboard/MembersPanel'
import { StaffAccessPanel } from '@/components/dashboard/StaffAccessPanel'
import { listStaffAudit, listStaffGrants } from '@/lib/staff-grants/store'
import { MAX_ACCOUNT_MEMBERS } from '@/lib/members/schema'
import { loadAccountMembers } from '@/lib/members/store'
import { resolveCommercialEntitlement } from '@/lib/tier'
import { isConversationStudioEnabled, isFeatureEnabled } from '@/lib/flags'
import { listConnections } from '@/lib/integrations/search-console/store'
import { GoogleConnectionsPanel } from '@/components/integrations/GoogleConnectionsPanel'
import { isConsentErrorReason } from '@/lib/integrations/google/consent-reasons'
import { PageHeader } from '@/components/ui/page-header'
import { LifecyclePreferencesPanel } from '@/components/dashboard/LifecyclePreferencesPanel'
import { isLifecycleInAppMasterEnabled } from '@/lib/lifecycle/in-app'
import { loadOwnLifecyclePreferences } from '@/lib/lifecycle/habit-service'
import type { LifecyclePreferencesView } from '@/lib/lifecycle/habit-state'

export default async function SettingsPage({
  params,
  searchParams,
}: {
  params: Promise<{ lang: string }>
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const { lang } = await params
  const search = await searchParams
  const profile = await requireAuth(lang)
  const reportT = await getTranslations('reportBranding')
  const advancedT = await getTranslations('settings')
  const brands = await listOwnedBrands(profile.account_id).catch(() => null)
  // Approved IA: an SME sees plan/members first; staff grants, Search Console and
  // report branding are real but not day-to-day, so they sit behind one disclosure.
  const guidedView = typeof search.view === 'string' && ['overview', 'team', 'integrations'].includes(search.view) ? search.view : null
  const operatingT = await getTranslations('dashboard.operating')
  const billingT = await getTranslations('billing')
  const entitlement = resolveCommercialEntitlement(profile.accounts)
  const plan = entitlement.plan
  const reportBranding = entitlement.features.client_reports_online && (!guidedView || guidedView === 'overview')
    ? await loadReportBranding({ accountId: profile.account_id })
    : null
  const status = normalizeSettingsStatus(profile.accounts?.status)
  const hasStripe = Boolean(profile.accounts?.stripe_customer_id)
  // Not entitlement-gated, unlike report branding: membership is what makes a
  // second party available for approval, and AC-08 asks that of every account
  // rather than of paying ones. The account comes from the session profile —
  // this page never reads an account id from the URL.
  const selectedBrand = typeof search.brand === 'string' ? brands?.find(brand => brand.id === search.brand)?.id : undefined
  const assistantConnections = Boolean(selectedBrand && isConversationStudioEnabled(selectedBrand))
  const lifecycleRemindersOn = isLifecycleInAppMasterEnabled() && (!guidedView || guidedView === 'overview')
  let lifecyclePreferences: LifecyclePreferencesView | null = null
  if (lifecycleRemindersOn) {
    try {
      lifecyclePreferences = await loadOwnLifecyclePreferences(profile)
    } catch (error) {
      console.error('[settings] lifecycle preferences failed', { name: error instanceof Error ? error.name : typeof error })
    }
  }
  const lifecyclePanel = lifecycleRemindersOn
    ? <LifecyclePreferencesPanel lang={lang} initial={lifecyclePreferences} />
    : null
  const mentionT = await getTranslations('mentionReview')
  const membership = !guidedView || guidedView === 'team' ? await loadAccountMembers(profile.account_id) : null
  const searchConsoleOn = isFeatureEnabled('search_console')
  const searchConsoleEntitled = entitlement.features.search_console
  // A failed read must not take down the whole Settings page (a database
  // error, or the flag switched on before migration 054 is applied): the
  // panel says the list could not load, and everything else still renders.
  let connections: Awaited<ReturnType<typeof listConnections>> = []
  let connectionsLoadFailed = false
  if (searchConsoleOn && searchConsoleEntitled && (!guidedView || guidedView === 'integrations')) {
    try {
      connections = await listConnections(profile.account_id)
    } catch (error) {
      // Name only: the Neon driver can echo the connection string in a message.
      console.error('[settings] listConnections failed', { name: error instanceof Error ? error.name : typeof error })
      connectionsLoadFailed = true
    }
  }
  // Studio staff access (R3 A2a). Like connections, a failed read (or 087 not
  // yet applied) shows the panel's unavailable state, never a broken page.
  let staffGrants: Awaited<ReturnType<typeof listStaffGrants>> = []
  let staffAudit: Awaited<ReturnType<typeof listStaffAudit>> = []
  let staffLoadFailed = false
  if (!guidedView || guidedView === 'team') {
    try {
      ;[staffGrants, staffAudit] = await Promise.all([listStaffGrants(profile.account_id), listStaffAudit(profile.account_id)])
    } catch (error) {
      console.error('[settings] staff grants failed', { name: error instanceof Error ? error.name : typeof error })
      staffLoadFailed = true
    }
  }
  // Only a reason the callback itself generates is shown; anything else is ignored.
  const reason = search.google === 'error' ? search.reason : undefined
  const notice = isConsentErrorReason(reason) ? reason : null
  const teamPanel = membership ? <MembersPanel self={profile.id} limit={MAX_ACCOUNT_MEMBERS} members={membership.members} invitations={membership.invitations} /> : null
  const staffPanel = <StaffAccessPanel grants={staffGrants} audit={staffAudit} loadFailed={staffLoadFailed} />
  const connectionPanel = searchConsoleOn ? <GoogleConnectionsPanel
    lang={lang}
    entitled={searchConsoleEntitled}
    connections={connections}
    notice={notice}
    loadFailed={connectionsLoadFailed}
  /> : null

  if (guidedView === 'team') return <main className="mx-auto w-full max-w-5xl space-y-6 px-4 py-8 sm:px-6">
    <PageHeader title={operatingT('team')} />
    {teamPanel}
    {staffPanel}
  </main>

  if (guidedView === 'integrations') return <main className="mx-auto w-full max-w-5xl space-y-6 px-4 py-8 sm:px-6">
    <PageHeader title={operatingT('integrations')} />
    {connectionPanel}
    {assistantConnections && <Link href={`/${lang}/dashboard/${selectedBrand}/assistant/connections`} className="inline-flex min-h-11 items-center underline">{operatingT('assistantConnections')}</Link>}
    {!connectionPanel && !assistantConnections && <p className="text-sm text-muted-foreground">{operatingT('noIntegrations')}</p>}
  </main>

  const reportBrandingPanel =
        <section id="report-branding" className="scroll-mt-6">
          <div className="mb-4">
            <h2 className="text-lg font-bold text-foreground">{reportT('title')}</h2>
            <p className="mt-1 text-sm text-muted-foreground">{reportT('settings_body')}</p>
          </div>
          {entitlement.features.client_reports_online ? (
            <ReportBrandingForm
              initialBranding={reportBranding ?? {
                agencyName: '',
                logoUrl: null,
                primaryColor: '#1D4ED8',
                contactLabel: null,
                contactUrl: null,
              }}
            />
          ) : (
            <div className="rounded-xl border border-border bg-card p-6 shadow-sm">
              <p className="font-semibold text-foreground">{reportT('upgrade_title')}</p>
              <p className="mt-2 text-sm text-muted-foreground">{reportT('upgrade_body')}</p>
              <Link
                href={`/${lang}/pricing`}
                className="mt-4 inline-flex min-h-11 items-center rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {reportT('upgrade_cta')}
              </Link>
            </div>
          )}
        </section>
  const advancedPanels = <>{staffPanel}{connectionPanel}{reportBrandingPanel}</>

  return (
    <SettingsView lang={lang} plan={plan} status={status} hasStripe={hasStripe}
      heading={operatingT('account')}
      billingDetails={{ href: `/${lang}/dashboard/billing${selectedBrand ? `?brand=${encodeURIComponent(selectedBrand)}` : ''}`, label: billingT('settings_link'), body: billingT('settings_body') }}>
        {lifecyclePanel}
        {(!brands || brands.length>0) && <section className="rounded-xl border bg-card p-6"><h2 className="font-semibold">{mentionT('title')}</h2>
          {brands ? <ul>{brands.map(b=><li key={b.id}><Link className="inline-flex min-h-11 items-center underline" href={`/${lang}/dashboard/${b.id}/entities`}>{b.name}</Link></li>)}</ul> : <p>{mentionT('error')}</p>}
        </section>}
        {guidedView !== 'overview' && teamPanel}
        {guidedView === 'overview' ? reportBrandingPanel : <details className="scroll-mt-6 rounded-xl border border-border bg-card p-6">
          <summary className="cursor-pointer text-lg font-bold text-foreground">{advancedT('advancedTitle')}</summary>
          <p className="mt-1 text-sm text-muted-foreground">{advancedT('advancedBody')}</p>
          <div className="mt-6 space-y-8">
            {advancedPanels}
          </div>
        </details>}
    </SettingsView>
  )
}
