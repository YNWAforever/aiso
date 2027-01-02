'use client'

import { useEffect, useRef, useState } from 'react'
import { useTranslations } from 'next-intl'
import { Button } from '@/components/ui/button'
import { SiteSamplePreview, type ReviewTarget } from '@/components/operating/SiteSamplePreview'
import { readReviewQuestions, type ReviewQuestion, type ReviewQuestions } from '@/lib/prompts/review-questions'
import { normalizeSuggestedPage } from '@/lib/site-audit-sample'
import { boundList, MAX_LIST_CHARS, splitList, updateBoundList } from '@/lib/page-review-lists'

type Props = { clientId: string; origin: string }

const field = 'mt-1.5 block min-h-11 w-full min-w-0 rounded-lg border border-neutral-7 bg-background px-3 py-2 text-base font-normal text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:text-sm'
const privateInput = { autoComplete: 'off', spellCheck: false, autoCorrect: 'off', autoCapitalize: 'none' } as const
const listKeys = ['sitemap', 'links'] as const
type ListKey = typeof listKeys[number]

export function PageReviewPlanner({ clientId, origin }: Props) {
  const translate = useTranslations('siteSample.review')
  const [load, setLoad] = useState({ attempt: 0, resumeFocus: false })
  useEffect(() => {
    function restore(event: PageTransitionEvent) {
      if (event.persisted) setLoad(previous => ({ attempt: previous.attempt + 1, resumeFocus: false }))
    }
    window.addEventListener('pageshow', restore)
    return () => window.removeEventListener('pageshow', restore)
  }, [])

  return (
    <section aria-labelledby="page-review-title" data-testid="page-review" className="mt-6 min-w-0 space-y-4 rounded-xl border border-border bg-card p-4 text-sm text-foreground print:hidden sm:p-6">
      <h2 className="text-lg font-semibold tracking-tight" id="page-review-title">{translate('title')}</h2>
      <QuestionBank key={`${clientId}:${origin}:${load.attempt}`} clientId={clientId} origin={origin}
        retry={() => setLoad(previous => ({ attempt: previous.attempt + 1, resumeFocus: true }))} resumeFocus={load.resumeFocus} />
    </section>
  )
}

function QuestionBank({ clientId, origin, retry, resumeFocus }: Props & { retry: () => void; resumeFocus: boolean }) {
  const translate = useTranslations('siteSample.review')
  const [bank, setBank] = useState<ReviewQuestions | null>(null)
  const [revision, setRevision] = useState(0)
  const loadingRef = useRef<HTMLParagraphElement>(null)
  const alertRef = useRef<HTMLParagraphElement>(null)
  const retryRef = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    const controller = new AbortController()
    void readReviewQuestions(clientId, controller.signal).then(result => {
      if (!controller.signal.aborted) setBank(result)
    })
    return () => controller.abort()
  }, [clientId])

  useEffect(() => {
    if (!resumeFocus) return
    if (bank === null) loadingRef.current?.focus()
    else if (bank.state === 'denied') alertRef.current?.focus()
    else if (bank.state === 'error') retryRef.current?.focus()
  }, [bank, resumeFocus])

  if (!bank) return <p role="status" tabIndex={-1} ref={loadingRef} className="w-fit rounded-sm focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring">{translate('loading')}</p>
  if (bank.state === 'denied') return <p role="alert" tabIndex={-1} ref={alertRef} className="w-fit rounded-sm focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring">{translate('denied')}</p>
  if (bank.state !== 'ready') return (
    <div className="flex flex-wrap items-center gap-3">
      <p role="alert" tabIndex={-1} ref={alertRef} className="w-fit rounded-sm focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring">{translate('readError')}</p>
      <Button ref={retryRef} type="button" variant="outline" className="min-h-11" onClick={retry}>{translate('retry')}</Button>
    </div>
  )
  return <ReviewForm key={revision} origin={origin} questions={bank.questions} autoFocus={resumeFocus || revision > 0}
    clear={() => setRevision(previous => previous + 1)} />
}

function ReviewForm({ origin, questions, clear, autoFocus }: { origin: string; questions: ReviewQuestion[]; clear: () => void; autoFocus: boolean }) {
  const translate = useTranslations('siteSample.review')
  const [choice, setChoice] = useState(questions.length ? '' : 'temporary')
  const [temporary, setTemporary] = useState('')
  const [input, setInput] = useState('')
  const [preview, setPreview] = useState(false)
  const [usingLists, setUsingLists] = useState(false)
  const [selection, setSelection] = useState<ReviewTarget | null>(null)
  const selectRef = useRef<HTMLSelectElement>(null)
  const temporaryRef = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    if (autoFocus) (questions.length ? selectRef.current : temporaryRef.current)?.focus()
  }, [autoFocus, questions.length])
  const saved = questions.find(item => item.id === choice)
  const question = saved?.question ?? (choice === 'temporary' ? temporary.trim() : '')
  const context = (item: ReviewQuestion) => `${item.market || translate('unknownMarket')} · ${item.language || translate('unknownLanguage')}`
  const url = normalizeSuggestedPage(origin, input)
  const target = usingLists ? selection : url ? { url, source: translate('suggested') } : null

  function changeSelection(page: ReviewTarget | null) {
    setSelection(page)
    setPreview(false)
  }

  return (
    <>
      {questions.length > 0 ? (
        <>
          <label className="block font-semibold">
            {translate('question')}
            <select ref={selectRef} className={field} autoComplete="off" value={choice} onChange={event => {
              setChoice(event.target.value)
              setPreview(false)
            }}>
              <option value="">{translate('choose')}</option>
              {questions.map(item => <option key={item.id} value={item.id}>{context(item)} · {item.question}</option>)}
              <option value="temporary">{translate('temporary')}</option>
            </select>
          </label>
          {saved && <p className="wrap-anywhere text-muted-foreground">{context(saved)} · {saved.question}</p>}
        </>
      ) : <p role="status" className="text-muted-foreground">{translate('empty')}</p>}
      {choice === 'temporary' && (
        <label className="block font-semibold">
          {translate('temporary')}
          <textarea {...privateInput} ref={temporaryRef} className={field} rows={2} maxLength={500} value={temporary}
            onChange={event => { setTemporary(event.target.value); setPreview(false) }} />
        </label>
      )}
      {!usingLists && (
        <>
          <label className="block font-semibold">
            {translate('url')}
            <textarea {...privateInput} className={`${field} resize-y wrap-anywhere`} dir="ltr" inputMode="url" rows={2}
              placeholder={`${origin}/`} maxLength={2048} value={input} aria-invalid={!!input && !url}
              aria-describedby="page-review-guidance" onChange={event => { setInput(event.target.value); setPreview(false) }} />
          </label>
          <p id="page-review-guidance" role="status" className="wrap-anywhere text-muted-foreground">
            {input && !url ? translate('invalid', { origin }) : translate('notFetched')}
          </p>
        </>
      )}
      {!usingLists && target && (
        <div role="status" data-testid="suggested-page" className="flex min-h-11 items-start gap-3 rounded-lg border border-primary bg-primary/5 p-3">
          <span aria-hidden="true" className="mt-1 inline-flex size-4 shrink-0 items-center justify-center rounded-full bg-primary text-[10px] font-bold leading-none text-primary-foreground">✓</span>
          <span className="min-w-0">
            <span className="sr-only">{translate('selectedPage')}</span>
            <span className="block font-medium">{target.source}</span>
            <bdi dir="ltr" className="wrap-anywhere">{target.url}</bdi>
          </span>
        </div>
      )}
      <details onToggle={event => {
        setUsingLists(event.currentTarget.open)
        changeSelection(null)
      }}>
        <summary className="min-h-11 cursor-pointer rounded-md py-3 font-medium text-primary-accessible focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
          {translate('lists')}
        </summary>
        {usingLists && <PageLists origin={origin} selectedUrl={selection?.url} onSelect={changeSelection} />}
      </details>
      <div className="flex flex-wrap gap-2">
        <Button type="button" disabled={!question || !target || preview} className="min-h-11" onClick={() => setPreview(true)}>
          {translate('preview')}
        </Button>
        <Button type="button" variant="outline" className="min-h-11" onClick={clear}>{translate('clear')}</Button>
      </div>
      {preview && target && question && (
        <Brief question={question} context={saved ? context(saved) : translate('temporary')} target={target} />
      )}
    </>
  )
}

function PageLists({ origin, selectedUrl, onSelect }: {
  origin: string
  selectedUrl?: string
  onSelect: (page: ReviewTarget | null) => void
}) {
  const translate = useTranslations('siteSample.lists')
  const [lists, setLists] = useState({ sitemap: boundList(''), links: boundList('') })
  const [sample, setSample] = useState<{ sitemapUrls?: string[]; homepageLinks?: string[] } | null>(null)
  const inputs = useRef<Record<ListKey, HTMLTextAreaElement | null>>({ sitemap: null, links: null })
  const pending = useRef<{ key: ListKey; inputType: string; replacedAll: boolean } | null>(null)
  const knownClipped = useRef<Record<ListKey, Set<string>>>({ sitemap: new Set(), links: new Set() })
  useEffect(() => {
    for (const key of listKeys) {
      if (lists[key].clipped) knownClipped.current[key].add(lists[key].text)
    }
  }, [lists])
  useEffect(() => {
    const cleanups = listKeys.flatMap(key => {
      const element = inputs.current[key]
      if (!element) return []
      const textarea = element
      function beforeInput(event: Event) {
        const input = event as InputEvent
        pending.current = {
          key,
          inputType: input.inputType,
          replacedAll: textarea.value.length > 0 && textarea.selectionStart === 0 && textarea.selectionEnd === textarea.value.length
            && input.inputType !== 'historyUndo' && input.inputType !== 'historyRedo',
        }
      }
      element.addEventListener('beforeinput', beforeInput)
      return [() => element.removeEventListener('beforeinput', beforeInput)]
    })
    return () => cleanups.forEach(cleanup => cleanup())
  }, [])

  return (
    <div className="space-y-3">
      <p className="wrap-anywhere text-muted-foreground">{translate('hint', { origin })}</p>
      <div className="grid min-w-0 gap-3 sm:grid-cols-2">
        {listKeys.map(key => (
          <div key={key} className="min-w-0">
            <label className="block font-semibold">
              {translate(key)}
              <textarea {...privateInput} ref={element => { inputs.current[key] = element }} className={field} dir="ltr" rows={4} value={lists[key].text}
                onKeyDown={() => { pending.current = null }}
                onChange={event => {
                  const edit = pending.current?.key === key ? pending.current : null
                  pending.current = null
                  setLists(current => {
                    const next = boundList(event.target.value)
                    const restored = edit?.inputType === 'historyUndo' || edit?.inputType === 'historyRedo'
                    const updated = restored && !next.clipped && next.text.length > 0
                      ? { text: next.text, clipped: knownClipped.current[key].has(next.text) }
                      : updateBoundList(current[key], event.target.value, edit?.replacedAll === true)
                    return { ...current, [key]: updated }
                  })
                  setSample(null)
                  onSelect(null)
                }} />
            </label>
            {lists[key].clipped && <p role="alert">{translate('clipped', { count: MAX_LIST_CHARS })}</p>}
          </div>
        ))}
      </div>
      <Button type="button" className="min-h-11" variant="outline" onClick={() => {
        onSelect(null)
        setSample({ sitemapUrls: splitList(lists.sitemap.text), homepageLinks: splitList(lists.links.text) })
      }}>
        {translate('plan')}
      </Button>
      {sample && <SiteSamplePreview origin={origin} {...sample} selectedUrl={selectedUrl} onSelect={onSelect} />}
    </div>
  )
}

function Brief({ question, context, target }: { question: string; context: string; target: ReviewTarget }) {
  const translate = useTranslations('siteSample.review')
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => { heading.current?.focus() }, [])

  return (
    <section aria-labelledby="page-brief-title" className="space-y-3 wrap-anywhere rounded-lg bg-neutral-2 p-4">
      <h3 id="page-brief-title" className="w-fit max-w-full scroll-mt-24 rounded-sm text-base font-semibold outline-none focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring" tabIndex={-1} ref={heading}>
        {translate('provisional')}
      </h3>
      <p><span className="block text-muted-foreground">{context}</span>{question}</p>
      <p><span className="block text-muted-foreground">{target.source}</span><bdi dir="ltr">{target.url}</bdi></p>
      <p className="text-muted-foreground">{translate('evidence')}</p>
      <label className="block font-semibold">
        {translate('check')}
        <textarea {...privateInput} className={field} rows={3} maxLength={1000} defaultValue={translate('checkText')} />
      </label>
      <label className="block font-semibold">
        {translate('proof')}
        <textarea {...privateInput} className={field} rows={3} maxLength={1000} defaultValue={translate('proofText')} />
      </label>
    </section>
  )
}
