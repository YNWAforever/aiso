'use client'

import { CircleCheck, RotateCcw } from 'lucide-react'
import { useFormatter, useTranslations } from 'next-intl'
import { DecisionForm } from '@/components/change-sets/DecisionForm'
import { EvidenceBadge } from '@/components/ui/evidence-badge'
import { WorkStatusPill } from '@/components/operating/WorkStatusPill'
import type { VersionDetail } from '@/lib/change-sets/types'
import { evidenceForVersion } from '@/lib/operating-loop/work'

export function ReviewDecisionPanel({
  endpoint, version, latest, canDecide, dirty = false, busy = false, onCompleted, onDirty, onReviewStarted, viewerProfileId,
}: {
  endpoint: string
  version: VersionDetail
  latest: boolean
  canDecide: boolean
  dirty?: boolean
  busy?: boolean
  onCompleted: (value: VersionDetail) => void
  onDirty: (dirty: boolean) => void
  onReviewStarted?: () => void
  viewerProfileId?: string
}) {
  const t = useTranslations('operatingLoop')
  const cs = useTranslations('changeSets')
  const format = useFormatter()
  const evidence = evidenceForVersion(version)
  const when = (value: string) => {
    const parsed = new Date(value)
    return Number.isFinite(parsed.getTime()) ? format.dateTime(parsed, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' }) : value
  }
  const state = version.decision?.decision === 'approved' ? 'approved'
    : version.decision?.decision === 'changes_requested' ? 'changes_requested'
      : 'awaiting_review'
  const submitterName = version.submittedBy.displayName ?? t('review.unknownActor')
  const reason = version.decision ? null
    : !latest ? 'not_latest'
      : viewerProfileId && viewerProfileId === version.submittedBy.profileId ? 'submitter'
        : !canDecide ? 'no_grant' : null
  return (
    <section data-testid="review-decision-panel" aria-label={t('review.label')} className="min-w-0 space-y-4 rounded-2xl border border-border bg-card p-4 shadow-e1 sm:p-6">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-lg font-bold text-foreground">{cs('versionNumber', { number: version.versionNumber })}</h2>
        <WorkStatusPill state={state} />
        <EvidenceBadge evidence={evidence} />
      </div>
      <p className="text-sm text-muted-foreground">
        {t('review.submittedBy', { name: submitterName, date: when(version.submittedAt) })}
      </p>
      {version.decision ? (
        <div className="space-y-1.5 rounded-xl border border-border bg-background p-3">
          <p className="flex items-center gap-2 text-sm font-semibold text-foreground">
            {version.decision.decision === 'approved'
              ? <CircleCheck aria-hidden="true" className="size-4 text-tone-success-fg" />
              : <RotateCcw aria-hidden="true" className="size-4 text-tone-warning-fg" />}
            {t(version.decision.decision === 'approved' ? 'review.decisionApproved' : 'review.decisionChanges')}
          </p>
          <p className="text-xs text-muted-foreground">
            {t('review.decidedBy', { name: version.decision.decidedBy.displayName ?? t('review.unknownActor'), date: when(version.decision.decidedAt) })}
          </p>
          <p className="whitespace-pre-wrap break-words text-sm text-foreground">{version.decision.reason}</p>
        </div>
      ) : reason ? (
        <p role="note" className="rounded-xl border border-border bg-background p-3 text-sm text-muted-foreground">
          {t(`review.reason.${reason}`)}
        </p>
      ) : null}
      {!version.decision && latest && (canDecide || dirty) && (
        <DecisionForm
          key={`${endpoint}:${version.id}:${version.contentHash}`}
          endpoint={endpoint + '/' + encodeURIComponent(version.id) + '/decision'}
          version={version}
          emphasize
          onCompleted={onCompleted}
          onDirty={onDirty}
          onInteract={onReviewStarted}
        />
      )}
      {busy && <p role="status" className="text-sm text-muted-foreground">{cs('loading')}</p>}
    </section>
  )
}
