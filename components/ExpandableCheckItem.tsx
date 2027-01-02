'use client'
import { useState } from 'react'
import { useTranslations } from 'next-intl'
import type { CheckResult } from '@/lib/types'
import type { CheckExplanation } from '@/lib/checkExplanations'
import type { FactualDensityState } from '@/lib/factual-density-evidence'
import { topicalAuthorityState } from '@/lib/topical-authority-evidence'
import { formatDensityDetails } from '@/lib/score-display'

const STATUS_ICON  = { pass: '✅', warn: '⚠️', fail: '❌' } as const
const STATUS_COLOR = {
  pass: 'text-green-700',
  warn: 'text-amber-700',
  fail: 'text-red-700',
} as const
const STATUS_DETAIL_BG = {
  pass: 'bg-green-50  border-green-100',
  warn: 'bg-amber-50  border-amber-100',
  fail: 'bg-red-50    border-red-100',
} as const

interface Props {
  checkKey?:   string
  label:       string
  result:      CheckResult
  message:     string
  explanation?: CheckExplanation
  factualState?: FactualDensityState
}

export function ExpandableCheckItem({ checkKey, label, result, message, explanation, factualState }: Props) {
  const t = useTranslations('checkItem')
  const [open, setOpen] = useState(false)
  const isTopical = checkKey ? checkKey === 'c19_topical_authority' : result.message?.startsWith('topical_authority_')
  const topicalState = isTopical ? topicalAuthorityState(result) : null
  const inferred = topicalState === 'inferred'
  const details = topicalState !== null ? undefined : result.details && (result.message.startsWith('factual_density_') || result.message.startsWith('citation_density_'))
    ? formatDensityDetails(result.details) : result.details
  const unavailable = topicalState === 'unavailable' || topicalState === 'legacy' || factualState === 'unavailable' || factualState === 'legacy' || result.message === 'factual_density_unavailable'
  const displayedMessage = topicalState === 'legacy' || factualState === 'legacy' ? t('legacy')
    : topicalState === 'unavailable' ? t('topicalUnavailable') : inferred ? t('topicalInferred', { message })
      : unavailable ? t('unavailable') : message

  if (unavailable) return (
    <div className="border-b border-slate-100 last:border-0 py-2.5">
      <p className="text-sm text-slate-700">{label}</p>
      <p className="text-xs text-slate-500 mt-1" role="status">{displayedMessage}</p>
    </div>
  )

  return (
    <div className="border-b border-slate-100 last:border-0">
      {/* Row */}
      <button
        type="button"
        aria-expanded={explanation ? open : undefined}
        onClick={() => explanation && setOpen(o => !o)}
        className={`w-full flex flex-wrap items-center justify-between gap-2 py-2.5 text-left transition-colors ${explanation ? 'hover:bg-neutral-2 cursor-pointer' : 'cursor-default'}`}
      >
        <div className="flex items-center gap-2 min-w-0">
          {!inferred && <span className="shrink-0">{STATUS_ICON[result.status]}</span>}
          <span className="text-sm text-foreground wrap-anywhere">{label}</span>
        </div>
        <div className="flex min-w-0 items-center gap-2">
          <span className={`wrap-anywhere text-xs ${inferred ? 'text-muted-foreground' : STATUS_COLOR[result.status]}`}>{displayedMessage}</span>
          {explanation && (
            <svg
              className={`w-4 h-4 text-slate-400 transition-transform duration-200 ${open ? 'rotate-180' : ''}`}
              fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}
            >
              <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
            </svg>
          )}
        </div>
      </button>

      {/* Expanded detail */}
      {open && explanation && (
        <div className={`mx-1 mb-3 rounded-lg border p-4 text-sm space-y-3 ${inferred ? 'border-border bg-neutral-2 text-foreground' : `text-slate-700 ${STATUS_DETAIL_BG[result.status]}`}`}>
          {/* What this checks */}
          <div>
            <p className="text-xs font-bold text-slate-500 uppercase tracking-wide mb-1">{t('question')}</p>
            <p className="leading-relaxed">{explanation.question}</p>
          </div>

          {/* Why it matters */}
          <div>
            <p className="text-xs font-bold text-slate-500 uppercase tracking-wide mb-1">{t('whyItMatters')}</p>
            <p className="leading-relaxed">{explanation.why}</p>
          </div>

          {/* What we found */}
          {details && (
            <div>
              <p className="text-xs font-bold text-slate-500 uppercase tracking-wide mb-1">{t('whatWeFound')}</p>
              <p className="text-slate-700 font-mono text-xs bg-white/60 rounded px-2 py-1">{details}</p>
            </div>
          )}

          {/* How to fix */}
          <div>
            <p className="text-xs font-bold text-slate-500 uppercase tracking-wide mb-1">
              {inferred ? t('topicalReview') : result.status === 'pass' ? t('status') : t('howToFix')}
            </p>
            <p className="leading-relaxed">{inferred ? t('topicalReviewBody') : explanation.fix[result.status]}</p>
          </div>
        </div>
      )}
    </div>
  )
}
