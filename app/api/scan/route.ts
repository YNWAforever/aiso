import { after, NextRequest, NextResponse } from 'next/server'
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

// Core checks
import { checkRobots }         from '@/lib/checks/robots'
import { checkLlmsTxt }        from '@/lib/checks/llmsTxt'
import { checkBotAccess }      from '@/lib/checks/botAccess'
import { checkStructuredData } from '@/lib/checks/structuredData'
import { checkExtractability } from '@/lib/checks/extractability'
// Extended checks
import { checkLlmsFullTxt }    from '@/lib/checks/llmsFullTxt'
import { checkMcpCard }        from '@/lib/checks/mcpCard'
import { checkSitemap }        from '@/lib/checks/sitemap'
import { checkMetaDescription } from '@/lib/checks/metaDescription'
import { checkHeadingStructure } from '@/lib/checks/headingStructure'
import { checkFaqDetection }   from '@/lib/checks/faqDetection'
import { checkCanonical }      from '@/lib/checks/canonical'
import { checkServerText }     from '@/lib/checks/serverText'
import { checkInternalLinks }  from '@/lib/checks/internalLinks'
import { checkEntitySignals }  from '@/lib/checks/entitySignals'
import { checkContentFreshness } from '@/lib/checks/contentFreshness'
// GEO checks
import { checkCitationDensity }  from '@/lib/checks/citationDensity'
import { checkFactualDensity }   from '@/lib/checks/factualDensity'
import { checkTopicalAuthority } from '@/lib/checks/topicalAuthority'
import { checkChunkability }     from '@/lib/checks/chunkability'

import { db }               from '@/lib/db'
import { getProfile }       from '@/lib/auth'
import { type AgentRequirements } from '@/lib/agents'
import { generateImprove } from '@/lib/agents/generate'
import { resolveCommercialEntitlement } from '@/lib/tier'
import { fetchPublicUrl, PublicUrlError } from '@/lib/security/public-url'
import { consumePublicScanRateLimit, rateLimitHeaders } from '@/lib/security/public-scan-rate-limit'
import { parseSitemapUrls } from '@/lib/security/sitemap-urls'
import { consumeAuthenticatedScanQuota, authenticatedScanQuotaHeaders, releaseAuthenticatedScanQuota } from '@/lib/security/authenticated-scan-quota'
import { GEO_PTS, assignGrade, calculateScore, calculateGeoScore, capScore } from '@/lib/scoring'
import { calculatePillarScores } from '@/lib/pillar-scores'
import { buildScanEvidence, CHECK_VERSIONS, type EvidenceCheckKey } from '@/lib/scan-evidence'
import { createScanEvidenceCapture } from '@/lib/scan-evidence-capture'
import { fetchSitemapPageUrls } from '@/lib/sitemap-fetch'

const IPV4 = /^(?:\d{1,3}\.){3}\d{1,3}$/
const TLD = /^(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$/i

/**
 * Whether a hostname can name a public website at all: an IP literal, or a
 * dotted name with no empty label and an alphabetic (or punycode) TLD. This is
 * a shape check only; whether the address is public is fetchPublicUrl's job.
 */
function isScannableHost(hostname: string): boolean {
  if (IPV4.test(hostname) || hostname.startsWith('[')) return true
  // A fully qualified name may end in one dot ("example.com.").
  const labels = (hostname.endsWith('.') ? hostname.slice(0, -1) : hostname).split('.')
  return labels.length >= 2 && labels.every(Boolean) && TLD.test(labels[labels.length - 1]!)
}
import type { ScanResults } from '@/lib/types'
import { normalizeScanUrl, readScanRegion } from '@/lib/scan-input'
import { readIndustry } from '@/lib/onboarding/industry'
import { assessTrustSignals } from '@/lib/trust-signals'

// Re-exported for existing tests that import scoring from this route
export { assignGrade, calculateScore, calculateGeoScore }

export async function POST(req: NextRequest) {
  let body: unknown
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }

  const { url, industry, region, sitemapUrls, clientId: requestedClientId } =
    body as Record<string, unknown>
  if (!url || typeof url !== 'string') {
    return NextResponse.json({ error: 'Invalid URL' }, { status: 400 })
  }

  let requestedUrl: string
  let baseUrl: string
  let domain: string
  try {
    requestedUrl = normalizeScanUrl(url)
    const parsed = new URL(requestedUrl)
    if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || parsed.username || parsed.password) {
      return NextResponse.json({ error: 'URL must use HTTP or HTTPS without credentials' }, { status: 400 })
    }
    baseUrl = parsed.origin
    domain = parsed.hostname
  } catch {
    return NextResponse.json({ error: 'Invalid URL format' }, { status: 400 })
  }
  // A host that can never be a public website ("not-a-valid-url") is refused
  // here, before any rate limit or quota is spent. It used to reach the page
  // fetch, fail DNS, degrade every check and be saved with a grade.
  if (!isScannableHost(domain)) {
    return NextResponse.json({ error: 'Invalid URL format' }, { status: 400 })
  }

  // Validated here, at the trust boundary, rather than where it is consumed:
  // everything between this point and the GEO batch — the session lookup, the
  // client-ownership query, rate-limit consumption, the blocking page fetch —
  // is work a malformed body should never buy. These URLs also reach an LLM
  // prompt in checkTopicalAuthority, on a route anonymous callers can reach.
  const parsedSitemapUrls = parseSitemapUrls(sitemapUrls)
  if (!parsedSitemapUrls.ok) {
    return NextResponse.json({ error: 'Invalid sitemapUrls' }, { status: 400 })
  }

  const industryInput = typeof industry === 'string' ? industry.trim() : industry
  const regionInput = typeof region === 'string' ? region.trim() : region
  const geoIndustry = industryInput == null || industryInput === '' ? 'general_b2c' : readIndustry(industryInput)
  const geoRegion = regionInput == null || regionInput === '' ? 'global' : readScanRegion(regionInput)
  if (!geoIndustry || !geoRegion) {
    return NextResponse.json({ error: 'Invalid scan context' }, { status: 400 })
  }

  let profile: Awaited<ReturnType<typeof getProfile>> = null
  let profileLookupFailed = false
  try {
    profile = await getProfile()
  } catch (error) {
    profileLookupFailed = true
    console.error('[scan] authentication lookup failed:', (error as Error)?.message ?? String(error))
  }
  if (profileLookupFailed) {
    return NextResponse.json({ error: 'Authentication service unavailable' }, { status: 503 })
  }

  type OwnedClient = {
    id: string
    webhook_url: string | null
    brand_name: string | null
  }
  const sql = db()
  let ownedClient: OwnedClient | null = null
  if (requestedClientId !== undefined && requestedClientId !== null && requestedClientId !== '') {
    if (typeof requestedClientId !== 'string') {
      return NextResponse.json({ error: 'Invalid clientId' }, { status: 400 })
    }
    if (!profile) {
      return NextResponse.json({ error: 'Authentication required' }, { status: 401 })
    }

    try {
      const rows = await sql`
        select id, webhook_url, brand_name
        from clients
        where id = ${requestedClientId} and account_id = ${profile.account_id}
        limit 1
      `
      const clientRow = rows[0] as OwnedClient | undefined
      if (!clientRow) return NextResponse.json({ error: 'Client not found' }, { status: 404 })
      ownedClient = clientRow
    } catch (error) {
      console.error('[scan] client ownership verification failed:', (error as Error)?.message ?? String(error))
      return NextResponse.json({ error: 'Client lookup failed' }, { status: 500 })
    }
  }

  if (!process.env.DATABASE_URL) {
    console.error('[scan] DATABASE_URL is not configured')
    return NextResponse.json({ error: 'Server misconfiguration: missing DATABASE_URL' }, { status: 500 })
  }

  const entitlement = resolveCommercialEntitlement(profile?.accounts)
  let scanHeaders: Headers | undefined
  let reservation: { accountId: string; resetAt: number } | null = null
  if (!profile || (entitlement.plan === 'free' && !ownedClient)) {
    try {
      const decision = await consumePublicScanRateLimit(req)
      scanHeaders = rateLimitHeaders(decision)
      if (!decision.allowed) {
        return NextResponse.json(
          { error: 'Too many scan requests. Please try again later.' },
          { status: 429, headers: scanHeaders },
        )
      }
    } catch (error) {
      console.error('[scan] durable rate limiter failed:', (error as Error)?.message ?? String(error))
      return NextResponse.json({ error: 'Public scan temporarily unavailable' }, { status: 503 })
    }
  } else if (entitlement.plan === 'free') {
    return NextResponse.json({ error: 'AUTHENTICATED_SCAN_UPGRADE_REQUIRED' }, { status: 403 })
  } else if (entitlement.monthlyScanLimit !== null) {
    try {
      const decision = await consumeAuthenticatedScanQuota(profile.account_id)
      scanHeaders = authenticatedScanQuotaHeaders(decision)
      if (!decision.allowed) {
        return NextResponse.json(
          { error: 'AUTHENTICATED_SCAN_LIMIT_REACHED' },
          { status: 429, headers: scanHeaders },
        )
      }
      reservation = { accountId: profile.account_id, resetAt: decision.resetAt }
    } catch (error) {
      console.error('[scan] authenticated quota failed:', (error as Error)?.message ?? String(error))
      return NextResponse.json({ error: 'Authenticated scan quota unavailable' }, { status: 503 })
    }
  }

  const account_id = profile?.account_id ?? null
  const clientId = ownedClient?.id

  // Fetch page HTML once — shared by extended checks + GEO checks.
  // The reusable boundary validates DNS and every redirect hop.
  const capture = createScanEvidenceCapture(fetchPublicUrl)
  // Nothing is saved on any refusal below, so the monthly scan it spent is
  // given back. A failed refund is logged, not surfaced: the refusal is still
  // the true answer.
  const refuse = async (error: string, status: number) => {
    if (reservation) {
      try {
        const remaining = await releaseAuthenticatedScanQuota(reservation.accountId, reservation.resetAt)
        scanHeaders = authenticatedScanQuotaHeaders({ allowed: true, remaining, resetAt: reservation.resetAt })
      } catch (releaseError) {
        console.error('[scan] quota refund failed:', (releaseError as Error)?.name ?? 'Error')
      }
    }
    return NextResponse.json({ error }, { status, headers: scanHeaders })
  }
  let html = ''
  let htmlRes: Response
  try {
    htmlRes = await capture.forCheck('page')(baseUrl, {
      headers: { 'User-Agent': 'FimmickAISO/1.0' },
      signal: AbortSignal.timeout(15_000),
    })
  } catch (error) {
    if (error instanceof PublicUrlError) {
      return error.code === 'UNSAFE_URL'
        ? refuse('URL must resolve to a public HTTP or HTTPS address', 400)
        : refuse('SCAN_PAGE_UNAVAILABLE', 502)
    }
    // No HTTP response at all (DNS failure, refused connection, timeout): there
    // is no site to assess, so nothing is graded or saved.
    console.error('[scan] page unreachable:', (error as Error)?.name ?? 'Error')
    return refuse('SCAN_UNREACHABLE', 422)
  }
  // An access denial (401/403/429) is still scanned: refusing the scanner is
  // exactly what the bot-access check exists to report. Any other failed
  // status, a non-HTML body or an empty page gives no basis for scoring
  // content, so nothing is graded or saved.
  const accessDenied = [401, 403, 429].includes(htmlRes.status)
  const contentType = htmlRes.headers.get('content-type')?.split(';')[0].trim().toLowerCase()
  if (!accessDenied && (!htmlRes.ok
    || (contentType && !['text/html', 'application/xhtml+xml', 'text/plain'].includes(contentType)))) {
    return refuse('SCAN_PAGE_UNAVAILABLE', 502)
  }
  if (!accessDenied) {
    try {
      html = await htmlRes.text()
    } catch {
      return refuse('SCAN_PAGE_UNAVAILABLE', 502)
    }
    if (!html.trim()) return refuse('SCAN_PAGE_UNAVAILABLE', 502)
  }

  // Run all 16 checks (5 core + 11 extended) in parallel
  const [c1, c2, c3, c4, c5, c6, c7, c8, c9, c10, c11, c12, c13, c14, c15, c16] =
    await Promise.allSettled([
      // Core (URL-fetch)
      checkRobots(baseUrl, capture.forCheck('c1_robots')),
      checkLlmsTxt(baseUrl, capture.forCheck('c2_llms_txt')),
      checkBotAccess(baseUrl, capture.forCheck('c3_bot_access')),
      checkStructuredData(baseUrl, capture.forCheck('c4_structured_data')),
      checkExtractability(baseUrl, capture.forCheck('c5_extractability')),
      // Extended — URL-fetch
      checkLlmsFullTxt(baseUrl, capture.forCheck('c6_llms_full_txt')),
      checkMcpCard(baseUrl, html, capture.forCheck('c7_mcp_card')),
      checkSitemap(baseUrl, capture.forCheck('c8_sitemap')),
      // Run each parser inside its promise so a synchronous exception affects only that check.
      Promise.resolve().then(() => checkMetaDescription(html, baseUrl)),
      Promise.resolve().then(() => checkHeadingStructure(html, baseUrl)),
      Promise.resolve().then(() => checkFaqDetection(html, baseUrl)),
      Promise.resolve().then(() => checkCanonical(html, baseUrl)),
      Promise.resolve().then(() => checkServerText(html, baseUrl)),
      Promise.resolve().then(() => checkInternalLinks(html, baseUrl)),
      Promise.resolve().then(() => checkEntitySignals(html, baseUrl)),
      Promise.resolve().then(() => checkContentFreshness(html, baseUrl)),
    ])

  const err = { status: 'fail' as const, message: 'check_error' }
  const get = <T>(r: PromiseSettledResult<T>, fallback: T): T =>
    r.status === 'fulfilled' ? r.value : fallback

  const coreResults = {
    c1_robots:          get(c1,  err),
    c2_llms_txt:        get(c2,  err),
    c3_bot_access:      get(c3,  err),
    c4_structured_data: get(c4,  err),
    c5_extractability:  get(c5,  err),
  }
  const extResults = {
    c6_llms_full_txt:   get(c6,  err),
    c7_mcp_card:        get(c7,  err),
    c8_sitemap:         get(c8,  err),
    c9_meta_desc:       get(c9,  err),
    c10_headings:       get(c10, err),
    c11_faq:            get(c11, err),
    c12_canonical:      get(c12, err),
    c13_render:         get(c13, err),
    c14_internal_links: get(c14, err),
    c15_entity:         get(c15, err),
    c16_freshness:      get(c16, err),
  }

  const results: ScanResults = { ...coreResults, ...extResults }

  const score = calculateScore(results)   // 0–75 before GEO

  const geoContext  = { industry: geoIndustry, region: geoRegion, clientId: clientId }

  // Fetch sitemap URLs for c19 (Topical Authority) — reuse caller-supplied list or fetch /sitemap.xml
  let sitemapUrlsForGeo: string[] = parsedSitemapUrls.urls
  if (!sitemapUrlsForGeo.length) {
    try {
      // Follows a sitemap index one level, within the same 8s budget.
      sitemapUrlsForGeo = await fetchSitemapPageUrls(capture.forCheck('sitemap'), baseUrl, { timeoutMs: 8_000 })
    } catch { capture.failedRead('sitemap') /* sitemap unavailable — c19 reports it unassessable */ }
  }

  const geoDetails: Record<string, unknown> = {}

  // Resolve homepage links only when the fetch receipt confirms the input root.
  const homepageTarget = capture.observations.find(observation => observation.check === 'page')?.target
  const topicalHomepageHtml = homepageTarget?.origin === baseUrl && !homepageTarget.originNormalized ? html : ''
  const [c17, c18, c19, c20] = await Promise.allSettled([
    checkCitationDensity(html, baseUrl, geoContext),
    checkFactualDensity(html, geoContext),
    checkTopicalAuthority(sitemapUrlsForGeo, clientId ?? '', geoContext.industry, {
      baseUrl, homepageHtml: topicalHomepageHtml, fetcher: capture.forCheck('c19_topical_authority'),
    }),
    checkChunkability(html, geoContext),
  ])

  // Settle-with-fallback first, same pattern as coreResults/extResults above —
  // scoring and geoDetails extraction then both read from the same finished object.
  const geoResults = {
    c17_citation_density:  get(c17, err),
    c18_factual_density:   get(c18, err),
    c19_topical_authority: get(c19, err),
    c20_chunkability:      get(c20, err),
  }

  const geoScore = calculateGeoScore(geoResults)

  for (const key of Object.keys(GEO_PTS) as Array<keyof typeof GEO_PTS>) {
    const r = geoResults[key]
    // Store both the CheckResult (for status/message) and the rich geoDetails under named keys
    // The diagnostic is kept so readers of the stored result (computeImpact's
    // quick wins) know a check could not measure, as calculateGeoScore did here.
    geoDetails[key] = {
      status: r.status, message: r.message, details: (r as { details?: unknown }).details,
      ...(r.diagnostic ? { diagnostic: r.diagnostic } : {}),
    }
    if ('geoDetails' in r && r.geoDetails) {
      geoDetails[`${key}_data`] = r.geoDetails
    }
  }

  // The access diagnostic has a result ID, but an HTTP denial cannot establish a website grade.
  const totalScore = accessDenied ? null : capScore(score + geoScore)
  const grade = totalScore === null ? null : assignGrade(totalScore)

  // Dashboard behavior is enabled only for the already verified owned client.
  const isDashboardScan = !!ownedClient
  const agentRequirements: AgentRequirements = {
    agent_recs: entitlement.features.agent_recs,
    agent_progress: entitlement.features.agent_progress,
    agent_competitors: entitlement.features.agent_competitors,
  }
  const queueAgentAnalysis = isDashboardScan && !accessDenied
    && Object.values(agentRequirements).some(Boolean)

  let scanId: string
  try {
    // Trust signals are a diagnostic outside the score (lib/trust-signals.ts):
    // computed from the page already fetched, after scoring, so they cannot
    // move a grade. Omitted when there is no page body to read.
    const combinedResults = {
      ...results,
      ...geoDetails,
      ...(queueAgentAnalysis ? { _agent_requirements: agentRequirements } : {}),
      ...(html.trim() ? { trust_signals: assessTrustSignals(html, baseUrl) } : {}),
    }
    const evidence = buildScanEvidence({
      requestedUrl,
      evaluatedUrl: baseUrl, industry: geoIndustry, region: geoRegion,
      sitemapSource: parsedSitemapUrls.urls.length ? 'caller' : 'fetched',
      checks: capture.checks([c1,c2,c3,c4,c5,c6,c7,c8,c9,c10,c11,c12,c13,c14,c15,c16,c17,c18,c19,c20], Object.keys(CHECK_VERSIONS) as EvidenceCheckKey[]),
      observations: capture.observations, limited: capture.limited, collectedAt: new Date().toISOString(),
    })
    const pillarScores = calculatePillarScores(combinedResults, evidence.checks)
    const rows = await sql`
      insert into scans (url, domain, score, results, industry, region, grade, account_id, agent_status, client_id)
      values (${baseUrl}, ${domain}, ${totalScore},
              ${JSON.stringify({ ...combinedResults, pillarScores, evidence })}::jsonb,
              ${geoIndustry}, ${geoRegion}, ${grade}, ${account_id},
              ${queueAgentAnalysis ? 'pending' : null}, ${clientId ?? null})
      returning id
    `
    const inserted = rows[0] as { id: string } | undefined
    if (!inserted) return refuse('Insert returned no data', 500)
    scanId = inserted.id
  } catch (dbErr) {
    console.error('[scan] DB insert failed:', (dbErr as Error)?.message ?? String(dbErr))
    return NextResponse.json({ error: 'Database error — check Neon configuration' }, { status: 500 })
  }

  // Exactly one producer owns the entitled scan: the configured webhook, or
  // the native grounded producer. Both recover against this retained scan ID.
  if (queueAgentAnalysis && ownedClient?.webhook_url) {
    const webhookUrl = ownedClient.webhook_url
    const platforms = entitlement.features.platform_access

    try {
      await sql`update scans set agent_platforms = ${platforms} where id = ${scanId} and account_id = ${account_id}`
    } catch { /* non-fatal — webhook payload still carries platforms */ }

    const dispatch = async () => {
      try {
        await fetchPublicUrl(webhookUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            clientId,
            brandName: ownedClient.brand_name ?? '',
            domain,
            industry: geoIndustry,
            scanId,
            score: totalScore,
            grade,
            platforms,
            agentRequirements,
            results: { ...results, ...geoDetails },
          }),
          signal: AbortSignal.timeout(5_000),
        })
      } catch (error) {
        console.error('[scan] webhook trigger failed:', error)
      }
    }

    try {
      after(dispatch)
    } catch (error) {
      console.error('[scan] webhook scheduling failed:', error)
      await dispatch()
    }
  } else if (queueAgentAnalysis && ownedClient && account_id) {
    const dispatch = async () => {
      await generateImprove({ accountId: account_id, clientId: ownedClient.id, scanId })
    }
    try { after(dispatch) } catch {
      // Direct fallback is still fenced by the same persisted native claim.
      await dispatch()
    }
  }

  // Schedule summary processing after the response so serverless runtimes keep it alive.
  const n8nWebhook = process.env.N8N_SCAN_WEBHOOK_URL
  const n8nSecret = process.env.N8N_SCAN_WEBHOOK_SECRET
  const secureN8nWebhook = !!n8nWebhook && URL.canParse(n8nWebhook) && new URL(n8nWebhook).protocol === 'https:'
  if (n8nWebhook && !secureN8nWebhook) {
    console.error('[scan] n8n dispatch disabled: N8N_SCAN_WEBHOOK_URL must be a valid HTTPS URL')
  }
  if (n8nWebhook && (!n8nSecret || n8nSecret.length < 32)) {
    console.error('[scan] n8n dispatch disabled: N8N_SCAN_WEBHOOK_SECRET must be at least 32 characters')
  }
  if (!accessDenied && n8nWebhook && secureN8nWebhook && n8nSecret && n8nSecret.length >= 32) {
    const dispatch = async () => {
      try {
        await fetch(n8nWebhook, {
          method: 'POST',
          // Never forward the shared credential through an HTTP redirect.
          redirect: 'error',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${n8nSecret}` },
          body: JSON.stringify({
            scanId,
            clientId: clientId ?? null,
            domain,
            score: totalScore,
            grade,
            results: { ...results, ...geoDetails },
          }),
          signal: AbortSignal.timeout(5_000),
        })
      } catch (error) {
        console.error('[scan] n8n webhook failed:', error instanceof Error ? error.name : 'Error')
      }
    }

    try {
      after(dispatch)
    } catch (error) {
      console.error('[scan] n8n webhook scheduling failed:', error)
      await dispatch()
    }
  }

  return NextResponse.json(
    { id: scanId, score: totalScore, grade },
    { headers: scanHeaders },
  )
}
