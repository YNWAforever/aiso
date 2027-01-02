import { computeImpact } from '@/lib/impact'
import type { CheckResult, Scan } from '@/lib/types'
import { hasFailedScanEvidence, projectScanStatus } from '@/lib/view-models/scan-status'
import { readScanEvidence, type ScanEvidence } from '@/lib/scan-evidence'
import { resolveCheckPriorities } from '@/lib/view-models/check-priority'
import { projectFactualDensityChecks } from '@/lib/factual-density-evidence'
import { topicalAuthorityState } from '@/lib/topical-authority-evidence'
import { AI_CRAWLER_ROLES } from '@/lib/robots-policy'

const searchCrawlerTokens = AI_CRAWLER_ROLES.filter(crawler => crawler.role === 'search').map(crawler => crawler.token)
type SearchRobotsPolicy = 'unknown' | 'no_file' | 'not_restricted' | 'restricted'

function projectSearchRobotsPolicy(robots: CheckResult, evidence: ScanEvidence | null): SearchRobotsPolicy {
  const homepageOrigin = evidence?.evaluated.origin
  if (!evidence || !homepageOrigin || evidence.completedPages !== 1 || evidence.final?.origin !== homepageOrigin) return 'unknown'

  const check = evidence.checks.c1_robots
  if (!robots || check.collection !== 'complete' || check.applicability !== 'applicable' ||
    check.assessment !== robots.status || (robots.diagnostic && robots.diagnostic.collection !== 'complete')) return 'unknown'

  const observations = evidence.observations.filter(observation => observation.check === 'c1_robots')
  const observation = observations[0]
  if (observations.length !== 1 || observation.collection !== 'complete' || observation.target.origin !== homepageOrigin) return 'unknown'

  if ((observation.httpStatus === 404 || observation.httpStatus === 410) &&
    robots.status === 'fail' && robots.message === 'robots_not_found') {
    const rows = robots.collectorAccess
    return rows === undefined || (Array.isArray(rows) && rows.length === 0) ? 'no_file' : 'unknown'
  }
  if (observation.httpStatus !== 200 || observation.signals?.mimeType !== 'text/plain' ||
    !Array.isArray(robots.collectorAccess)) return 'unknown'

  const rows = robots.collectorAccess
  let restricted = false
  for (const token of searchCrawlerTokens) {
    const matching = rows.filter(entry => entry?.crawler === token)
    const entry = matching[0]
    if (matching.length !== 1 || entry.role !== 'search' ||
      (entry.policy !== 'allowed' && entry.policy !== 'blocked')) return 'unknown'
    if (entry.policy === 'blocked') restricted = true
  }
  return restricted ? 'restricted' : 'not_restricted'
}

export function canViewFullResult(
  scanAccountId?: string | null,
  viewerAccountId?: string | null,
) {
  return Boolean(scanAccountId && viewerAccountId && scanAccountId === viewerAccountId)
}

/** A recorded collection failure is not a poor website score. Legacy unknown remains unknown. */
export function hasFailedScanPage(results: Record<string, unknown>): boolean {
  const evidence=readScanEvidence(results.evidence)
  return hasFailedScanEvidence(evidence)
}

function confirmedCheckInputs(results: Record<string, unknown>, envelope = readScanEvidence(results.evidence)) {
  const checks = projectFactualDensityChecks(envelope?.checks ?? Object.fromEntries(Object.keys(results).map(key => [key, {}])), results)
  const topical = envelope?.checks.c19_topical_authority
  if (topical?.assessment !== 'pass' || topicalAuthorityState(results.c19_topical_authority) === 'observed') return checks
  return { ...checks, c19_topical_authority: { ...topical, applicability: 'not-verifiable', assessment: 'not-verifiable' } }
}

/** Each check's evidence-backed verdict: what the public heatmap draws, and what a report freezes. */
export function publicCheckAssessments(results: Record<string, unknown>) {
  return resolveCheckPriorities(confirmedCheckInputs(results)).assessments
}

export function buildPublicResultSummary(
  scan: Pick<Scan, 'id' | 'domain' | 'score' | 'grade' | 'industry' | 'region' | 'results'>
    & Partial<Pick<Scan, 'account_id' | 'created_at'>> ,
) {
  const results = scan.results as Record<string, { status?: string } | unknown>
  const display = projectScanStatus({ score: scan.score, grade: scan.grade ?? null, evidence: results.evidence })
  const envelope = readScanEvidence(results.evidence)
  const checks = confirmedCheckInputs(results, envelope)
  // Legacy verdicts are retained in storage/owner details; they cannot establish
  // a confirmed fix or a success count without collection evidence.
  const resolution = resolveCheckPriorities(checks)
  const topIssueKey = resolution.ranked[0]?.checkKey ?? null
  const topIssueStatus = resolution.ranked[0]?.assessment ?? null
  const impact = computeImpact(results, {
    score: display.score,
    industry: scan.industry,
    confirmedChecks: checks,
  })

  return {
    id: scan.id,
    domain: scan.domain,
    collectionFailed: display.state === 'failed',
    score: display.score,
    grade: display.grade,
    industry: scan.industry ?? null,
    region: scan.region ?? null,
    createdAt: scan.created_at ?? null,
    counts: resolution.counts,
    // Verdicts only (pass / warn / fail / unknown / not-applicable): what the
    // heatmap and gauges draw. Messages, details and remediation stay owner-only.
    checks: resolution.assessments,
    priorityState: resolution.state,
    topIssueKey,
    topIssueStatus,
    teaser: {
      headlineStat: impact.headlineStat,
      projectedScore: impact.projectedScore,
      projectedGrade: impact.projectedGrade,
      platformVisibility: impact.platformVisibility,
      collectorAccess: impact.collectorAccess,
      searchRobotsPolicy: projectSearchRobotsPolicy(scan.results.c1_robots, envelope),
      benchmark: impact.benchmark,
    },
  }
}

export type PublicResultSummary = ReturnType<typeof buildPublicResultSummary>
