import { getTranslations } from 'next-intl/server'
import { notFound, redirect } from 'next/navigation'
import { requireAuth } from '@/lib/auth'
import { isFeatureEnabled, isGuidedOperatingLoopEnabled, isGuidedRolloutRestricted, isSmeCopilotUiEnabled } from '@/lib/flags'
import { readAuthenticatedDraft, WorkItemServiceError } from '@/lib/work-items/service'
import { listAuthenticatedVersions, readAuthenticatedVersion } from '@/lib/change-sets/service'
import { parseVersionDetail, parseVersionPage } from '@/lib/change-sets/read-view'
import type { VersionDetail } from '@/lib/change-sets/types'
import { VersionWorkspace, type VersionPageDTO } from '@/components/change-sets/VersionWorkspace'
import { readGuidedWorkView } from '@/lib/operating-loop/contracts'
import { brandBase, isUuid } from '@/lib/operating-loop/links'

export default async function ActionWorkPage({
  params, searchParams,
}: {
  params: Promise<{ lang: string; clientId: string; workItemId: string }>
  searchParams: Promise<{ view?: string | string[]; version?: string | string[] }>
}) {
  const { lang: requested, clientId: requestedClientId, workItemId: requestedWorkItemId } = await params
  const lang = requested === 'zh-HK' ? 'zh-HK' : 'en'
  const clientId = requestedClientId.toLowerCase()
  const workItemId = requestedWorkItemId.toLowerCase()
  const profile = await requireAuth(lang)
  const raw = await searchParams
  const t = await getTranslations({ locale: lang, namespace: 'changeSets' })
  const initialView = readGuidedWorkView(typeof raw.view === 'string' ? raw.view : undefined)
  const requestedVersion = typeof raw.version === 'string' && isUuid(raw.version) ? raw.version.toLowerCase() : undefined
  const guided = isGuidedOperatingLoopEnabled({ clientId, accountId: profile.account_id })
  if (!guided && isGuidedRolloutRestricted()) {
    redirect(`${brandBase(lang, clientId)}/work-items/${encodeURIComponent(workItemId)}/versions${requestedVersion ? `?version=${encodeURIComponent(requestedVersion)}` : ''}`)
  }
  const smeCopilot = isSmeCopilotUiEnabled({ clientId, accountId: profile.account_id })

  let draft
  try {
    draft = (await readAuthenticatedDraft(clientId, workItemId)).item
    if (!draft || draft.id !== workItemId || draft.clientId !== clientId) throw Error()
  } catch (error) {
    if (error instanceof WorkItemServiceError) {
      if (error.code === 'UNAUTHENTICATED') redirect(`/${lang}/auth/login`)
      if (['WORK_ITEM_NOT_FOUND', 'CLIENT_NOT_FOUND', 'INVALID_WORK_ITEM_INPUT'].includes(error.code)) notFound()
    }
    return <main className="space-y-4 p-8"><h1>{t('title')}</h1><p role="alert">{t('unavailable')}</p></main>
  }
  let response: Response | null = null
  try {
    response = await listAuthenticatedVersions(clientId, workItemId, new URLSearchParams())
  } catch { /* A failed list read is unavailable, never an empty history. */ }
  if (response?.status === 401) redirect(`/${lang}/auth/login`)
  if (response?.status === 404 || response?.status === 403) notFound()
  let initial: VersionPageDTO | null = null
  let initialVersion: VersionDetail | null = null
  let initialError = 'unavailable'
  if (response?.ok) {
    try {
      const body = await response.json()
      initial = smeCopilot || guided ? parseVersionPage(body, workItemId) : body
      initialError = ''
    } catch { /* Retain the successfully loaded draft for explicit retry. */ }
  }
  const selectedVersionId = requestedVersion && initial?.versions.some(version => version.id === requestedVersion)
    ? requestedVersion
    : initial?.latestVersionId
  if ((smeCopilot || guided) && selectedVersionId) {
    let detail: Response | null = null
    try {
      detail = await readAuthenticatedVersion(clientId, workItemId, selectedVersionId)
    } catch { /* Keep history available when this detail cannot be read. */ }
    if (detail?.status === 401) redirect(`/${lang}/auth/login`)
    if (detail?.status === 404 || detail?.status === 403) notFound()
    try {
      if (!detail?.ok) throw Error()
      const body = await detail.json()
      const summary = initial?.versions.find(version => version.id === selectedVersionId)
      const candidate = parseVersionDetail(body?.version, workItemId, {
        id: selectedVersionId, contentHash: summary?.contentHash, draftRevision: summary?.draftRevision,
      })
      if (summary && (candidate.schemaVersion !== summary.schemaVersion || candidate.versionNumber !== summary.versionNumber)) throw Error()
      initialVersion = candidate
    } catch {
      initialError = 'unavailable'
    }
  }
  return <VersionWorkspace
    key={`${clientId}:${workItemId}`}
    clientId={clientId}
    workItemId={workItemId}
    initialDraft={draft}
    initial={initial}
    initialVersion={initialVersion}
    initialError={initialError}
    smeCopilot={smeCopilot}
    outcomeViewerKey={profile.id}
    deliveryVerificationEnabled={isFeatureEnabled('delivery_verification')}
    answerRecheckEnabled={isFeatureEnabled('pulse_answer_recheck')}
    viewerProfileId={profile.id}
    guided={guided}
    initialView={initialView}
  />
}
