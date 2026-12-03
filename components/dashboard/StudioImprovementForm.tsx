'use client'

import { useActionState, useState, type ReactNode } from 'react'
import { useTranslations } from 'next-intl'
import type { PageFinding } from '@/lib/conversation-studio/page-inspection'

export function StudioImprovementForm({
  children,
  action,
  submit,
}: {
  children: ReactNode
  action: (state: string, data: FormData) => Promise<string>
  submit: string
}) {
  const t = useTranslations('studioImprovements')
  const [error, run, pending] = useActionState(action, '')
  return (
    <form action={run} className="space-y-3">
      {children}
      <button
        type="submit"
        disabled={pending}
        className="as-button min-h-11 px-4 font-semibold"
        aria-busy={pending}
      >
        {pending ? t('working') : submit}
      </button>
      {error && (
        <p role="alert" className="as-note">
          {t(error === 'linkConflict' ? 'linkEdit.reinspect' : `error.${error}`)}
        </p>
      )}
    </form>
  )
}

export function StudioFindingReview({
  findings,
  technicalOnly = false,
  action,
  id,
  revision,
}: {
  findings: PageFinding[]
  technicalOnly?: boolean
  action: (state: string, data: FormData) => Promise<string>
  id: string
  revision: number
}) {
  const t = useTranslations('studioImprovements')
  const [selectedPassage, setSelectedPassage] = useState(0)
  const passages = findings.filter((f) => f.kind === 'content')
  const field = 'mt-1 block w-full rounded-lg border border-border bg-background p-3 text-foreground'
  return findings.map((initial, index) => {
    if (technicalOnly && (initial.kind === 'content' || initial.kind === 'link')) return null
    if (initial.kind === 'content' && initial !== passages[0]) return null
    const finding = initial.kind === 'content' ? passages[selectedPassage] : initial
    return (
      <article className="space-y-4 rounded-xl border border-border p-4 sm:p-6" key={index}>
        <h3 className="font-semibold">{t(`kind.${finding.kind}`)}</h3>
        <p>{t(`why.${finding.kind}`)}</p>
        {finding.label && (
          <p>
            <code>#{finding.elementId}</code> · {finding.label}
          </p>
        )}
        <p className="as-note">
          {t('current')} · {finding.before || t('missingElement')}
        </p>
        {initial.kind === 'content' && passages.length > 1 && (
          <label className="block">
            {t('chooseSource')}
            <select
              className={field}
              value={selectedPassage}
              onChange={(e) => setSelectedPassage(Number(e.target.value))}
            >
              {passages.map((p, i) => (
                <option key={i} value={i}>
                  {p.suggested}
                </option>
              ))}
            </select>
          </label>
        )}
        <StudioImprovementForm key={findings.indexOf(finding)} action={action} submit={t('approve')}>
          <input type="hidden" name="action" value="approve" />
          <input type="hidden" name="id" value={id} />
          <input type="hidden" name="revision" value={revision} />
          <input type="hidden" name="selection" value={findings.indexOf(finding)} />
          <label className="block">
            {t(finding.kind === 'counter' ? 'approvedFigure' : 'edit')}
            <textarea
              className={field}
              rows={3}
              name="value"
              required
              maxLength={finding.kind === 'title' ? 200 : 1200}
              defaultValue={finding.suggested}
            />
          </label>
          <small>{t(`test.${finding.kind}`)}</small>
        </StudioImprovementForm>
      </article>
    )
  })
}

export function StudioHandoff({ value }: { value: string }) {
  const t = useTranslations('studioImprovements'),
    [status, setStatus] = useState('')
  return (
    <div className="space-y-2">
      <pre className="as-note whitespace-pre-wrap break-words" tabIndex={0}>
        {value}
      </pre>
      <button
        type="button"
        className="as-button px-4"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(value)
            setStatus('copied')
          } catch {
            setStatus('copyFailed')
          }
        }}
      >
        {t('copy')}
      </button>{' '}
      <span role="status" className="as-small">
        {status && t(status)}
      </span>
    </div>
  )
}
