import { readFileSync } from 'node:fs'
import { NextIntlClientProvider } from 'next-intl'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { AnswerRecheckPanelView } from '@/components/pulse/AnswerRecheck'
import {
  summarizeRecheckSubjects,
  type AnswerRecheckView,
  type RecheckBlock,
  type RecheckReason,
  type RecheckRunStatus,
  type RecheckState,
  type RecheckSubjectView,
} from '@/lib/pulse/recheck/contract'
import { handoffTimestamp } from '@/lib/site-edit/handoff-read-view'
import en from '@/messages/en.json'
import zh from '@/messages/zh-HK.json'

const VERSION_ID = '123e4567-e89b-42d3-a456-426614174001'
const CONTENT_HASH = 'a'.repeat(64)
const PLAN_FINGERPRINT = 'b'.repeat(64)
const LIVE_CHECK_ID = '123e4567-e89b-42d3-a456-426614174002'
const RECHECK_ID = '123e4567-e89b-42d3-a456-426614174003'
const RUN_ID = '123e4567-e89b-42d3-a456-426614174004'
const BASELINE_RUN_ID = '123e4567-e89b-42d3-a456-426614174006'
const CHECKED_AT = '2026-12-17T03:04:05.000Z'
const BASELINE_AT = '2026-12-15T01:02:03.456Z'
const FOLLOW_UP_AT = '2026-12-17T03:05:06.654321Z'

const spec = readFileSync('docs/superpowers/specs/2026-12-17-answer-evidence-loop-design.md', 'utf8')
const copyStart = spec.indexOf('### Exact bilingual copy')
const copyEnd = spec.indexOf('Add `answerRecheck`', copyStart)
const copyRows = [...spec.slice(copyStart, copyEnd).matchAll(/^\| `([^`]+)` \| `([^`]+)` \| `([^`]+)` \|/gm)]
const collectionContextCopy = {
  en: 'The recheck used a different collection context from the baseline.',
  'zh-HK': '複查使用了與基線不同的收集設定。',
} as const
const blocks = [
  'not_approved',
  'superseded',
  'no_pulse_baseline',
  'scope_too_large',
  'no_comparable_baseline',
  'not_live_confirmed',
  'no_platforms',
  'quota_exceeded',
] as const
const incompleteReasons = [
  'evidence_missing',
  'no_overview',
  'collection_failed',
  'collection_blocked',
  'classification_unknown',
  'mention_needs_review',
] as const
const notComparableReasons = [
  'baseline_not_reproducible',
  'conflicting_baseline',
  'platform_unavailable',
  'baseline_model_unknown',
  'recheck_model_unknown',
  'actual_model_changed',
  'identity_changed',
  'question_scope_changed',
  'collection_context_changed',
] as const
const errorKeys = [
  'errors.unauthenticated',
  'errors.denied',
  'errors.not_found',
  'errors.not_open',
  'errors.conflict',
  'errors.quota_exceeded',
  'errors.invalid',
  'errors.unavailable',
] as const
const statuses: RecheckRunStatus[] = ['queued', 'running', 'partial', 'completed', 'failed', 'blocked']

type PanelProps = Parameters<typeof AnswerRecheckPanelView>[0]

function nestedCopy(entries: Record<string, string>): Record<string, unknown> {
  const output: Record<string, unknown> = {}
  for (const [path, value] of Object.entries(entries)) {
    const parts = path.split('.')
    let cursor = output
    for (const part of parts.slice(0, -1)) {
      cursor[part] = (cursor[part] as Record<string, unknown> | undefined) ?? {}
      cursor = cursor[part] as Record<string, unknown>
    }
    cursor[parts[parts.length - 1]!] = value
  }
  return output
}

function subject(
  ordinal: number,
  state: RecheckState,
  reason: RecheckReason | null = null,
  platform = 'gemini-flash',
): RecheckSubjectView {
  return {
    ordinal,
    question: `Saved question ${ordinal}?`,
    platform,
    state,
    reason,
    baseline: {
      observationId: `123e4567-e89b-42d3-a456-4266141741${String(ordinal).padStart(2, '0')}`,
      runId: BASELINE_RUN_ID,
      week: '2026-12-14',
      recordedAt: BASELINE_AT,
      mentioned: false,
    },
    followUp: state === 'matched'
      ? { mentioned: false, recordedAt: FOLLOW_UP_AT }
      : state === 'changed'
        ? { mentioned: true, recordedAt: FOLLOW_UP_AT }
        : null,
  }
}

function readyView(): AnswerRecheckView {
  const subjects = [subject(1, 'awaiting')]
  return {
    versionId: VERSION_ID,
    contentHash: CONTENT_HASH,
    planFingerprint: PLAN_FINGERPRINT,
    block: null,
    canStart: true,
    status: 'none',
    expectedAnswers: 1,
    platforms: ['gemini-flash'],
    confirmed: { liveCheckId: LIVE_CHECK_ID, checkedAt: CHECKED_AT },
    recheck: null,
    counts: summarizeRecheckSubjects(subjects),
    subjects,
  }
}

function persistedView(
  subjects: RecheckSubjectView[],
  status: RecheckRunStatus = 'queued',
): AnswerRecheckView {
  return {
    ...readyView(),
    planFingerprint: null,
    canStart: false,
    status,
    expectedAnswers: subjects.length,
    recheck: { id: RECHECK_ID, runId: RUN_ID, createdAt: CHECKED_AT, updatedAt: FOLLOW_UP_AT },
    counts: summarizeRecheckSubjects(subjects),
    subjects,
  }
}

function blockedView(block: RecheckBlock): AnswerRecheckView {
  return {
    ...readyView(),
    planFingerprint: null,
    block,
    canStart: false,
    expectedAnswers: 0,
    platforms: [],
    confirmed: null,
    counts: { matched: 0, changed: 0, awaiting: 0, incomplete: 0, notComparable: 0 },
    subjects: [],
  }
}

const noop = () => {}
const panelBase: PanelProps = {
  view: null,
  loading: false,
  busy: false,
  confirmationOpen: false,
  confirmationChanged: false,
  error: null,
  onReview: noop,
  onConfirm: noop,
  onCancel: noop,
  onRefresh: noop,
}
const markup = (text: string) => renderToString(<>{text}</>)
const buttons = (html: string) => html.match(/<button\b[^>]*>[\s\S]*?<\/button>/g) ?? []
const button = (html: string, label: string) => buttons(html).find(item => item.endsWith(`>${markup(label)}</button>`))
const hasState = (html: string, state: string) => html.includes(`<p class="font-medium">${markup(state)}</p>`)
const expectNoRawKeys = (html: string) => {
  expect(html).not.toContain('answerRecheck.')
  expect(html).not.toMatch(/>[^<]*(?:status|state|reason|block|errors)\.[a-z_]+[^<]*</)
}

describe.each([
  { locale: 'en', messages: en, column: 2 },
  { locale: 'zh-HK', messages: zh, column: 3 },
] as const)('answer recheck in $locale', ({ locale, messages, column }) => {
  const copy: Record<string, string> = Object.fromEntries(copyRows.map(row => [row[1], row[column]]))
  copy['reason.collection_context_changed'] = collectionContextCopy[locale]
  const text = (key: string, values: Record<string, string | number> = {}) => {
    let value = copy[key] ?? key
    for (const [name, replacement] of Object.entries(values)) {
      value = value.split(`{${name}}`).join(String(replacement))
    }
    return value
  }
  const render = (props: Partial<PanelProps> = {}) => renderToString(
    <NextIntlClientProvider locale={locale} messages={messages} timeZone="UTC">
      <AnswerRecheckPanelView {...panelBase} {...props} />
    </NextIntlClientProvider>,
  )
  const expectTargets = (html: string) => {
    expect(buttons(html).length).toBeGreaterThan(0)
    expect(buttons(html).every(item =>
      item.includes('min-h-11') && item.includes('min-w-11') && item.includes('focus-visible:'),
    )).toBe(true)
  }

  it('matches every answerRecheck catalogue entry to the design and the added context reason', () => {
    expect(copyRows).toHaveLength(61)
    expect(copy['reason.collection_context_changed']).toBe(collectionContextCopy[locale])
    expect(messages).toHaveProperty('answerRecheck', nestedCopy(copy))
  })

  it('renders the heading, loading status, unavailable error and truthful button states', () => {
    const loading = render({ loading: true })
    expect(loading).toContain(`<h2`)
    expect(loading).toContain(markup(text('title')))
    expect(loading).toContain(markup(text('intro')))
    expect(loading).toContain(`<p role="status">${markup(text('loading'))}</p>`)
    expect(button(loading, text('start'))).toContain('disabled=""')
    expect(button(loading, text('refresh'))).toContain('disabled=""')
    expectTargets(loading)
    expectNoRawKeys(loading)

    const failed = render({ error: 'unavailable' })
    expect(failed).toContain(`<p role="alert">${markup(text('unavailable'))}</p>`)
    expect(button(failed, text('start'))).toContain('disabled=""')
    expect(button(failed, text('refresh'))).not.toContain('disabled=""')
    expectTargets(failed)
    expectNoRawKeys(failed)

    const busy = render({ view: readyView(), busy: true, confirmationOpen: true })
    expect(busy).toContain(markup(text('starting')))
    expect(button(busy, text('starting'))).toContain('disabled=""')
    expect(button(busy, text('cancel'))).toContain('disabled=""')
    expect(button(busy, text('refresh'))).toContain('disabled=""')
    expect(button(busy, text('start'))).toContain('disabled=""')
    expectTargets(busy)
    expectNoRawKeys(busy)
  })

  it.each(errorKeys)('renders %s as a localized alert and keeps an explicit refresh', errorKey => {
    const html = render({ error: errorKey })
    expect(html).toContain(`<p role="alert">${markup(text(errorKey))}</p>`)
    expect(button(html, text('refresh'))).not.toContain('disabled=""')
    expect(button(html, text('start'))).toContain('disabled=""')
    expectNoRawKeys(html)
  })

  it('maps a raw API error code to localized copy', () => {
    expect(render({ error: 'ANSWER_RECHECK_CONFLICT' })).toContain(`role="alert"`)
    expect(render({ error: 'ANSWER_RECHECK_CONFLICT' })).toContain(markup(text('errors.conflict')))
  })

  it.each(blocks)('shows the localized blocker for %s without confirmation or allowance copy', block => {
    const html = render({ view: blockedView(block) })
    expect(html).toContain(`<p role="status">${markup(text(`block.${block}`))}</p>`)
    expect(html).not.toContain(markup(text('confirmTitle')))
    expect(html).not.toContain(markup(text('confirmWorkload', { count: 1 })))
    expect(html).not.toContain(markup(text('confirmNotice')))
    expect(html).not.toContain(markup(text('confirm')))
    expect(html).not.toContain(markup(text('cancel')))
    expect(html).not.toContain('role="alert"')
    expect(button(html, text('start'))).toContain('disabled=""')
    expect(button(html, text('refresh'))).not.toContain('disabled=""')
    expectTargets(html)
    expectNoRawKeys(html)
  })

  it('shows the ready baseline count, confirmed time and platforms before any explicit confirmation', () => {
    const html = render({ view: readyView() })
    expect(html).toContain(markup(text('title')))
    expect(html).toContain(markup(text('intro')))
    expect(html).toContain(markup(text('expected', { count: 1 })))
    expect(html).toContain(markup(text('liveConfirmedAt', { time: handoffTimestamp(CHECKED_AT) })))
    expect(html).toContain('gemini-flash')
    expect(html).toContain(markup(text('limitations')))
    expect(button(html, text('start'))).not.toContain('disabled=""')
    expect(button(html, text('refresh'))).not.toContain('disabled=""')
    expect(html).not.toContain(markup(text('confirmTitle')))
    expect(html).not.toContain(markup(text('confirmWorkload', { count: 1 })))
    expect(html).not.toContain(markup(text('confirmNotice')))
    expect(html).not.toContain('role="alert"')
    expectTargets(html)
    expectNoRawKeys(html)
  })

  it('opens an accessible confirmation with workload, platforms and provider allowance copy', () => {
    const html = render({ view: readyView(), confirmationOpen: true })
    expect(html).toContain(`role="group"`)
    expect(html).toContain('tabindex="-1"')
    expect(html).toContain('aria-labelledby=')
    expect(html).toContain('<h3')
    expect(html).toContain(markup(text('confirmTitle')))
    expect(html).toContain(markup(text('confirmWorkload', { count: 1 })))
    expect(html).toContain(markup(text('confirmNotice')))
    expect(html).toContain('gemini-flash')
    expect(button(html, text('confirm'))).not.toContain('disabled=""')
    expect(button(html, text('cancel'))).not.toContain('disabled=""')
    expect(button(html, text('start'))).toContain('disabled=""')
    expect(button(html, text('refresh'))).not.toContain('disabled=""')
    expectTargets(html)
    expectNoRawKeys(html)
  })

  it('disables confirmation and shows changed copy when the reviewed signature moves', () => {
    const html = render({ view: readyView(), confirmationOpen: true, confirmationChanged: true })
    expect(html).toContain(`role="alert"`)
    expect(html).toContain(markup(text('changed')))
    expect(button(html, text('confirm'))).toContain('disabled=""')
    expect(button(html, text('cancel'))).not.toContain('disabled=""')
    expect(html).not.toContain(markup(text('confirmWorkload', { count: 1 })))
    expect(html).not.toContain(markup(text('confirmNotice')))
    expectTargets(html)
    expectNoRawKeys(html)
  })

  it('keeps the last ready status visible but disables new work and first confirmations when stale', () => {
    const stale = render({ view: readyView(), error: 'unavailable', fresh: false })
    expect(stale).toContain(markup(text('expected', { count: 1 })))
    expect(stale).toContain(markup(text('liveConfirmedAt', { time: handoffTimestamp(CHECKED_AT) })))
    expect(stale).toContain('gemini-flash')
    expect(stale).toContain(`<p role="alert">${markup(text('unavailable'))}</p>`)
    expect(button(stale, text('start'))).toContain('disabled=""')
    expect(button(stale, text('refresh'))).not.toContain('disabled=""')

    const implicitStale = render({ view: readyView(), error: 'unavailable' })
    expect(button(implicitStale, text('start'))).toContain('disabled=""')

    const staleConfirmation = render({
      view: readyView(),
      confirmationOpen: true,
      fresh: false,
      retryPending: false,
    })
    expect(button(staleConfirmation, text('confirm'))).toContain('disabled=""')
    expect(button(staleConfirmation, text('cancel'))).not.toContain('disabled=""')
    expect(staleConfirmation).toContain(markup(text('confirmWorkload', { count: 1 })))

    const retrying = render({
      view: readyView(),
      confirmationOpen: true,
      error: 'errors.unavailable',
      fresh: false,
      retryPending: true,
    })
    expect(button(retrying, text('confirm'))).not.toContain('disabled=""')
    expect(button(retrying, text('start'))).toContain('disabled=""')
  })

  it('shows a queued run with semantic status, summary, ordered subjects and baseline time', () => {
    const html = render({ view: persistedView([subject(1, 'awaiting')], 'queued') })
    expect(html).toContain(`<p role="status">${markup(text('status.queued'))}</p>`)
    expect(html).toContain(markup(text('summary', {
      matched: 0, changed: 0, awaiting: 1, incomplete: 0, notComparable: 0,
    })))
    expect(html).toContain(`<ol aria-label="${markup(text('progressLabel'))}"`)
    expect(html).toContain(markup(text('state.awaiting')))
    expect(html).toContain('Saved question 1?')
    expect(html).toContain('gemini-flash')
    expect(html).toContain(`<time dateTime="${BASELINE_AT}">${handoffTimestamp(BASELINE_AT)}</time>`)
    expect(button(html, text('start'))).toContain('disabled=""')
    expect(button(html, text('refresh'))).not.toContain('disabled=""')
    expect(html).not.toContain(markup(text('confirmTitle')))
    expect(html).not.toContain(markup(text('confirmNotice')))
    expectTargets(html)
    expectNoRawKeys(html)
  })

  it('shows classification pending on an awaiting subject', () => {
    const html = render({ view: persistedView([subject(1, 'awaiting', 'classification_pending')], 'running') })
    expect(html).toContain(markup(text('status.running')))
    expect(html).toContain(markup(text('state.awaiting')))
    expect(html).toContain(markup(text('reason.classification_pending')))
    expectNoRawKeys(html)
  })

  it.each(statuses)('shows the truthful %s run status', status => {
    const next = status === 'completed'
      ? subject(1, 'matched')
      : status === 'failed'
        ? subject(1, 'incomplete', 'collection_failed')
        : status === 'blocked'
          ? subject(1, 'incomplete', 'collection_blocked')
          : status === 'running'
            ? subject(1, 'awaiting', 'classification_pending')
            : subject(1, 'awaiting')
    const html = render({ view: persistedView([next], status) })
    expect(html).toContain(`<p role="status">${markup(text(`status.${status}`))}</p>`)
    expectNoRawKeys(html)
  })

  it('shows matched baseline and follow-up times without a causality claim', () => {
    const html = render({ view: persistedView([subject(1, 'matched')], 'completed') })
    expect(html).toContain(markup(text('status.completed')))
    expect(html).toContain(markup(text('state.matched')))
    expect(html).toContain(markup(text('summary', {
      matched: 1, changed: 0, awaiting: 0, incomplete: 0, notComparable: 0,
    })))
    expect(html).toContain(markup(text('limitations')))
    expect(html.match(/<time\b/g)).toHaveLength(2)
    expect(html).toContain(`<time dateTime="${BASELINE_AT}">${handoffTimestamp(BASELINE_AT)}</time>`)
    expect(html).toContain(`<time dateTime="${FOLLOW_UP_AT}">${handoffTimestamp(FOLLOW_UP_AT)}</time>`)
    expect(html).not.toContain(markup(text('state.changed')))
    expectNoRawKeys(html)
  })

  it('shows changed without claiming the delivery caused it', () => {
    const html = render({ view: persistedView([subject(1, 'changed')], 'completed') })
    expect(html).toContain(markup(text('state.changed')))
    expect(html).toContain(markup(text('summary', {
      matched: 0, changed: 1, awaiting: 0, incomplete: 0, notComparable: 0,
    })))
    expect(html).toContain(markup(text('limitations')))
    expect(hasState(html, text('state.matched'))).toBe(false)
    expect(html).not.toContain(markup(text('confirmNotice')))
    expectNoRawKeys(html)
  })

  it.each(incompleteReasons)('shows incomplete with the %s reason', reason => {
    const html = render({ view: persistedView([subject(1, 'incomplete', reason)], 'partial') })
    expect(html).toContain(markup(text('state.incomplete')))
    expect(html).toContain(markup(text(`reason.${reason}`)))
    expect(html).toContain('Saved question 1?')
    expect(html).toContain('gemini-flash')
    expect(hasState(html, text('state.matched'))).toBe(false)
    expect(hasState(html, text('state.changed'))).toBe(false)
    expectNoRawKeys(html)
  })

  it.each(notComparableReasons)('shows not comparable with the %s reason', reason => {
    const html = render({ view: persistedView([subject(1, 'not_comparable', reason)], 'completed') })
    expect(html).toContain(markup(text('state.not_comparable')))
    expect(html).toContain(markup(text(`reason.${reason}`)))
    expect(html).toContain('Saved question 1?')
    expect(html).toContain('gemini-flash')
    expect(hasState(html, text('state.matched'))).toBe(false)
    expect(hasState(html, text('state.changed'))).toBe(false)
    expectNoRawKeys(html)
  })
})
