'use client'

import { useActionState, useState } from 'react'
import { useTranslations } from 'next-intl'
import {
  initialSectionDraft,
  linkLabelExample,
  publishedAnswer,
  sectionHtml,
  sectionLocationKey,
  type SectionDraft,
  type SectionProposal,
} from '@/lib/conversation-studio/buyer-section'
import { StudioHandoff } from './StudioImprovementForm'

const field = 'mt-1 block w-full rounded-lg border border-border bg-background p-3 text-foreground'
const button = 'as-button min-h-11 px-4'
type OwnerAction = (previous: string, form: FormData) => Promise<string>

export function BuyingQuestionField({ questions, initial = '' }: { questions: string[]; initial?: string }) {
  const t = useTranslations('studioImprovements')
  const [question, setQuestion] = useState(initial)
  return (
    <div className="space-y-2">
      <label className="block">
        {t('question')}
        <input
          className={field}
          name="question"
          placeholder={initial || questions[0] || t('example')}
          required
          maxLength={500}
          value={question}
          onChange={(event) => setQuestion(event.target.value)}
        />
      </label>
      {questions.length > 0 && (
        <details>
          <summary className="cursor-pointer">{t('pickQuestion')}</summary>
          <ul className="mt-2 space-y-1">
            {questions.map((q) => (
              <li key={q}>
                <button
                  type="button"
                  aria-pressed={q === question}
                  className={`${button} text-start`}
                  onClick={() => setQuestion(q)}
                >
                  {q}
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  )
}

export type BuyerEditorProps = {
  id: string
  revision: number
  source: string
  proposal: SectionProposal
  saved: SectionDraft | null
  locale: string
  canRewrite: boolean
  requestId: string
  rewriteState: string | null
  replacement?: boolean
}
export function BuyerSectionEditor({
  action,
  id,
  revision,
  source,
  proposal,
  saved,
  locale,
  canRewrite,
  requestId,
  rewriteState,
  replacement = false,
}: BuyerEditorProps & { action: OwnerAction }) {
  const t = useTranslations('studioImprovements')
  const existing = publishedAnswer(proposal)
  const [answer, setAnswer] = useState(
    () => existing ?? saved?.answer ?? initialSectionDraft(proposal, locale === 'en' ? 'en' : 'zh-HK').answer,
  )
  const [linkLabel, setLinkLabel] = useState(saved?.linkLabel ?? proposal.linkLabel)
  const [error, run, pending] = useActionState(action, '')
  const submit = (command: 'saveSection' | 'approveSection' | 'rewriteSection') => (data: FormData) => {
    data.set('action', command)
    run(data)
  }
  const linkOnly = Boolean(existing)
  const unchanged = saved?.answer === answer && saved.linkLabel === linkLabel
  return (
    <article className="space-y-4 rounded-xl border border-border p-4 sm:p-6">
      <h2 className="text-xl font-semibold">
        {t(proposal.linkEdit ? (linkOnly ? 'linkEdit.only' : 'linkEdit.combined') : linkOnly ? 'linkEdit.insertOnly' : 'section.title')}
      </h2>
      <p>
        {t(sectionLocationKey(proposal, replacement), {
          heading: proposal.placement.heading,
        })}{' '}
        {proposal.placement.elementId && <code>#{proposal.placement.elementId}</code>}
      </p>
      <details open>
        <summary className="cursor-pointer font-semibold">{t('section.evidence')}</summary>
        {proposal.passages.map((p, i) => (
          <blockquote key={i} className="mt-2 border-l-2 pl-3">
            {p}
          </blockquote>
        ))}
        <a href={source} target="_blank" rel="noreferrer" className="break-all underline">
          {source}
        </a>
      </details>
      {proposal.warning && <p role="alert">{t('section.uncertain')}</p>}
      <form action={submit('saveSection')} className="space-y-3">
        <input name="id" value={id} type="hidden" />
        <input name="revision" value={revision} type="hidden" />
        <input name="requestId" value={requestId} type="hidden" />
        {linkOnly ? (
          <p className="as-note">{t('linkEdit.keepAnswer')}</p>
        ) : (
          <label className="block">
            {t('section.answer')}
            <textarea
              className={field}
              rows={3}
              name="answer"
              value={answer}
              onChange={(e) => setAnswer(e.target.value)}
              required
              maxLength={1200}
            />
          </label>
        )}
        {proposal.linkEdit && (
          <p className="break-words">
            {t('linkEdit.rename', { oldLabel: proposal.linkEdit.oldLabel, newLabel: linkLabel })}
          </p>
        )}
        {proposal.reuseLink ? (
          <p>{t('section.reuse', { label: proposal.linkLabel })}</p>
        ) : (
          <label className="block">
            {t('section.linkText')}
            <input
              className={field}
              name="linkLabel"
              value={linkLabel}
              onChange={(e) => setLinkLabel(e.target.value)}
              required
              maxLength={160}
            />
          </label>
        )}
        <div className="as-note space-y-1 break-words" aria-label={t('section.preview')}>
          <h3 className="font-semibold">{t('section.preview')}</h3>
          <p>{answer}</p>
          <a href={source} target="_blank" rel="noreferrer" className="underline">
            {linkLabel}
          </a>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="submit" className={button} disabled={pending}>
            {t('section.save')}
          </button>
          <button
            type="submit"
            formAction={submit('approveSection')}
            className={`${button} font-semibold`}
            disabled={pending || Boolean(proposal.warning)}
          >
            {t('section.approve')}
          </button>
        </div>
        {canRewrite && !linkOnly && !proposal.warning && (
          <details>
            <summary className="cursor-pointer">{t('section.rewrite')}</summary>
            <label className="mt-2 block">
              {t('section.language')}
              <select name="language" className={field} defaultValue={locale}>
                <option value="en">English</option>
                <option value="zh-HK">繁體中文（香港）</option>
              </select>
            </label>
            <button
              type="submit"
              formAction={submit('rewriteSection')}
              disabled={pending || rewriteState === 'claimed'}
              className={`${button} mt-2`}
            >
              {t('section.generate')}
            </button>
          </details>
        )}
        {rewriteState && <p role="status">{t(`section.rewrites.${rewriteState}`)}</p>}
        {unchanged && !rewriteState && <p className="as-muted as-small">{t('section.saved')}</p>}
        {pending && <p role="status">{t('working')}</p>}
        {error && <p role="alert">{t(error === 'linkConflict' ? 'linkEdit.reinspect' : `error.${error}`)}</p>}
      </form>
    </article>
  )
}

export function BuyerSectionHandoff({
  proposal,
  draft,
  source,
  target,
  replacement = false,
}: {
  proposal: SectionProposal
  draft: SectionDraft
  source: string
  target: string
  replacement?: boolean
}) {
  const t = useTranslations('studioImprovements')
  const [format, setFormat] = useState<'text' | 'html'>('text')
  const linkOnly = Boolean(publishedAnswer(proposal))
  const renameOnly = linkOnly && Boolean(proposal.linkEdit)
  const location = t(sectionLocationKey(proposal, replacement), { heading: proposal.placement.heading })
  const link = proposal.linkEdit
    ? t('linkEdit.rename', { oldLabel: proposal.linkEdit.oldLabel, newLabel: draft.linkLabel })
    : t(proposal.reuseLink ? 'section.reuse' : 'section.addLink', { label: draft.linkLabel })
  const anchor = proposal.placement.elementId ? ` (#${proposal.placement.elementId})` : ''
  const instructions = `${target}\n${location}${anchor}\n${link} · ${source}`
  const linkText = `${draft.linkLabel}\n${source}`
  const cmsText = linkOnly
    ? renameOnly ? draft.linkLabel : linkText
    : proposal.linkEdit || proposal.reuseLink ? draft.answer : `${draft.answer}\n\n${linkText}`
  return (
    <div className="space-y-3">
      <p>
        {instructions.split('\n').map((line, i) => (
          <span className="block break-words" key={i}>
            {line}
          </span>
        ))}
      </p>
      {proposal.linkEdit && (
        <details className="break-words">
          <summary className="cursor-pointer font-medium">{t('linkEdit.example')}</summary>
          <p className="mt-2">{t('linkEdit.exampleHint')}</p>
          <dl className="mt-2 space-y-2">
            {(
              [
                ['linkEdit.before', proposal.linkEdit.oldLabel],
                ['linkEdit.after', draft.linkLabel],
              ] as const
            ).map(([key, label]) => (
              <div key={key}>
                <dt className="font-medium">{t(key)}</dt>
                <dd>
                  <code className="whitespace-pre-wrap break-all">{linkLabelExample(source, label)}</code>
                </dd>
              </div>
            ))}
          </dl>
          <a
            className="mt-2 block underline"
            href="https://developers.google.com/search/docs/crawling-indexing/links-crawlable#write-good-anchor-text"
            target="_blank"
            rel="noreferrer"
          >
            {t('linkEdit.guidance')}
          </a>
        </details>
      )}
      {linkOnly && <p>{t('linkEdit.keepAnswer')}</p>}
      {linkOnly && replacement && <p>{t('linkEdit.removePrevious')}</p>}
      {renameOnly ? (
        <h3 className="font-semibold">{t('section.linkText')}</h3>
      ) : (
        <div className="flex gap-2">
          {(['text', 'html'] as const).map((f) => (
            <button
              type="button"
              className={button}
              aria-pressed={format === f}
              key={f}
              onClick={() => setFormat(f)}
            >
              {t(`section.${f}`)}
            </button>
          ))}
        </div>
      )}
      <StudioHandoff
        key={format}
        value={format === 'html' ? sectionHtml(proposal, draft, source) : cmsText}
      />
    </div>
  )
}
