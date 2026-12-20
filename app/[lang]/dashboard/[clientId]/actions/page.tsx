import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import { getTranslations } from 'next-intl/server'
import { GuidedActions, type GuidedScanRow } from '@/components/operating/GuidedActions'
import { OutcomeWorkspace } from '@/components/integrations/OutcomeWorkspace'
import { VisibilityWorkspace } from '@/components/integrations/VisibilityWorkspace'
import { requireAuth } from '@/lib/auth'
import { isFeatureEnabled, isGuidedOperatingLoopEnabled, isGuidedRolloutRestricted } from '@/lib/flags'
import { loadOwnedDraftClient } from '@/lib/work-items/store'
import { listTasks } from '@/lib/tasks/list'
import { loadAuthenticatedOpportunities, OpportunityServiceError } from '@/lib/opportunities/service'
import { loadOwnedScanChoices } from '@/lib/workspace/scan-choices'
import { loadOwnedWorkspace } from '@/lib/workspace/load-owned-workspace'
import { brandBase, guidedActionsHref, isOpaqueId } from '@/lib/operating-loop/links'
import { readActionStatusFilter } from '@/lib/operating-loop/work'
import { resolveCommercialEntitlement } from '@/lib/tier'
import en from '@/messages/en.json'
import zhHK from '@/messages/zh-HK.json'

export const dynamic = 'force-dynamic'

type Search = {
  view?: string | string[]
  layer?: string | string[]
  status?: string | string[]
  scanId?: string | string[]
}

function single(value: string | string[] | undefined): string | undefined {
  return typeof value === 'string' ? value : undefined
}

export default async function ActionsPage({
  params, searchParams,
}: {
  params: Promise<{ lang: string; clientId: string }>
  searchParams: Promise<Search>
}) {
  const { lang: requestedLang, clientId } = await params
  const lang = requestedLang === 'zh-HK' ? 'zh-HK' : 'en'
  const profile = await requireAuth(lang)
  const raw = await searchParams
  const viewParam = single(raw.view)
  const view = viewParam === 'opportunities' || viewParam === 'results' ? viewParam : 'queue'
  const guided = isGuidedOperatingLoopEnabled({ clientId, accountId: profile.account_id })
  if (!guided && isGuidedRolloutRestricted()) {
    const base = brandBase(lang, clientId)
    if (view === 'opportunities') redirect(`${base}/opportunities`)
    if (view === 'results') {
      const layer = single(raw.layer)
      const visibilityOn = isFeatureEnabled('closed_loop_visibility')
      const outcomesOn = isFeatureEnabled('outcome_integrations')
      if (layer === 'outcomes' && outcomesOn) redirect(`${base}/outcomes`)
      if (layer === 'visibility' && visibilityOn) redirect(`${base}/visibility`)
      if (visibilityOn) redirect(`${base}/visibility`)
      if (outcomesOn) redirect(`${base}/outcomes`)
      redirect(`${base}?step=results`)
    }
    redirect(`${base}/tasks`)
  }
  const t = await getTranslations({ locale: lang, namespace: 'operatingLoop' })
  const copy = lang === 'zh-HK' ? zhHK : en
  const entitlement = resolveCommercialEntitlement(profile.accounts)

  if (view === 'results') {
    const requestedLayer = single(raw.layer)
    if (!await loadOwnedWorkspace({ clientId, profile })) notFound()
    const layers: ('visibility' | 'outcomes')[] = []
    if (isFeatureEnabled('closed_loop_visibility')) layers.push('visibility')
    if (isFeatureEnabled('outcome_integrations')) layers.push('outcomes')
    const layer = requestedLayer === 'outcomes' ? 'outcomes' : requestedLayer === 'visibility' ? 'visibility' : layers[0]
    return (
      <main className="mx-auto w-full min-w-0 max-w-6xl space-y-5 break-words px-4 py-8 sm:px-6">
        <header className="min-w-0">
          <h1 className="text-2xl font-black tracking-tight text-foreground sm:text-3xl">{t('actions.resultsTitle')}</h1>
          <p className="mt-1 max-w-3xl text-sm leading-6 text-muted-foreground">{t('actions.resultsSubtitle')}</p>
        </header>
        {layers.length === 0 || !layer ? (
          <p className="rounded-xl border border-dashed border-border bg-card p-5 text-sm text-muted-foreground">{t('actions.resultsUnavailable')}</p>
        ) : (
          <>
            <nav aria-label={t('actions.resultsLayers')} className="flex flex-wrap gap-2">
              {layers.map(key => (
                <Link
                  key={key}
                  href={guidedActionsHref(lang, clientId, { view: 'results', layer: key })}
                  aria-current={key === layer ? 'page' : undefined}
                  className={key === layer
                    ? 'inline-flex min-h-11 items-center rounded-full bg-primary px-3 text-sm font-semibold text-primary-foreground'
                    : 'inline-flex min-h-11 items-center rounded-full border border-border bg-card px-3 text-sm font-semibold text-foreground hover:bg-secondary'}
                >
                  {t(key === 'visibility' ? 'actions.layerVisibility' : 'actions.layerOutcomes')}
                </Link>
              ))}
            </nav>
            {layer === 'visibility' && (
              isFeatureEnabled('closed_loop_visibility')
                ? entitlement.features.closed_loop_visibility
                  ? <VisibilityWorkspace clientId={clientId} lang={lang} />
                  : <p className="rounded-xl border border-border bg-card p-5 text-sm text-muted-foreground">{copy.closedLoopVisibility.locked}</p>
                : <p className="rounded-xl border border-dashed border-border bg-card p-5 text-sm text-muted-foreground">{t('actions.resultsUnavailable')}</p>
            )}
            {layer === 'outcomes' && (
              isFeatureEnabled('outcome_integrations')
                ? entitlement.features.outcome_integrations
                  ? <OutcomeWorkspace clientId={clientId} lang={lang} />
                  : <p className="rounded-xl border border-border bg-card p-5 text-sm text-muted-foreground">{copy.outcomeIntegrations.locked}</p>
                : <p className="rounded-xl border border-dashed border-border bg-card p-5 text-sm text-muted-foreground">{t('actions.resultsUnavailable')}</p>
            )}
          </>
        )}
      </main>
    )
  }

  let owned: { id: string } | null | undefined
  try {
    owned = await loadOwnedDraftClient(profile.account_id, clientId)
  } catch {
    owned = undefined
  }
  if (owned === null) notFound()

  let tasks = null as Awaited<ReturnType<typeof listTasks>> | null
  let tasksUnavailable = owned === undefined
  if (owned) {
    try {
      tasks = await listTasks(profile.account_id, clientId)
    } catch (error) {
      console.error('[actions] task list failed:', error)
      tasksUnavailable = true
    }
  }

  let suggestions: Awaited<ReturnType<typeof loadAuthenticatedOpportunities>>['suggestions'] = []
  let suggestionsUnavailable = false
  if (owned !== null) {
    try {
      suggestions = (await loadAuthenticatedOpportunities(clientId)).suggestions
    } catch (error) {
      const code = error instanceof OpportunityServiceError ? error.code : null
      if (code === 'UNAUTHENTICATED') {
        redirect(`/${lang}/auth/login?next=${encodeURIComponent(guidedActionsHref(lang, clientId, view === 'opportunities' ? { view } : {}))}`)
      }
      if (code === 'CLIENT_NOT_FOUND' || code === 'INVALID_OPPORTUNITY_QUERY') notFound()
      suggestionsUnavailable = true
    }
  }

  let scans: GuidedScanRow[] = []
  if (owned) {
    try {
      scans = (await loadOwnedScanChoices({ accountId: profile.account_id, clientId }))
        .slice(0, 5)
        .map(row => ({ id: row.id, domain: row.domain, score: row.score, createdAt: row.created_at ?? null }))
    } catch {
      scans = []
    }
  }
  const scanId = single(raw.scanId)
  const status = readActionStatusFilter(raw.status)

  return (
    <main className="mx-auto w-full min-w-0 max-w-5xl space-y-6 break-words px-4 py-8 sm:px-6">
      <header className="min-w-0">
        <h1 className="text-2xl font-black tracking-tight text-foreground sm:text-3xl">{t('actions.title')}</h1>
        <p className="mt-1 max-w-3xl text-sm leading-6 text-muted-foreground">{t(view === 'opportunities' ? 'actions.opportunitiesSubtitle' : 'actions.subtitle')}</p>
        {view === 'opportunities' && isOpaqueId(scanId) && (
          <p className="mt-2 text-xs text-muted-foreground">{t('actions.scanContext', { id: scanId })}</p>
        )}
      </header>
      <GuidedActions
        key={`${view}:${status}`}
        lang={lang}
        clientId={clientId}
        tasks={tasks}
        tasksUnavailable={tasksUnavailable}
        suggestions={suggestions}
        suggestionsUnavailable={suggestionsUnavailable}
        scans={scans}
        view={view}
        initialStatus={status}
        telemetry={guided}
      />
    </main>
  )
}
