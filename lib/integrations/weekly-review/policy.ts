import 'server-only'
import { isFeatureEnabled } from '@/lib/flags'
import { readEnterpriseArtifact } from '@/lib/enterprise/store'
import type { ExecutiveSnapshot } from '@/lib/enterprise/reports'
import { bindingMatchesDomain } from '@/lib/integrations/search-console/binding'
import { loadBinding } from '@/lib/integrations/search-console/store'
import { project, recommend } from './project'
import { connection, readJob, sourceControls, type Actor, type Key } from './store'
import type { Hold, Release, Review } from './types'

export function weeklyEnabled() {
  return isFeatureEnabled('weekly_review') && isFeatureEnabled('enterprise_os')
}

// Match the executive scheduler's last completed Monday–Sunday period, in UTC.
export function weeklyPeriod(generatedAt: Date) {
  const monday = new Date(generatedAt)
  monday.setUTCHours(0, 0, 0, 0)
  monday.setUTCDate(monday.getUTCDate() - (monday.getUTCDay() + 6) % 7)
  const day = (offset: number) => new Date(+monday - offset * 86400000).toISOString().slice(0, 10)
  return { start: day(7), end: day(1) }
}

function hold(reason: Hold) { return { view: { hold: reason }, key: null, job: null } as const }

export async function inspect(scope: Actor, release: Release) {
  if (!weeklyEnabled()) return hold('unavailable')
  const report = await readEnterpriseArtifact(scope, release.artifactId)
  if (report?.kind !== 'executive_report' || report.id !== release.artifactId ||
    report.decision !== 'approved' || report.content_hash !== release.hash) return hold('approval')
  const snapshot = report.payload as ExecutiveSnapshot
  if (snapshot?.version !== 'executive-report.v1' || !scope.domain || snapshot.client?.domain !== scope.domain) return hold('approval')
  const generated = Date.parse(snapshot.generatedAt)
  if (!Number.isFinite(generated) || generated > Date.now() || Date.now() - generated > 72 * 3600000) return hold('stale')
  const { start, end } = weeklyPeriod(new Date(generated))
  if (snapshot.window?.start !== start || snapshot.window?.end !== end) return hold('period')
  const grant = await connection(scope)
  if (!grant.active || !grant.settings) return hold(grant.revision ? 'changed' : 'connect')
  const key: Key = { ...scope, ...release, revision: grant.revision }
  const binding = await loadBinding(scope.accountId, scope.clientId)
  if (!binding || binding.connectionStatus !== 'active' || !bindingMatchesDomain(binding, scope.domain) ||
    Date.parse(binding.boundAt) > generated) return hold('searchGap')
  const controls = await sourceControls(key, start, end, binding.boundAt)
  if (!controls) return hold('approval')
  const facts = project(snapshot, controls, end, grant.settings.currency, grant.settings.pages.length)
  if (typeof facts === 'string') return hold(facts)
  const result = await readJob(key)
  if (!result || !weeklyEnabled()) return hold('changed')
  const { job, approver, editor } = result
  const proposal = job?.state === 'draft' ? recommend(facts.visibility) : null
  if (proposal && proposal.action !== job?.action) return hold('changed')
  const view: Review = {
    hold: null, revision: key.revision, simulate: grant.settings.simulate, canRequest: editor,
    start, end, facts, status: job?.state ?? 'ready', polls: job?.polls ?? 0,
    proposal, version: job?.version ?? 0, history: job?.history ?? [], canDecide: approver,
    updatedAt: job ? new Date(job.updated_at).toISOString() : null,
    recovery: grant.manager && job?.state === 'reconcile' ? job.reference && job.polls < 6 ? 'check' : 'close' : null,
    hasSample: !!proposal && result.sampled && isFeatureEnabled('closed_loop_visibility'),
    workId: job && job.accepted_version === job.version ? job.work_id : null,
    superseded: !!job?.work_id && job.accepted_version !== job.version,
  }
  return { key, view, job }
}
