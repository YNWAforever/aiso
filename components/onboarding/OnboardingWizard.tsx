'use client'
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { useRouter } from 'next/navigation'
import { ChevronRight, Zap, X } from 'lucide-react'
import {trackFunnelEvent,consumeOneTimeFunnelEvent} from '@/lib/funnel-client'
import {loadBrowserDraft,saveBrowserDraft,removeBrowserDraft} from '@/lib/onboarding/browser-draft'
import { MAX_BRAND_NAME_LENGTH, normalizeEntityInput } from '@/lib/entities/schema'
import { onboardingDomain } from '@/lib/onboarding/domain'
import { stepAfterName, workspaceAfterSetup } from '@/lib/onboarding/continuation'
import { BrandAssistant } from './BrandAssistant'
import { UpgradeCard } from '@/components/dashboard/UpgradeCard'
import { createTranslator } from 'next-intl'
import en from '@/messages/en.json'
import zh from '@/messages/zh-HK.json'
import { PROMPT_MARKETS, isPromptLanguage, isPromptMarket, type PromptLanguage } from '@/lib/prompts/context'
import { MAX_COMPETITORS, MAX_NAME_LENGTH } from '@/lib/competitors/limits'
import { mergeSuggestedCompetitors, prepareCompetitorEntry, type CompetitorEntryProblem } from '@/lib/onboarding/competitors'
import { readBrandReview, type BrandReview } from '@/lib/onboarding/brand-draft'
import { Wordmark } from '@/components/brand/Wordmark'

const INDUSTRIES = [
  { value: 'technology',         labelEn: 'Technology',            labelZh: '科技' },
  { value: 'finance',            labelEn: 'Finance & Banking',     labelZh: '金融及銀行' },
  { value: 'medical',            labelEn: 'Healthcare & Medical',  labelZh: '醫療保健' },
  { value: 'legal',              labelEn: 'Legal & Compliance',    labelZh: '法律及合規' },
  { value: 'retail_ecommerce',   labelEn: 'Retail & E-Commerce',   labelZh: '零售及電商' },
  { value: 'education',          labelEn: 'Education',             labelZh: '教育' },
  { value: 'real_estate',        labelEn: 'Real Estate',           labelZh: '地產' },
  { value: 'travel_hospitality', labelEn: 'Travel & Hospitality',  labelZh: '旅遊及酒店' },
  { value: 'media_entertainment',labelEn: 'Media & Entertainment', labelZh: '媒體及娛樂' },
  { value: 'manufacturing',      labelEn: 'Manufacturing',         labelZh: '製造業' },
  { value: 'energy_utilities',   labelEn: 'Energy & Utilities',    labelZh: '能源及公用事業' },
  { value: 'general_b2b',        labelEn: 'General B2B',           labelZh: '一般 B2B' },
  { value: 'general_b2c',        labelEn: 'General B2C',           labelZh: '一般 B2C' },
]

const REGIONS = PROMPT_MARKETS

// Keep an unfinished website editable when switching between AI and manual setup.
function domainForEditing(raw: string) {
  try { return onboardingDomain(raw) ?? '' } catch { return raw }
}
function validOnboardingDomain(raw: string) {
  try { return onboardingDomain(raw) ?? '' } catch { return '' }
}

const TOTAL_STEPS = 4

interface Props {
  lang: string
  accountId?: string
  initialBrand?: string
  initialDomain?: string
  initialIndustry?: string
  initialRegion?: string
  scanId?: string
  scanState?: 'available' | 'missing' | 'unavailable'
  continuity?: boolean
  verifiedClientId?: string
  verifiedScanId?: string
}

type ScanChoice = 'included' | 'unavailable' | 'elsewhere' | 'omitted'
type Draft = {
  scanChoice?: ScanChoice
  intentKey?: string; brand?: string; aliasText?: string; domain?: string; websiteUrl?: string; review?: BrandReview | null
  industry?: string; region?: string; market?: string; language?: PromptLanguage; description?: string; competitors?: string[]
  competitorDomains?: Record<string,string>; competitorInput?: string; competitorDomainInput?: string
  step?: number; clientId?: string; confirmedScanId?: string | null; partial?: boolean; recoveredReady?: boolean; submittedPayload?: string
}
type DomainCheck = { status: 'idle' | 'checking' | 'live' | 'unreachable' | 'limited' | 'error'; domain?: string; title?: string | null }
/** A competitor website is checked when it is added, never on submit. */
type CompetitorCheck = { status: 'checking' | 'live' | 'unreachable' | 'limited' | 'error'; title?: string | null }
const subscribeHydration = () => () => {}
export function OnboardingWizard(props: Props) {
  const ready = useSyncExternalStore(subscribeHydration, () => true, () => false)
  const draftKey = `aiso:onboarding:${props.accountId ?? 'fixture'}:${props.scanId ?? 'new'}`
  const draft = useMemo((): Draft => {
    if (!ready) return {}
    try {
      const raw = loadBrowserDraft(draftKey)
      if (!raw) return {}
      const saved = JSON.parse(raw)
      if (!saved || typeof saved.intentKey !== 'string') return {}
      const clean: Draft = { intentKey: saved.intentKey, submittedPayload: typeof saved.submittedPayload==='string'?saved.submittedPayload:undefined }
      if (saved.scanChoice === 'unavailable' || saved.scanChoice === 'elsewhere' || saved.scanChoice === 'omitted') clean.scanChoice = saved.scanChoice
      clean.review = readBrandReview(saved.review)
      for (const key of ['brand','aliasText','domain','websiteUrl','industry','region','description','clientId','competitorInput','competitorDomainInput'] as const) {
        if (typeof saved[key] === 'string') clean[key] = saved[key]
      }
      if (typeof saved.confirmedScanId === 'string') clean.confirmedScanId = saved.confirmedScanId
      if (Array.isArray(saved.competitors) && saved.competitors.every((v: unknown) => typeof v === 'string')) clean.competitors = saved.competitors
      if (saved.competitorDomains && typeof saved.competitorDomains === 'object' && !Array.isArray(saved.competitorDomains)) {
        const domains: Record<string, string> = Object.create(null)
        for (const [name, domain] of Object.entries(saved.competitorDomains as Record<string, unknown>)) {
          if (typeof domain === 'string' && domain.trim()) domains[name] = domain
        }
        if (Object.keys(domains).length) clean.competitorDomains = domains
      }
      if (Number.isInteger(saved.step) && saved.step >= 1 && saved.step <= TOTAL_STEPS) clean.step = saved.step
      clean.partial = saved.partial === true
      clean.recoveredReady = saved.recoveredReady === true
      if (isPromptLanguage(saved.language)) clean.language = saved.language
      if (saved.market === '' || isPromptMarket(saved.market)) clean.market = saved.market
      return clean
    } catch { return {} }
  }, [ready, draftKey])
  return <WizardForm key={`${draftKey}:${ready}`} {...props} draft={draft} draftReady={ready} />
}

function WizardForm({
  lang, accountId = 'fixture', initialBrand = '', initialDomain = '',
  initialIndustry = '', initialRegion = '', scanId, scanState, continuity: continuityProp,
  verifiedClientId, verifiedScanId, draft, draftReady,
}: Props & { draft: Draft; draftReady: boolean }) {
  const router = useRouter()
  const isZh = lang === 'zh-HK'
  // Reads the lang prop rather than the provider, like the rest of this surface's copy.
  const t = isZh
    ? createTranslator({ locale: 'zh-HK', messages: zh, namespace: 'onboardingWizard' })
    : createTranslator({ locale: 'en', messages: en, namespace: 'onboardingWizard' })
  const shared = isZh ? zh : en
  const continuity = continuityProp ?? scanState !== undefined
  const unavailableScan = continuity && (scanState === 'missing' || scanState === 'unavailable')
  const [scanChoice, setScanChoice] = useState<ScanChoice>(draft.scanChoice ?? (unavailableScan ? 'unavailable' : 'included'))
  const scanError = scanChoice === 'unavailable' ? t('errors.claimUnavailable') : scanChoice === 'elsewhere' ? t('errors.scanElsewhere') : ''
  const prefillDomain = unavailableScan ? '' : domainForEditing(initialDomain)
  const scannedSite = continuity && !unavailableScan ? validOnboardingDomain(initialDomain) : ''
  const hasKnownScanSite = Boolean(scanId && scannedSite)
  const scanSiteIncluded = scanChoice !== 'omitted' && hasKnownScanSite
  const [scanSiteConflict, setScanSiteConflict] = useState(false)

  function showServerError(status: number, code: unknown) {
    if (status === 409 && code === 'ONBOARDING_COMPETITORS_CHANGED') { setSubmittedPayload(undefined); setError(t('errors.competitorsChanged')); return }
    if (status === 409 && code === 'SCAN_DOMAIN_MISMATCH') {
      setSubmittedPayload(undefined)
      if (scanSiteIncluded) { setScanChoice('included'); setScanSiteConflict(true); setError(''); setStep(2) }
      else setError(t('errors.scanSiteMismatch'))
      return
    }
    if (status === 409 && code === 'SCAN_CONFLICT') {
      setSubmittedPayload(undefined); setError(t('errors.scanConflict')); return
    }
    if (status === 403 && code === 'BRAND_LIMIT_REACHED') { setSubmittedPayload(undefined); setBrandLimit(true); return }
    if (scanId && scanChoice !== 'omitted') {
      // These exact responses precede brand creation. An ambiguous failure must replay the original request.
      if ((status === 403 && code === 'Claim unavailable') || (status === 404 && code === 'Scan not found')) { setSubmittedPayload(undefined); setScanChoice('unavailable'); return }
      if (status === 409 && code === 'Scan belongs to another account') { setSubmittedPayload(undefined); setScanChoice('elsewhere'); return }
    }
    setError(code === 'ONBOARDING_INTENT_CONFLICT' ? t('errors.conflict') : status === 404 ? t('errors.notFound')
      : status >= 500 ? t('errors.unavailable') : t('genericError'))
  }
  const recoveryCopy = shared.onboardingSetup
  const started=useRef(false)
  useEffect(()=>{if(draftReady&&consumeOneTimeFunnelEvent(started))trackFunnelEvent({name:'onboarding_started',locale:lang==='zh-HK'?'zh-HK':'en'})},[draftReady,lang])
  const [step, setStep] = useState(draft.step ?? 1)
  const previousStepRef = useRef(step)
  const stepHeadingRef = useRef<HTMLHeadingElement>(null)

  useEffect(() => {
    if (previousStepRef.current === step) return
    previousStepRef.current = step
    // Announce the new step without opening the mobile keyboard. The next Tab
    // reaches its first field at every viewport width.
    stepHeadingRef.current?.focus()
  }, [step])

  const [brand, setBrand]           = useState(draft.brand ?? initialBrand)
  const [aliasText, setAliasText] = useState(draft.aliasText ?? '')
  const [domain, setDomain]         = useState(draft.domain ?? prefillDomain)
  const [websiteUrl, setWebsiteUrl] = useState(draft.websiteUrl ?? draft.domain ?? prefillDomain)
  const manualBrandRef = useRef<HTMLInputElement>(null)
  const [industry, setIndustry]     = useState(draft.industry ?? initialIndustry)
  const [region, setRegion]         = useState(draft.region ?? initialRegion)
  const [selectedMarket, setSelectedMarket] = useState(draft.market)
  // Older drafts used the region for questions. An explicit choice, including clearing it, takes precedence.
  const market = selectedMarket ?? (isPromptMarket(region) ? region : '')
  const [language, setLanguage] = useState<PromptLanguage|''>(draft.language ?? '')
  const [description, setDescription] = useState(draft.description ?? '')
  const [competitors, setCompetitors] = useState<string[]>(draft.competitors ?? [])
  const [review, setReview] = useState(draft.review ?? null)
  const [competitorInput, setCompetitorInput] = useState(draft.competitorInput ?? '')
  const [competitorDomainInput, setCompetitorDomainInput] = useState(draft.competitorDomainInput ?? '')
  const [competitorDomains, setCompetitorDomains] = useState<Record<string,string>>(draft.competitorDomains ?? {})
  const [competitorChecks, setCompetitorChecks] = useState<Record<string,CompetitorCheck>>({})
  const [competitorProblem, setCompetitorProblem] = useState<CompetitorEntryProblem | null>(null)
  const [competitorMessage, setCompetitorMessage] = useState<{ text: string; tone: 'ok' | 'warn' | 'info' } | null>(null)
  // Per-name, not one counter: several suggestions are checked at once and each
  // result must land on its own chip.
  const competitorCheckVersion = useRef(new Map<string, symbol>())
  const [domainInvalid, setDomainInvalid] = useState(false)
  const [domainCheck, setDomainCheck] = useState<DomainCheck>({ status: 'idle' })
  const domainCheckVersion = useRef(0)

  const [loading, setLoading] = useState(false)
  const [error, setError]     = useState('')
  const [intentKey, setIntentKey] = useState(() => draft.intentKey ?? (draftReady ? crypto.randomUUID() : ''))
  const initialClientId = continuity ? verifiedClientId ?? null : draft.clientId ?? null
  const [clientId, setClientId] = useState<string | null>(initialClientId)
  const [clientVerified, setClientVerified] = useState(Boolean(initialClientId))
  const [confirmedScanId, setConfirmedScanId] = useState<string | null>(
    continuity ? (initialClientId ? verifiedScanId ?? null : null) : draft.confirmedScanId ?? null,
  )
  const [partial, setPartial] = useState(initialClientId ? draft.partial ?? false : false)
  const [brandLimit, setBrandLimit] = useState(false)
  const [recoveredReady, setRecoveredReady] = useState(initialClientId ? draft.recoveredReady ?? false : false)
  const submitted = useRef(false)
  const [submittedPayload, setSubmittedPayload] = useState(draft.submittedPayload)
  const draftKey = `aiso:onboarding:${accountId}:${scanId ?? 'new'}`
  useEffect(() => {
    if (!draftReady || submitted.current) return
    saveBrowserDraft(draftKey, JSON.stringify({ intentKey, scanChoice, brand, aliasText, domain, websiteUrl, review, industry, region, market: selectedMarket, language,
      description, competitors, competitorDomains, competitorInput, competitorDomainInput, step, clientId, confirmedScanId, partial, recoveredReady, submittedPayload }))
  }, [draftReady, draftKey, intentKey, scanChoice, brand, aliasText, domain, websiteUrl, review, industry, region, selectedMarket, language, description,
    competitors, competitorDomains, competitorInput, competitorDomainInput, step, clientId, confirmedScanId, partial, recoveredReady, submittedPayload])

  function handleDomainChange(raw: string) {
    setReview(null)
    setDomainInvalid(false)
    setScanSiteConflict(false)
    domainCheckVersion.current++
    setDomainCheck({ status: 'idle' })
    setDomain(raw)
    setWebsiteUrl(raw)
  }

  function continueFromWebsite() {
    if (continuity && !brand.trim()) {
      setStep(1)
      window.requestAnimationFrame(() => manualBrandRef.current?.focus())
      return
    }
    try {
      const normalized = onboardingDomain(domain) ?? ''
      setDomain(normalized)
      setDomainInvalid(false)
      if (scanSiteIncluded && normalized !== scannedSite) {
        setScanSiteConflict(true)
        return
      }
      setScanSiteConflict(false)
      setStep(3)
    } catch {
      setDomainInvalid(true)
      document.getElementById('onboarding-domain')?.focus()
    }
  }

  function nextStepAfterBrand(): 2 | 3 {
    return stepAfterName(scannedSite, domain, scanSiteIncluded)
  }

  async function checkDomain() {
    const target = websiteUrl.trim() || domain
    if (!target) return
    const version = ++domainCheckVersion.current
    setDomainCheck({ status: 'checking' })
    try {
      const response = await fetch('/api/domain-check', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: target }),
      })
      if (version !== domainCheckVersion.current) return
      if (response.status === 429) { setDomainCheck({ status: 'limited' }); return }
      if (!response.ok) { setDomainCheck({ status: 'error' }); return }
      const result = await response.json() as { status?: unknown; domain?: unknown; pageTitle?: unknown }
      if (version !== domainCheckVersion.current) return
      const reported = typeof result.domain === 'string' ? result.domain : domain
      if (result.status === 'live') {
        setDomainCheck({ status: 'live', domain: reported, title: typeof result.pageTitle === 'string' ? result.pageTitle : null })
      } else if (result.status === 'unreachable') {
        setDomainCheck({ status: 'unreachable', domain: reported })
      } else setDomainCheck({ status: 'error' })
    } catch {
      if (version === domainCheckVersion.current) setDomainCheck({ status: 'error' })
    }
  }

  function acceptCompetitorEntry(checkWebsite: boolean) {
    const entry = prepareCompetitorEntry(competitors, competitorInput, competitorDomainInput, brand, aliasText.split('\n'))
    setCompetitorProblem(entry.problem)
    if (entry.problem !== null) {
      if (entry.partial) {
        setCompetitors(entry.partial.competitors)
        setCompetitorInput(entry.partial.remaining.join('\n'))
      }
      document.getElementById(entry.problem === 'websiteInvalid' ? 'onboarding-competitor-domain' : 'onboarding-competitor')?.focus()
      return null
    }
    let domains = competitorDomains
    if (entry.website) {
      const { name, domain } = entry.website
      domains = { ...domains, [name]: domain }
      setCompetitorDomains(domains)
      if (checkWebsite) void checkCompetitorDomain(name, domain)
      else if (competitorDomains[name] !== domain) {
        competitorCheckVersion.current.delete(name)
        setCompetitorChecks(prev => { const next = { ...prev }; delete next[name]; return next })
        setCompetitorMessage(null)
      }
    }
    setCompetitors(entry.competitors)
    setCompetitorInput('')
    setCompetitorDomainInput('')
    return { competitors: entry.competitors, domains }
  }

  function addCompetitor() { acceptCompetitorEntry(true) }

  async function checkCompetitorDomain(name: string, target: string) {
    const versions = competitorCheckVersion.current
    const version = Symbol()
    versions.set(name, version)
    const stale = () => versions.get(name) !== version
    setCompetitorMessage({ text: t('competitorChecking', { domain: target }), tone: 'info' })
    setCompetitorChecks(prev => ({ ...prev, [name]: { status: 'checking' } }))
    try {
      const response = await fetch('/api/domain-check', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: target }),
      })
      const body = await response.json().catch(() => null) as { status?: unknown; pageTitle?: unknown } | null
      if (stale()) return
      if (response.status === 400) {
        // The saved competitor stays; only the unusable website is dropped, so
        // what is shown is exactly what would be submitted.
        setCompetitorDomains(prev => { const next = { ...prev }; delete next[name]; return next })
        setCompetitorChecks(prev => { const next = { ...prev }; delete next[name]; return next })
        setCompetitorMessage({ text: t('competitorDomainInvalid', { domain: target }), tone: 'warn' })
        return
      }
      if (response.status === 429) {
        setCompetitorChecks(prev => ({ ...prev, [name]: { status: 'limited' } }))
        setCompetitorMessage({ text: t('competitorCheckLimited', { domain: target }), tone: 'info' })
        return
      }
      if (!response.ok) {
        setCompetitorChecks(prev => ({ ...prev, [name]: { status: 'error' } }))
        setCompetitorMessage({ text: t('competitorCheckUnavailable', { domain: target }), tone: 'info' })
        return
      }
      if (body?.status === 'live') {
        setCompetitorChecks(prev => ({ ...prev, [name]: { status: 'live', title: typeof body.pageTitle === 'string' ? body.pageTitle : null } }))
        setCompetitorMessage({ text: t('competitorLive', { domain: target }), tone: 'ok' })
      } else if (body?.status === 'unreachable') {
        setCompetitorChecks(prev => ({ ...prev, [name]: { status: 'unreachable' } }))
        setCompetitorMessage({ text: t('competitorUnreachable', { domain: target }), tone: 'warn' })
      } else {
        throw new Error('Unknown competitor check result')
      }
    } catch {
      if (stale()) return
      setCompetitorChecks(prev => ({ ...prev, [name]: { status: 'error' } }))
      setCompetitorMessage({ text: t('competitorCheckUnavailable', { domain: target }), tone: 'info' })
    }
  }

  function removeCompetitor(c: string) {
    setCompetitors(prev => prev.filter(x => x !== c))
    setCompetitorDomains(prev => { const next = { ...prev }; delete next[c]; return next })
    setCompetitorChecks(prev => { const next = { ...prev }; delete next[c]; return next })
    competitorCheckVersion.current.delete(c)
    setCompetitorProblem(null)
    setCompetitorMessage(null)
  }

  const completionRequest = useRef<AbortController | null>(null)
  useEffect(() => () => completionRequest.current?.abort(), [])

  async function complete(deferQuestions = false) {
    if (completionRequest.current || submitted.current || recoveredReady) return
    const request = new AbortController()
    completionRequest.current = request
    setLoading(true)
    setError('')
    try {
      if(aliasText.trim()) {
        try {normalizeEntityInput({displayName:brand,aliases:aliasText.split('\n').map(s=>s.trim()).filter(Boolean),expectedRevision:0})}
        catch {setError(shared.brandAssistant.invalidNames);return}
      }
      const entry = acceptCompetitorEntry(false)
      if (!entry) return
      const websites = entry.competitors.filter(name => Object.hasOwn(entry.domains, name)).map(name => ({ name, domain: entry.domains[name] }))
      // Identical legacy drafts keep their original payload and idempotency key.
      const values = { brand, ...(aliasText.trim() ? { aliasText } : {}), domain, industry, region, ...(market !== region ? { market } : {}), language, description,
        competitors: entry.competitors, competitorDomains: websites, scanId: scanChoice === 'omitted' ? undefined : scanId }
      const requestScanChoice = scanChoice === 'omitted' ? 'omitted' : 'included'
      setScanChoice(requestScanChoice)
      const confirmedFrom = (progress: unknown): string | null => {
        if (requestScanChoice === 'omitted' || !progress || typeof progress !== 'object') return null
        const value = (progress as { scanId?: unknown }).scanId
        return typeof value === 'string' && value === scanId ? value : null
      }
      setBrandLimit(false)
      const payload=JSON.stringify(values)
      const send = (v: typeof values, key: string, target: string | null, defer: boolean) => fetch('/api/onboarding/complete', {
        signal: request.signal, method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ brandName: v.brand, brandAliases: v.aliasText?.split('\n').map(s => s.trim()).filter(Boolean),
          domain: v.domain || undefined, industry: v.industry || undefined, region: v.region || undefined,
          language: v.language || undefined, market: (v.market ?? v.region) || null, description: v.description || undefined,
          competitors: v.competitors.length ? v.competitors : undefined, competitorDomains: v.competitorDomains.length ? v.competitorDomains : undefined,
          scanId: v.scanId, intentKey: key || undefined, clientId: target || undefined, deferQuestions: defer || undefined }),
      })
      let targetClientId=clientId
      const previous=submittedPayload
      // Resolve the original immutable request before changing an unknown-outcome intent.
      if(previous!==undefined&&previous!==payload){
        const recovered = await send(JSON.parse(previous) as typeof values, intentKey, null, true)
        const body = await recovered.json()
        if (request.signal.aborted) return
        // A validation rejection happens before any write, including for older cached drafts.
        if (recovered.status !== 400) {
          if (!recovered.ok) { showServerError(recovered.status, body.error); return }
          if (typeof body.clientId !== 'string' || !body.progress) throw new Error('Invalid progress')
          targetClientId = body.clientId
          setClientId(body.clientId)
          setClientVerified(true)
          const recoveredScanId = confirmedFrom(body.progress)
          setConfirmedScanId(recoveredScanId)
          if (body.progress.prompts === 'ready') {
            setPartial(false)
            setRecoveredReady(true)
            saveBrowserDraft(draftKey, JSON.stringify({ intentKey, ...values, market: selectedMarket, competitorDomains: entry.domains, websiteUrl, scanChoice: requestScanChoice, review,
              step, clientId: body.clientId, confirmedScanId: recoveredScanId, partial: false, recoveredReady: true, submittedPayload: previous }))
            return
          }
        }
      }
      const requestIntent=targetClientId&&previous!==undefined&&previous!==payload?crypto.randomUUID():intentKey
      if(!saveBrowserDraft(draftKey,JSON.stringify({intentKey:requestIntent,...values,market:selectedMarket,competitorDomains:entry.domains,websiteUrl,scanChoice:requestScanChoice,review,step,clientId:targetClientId,partial,submittedPayload:payload}))){setError(recoveryCopy.cacheUnavailable);return}
      setSubmittedPayload(payload);setIntentKey(requestIntent)
      const res = await send(values, requestIntent, targetClientId, deferQuestions)
      const data = await res.json()
      if (request.signal.aborted) return
      if (!res.ok) {
        // The server's 400s are stable codes, not user copy; the competitor
        // one is reachable from this step, so it gets a translated message
        // instead of the raw "Invalid onboarding input".
        if (res.status === 400) {
          if (!targetClientId) setSubmittedPayload(undefined)
          setError(data.error === 'COMPETITORS_INVALID'
            ? t('competitorsInvalid', { max: MAX_COMPETITORS, nameMax: MAX_NAME_LENGTH })
            : t('invalidInput'))
        } else showServerError(res.status, data.error)
        return
      }
      if (typeof data.clientId !== 'string' || !data.progress) throw new Error('Invalid progress')
      setClientId(data.clientId)
      setClientVerified(true)
      const confirmedScan = confirmedFrom(data.progress)
      setConfirmedScanId(confirmedScan)
      // Keep the request intent: recovery may reuse the original progress row's identity.
      if (!deferQuestions && data.progress.prompts !== 'ready') { setPartial(true); setError(language && market ? t('seedPartial') : ''); return }
      submitted.current = true
      trackFunnelEvent({ name: 'onboarding_completed', locale: lang === 'zh-HK' ? 'zh-HK' : 'en' })
      try { removeBrowserDraft(draftKey) } catch { /* optional storage */ }
      navigateToWorkspace(data.clientId, deferQuestions && data.progress.prompts !== 'ready', confirmedScan)
    } catch { if (!request.signal.aborted) setError(t('genericError')) }
    finally {
      completionRequest.current = null
      if (!request.signal.aborted && !submitted.current) setLoading(false)
    }
  }

  function navigateToWorkspace(targetClientId: string, questionsDeferred = false, associatedScanId: string | null = null) {
    if (continuity) {
      router.push(workspaceAfterSetup(lang, targetClientId, associatedScanId))
      return
    }
    const workspace = `/${lang}/dashboard/${targetClientId}`
    router.push(questionsDeferred ? `${workspace}?step=overview` : workspace)
  }

  const needsQuestionContext = partial && (!language || !market)
  const progress = (step / TOTAL_STEPS) * 100

  const inputClass = "w-full h-11 rounded-lg border border-border bg-background px-4 text-sm focus:outline-none focus:ring-2 focus:ring-primary/40"
  const btnPrimary = "min-w-0 flex-1 basis-28 min-h-11 px-2 py-2 [overflow-wrap:anywhere] bg-primary text-primary-foreground font-semibold rounded-lg text-sm hover:bg-primary/90 transition disabled:opacity-40 flex items-center justify-center gap-2"
  const btnBack    = "flex-1 basis-28 min-h-11 border border-border text-foreground font-semibold rounded-lg text-sm hover:bg-muted transition"

  // The idle line is the suggestion to check; every other state replaces it.
  const domainCheckCopy = domainInvalid ? t('s2Invalid') : domainCheck.status === 'checking' ? t('s2Checking')
    : domainCheck.status === 'live' ? (domainCheck.title ? t('s2LiveTitle', { title: domainCheck.title }) : t('s2Live'))
      : domainCheck.status === 'unreachable' ? t('s2Unreachable', { domain: domainCheck.domain ?? domain })
        : domainCheck.status === 'limited' ? t('s2CheckLimited')
          : domainCheck.status === 'error' ? t('s2CheckUnavailable')
            : t('s2CheckHint')
  const domainCheckTone = domainInvalid ? 'text-destructive' : domainCheck.status === 'live' ? 'text-emerald-600 font-semibold'
    : domainCheck.status === 'unreachable' || domainCheck.status === 'error' ? 'text-destructive'
      : 'text-muted-foreground'

  return (
    <>
      <a href="#main-content" className="sr-only fixed left-4 top-4 z-[60] rounded-lg bg-primary px-4 py-3 font-semibold text-primary-foreground shadow-lg focus:not-sr-only focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">{shared.nav.skip_to_main}</a>
      <main id="main-content" tabIndex={-1} className="min-h-screen bg-background flex items-center justify-center p-4">
      <div className="bg-card rounded-2xl border p-4 sm:p-8 w-full max-w-md shadow-sm">

        {/* Logo */}
        <div className="flex items-center gap-2 mb-7">
          <div className="size-6 rounded-md bg-primary flex items-center justify-center">
            <Zap className="size-3.5 text-primary-foreground" />
          </div>
          <Wordmark className="font-black text-foreground text-sm" />
        </div>

        {/* Progress */}
        <div className="mb-6">
          <div className="flex justify-between text-xs text-muted-foreground mb-2">
            <span>{t('stepOf', { step, total: TOTAL_STEPS })}</span>
            <span>{Math.round(progress)}%</span>
          </div>
          <div className="h-1.5 bg-muted rounded-full overflow-hidden">
            <div className="h-full bg-primary rounded-full transition-all duration-500" style={{ width: `${progress}%` }} />
          </div>
        </div>

        {/* ── Step 1: Brand name ── */}
        {step === 1 && (
          <div>
            <h1 ref={stepHeadingRef} tabIndex={-1} className="text-xl font-black text-foreground mb-4 focus-visible:outline-2 focus-visible:outline-primary">{t('setupTitle')}</h1>
            <BrandAssistant lang={lang} review={review} onReviewChange={setReview}
              earlierAliases={aliasText.split('\n').map(alias => alias.trim()).filter(Boolean)}
              hasEarlierCompetitors={Boolean(competitors.length || competitorInput.trim() || competitorDomainInput.trim())}
              context={{ url: websiteUrl, language, market }} onContextChange={next => {
              domainCheckVersion.current++; setDomainCheck({ status: 'idle' })
              setWebsiteUrl(next.url); setDomain(domainForEditing(next.url)); setLanguage(next.language)
              if (next.market !== market) setSelectedMarket(next.market)
            }} onManual={() => manualBrandRef.current?.focus()} onApply={(suggestion, keepTracking, aliases) => {
              setReview(null)
              domainCheckVersion.current++; setDomainCheck({ status: 'idle' })
              // The member already confirmed these suggestions on the review
              // panel; each one is added under the same rules as a manual entry,
              // and its website is live-checked rather than trusted.
              const merged = mergeSuggestedCompetitors(keepTracking ? competitors : [], suggestion.competitors ?? [], suggestion.brandName, aliases)
              if (!keepTracking) {
                competitorCheckVersion.current.clear()
                setCompetitorChecks({}); setCompetitorInput(''); setCompetitorDomainInput('')
              }
              setCompetitorProblem(null); setCompetitorMessage(null)
              setCompetitors(merged.competitors)
              setCompetitorDomains({ ...(keepTracking ? competitorDomains : {}), ...merged.domains })
              for (const [name, domain] of Object.entries(merged.domains)) void checkCompetitorDomain(name, domain)
              setAliasText(aliases.join('\n'))
              setBrand(suggestion.brandName); setDomain(suggestion.domain); setDescription(suggestion.description)
              setIndustry(suggestion.industry ?? ''); setLanguage(suggestion.language); setSelectedMarket(suggestion.market)
              if (scanSiteIncluded && domainForEditing(suggestion.domain ?? '') !== scannedSite) {
                setScanSiteConflict(true)
                setStep(2)
              } else setStep(4)
            }} />
            <h2 className="text-lg font-bold text-foreground mb-1"><label htmlFor="onboarding-brand">{t('s1Title')}</label></h2>
            <p className="text-sm text-muted-foreground mb-6">{t('s1Subtitle')}</p>
            {hasKnownScanSite && scanChoice !== 'omitted' && (
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/30 px-3 py-2">
                <p className="text-xs text-muted-foreground">{t('confirmedSite', { domain: scannedSite })}</p>
                <button type="button" onClick={() => {
                  if (!brand.trim()) { manualBrandRef.current?.focus(); return }
                  setStep(2)
                }} className="min-h-11 rounded-lg px-2 text-xs font-semibold text-primary underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
                  {t('editWebsite')}
                </button>
              </div>
            )}
            <input
              id="onboarding-brand"
              ref={manualBrandRef}
              name="brandName"
              value={brand}
              maxLength={MAX_BRAND_NAME_LENGTH}
              onChange={e => setBrand(e.target.value)}
              onKeyDown={e => { if (!e.nativeEvent.isComposing && e.key === 'Enter' && brand.trim()) setStep(nextStepAfterBrand()) }}
              placeholder={t('s1Placeholder')}
              className={`${inputClass} mb-6`}
            />
            <button onClick={() => setStep(nextStepAfterBrand())} disabled={!brand.trim()} className={btnPrimary}>
              {t('continue')} <ChevronRight className="size-4" />
            </button>
          </div>
        )}

        {/* ── Step 2: Domain ── */}
        {step === 2 && (
          <div>
            <h1 ref={stepHeadingRef} tabIndex={-1} className="text-xl font-black text-foreground mb-1 focus-visible:outline-2 focus-visible:outline-primary"><label htmlFor="onboarding-domain">{t('s2Title')}</label></h1>
            <p className="text-sm text-muted-foreground mb-1">{t('s2Subtitle')}</p>
            <p id="onboarding-domain-hint" className="text-2xs text-muted-foreground/60 mb-5">{t.rich('s2Hint', { domain: chunks => <span className="font-mono bg-muted px-1 rounded">{chunks}</span> })}</p>
            <div className="mb-2 flex gap-2">
              <input
                id="onboarding-domain"
                name="domain"
                maxLength={2048}
                aria-invalid={domainInvalid || undefined}
                value={domain}
                onChange={e => handleDomainChange(e.target.value)}
                onKeyDown={e => {
                  if (e.nativeEvent.isComposing) return
                  if (e.key === 'Enter') continueFromWebsite()
                }}
                placeholder="fimmick.com"
                aria-describedby="onboarding-domain-hint onboarding-domain-status"
                className={`${inputClass} min-w-0 flex-1`}
              />
              <button
                type="button"
                onClick={checkDomain}
                disabled={!websiteUrl.trim() || domainCheck.status === 'checking'}
                className="min-h-11 px-3 rounded-lg bg-secondary text-foreground text-xs font-semibold border border-border hover:bg-muted transition disabled:opacity-40"
              >
                {t('s2Check')}
              </button>
            </div>
            <p id="onboarding-domain-status" role="status" aria-live="polite" aria-busy={domainCheck.status === 'checking'} className={`text-2xs mb-6 ${domainCheckTone}`}>{domainCheckCopy}</p>
            {scanSiteConflict && scanSiteIncluded && (
              <div role="alert" className="mb-4 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm">
                <p>{t('scanSiteChanged', { domain: scannedSite })}</p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setDomain(scannedSite)
                      setWebsiteUrl(scannedSite)
                      setDomainInvalid(false)
                      setDomainCheck({ status: 'idle' })
                      domainCheckVersion.current++
                      setScanSiteConflict(false)
                      setStep(3)
                    }}
                    className={btnPrimary}
                  >
                    {t('useScanWebsite')}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setScanChoice('omitted')
                      setConfirmedScanId(null)
                      setScanSiteConflict(false)
                      setStep(3)
                    }}
                    className={btnBack}
                  >
                    {t('continueWithoutScan')}
                  </button>
                </div>
              </div>
            )}
            <div className="flex flex-wrap gap-3">
              <button onClick={() => setStep(1)} className={btnBack}>{t('back')}</button>
              <button onClick={continueFromWebsite} className={btnPrimary}>
                {t('continue')} <ChevronRight className="size-4" />
              </button>
            </div>
            <button onClick={() => {
              if (continuity && !brand.trim()) {
                setStep(1)
                window.requestAnimationFrame(() => manualBrandRef.current?.focus())
                return
              }
              handleDomainChange('')
              if (scanId) {
                setScanChoice('omitted')
                setConfirmedScanId(null)
              }
              setStep(3)
            }} className="w-full text-xs text-muted-foreground hover:text-foreground mt-3 transition">
              {t('s2Skip')}
            </button>
          </div>
        )}

        {/* ── Step 3: Industry + Region ── */}
        {step === 3 && (
          <div>
            <h1 ref={stepHeadingRef} tabIndex={-1} className="text-xl font-black text-foreground mb-1 focus-visible:outline-2 focus-visible:outline-primary">{t('s3Title')}</h1>
            <p className="text-sm text-muted-foreground mb-6">{t('s3Subtitle')}</p>
            <div className="space-y-3 mb-6">
              <div>
                <label htmlFor="onboarding-language" className="block text-xs font-semibold text-foreground mb-1.5">{shared.brandAssistant.language}</label>
                <select id="onboarding-language" name="language" value={language} onChange={e => { if (e.target.value === '' || isPromptLanguage(e.target.value)) setLanguage(e.target.value) }} className={inputClass}>
                  <option value="">{shared.brandAssistant.language}</option><option value="en">English</option><option value="zh-HK">繁體中文（香港）</option>
                </select>
              </div>
              <div>
                <label htmlFor="onboarding-industry" className="block text-xs font-semibold text-foreground mb-1.5">{t('industryPlaceholder')}</label>
                <select id="onboarding-industry" name="industry" value={industry} onChange={e => setIndustry(e.target.value)}
                  className="w-full h-11 rounded-lg border border-border bg-background px-3 text-sm focus:outline-none focus:ring-2 focus:ring-primary/40">
                  <option value="">{t('industryPlaceholder')}</option>
                  {INDUSTRIES.map(i => <option key={i.value} value={i.value}>{isZh ? i.labelZh : i.labelEn}</option>)}
                </select>
              </div>
              <div>
                <label htmlFor="onboarding-region" className="block text-xs font-semibold text-foreground mb-1.5">{t('regionPlaceholder')}</label>
                <select id="onboarding-region" name="region" value={region} onChange={e => setRegion(e.target.value)}
                  className="w-full h-11 rounded-lg border border-border bg-background px-3 text-sm focus:outline-none focus:ring-2 focus:ring-primary/40">
                  <option value="">{t('regionPlaceholder')}</option>
                  {REGIONS.map(r => <option key={r.value} value={r.value}>{isZh ? r.labelZh : r.labelEn}</option>)}
                </select>
              </div>
              <div>
                <label htmlFor="onboarding-market" className="block text-xs font-semibold text-foreground mb-1.5">{shared.pulse.qb_market}</label>
                <select id="onboarding-market" name="market" value={market} onChange={e => setSelectedMarket(e.target.value)} className={inputClass}>
                  <option value="">{shared.pulse.qb_unspecified_market}</option>
                  {PROMPT_MARKETS.map(m => <option key={m.value} value={m.value}>{isZh ? m.labelZh : m.labelEn}</option>)}
                </select>
              </div>
            </div>
            <div className="flex flex-wrap gap-3">
              <button onClick={() => setStep(continuity && stepAfterName(scannedSite, domain, scanSiteIncluded) === 3 ? 1 : 2)} className={btnBack}>{t('back')}</button>
              <button onClick={() => {
                if (continuity && !brand.trim()) { setStep(1); return }
                setStep(4)
              }} className={btnPrimary}>
                {t('continue')} <ChevronRight className="size-4" />
              </button>
            </div>
            <button onClick={() => {
              if (continuity && !brand.trim()) { setStep(1); return }
              setStep(4)
            }} className="w-full text-xs text-muted-foreground hover:text-foreground mt-3 transition">
              {t('s3Skip')}
            </button>
          </div>
        )}

        {/* ── Step 4: Brand details ── */}
        {step === 4 && (
          <fieldset className="min-w-0" aria-labelledby="onboarding-review-heading" aria-busy={loading} disabled={loading}>
            <h1 id="onboarding-review-heading" ref={stepHeadingRef} tabIndex={-1} className="text-xl font-black text-foreground mb-1 focus-visible:outline-2 focus-visible:outline-primary">{t('s4Title')}</h1>
            <p className="text-sm text-muted-foreground mb-6">
              {t('s4Subtitle')}
            </p>

            <section aria-label={recoveryCopy.summaryTitle} className="mb-4 rounded-lg border p-3 text-sm">
              <h2 className="font-semibold mb-2">{recoveryCopy.summaryTitle}</h2>
              <p>{brand} · {domain || recoveryCopy.websiteMissing}</p>
              <dl className="mt-2 space-y-1">
                {region && <div className="flex flex-wrap gap-2"><dt>{recoveryCopy.brandRegion}</dt><dd>{REGIONS.find(r => r.value === region)?.[isZh ? 'labelZh' : 'labelEn'] ?? region}</dd></div>}
                <div className="flex flex-wrap gap-2"><dt>{shared.brandAssistant.language}</dt><dd>{language === 'en' ? 'English' : language === 'zh-HK' ? '繁體中文（香港）' : recoveryCopy.contextMissing}</dd></div>
                <div className="flex flex-wrap gap-2"><dt>{shared.pulse.qb_market}</dt><dd>{PROMPT_MARKETS.find(m => m.value === market)?.[isZh ? 'labelZh' : 'labelEn'] ?? shared.pulse.qb_unspecified_market}</dd></div>
              </dl>
              <p className="mt-2">{language && market ? recoveryCopy.questionSummary : recoveryCopy.contextPending}</p>
              <p>{recoveryCopy.monitoringSeparate}</p>
              {scanChoice === 'omitted' && <p className="mt-2" role="status">{t('scanRemoved')}</p>}
            </section>
            {/* Brand description */}
            <div className="mb-4">
              <label htmlFor="onboarding-description" className="block text-xs font-semibold text-foreground mb-1.5">
                {t('descLabel')} <span className="text-muted-foreground font-normal">{t('optional')}</span>
              </label>
              <textarea
                id="onboarding-description"
                name="description"
                maxLength={4000}
                value={description}
                onChange={e => setDescription(e.target.value)}
                placeholder={t('descPlaceholder', { brand: brand || t('yourBrand') })}
                rows={3}
                className="w-full rounded-lg border border-border bg-background px-4 py-3 text-sm focus:outline-none focus:ring-2 focus:ring-primary/40 resize-none leading-relaxed"
              />
            </div>

            <div className="mb-4">
              <label htmlFor="onboarding-aliases" className="block text-sm font-semibold">{shared.brandAssistant.namesTitle}</label>
              <p id="onboarding-alias-hint" className="my-1 text-xs text-muted-foreground">{shared.brandAssistant.namesHelp}</p>
              <textarea id="onboarding-aliases" aria-describedby="onboarding-alias-hint" rows={3} value={aliasText}
                onChange={e => setAliasText(e.target.value)} className="w-full rounded-lg border border-border bg-background px-4 py-2 text-sm" />
            </div>

            {/* Competitors */}
            <div className="mb-6">
              <label htmlFor="onboarding-competitor" className="block text-xs font-semibold text-foreground mb-1.5">
                {t('competitorsLabel')} <span className="text-muted-foreground font-normal">{t('optional')}</span>
              </label>
              <p id="onboarding-competitor-hint" className="text-2xs text-muted-foreground mb-2">
                {t('competitorsHint')}{' '}
                <span aria-live="polite">{t('competitorCount', { count: competitors.length, max: MAX_COMPETITORS })}</span>
              </p>
              <p id="onboarding-competitor-domain-hint" className="text-2xs text-muted-foreground mb-2">{t('competitorDomainHint')}</p>
              <div className="flex flex-wrap gap-2 mb-2">
                <textarea rows={1}
                  id="onboarding-competitor"
                  name="competitor"
                  value={competitorInput}
                  aria-invalid={!!competitorProblem && competitorProblem !== 'websiteInvalid'}
                  aria-describedby="onboarding-competitor-hint onboarding-competitor-domain-hint onboarding-competitor-status onboarding-competitor-error"
                  onChange={e => { setCompetitorInput(e.target.value); setCompetitorProblem(null) }}
                  onKeyDown={e => {
                    // Committing a CJK candidate also fires Enter; adding the
                    // half-composed text then is a bug for zh-HK members.
                    if (e.nativeEvent.isComposing) return
                    if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); addCompetitor() }
                  }}
                  placeholder={t('competitorsPlaceholder')}
                  className="min-w-0 flex-1 basis-40 min-h-11 rounded-lg border border-border bg-background px-3 text-sm focus:outline-none focus:ring-2 focus:ring-primary/40"
                />
                <input
                  id="onboarding-competitor-domain"
                  name="competitorDomain"
                  type="url"
                  inputMode="url"
                  autoCapitalize="none"
                  spellCheck={false}
                  value={competitorDomainInput}
                  maxLength={2048}
                  aria-label={t('competitorDomainLabel')}
                  aria-describedby="onboarding-competitor-domain-hint onboarding-competitor-status onboarding-competitor-error"
                  aria-invalid={competitorProblem === 'websiteInvalid'}
                  onChange={e => { setCompetitorDomainInput(e.target.value); setCompetitorProblem(null) }}
                  onKeyDown={e => {
                    if (e.nativeEvent.isComposing) return
                    if (e.key === 'Enter') { e.preventDefault(); addCompetitor() }
                  }}
                  placeholder={t('competitorDomainPlaceholder')}
                  className="min-w-0 flex-1 basis-36 min-h-11 rounded-lg border border-border bg-background px-3 text-sm focus:outline-none focus:ring-2 focus:ring-primary/40"
                />
                <button
                  type="button"
                  onClick={addCompetitor}
                  disabled={!competitorInput.trim()}
                  className="min-h-11 px-3 rounded-lg bg-secondary text-foreground text-xs font-semibold border border-border hover:bg-muted transition disabled:opacity-40"
                >
                  {t('add')}
                </button>
              </div>
              {/* A live region that exists empty from the start, so the first
                  result is announced. Deliberately not role="status": this
                  screen already has one (the recovery notice), and two status
                  landmarks make a strict getByRole('status') ambiguous. */}
              <p id="onboarding-competitor-status" aria-live="polite" aria-atomic="true" className={`text-2xs mb-2 ${competitorMessage?.tone === 'ok' ? 'text-emerald-600 font-semibold' : competitorMessage?.tone === 'warn' ? 'text-destructive' : 'text-muted-foreground'}`}>
                {competitorMessage?.text ?? ''}
              </p>
              {competitorProblem && (
                <p id="onboarding-competitor-error" role="alert" className="text-xs text-destructive mb-2">
                  {competitorProblem === 'websiteName' ? t('competitorWebsiteName')
                    : competitorProblem === 'websiteInvalid' ? t('competitorWebsiteInvalid')
                    : competitorProblem === 'brand'
                    ? t('competitorIsBrand')
                    : competitorProblem === 'limit'
                      ? t('competitorLimit', { max: MAX_COMPETITORS })
                      : t('competitorTooLong', { max: MAX_NAME_LENGTH })}
                </p>
              )}
              {competitors.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {competitors.map(competitor => {
                    const domain = Object.hasOwn(competitorDomains, competitor) ? competitorDomains[competitor] : null
                    const check = Object.hasOwn(competitorChecks, competitor) ? competitorChecks[competitor] : null
                    const failed = check?.status === 'unreachable'
                    return (
                      <span key={competitor} className={`inline-flex max-w-full items-center gap-1 text-xs border px-2 py-1 rounded-full font-medium ${failed ? 'bg-destructive/10 text-destructive border-destructive/20' : 'bg-primary/10 text-primary border-primary/20'}`}>
                        <span className="break-all">{competitor}</span>
                        {domain && <span className="break-all opacity-70">· {domain}</span>}
                        {check && <span aria-hidden="true" className="shrink-0">{check.status === 'checking' ? '…' : check.status === 'live' ? '✓' : '⚠'}</span>}
                        {check && (
                          <span className="sr-only">
                            {check.status === 'checking' ? t('competitorCheckingShort')
                              : check.status === 'live' ? t('competitorLiveShort')
                              : check.status === 'unreachable' ? t('competitorUnreachableShort')
                              : t('competitorUncheckedShort')}
                          </span>
                        )}
                        <button type="button" onClick={() => removeCompetitor(competitor)} aria-label={t('removeCompetitor', { name: competitor })} className="shrink-0 min-h-6 min-w-6 inline-flex items-center justify-center hover:text-destructive transition">
                          <X className="size-2.5" />
                        </button>
                      </span>
                    )
                  })}
                </div>
              )}
            </div>

            {recoveredReady && <p role="status" className="text-sm mb-4">{recoveryCopy.reconciledReady}</p>}
            {brandLimit && <div className="mb-4"><UpgradeCard title={(lang === 'zh-HK' ? zh : en).dashboard.upgrade.brandLimitTitle} body={(lang === 'zh-HK' ? zh : en).dashboard.upgrade.brandLimitShort} cta={(lang === 'zh-HK' ? zh : en).dashboard.upgrade.cta} href={`/${lang}/pricing`} /></div>}
            {(error || scanError) && <p role="alert" className="text-destructive text-sm mb-4">{error || scanError}</p>}
            {(scanError || error === t('errors.scanSiteMismatch') || error === t('errors.scanConflict')) && <button type="button" className={`${btnBack} mb-3 w-full`} onClick={() => {
              setScanChoice('omitted')
              setError('')
              setScanSiteConflict(false)
              setConfirmedScanId(null)
            }}>{t('removeScan')}</button>}
            {(error === recoveryCopy.cacheUnavailable || error === t('errors.competitorsChanged') || error === t('errors.scanConflict')) && <a href={clientId && clientVerified ? `/${lang}/dashboard/${clientId}` : `/${lang}/dashboard`} className={btnBack}>{recoveryCopy.reviewBrands}</a>}

            <div className="flex flex-wrap gap-3">
              <button onClick={() => setStep(3)} className={btnBack}>{t('back')}</button>
              <button onClick={() => needsQuestionContext ? setStep(3) : void complete()} disabled={loading || recoveredReady || (continuity && !brand.trim())} className={`${btnPrimary} disabled:opacity-60`}>
                {loading ? t('settingUp') : needsQuestionContext ? t('chooseContext') : partial ? t('retrySeed') : t('goToDashboard')}
                {!loading && <ChevronRight className="size-4" />}
              </button>
            </div>
            {(partial || recoveredReady) && clientId && clientVerified && <button type="button" onClick={() => navigateToWorkspace(clientId, partial, confirmedScanId)} className={`${btnBack} mt-3 w-full`}>{t('openWorkspace')}</button>}
            {!partial && !recoveredReady && <button type="button" onClick={() => void complete(true)} disabled={loading || (continuity && !brand.trim())} className="mt-2 min-h-11 w-full rounded-lg text-sm text-muted-foreground underline underline-offset-4 hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-60">
              {t('s4Skip')}
            </button>}
          </fieldset>
        )}

      </div>
      </main>
    </>
  )
}
