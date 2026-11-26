'use client'

import { startTransition, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'

export type ReviewFormCopy = {
  title: string
  intro: string
  approve: string
  requestChanges: string
  nameLabel: string
  namePlaceholder: string
  commentLabel: string
  commentPlaceholder: string
  commentRequired: string
  submit: string
  submitting: string
  recordedApproved: string
  recordedByApproved: string
  recordedChanges: string
  recordedByChanges: string
  failed: string
  linkUnavailable: string
  already: string
}

export type ExistingReview = {
  decision: 'approved' | 'changes_requested'
  reviewerName: string | null
  comment: string | null
  decidedAt: string
}

/**
 * The client-facing decision form on a review link (Phase 3, advisory). The
 * decision is recorded for the version the link was minted for; nothing here
 * publishes or changes the report. A recorded decision replaces the form rather
 * than allowing a second answer.
 */
export function MonthlyReviewForm({ slug, token, locale, existing, copy }: {
  slug: string
  token: string
  locale: 'en' | 'zh-HK'
  existing: ExistingReview | null
  copy: ReviewFormCopy
}) {
  const [decision, setDecision] = useState<'approved' | 'changes_requested' | null>(null)
  const [name, setName] = useState('')
  const [comment, setComment] = useState('')
  const [busy, setBusy] = useState(false)
  const router = useRouter()
  const [receipt, setReceipt] = useState<ExistingReview | null>(null)
  const [alreadyDecided, setAlreadyDecided] = useState(false)
  const [linkUnavailable, setLinkUnavailable] = useState(false)
  const locked = busy || linkUnavailable
  const recorded = existing ?? receipt
  const [error, setError] = useState<string | null>(null)

  const when = (value: string) => new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'Asia/Hong_Kong' }).format(new Date(value))
  const recordedLine = (review: ExistingReview) => {
    const date = when(review.decidedAt)
    const base = review.decision === 'approved'
      ? (review.reviewerName ? copy.recordedByApproved : copy.recordedApproved)
      : (review.reviewerName ? copy.recordedByChanges : copy.recordedChanges)
    return base.replace('{date}', date).replace('{name}', () => review.reviewerName ?? '')
  }

  if (recorded || alreadyDecided) {
    return (
      <section className="rounded-xl border border-border bg-card p-5" aria-live="polite">
        <h2 className="text-lg font-semibold">{copy.title}</h2>
        <p role="status" className="mt-2 text-sm font-medium">{recorded ? recordedLine(recorded) : copy.already}</p>
        {recorded?.comment ? <p className="mt-2 whitespace-pre-line text-sm text-muted-foreground">{recorded.comment}</p> : null}
      </section>
    )
  }

  async function submit() {
    if (locked || !decision || (decision === 'changes_requested' && !comment.trim())) return
    setBusy(true)
    setError(null)
    try {
      const response = await fetch('/api/public/monthly-reports/review', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          slug, review: token, decision,
          ...(name.trim() ? { reviewerName: name.trim() } : {}),
          ...(comment.trim() ? { comment: comment.trim() } : {}),
        }),
      })
      if (response.status === 404) {
        setLinkUnavailable(true)
        setBusy(false)
        return
      }
      if (response.status === 409) {
        refreshDecision(true)
        return
      }
      if (response.status !== 201) throw new Error('Unconfirmed review')
      const body = await response.json()
      if (body?.decision !== decision || typeof body.decidedAt !== 'string' || !Number.isFinite(Date.parse(body.decidedAt))) {
        throw new Error('Invalid review receipt')
      }
      setReceipt({ decision, reviewerName: name.trim() || null, comment: comment.trim() || null, decidedAt: body.decidedAt })
      setBusy(false)
    } catch {
      setError(copy.failed)
      refreshDecision(false)
    }
  }

  function refreshDecision(already: boolean) {
    startTransition(() => {
      router.refresh()
      setAlreadyDecided(already)
      setBusy(false)
    })
  }

  const needsComment = decision === 'changes_requested' && !comment.trim()
  return (
    <form className="space-y-4 rounded-xl border border-border bg-card p-5" onSubmit={event => { event.preventDefault(); void submit() }}>
      <div className="space-y-1">
        <h2 className="text-lg font-semibold">{copy.title}</h2>
        {linkUnavailable ? <p role="alert" className="text-sm text-tone-danger-fg">{copy.linkUnavailable}</p>
          : <p className="text-sm text-muted-foreground">{copy.intro}</p>}
      </div>
      <div className="flex flex-wrap gap-2" role="group" aria-labelledby="review-decision-label">
        <span id="review-decision-label" className="sr-only">{copy.title}</span>
        {(['approved', 'changes_requested'] as const).map(option => (
          <Button key={option} type="button" variant={decision === option ? 'default' : 'outline'} className="min-h-11"
            disabled={locked} aria-pressed={decision === option} onClick={() => setDecision(option)}>
            {option === 'approved' ? copy.approve : copy.requestChanges}
          </Button>
        ))}
      </div>
      <label className="block space-y-1 text-sm">
        <span className="font-medium">{copy.nameLabel}</span>
        <input className="block min-h-11 w-full rounded-md border border-border bg-background px-3" readOnly={locked} maxLength={120}
          value={name} onChange={event => setName(event.target.value)} placeholder={copy.namePlaceholder} />
      </label>
      <label className="block space-y-1 text-sm">
        <span className="font-medium">{copy.commentLabel}{decision === 'changes_requested' ? ' *' : ''}</span>
        <textarea className="block min-h-24 w-full rounded-md border border-border bg-background p-3" readOnly={locked} maxLength={2000}
          value={comment} onChange={event => setComment(event.target.value)} placeholder={copy.commentPlaceholder} />
      </label>
      {decision === 'changes_requested' && !comment.trim() ? <p role="status" className="text-sm text-muted-foreground">{copy.commentRequired}</p> : null}
      {error ? <p role="alert" className="text-sm text-tone-danger-fg">{error}</p> : null}
      {linkUnavailable ? null : (
        <Button type="submit" className="min-h-11" disabled={busy || !decision || needsComment} aria-busy={busy}>
          {busy ? copy.submitting : copy.submit}
        </Button>
      )}
    </form>
  )
}
