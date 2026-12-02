'use client'
import { useEffect, useRef, useState } from 'react'
import { NextIntlClientProvider, useTranslations } from 'next-intl'
import {trackFunnelEvent} from '@/lib/funnel-client'
import { Sparkles } from 'lucide-react'
import { brandNameKey, MAX_BRAND_ALIASES, MAX_BRAND_NAME_LENGTH } from '@/lib/entities/schema'
import { INDUSTRY_CODES, industryLabel } from '@/lib/onboarding/industry'
import { PROMPT_MARKETS, type PromptLanguage } from '@/lib/prompts/context'
import { readBrandReview, type BrandDraft, type BrandReview } from '@/lib/onboarding/brand-draft'
import en from '@/messages/en.json'
import zh from '@/messages/zh-HK.json'

type AssistantContext = { url: string; language: PromptLanguage | ''; market: string }
type Props = {
  lang: string; context: AssistantContext; onContextChange: (context: AssistantContext) => void;
  review: BrandReview | null; onReviewChange: (review: BrandReview | null) => void;
  earlierAliases: string[]
  hasEarlierCompetitors: boolean
  onApply: (draft: BrandDraft, keepTracking: boolean, aliases: string[]) => void
  onManual: () => void
}
export function BrandAssistant(props: Props) {
  const { lang } = props
  return <NextIntlClientProvider locale={lang} messages={{ brandAssistant: (lang === 'zh-HK' ? zh : en).brandAssistant }} timeZone="UTC">
    <AssistantForm {...props} />
  </NextIntlClientProvider>
}
function AssistantForm({ lang, context, review: savedReview, earlierAliases, hasEarlierCompetitors, onReviewChange, onContextChange, onApply, onManual }: Props) {
  const t = useTranslations('brandAssistant')
  const { url, language, market } = context
  const contextKey=JSON.stringify([url,language,market])
  type AssistantState = { key: string; busy: boolean; error: string }
  const initialRequest = { key: contextKey, busy: false, error: '' }
  const [state, setState] = useState<AssistantState>(initialRequest)
  const { busy, error } = state.key === contextKey ? state : initialRequest
  const review = savedReview?.requestUrl === url && savedReview.draft.language === language && savedReview.draft.market === market ? savedReview : null
  const draft = review?.draft
  const hasTrackingDetails = earlierAliases.length > 0 || hasEarlierCompetitors
  const names = draft?.names?.filter(n => brandNameKey(n.name) !== brandNameKey(draft.brandName)) ?? []
  const selectedNames = names.filter(n => review?.selectedNames.includes(n.name))
  const earlierKeys = new Set(earlierAliases.map(brandNameKey))
  const addedAliases = selectedNames.map(n => n.name)
  const keptAliases = [...earlierAliases, ...addedAliases.filter(name => !earlierKeys.has(brandNameKey(name)))]
  const exceedsLimit = keptAliases.length > MAX_BRAND_ALIASES
  function patch(values: Partial<Omit<AssistantState, 'key'>>) {
    setState(current => ({ ...(current.key === contextKey ? current : initialRequest), ...values }))
  }
  function setDraft(draft: BrandDraft | null) {
    onReviewChange(draft && review ? { ...review, draft } : null)
  }
  const setBusy=(busy:boolean)=>patch({busy})
  const setError=(error:string)=>patch({error})
  const controller=useRef<AbortController|null>(null),generation=useRef(0),latestContext=useRef(contextKey)
  useEffect(()=>{
    latestContext.current=contextKey;generation.current++
    controller.current?.abort();controller.current=null
  },[contextKey])
  useEffect(() => () => {generation.current++;controller.current?.abort()}, [])
  function changeContext(next:AssistantContext){
    generation.current++;controller.current?.abort();controller.current=null
    setBusy(false);setDraft(null);onContextChange(next)
  }
  function takeManual(){
    generation.current++;controller.current?.abort();controller.current=null
    setBusy(false);setDraft(null);setError('');trackFunnelEvent({name:'onboarding_manual_selected',locale:lang==='zh-HK'?'zh-HK':'en'});onManual()
  }
  const field = 'mt-1 min-h-11 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm'
  async function suggest(event: React.FormEvent) {
    event.preventDefault()
    if (controller.current || !url.trim() || !language || !market) return
    trackFunnelEvent({name:'brand_draft_requested',locale:lang==='zh-HK'?'zh-HK':'en'})
    const request = new AbortController(),version=++generation.current,key=contextKey
    controller.current=request;setBusy(true);setError('');setDraft(null)
    try {
      const response = await fetch('/api/onboarding/assist', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url, language, market }), signal: request.signal })
      if (!response.ok) { if(generation.current===version)setError(t(response.status === 429 ? 'limit' : 'unavailable')); return }
      const nextReview = readBrandReview({ requestUrl: url, draft: await response.json() })
      if (!nextReview || nextReview.draft.language !== language || nextReview.draft.market !== market
        || ((!nextReview.draft.brandName || !nextReview.draft.description) && !nextReview.draft.reviewRequired)) throw new Error('Invalid draft')
      if (!request.signal.aborted && generation.current === version && latestContext.current === key) onReviewChange(nextReview)
    } catch { if (!request.signal.aborted&&generation.current===version) setError(t('unavailable')) }
    finally { if(controller.current===request){controller.current=null;setBusy(false)} }
  }
  function apply(keepTracking: boolean) {
    if (!draft || !review || (keepTracking && exceedsLimit)) return
    trackFunnelEvent({ name: 'brand_draft_reviewed', locale: lang === 'zh-HK' ? 'zh-HK' : 'en' })
    const competitors = draft.competitors?.filter(c => !review.excludedCompetitors.includes(c.name))
    onApply({ ...draft, names: selectedNames, competitors }, keepTracking, keepTracking ? keptAliases : addedAliases)
  }
  return <section aria-labelledby="brand-assist-title" className="mb-6 rounded-xl border border-primary/30 bg-primary/5 p-4">
    <h2 id="brand-assist-title" className="flex items-center gap-2 font-semibold"><Sparkles aria-hidden="true" className="size-4" />{t('title')}</h2>
    <p className="mt-2 text-sm text-muted-foreground">{t('intro')}</p>
    {!review || !draft ? <form onSubmit={suggest} className="mt-4 space-y-3" aria-busy={busy}>
      <label className="block text-sm" htmlFor="brand-assist-url">{t('website')}<input id="brand-assist-url" value={url} maxLength={2048} onChange={e => changeContext({ ...context, url: e.target.value })} placeholder="example.com" className={field} required /></label>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block text-sm" htmlFor="brand-assist-language">{t('language')}<select id="brand-assist-language" value={language} onChange={e => changeContext({ ...context, language: e.target.value as PromptLanguage | '' })} className={field} required>
          <option value="">{t('choose')}</option><option value="en">English</option><option value="zh-HK">繁體中文（香港）</option>
        </select></label>
        <label className="block text-sm" htmlFor="brand-assist-market">{t('market')}<select id="brand-assist-market" value={market} onChange={e => changeContext({ ...context, market: e.target.value })} className={field} required>
          <option value="">{t('choose')}</option>{PROMPT_MARKETS.map(m => <option key={m.value} value={m.value}>{lang === 'zh-HK' ? m.labelZh : m.labelEn}</option>)}
        </select></label>
      </div>
      <p className="text-xs leading-relaxed text-muted-foreground">{t('disclosure')}</p>
      <button type="submit" disabled={busy || !url.trim() || !language || !market} className="min-h-11 w-full rounded-lg bg-primary px-4 py-3 text-sm font-semibold text-primary-foreground disabled:opacity-50">{busy ? t('loading') : t('generate')}</button>
      {busy && <p role="status" className="text-sm">{t('loading')}</p>}
    </form> : <div className="mt-4 space-y-3">
      <p role="status" className="text-sm font-semibold">{t('review')}</p>
      <p className="break-all text-xs text-muted-foreground">{t('source')}: {draft.sourceUrl}</p>
      <p className="break-all text-xs text-muted-foreground">{t('fetchedAt')}: <time dateTime={draft.fetchedAt}>{draft.fetchedAt}</time></p>
      <section aria-label={t('evidenceTitle')} className="space-y-2 rounded-lg border border-border p-3">
        <h3 className="text-sm font-semibold">{t('evidenceTitle')}</h3>
        <p className="text-xs text-muted-foreground">{t('evidenceNote')}</p>
        {draft.evidence?.length?<ul className="space-y-2">{draft.evidence.map((e,index)=><li key={index}>
          <p className="text-xs font-semibold">{t(({brandName:'name',description:'description',industry:'industry'} as const)[e.field])}</p>
          <blockquote className="break-words border-l-2 border-border pl-3 text-sm">{e.quote}</blockquote>
        </li>)}</ul>:<p className="text-sm">{t('missingEvidence')}</p>}
      </section>
      <label className="block text-sm" htmlFor="brand-draft-name">{t('name')}<input id="brand-draft-name" value={draft.brandName} maxLength={MAX_BRAND_NAME_LENGTH} onChange={e => setDraft({ ...draft, brandName: e.target.value })} className={field} /></label>
      <label className="block text-sm" htmlFor="brand-draft-description">{t('description')}<textarea id="brand-draft-description" rows={3} maxLength={4000} value={draft.description} onChange={e => setDraft({ ...draft, description: e.target.value })} className={field} /></label>
      <label className="block text-sm" htmlFor="brand-draft-industry">{t('industry')}<select id="brand-draft-industry" value={draft.industry ?? ''} onChange={e => setDraft({ ...draft, industry: (e.target.value || null) as BrandDraft['industry'] })} className={field}>
        <option value="">{t('unknown')}</option>{INDUSTRY_CODES.map(i => <option key={i} value={i}>{industryLabel(i, lang)}</option>)}
      </select></label>
      {!!names.length && <fieldset className="space-y-2 rounded-lg border p-3"><legend>{t('namesTitle')}</legend>
        {names.map(n => <label key={n.name} className="block py-1"><input type="checkbox" checked={review.selectedNames.includes(n.name)} onChange={e => onReviewChange({ ...review, selectedNames: e.target.checked ? [...review.selectedNames, n.name] : review.selectedNames.filter(name => name !== n.name) })} /> {n.name} · {t(n.relationship)}<span className="block text-sm text-muted-foreground">{n.quote}</span></label>)}
      </fieldset>}
      {draft.competitors?.length ? <section aria-labelledby="brand-competitors-title" className="space-y-2 rounded-lg border border-border p-3">
        <h3 id="brand-competitors-title" className="text-sm font-semibold">{t('competitorsTitle')}</h3>
        <p className="text-xs text-muted-foreground">{t('competitorsNote')}</p>
        <ul className="space-y-2">
          {draft.competitors.map(competitor => <li key={competitor.name}>
            <label className="flex min-h-11 items-start gap-2 py-1 text-sm">
              <input type="checkbox" className="mt-1 size-4 shrink-0" checked={!review.excludedCompetitors.includes(competitor.name)}
                onChange={e => onReviewChange({ ...review, excludedCompetitors: e.target.checked ? review.excludedCompetitors.filter(name => name !== competitor.name) : [...review.excludedCompetitors, competitor.name] })} />
              <span className="min-w-0">
                <span className="font-medium break-all">{competitor.name}</span>
                <span className="ml-1 text-xs text-muted-foreground break-all">{competitor.domain ?? t('competitorsNoDomain')}</span>
              </span>
            </label>
          </li>)}
        </ul>
      </section> : null}
      <p className="text-xs text-muted-foreground">{t('reviewNote')}</p>
      {hasTrackingDetails && <p className="text-sm">{t('existingTracking')}</p>}
      <button type="button" disabled={!draft.brandName.trim()} onClick={() => apply(false)} className="min-h-11 w-full rounded-lg bg-primary px-4 py-3 font-semibold text-primary-foreground disabled:opacity-50">{t(hasTrackingDetails ? 'replaceTracking' : 'apply')}</button>
      {hasTrackingDetails && <>
        {exceedsLimit && <p id="brand-alias-limit" role="status" className="text-sm">{t('keepAliasLimit', { max: MAX_BRAND_ALIASES })}</p>}
        <button type="button" disabled={!draft.brandName.trim() || exceedsLimit} aria-describedby={exceedsLimit ? 'brand-alias-limit' : undefined} onClick={() => apply(true)} className="min-h-11 w-full rounded-lg border border-border px-4 py-3 text-sm disabled:opacity-50">{t('keepTracking')}</button>
      </>}
      <button type="button" onClick={() => setDraft(null)} className="min-h-11 w-full rounded-lg border border-border px-4 py-3 text-sm">{t('change')}</button>
    </div>}
    {error && <p role="alert" className="mt-3 text-sm text-destructive">{error}</p>}
    <p className="mt-4 text-xs text-muted-foreground">{t('manual')}</p>
    <button type="button" onClick={takeManual} className="mt-2 min-h-11 w-full rounded-lg border border-border bg-background px-3 py-3 text-sm font-semibold">{t(review ? 'discardReview' : 'manualAction')}</button>
  </section>
}
