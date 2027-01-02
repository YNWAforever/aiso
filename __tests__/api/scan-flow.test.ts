/**
 * TDD: Full scan flow
 * Tests the complete path: POST /api/scan → score → DB insert → n8n webhook fire
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { NextRequest } from 'next/server'
import { checkRobots } from '@/lib/checks/robots'
import { ScanSummary } from '@/components/dashboard/ScanSummary'
import { readScanEvidence } from '@/lib/scan-evidence'
import { topicalAuthorityState } from '@/lib/topical-authority-evidence'
import { C19_HOMEPAGE, C19_MODEL_CLUSTERS, C19_ORIGIN, C19_SITEMAP, C19_URLS, c19Page } from '../fixtures/c19-site'
import { renderWithIntl } from '../helpers/intl'

// Set required env vars before any module is loaded
process.env.DATABASE_URL = 'postgresql://test:test@localhost:5432/test'

const dbState = vi.hoisted(() => ({ insertValues: [] as unknown[], failInsert: false }))
const afterState = vi.hoisted(() => ({ callbacks: [] as Array<() => Promise<void> | void> }))
vi.mock('next/server', async importOriginal => ({
  ...(await importOriginal<typeof import('next/server')>()),
  after: (callback: () => Promise<void> | void) => { afterState.callbacks.push(callback) },
}))

// ── Mocks ───────────────────────────────────────────────────────
// Mock all 20 checks to return known values
vi.mock('@/lib/checks/robots',          () => ({ checkRobots:          vi.fn().mockResolvedValue({
  status: 'pass',
  message: 'robots_ai_allowed',
  raw: 'PRIVATE_RAW_SENTINEL',
  details: {
    private: 'PRIVATE_DETAIL_SENTINEL',
    url: 'https://private.example.test/internal',
  },
}) }))
vi.mock('@/lib/checks/llmsTxt',         () => ({ checkLlmsTxt:         vi.fn().mockResolvedValue({ status: 'fail', message: 'llms_txt_missing' }) }))
vi.mock('@/lib/checks/botAccess',       () => ({ checkBotAccess:       vi.fn().mockResolvedValue({ status: 'pass', message: 'bots_all_accessible' }) }))
vi.mock('@/lib/checks/structuredData',  () => ({ checkStructuredData:  vi.fn().mockResolvedValue({ status: 'warn', message: 'structured_data_found' }) }))
vi.mock('@/lib/checks/extractability',  () => ({ checkExtractability:  vi.fn().mockResolvedValue({ status: 'pass', message: 'extractability_good' }) }))
vi.mock('@/lib/checks/llmsFullTxt',     () => ({ checkLlmsFullTxt:     vi.fn().mockResolvedValue({ status: 'fail', message: 'llms_full_txt_missing' }) }))
vi.mock('@/lib/checks/mcpCard',         () => ({ checkMcpCard:         vi.fn().mockResolvedValue({ status: 'fail', message: 'mcp_card_missing' }) }))
vi.mock('@/lib/checks/sitemap',         () => ({ checkSitemap:         vi.fn().mockResolvedValue({ status: 'pass', message: 'sitemap_found' }) }))
vi.mock('@/lib/checks/metaDescription', () => ({ checkMetaDescription: vi.fn().mockResolvedValue({ status: 'pass', message: 'meta_desc_good' }) }))
vi.mock('@/lib/checks/headingStructure',() => ({ checkHeadingStructure:vi.fn().mockResolvedValue({ status: 'pass', message: 'headings_ok' }) }))
vi.mock('@/lib/checks/faqDetection',    () => ({ checkFaqDetection:    vi.fn().mockResolvedValue({ status: 'fail', message: 'faq_missing' }) }))
vi.mock('@/lib/checks/canonical',       () => ({ checkCanonical:       vi.fn().mockResolvedValue({ status: 'pass', message: 'canonical_ok' }) }))
vi.mock('@/lib/checks/serverText',      () => ({ checkServerText:      vi.fn().mockResolvedValue({ status: 'pass', message: 'render_ok' }) }))
vi.mock('@/lib/checks/internalLinks',   () => ({ checkInternalLinks:   vi.fn().mockResolvedValue({ status: 'warn', message: 'links_few' }) }))
vi.mock('@/lib/checks/entitySignals',   () => ({ checkEntitySignals:   vi.fn().mockResolvedValue({ status: 'pass', message: 'entities_ok' }) }))
vi.mock('@/lib/checks/contentFreshness',() => ({ checkContentFreshness:vi.fn().mockResolvedValue({ status: 'pass', message: 'fresh_ok' }) }))
vi.mock('@/lib/checks/citationDensity', () => ({ checkCitationDensity: vi.fn().mockResolvedValue({ status: 'pass', message: 'citations_good', details: { qualityScore: 75, authorityBreakdown: { tier1: 2, tier2: 3 } } }) }))
vi.mock('@/lib/checks/factualDensity',  () => ({ checkFactualDensity:  vi.fn().mockResolvedValue({ status: 'warn', message: 'factual_low', details: { qualityScore: 40 } }) }))
vi.mock('@/lib/checks/topicalAuthority',() => ({ checkTopicalAuthority:vi.fn().mockResolvedValue({ status: 'pass', message: 'authority_ok', details: { topicalCoverageScore: 70, totalClusters: 3 } }) }))
vi.mock('@/lib/checks/chunkability',    () => ({ checkChunkability:    vi.fn().mockResolvedValue({ status: 'pass', message: 'chunks_ok', details: { optimalChunkRatio: 0.7, totalChunks: 12 } }) }))
vi.mock('@/lib/openrouter', () => ({ callOpenRouter: vi.fn() }))

// Tagged-template SQL mock for the Neon client — the scan insert returns the new row id
vi.mock('@/lib/db', () => {
  const sql = async (strings: TemplateStringsArray, ...values: unknown[]) => {
    const q = Array.from(strings).join(' ')
    if (/insert into scans/i.test(q)) {
      if (dbState.failInsert) throw new Error('mock database write failure')
      dbState.insertValues = values
      return [{ id: 'scan-abc' }]
    }
    return []
  }
  return { db: () => sql }
})


vi.mock('@/lib/security/public-url', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/security/public-url')>()),
  fetchPublicUrl: (input: string | URL | Request, init?: RequestInit) => fetch(input, init),
}))
vi.mock('@/lib/security/public-scan-rate-limit', () => ({
  consumePublicScanRateLimit: vi.fn().mockResolvedValue({ allowed: true, remaining: 4, resetAt: 2_000_000_000 }),
  rateLimitHeaders: () => new Headers({
    'RateLimit-Limit': '5',
    'RateLimit-Remaining': '4',
    'RateLimit-Reset': '2000000000',
  }),
}))

vi.mock('@/lib/auth', () => ({
  getProfile: vi.fn().mockResolvedValue(null), // anonymous scan
}))

// Track fetch calls (for n8n webhook)
const fetchMock = vi.fn().mockResolvedValue(new Response('ok', { status: 200 }))

// ── Tests ────────────────────────────────────────────────────────
describe('POST /api/scan — full scan flow', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock)
    // Clear call history only — don't wipe mock implementations
    fetchMock.mockClear()
    fetchMock.mockResolvedValue(new Response('ok', { status: 200 }))

    afterState.callbacks.length = 0
    dbState.insertValues = []
    dbState.failInsert = false
    vi.mocked(checkRobots).mockClear()
  })

  it.each(['network', 'http-error', 'empty', 'json'])('does not score or save a scan when origin collection fails: %s', async mode => {
    if (mode === 'network') fetchMock.mockRejectedValueOnce(new Error('private network diagnostics'))
    else fetchMock.mockResolvedValueOnce(new Response(mode === 'empty' ? '  ' : 'upstream response', {
      status: mode === 'http-error' ? 503 : 200,
      headers: { 'content-type': mode === 'json' ? 'application/json' : 'text/html' },
    }))
    const { POST } = await import('@/app/api/scan/route')
    const res = await POST(new NextRequest('http://localhost/api/scan', {
      method: 'POST', body: JSON.stringify({ url: 'https://example.com' }),
      headers: { 'content-type': 'application/json' },
    }))
    // No HTTP response at all keeps #70's live contract (422, "could not reach");
    // a response that is not a usable page is #69's 502.
    const expected = mode === 'network' ? { status: 422, error: 'SCAN_UNREACHABLE' } : { status: 502, error: 'SCAN_PAGE_UNAVAILABLE' }
    expect(res.status).toBe(expected.status)
    expect(await res.json()).toEqual({ error: expected.error })
    expect(dbState.insertValues).toEqual([])
    expect(checkRobots).not.toHaveBeenCalled()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('returns 400 when URL is missing', async () => {
    const { POST } = await import('@/app/api/scan/route')
    const req = new NextRequest('http://localhost/api/scan', {
      method: 'POST',
      body: JSON.stringify({}),
      headers: { 'Content-Type': 'application/json' },
    })
    const res = await POST(req)
    expect(res.status).toBe(400)
    const json = await res.json()
    expect(json.error).toMatch(/url/i)
  })

  it('returns 400 for malformed JSON', async () => {
    const { POST } = await import('@/app/api/scan/route')
    const req = new NextRequest('http://localhost/api/scan', {
      method: 'POST',
      body: '{"url":',
      headers: { 'Content-Type': 'application/json' },
    })

    const res = await POST(req)

    expect(res.status).toBe(400)
    await expect(res.json()).resolves.toEqual({ error: 'Invalid JSON body' })
  })

  it('returns scan id, score, and grade on success', async () => {
    const { POST } = await import('@/app/api/scan/route')
    const req = new NextRequest('http://localhost/api/scan', {
      method: 'POST',
      body: JSON.stringify({ url: 'https://example.com' }),
      headers: { 'Content-Type': 'application/json' },
    })
    const res = await POST(req)
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json).toHaveProperty('id', 'scan-abc')
    expect(json).toHaveProperty('score')
    expect(json).toHaveProperty('grade')
    expect(typeof json.score).toBe('number')
    expect(json.score).toBeGreaterThanOrEqual(0)
    expect(json.score).toBeLessThanOrEqual(100)
  })

  it('grade is A+ for score >= 90', async () => {
    const { assignGrade } = await import('@/app/api/scan/route')
    expect(assignGrade(95)).toBe('A+')
    expect(assignGrade(90)).toBe('A+')
  })

  it('grade is A for score 80-89', async () => {
    const { assignGrade } = await import('@/app/api/scan/route')
    expect(assignGrade(85)).toBe('A')
    expect(assignGrade(80)).toBe('A')
  })

  it('grade is F for score < 30', async () => {
    const { assignGrade } = await import('@/app/api/scan/route')
    expect(assignGrade(0)).toBe('F')
    expect(assignGrade(29)).toBe('F')
  })

  it('fires n8n webhook after scan is saved when N8N_SCAN_WEBHOOK_URL is set', async () => {
    // Set env var before the POST call — the route reads it at call time
    process.env.N8N_SCAN_WEBHOOK_URL = 'https://n8n.example.com/webhook/aiso-scan'
    process.env.N8N_SCAN_WEBHOOK_SECRET = 'synthetic-webhook-secret-for-tests-000001'
    const { POST } = await import('@/app/api/scan/route')
    const req = new NextRequest('http://localhost/api/scan', {
      method: 'POST',
      body: JSON.stringify({ url: 'https://example.com' }),
      headers: { 'Content-Type': 'application/json' },
    })
    const response = await POST(req)
    expect(response.status).toBe(200)
    expect(afterState.callbacks).toHaveLength(1)
    await afterState.callbacks[0]!()
    // Find any fetch call to the n8n URL
    const webhookCall = fetchMock.mock.calls.find(
      ([url]) => typeof url === 'string' && (url as string).includes('n8n.example.com')
    )
    expect(webhookCall).toBeDefined()
    const [, opts] = webhookCall!
    expect(new Headers((opts as RequestInit).headers).get('authorization')).toBe('Bearer synthetic-webhook-secret-for-tests-000001')
    expect((opts as RequestInit).redirect).toBe('error')
    const body = JSON.parse((opts as RequestInit).body as string)
    expect(body).toHaveProperty('scanId')
    expect(body).toHaveProperty('score')
    expect(body).toHaveProperty('grade')
    expect(body.results).not.toHaveProperty('evidence')
    delete process.env.N8N_SCAN_WEBHOOK_URL
    delete process.env.N8N_SCAN_WEBHOOK_SECRET
  })

  it.each([undefined, '', 'too-short'])('does not schedule an unauthenticated n8n dispatch with secret %s', async secret => {
    vi.stubEnv('N8N_SCAN_WEBHOOK_URL', 'https://n8n.example.com/webhook/aiso-scan')
    vi.stubEnv('N8N_SCAN_WEBHOOK_SECRET', secret)
    try {
      const { POST } = await import('@/app/api/scan/route')
      const response = await POST(new NextRequest('http://localhost/api/scan', {
        method: 'POST', body: JSON.stringify({ url: 'https://example.com' }),
        headers: { 'Content-Type': 'application/json' },
      }))
      expect(response.status).toBe(200)
      expect(afterState.callbacks).toHaveLength(0)
      expect(fetchMock.mock.calls.some(([url]) => String(url).includes('n8n.example.com'))).toBe(false)
    } finally { vi.unstubAllEnvs() }
  })

  it.each([
    'http://n8n.example.com/webhook/aiso-scan?private=endpoint-sentinel',
    'not-a-webhook-url?private=endpoint-sentinel',
  ])('does not send the webhook credential to an insecure or invalid endpoint: %s', async webhook => {
    const secret = 'synthetic-webhook-secret-for-tests-000001'
    vi.stubEnv('N8N_SCAN_WEBHOOK_URL', webhook)
    vi.stubEnv('N8N_SCAN_WEBHOOK_SECRET', secret)
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const { POST } = await import('@/app/api/scan/route')
      const res = await POST(new NextRequest('http://localhost/api/scan', {
        method: 'POST', body: JSON.stringify({ url: 'https://example.com' }),
      }))
      expect(res.status).toBe(200)
      expect(await res.json()).toMatchObject({ id: 'scan-abc' })
      expect(dbState.insertValues.length).toBeGreaterThan(0)
      for (const callback of afterState.callbacks) await callback()
      expect(afterState.callbacks).toHaveLength(0)
      expect(fetchMock.mock.calls.some(([url]) => String(url) === webhook)).toBe(false)
      const diagnostics = log.mock.calls.flat().join(' ')
      expect(diagnostics).not.toContain('endpoint-sentinel')
      expect(diagnostics).not.toContain(secret)
    } finally { log.mockRestore(); vi.unstubAllEnvs() }
  })

  it('keeps the n8n scan workflow compatible with object results and out of agent completion', () => {
    const workflow = JSON.parse(readFileSync(new URL('../../n8n/aiso-scan-webhook.json', import.meta.url), 'utf8')) as {
      nodes: Array<{ id: string; name: string; parameters: Record<string, string> }>
    }
    const summary = workflow.nodes.find(node => node.id === 'node-ai-summary')?.parameters.jsonBody ?? ''
    const updateNode = workflow.nodes.find(node => node.id === 'node-update-scan')
    const update = updateNode?.parameters.query ?? ''

    expect(summary).toContain('Object.values(')
    expect(updateNode?.name).toBe('Update Scan (AI Summary)')
    expect(update).toContain('ai_summary')
    expect(update).not.toMatch(/\bagent_status\b/i)
  })
  it('does NOT fire n8n webhook when N8N_SCAN_WEBHOOK_URL is not set', async () => {
    delete process.env.N8N_SCAN_WEBHOOK_URL
    fetchMock.mockClear()
    const { POST } = await import('@/app/api/scan/route')
    const req = new NextRequest('http://localhost/api/scan', {
      method: 'POST',
      body: JSON.stringify({ url: 'https://example.com' }),
      headers: { 'Content-Type': 'application/json' },
    })
    await POST(req)
    expect(afterState.callbacks).toHaveLength(0)
    const n8nCall = fetchMock.mock.calls.find(
      ([url]) => typeof url === 'string' && (url as string).includes('n8n')
    )
    expect(n8nCall).toBeUndefined()
  })

  it('returns only anonymous scan continuation fields without private scan details', async () => {
    const { POST } = await import('@/app/api/scan/route')
    const req = new NextRequest('http://localhost/api/scan', {
      method: 'POST',
      body: JSON.stringify({ url: 'https://example.com' }),
      headers: { 'Content-Type': 'application/json' },
    })
    const res = await POST(req)
    const json = await res.json()

    expect(Object.keys(json).sort()).toEqual(['grade', 'id', 'score'])
    expect(json).not.toHaveProperty('results')
    expect(json).not.toHaveProperty('raw')
    expect(json).not.toHaveProperty('details')
    expect(json).not.toHaveProperty('url')
    expect(json).not.toHaveProperty('private')
    expect(JSON.stringify(json)).not.toContain('PRIVATE_RAW_SENTINEL')
    expect(JSON.stringify(json)).not.toContain('PRIVATE_DETAIL_SENTINEL')
    expect(JSON.stringify(json)).not.toContain('private.example.test')
  })

  it('persists full scan details even though the response is gated', async () => {
    const { POST } = await import('@/app/api/scan/route')
    const req = new NextRequest('http://localhost/api/scan', {
      method: 'POST',
      body: JSON.stringify({ url: 'https://example.com' }),
      headers: { 'Content-Type': 'application/json' },
    })

    await POST(req)

    const persistedResults = dbState.insertValues[3]
    expect(typeof persistedResults).toBe('string')
    expect(persistedResults).toContain('PRIVATE_RAW_SENTINEL')
    expect(persistedResults).toContain('PRIVATE_DETAIL_SENTINEL')
    expect(persistedResults).toContain('private.example.test')
  })

  it('persists a versioned pillar snapshot alongside the check results', async () => {
    const { POST } = await import('@/app/api/scan/route')
    const req = new NextRequest('http://localhost/api/scan', {
      method: 'POST',
      body: JSON.stringify({ url: 'https://example.com' }),
      headers: { 'Content-Type': 'application/json' },
    })

    await POST(req)

    const persistedResults = JSON.parse(dbState.insertValues[3] as string)
    const { readScanEvidence } = await import('@/lib/scan-evidence')
    expect(readScanEvidence(persistedResults.evidence)).toEqual(persistedResults.evidence)
    expect(Object.keys(persistedResults.evidence.checks)).toHaveLength(20)
    expect(JSON.stringify(persistedResults.evidence)).not.toMatch(/PRIVATE_RAW_SENTINEL|PRIVATE_DETAIL_SENTINEL|private.example.test/)
    expect(persistedResults.pillarScores).toBeDefined()
    expect(persistedResults.pillarScores.methodologyVersion).toBe('2026-09-05.v2')
    const { calculatePillarScores } = await import('@/lib/pillar-scores')
    expect(persistedResults.pillarScores).toEqual(calculatePillarScores(persistedResults, persistedResults.evidence.checks))
  })
  it('keeps write failure non-success and does not dispatch a webhook', async () => {
    dbState.failInsert = true
    process.env.N8N_SCAN_WEBHOOK_URL = 'https://n8n.example.com/webhook/aiso-scan'
    const { POST } = await import('@/app/api/scan/route')
    const res = await POST(new NextRequest('http://localhost/api/scan', { method:'POST', body:JSON.stringify({url:'https://example.com'}) }))
    expect(res.status).toBe(500)
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes('n8n.example.com'))).toBe(false)
    delete process.env.N8N_SCAN_WEBHOOK_URL
  })
  it('does not insert evidence for a blocked input and preserves 400', async () => {
    const { PublicUrlError } = await import('@/lib/security/public-url')
    fetchMock.mockRejectedValueOnce(new PublicUrlError('blocked', 'UNSAFE_URL'))
    const { POST } = await import('@/app/api/scan/route')
    const res = await POST(new NextRequest('http://localhost/api/scan', { method:'POST', body:JSON.stringify({url:'https://example.com'}) }))
    expect(res.status).toBe(400)
    expect(dbState.insertValues).toEqual([])
  })
  it('refuses a host with no domain before spending a scan, and saves nothing', async () => {
    // Production stored "not-a-valid-url — 3.5/100, grade F": the host could
    // never resolve, every check degraded, and the result was graded anyway.
    const { consumePublicScanRateLimit } = await import('@/lib/security/public-scan-rate-limit')
    vi.mocked(consumePublicScanRateLimit).mockClear()
    const { POST } = await import('@/app/api/scan/route')
    const res = await POST(new NextRequest('http://localhost/api/scan', { method: 'POST', body: JSON.stringify({ url: 'not-a-valid-url' }) }))

    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'Invalid URL format' })
    expect(consumePublicScanRateLimit).not.toHaveBeenCalled()
    expect(fetchMock).not.toHaveBeenCalled()
    expect(dbState.insertValues).toEqual([])
  })

  it('stores trust signals next to the results without changing the score', async () => {
    const { POST } = await import('@/app/api/scan/route')
    const scan = async (html: string) => {
      fetchMock.mockResolvedValueOnce(new Response(html, { status: 200, headers: { 'content-type': 'text/html' } }))

    afterState.callbacks.length = 0
    dbState.insertValues = []
      const res = await POST(new NextRequest('http://localhost/api/scan', { method: 'POST', body: JSON.stringify({ url: 'https://example.com' }) }))
      expect(res.status).toBe(200)
      return { score: dbState.insertValues[2], results: JSON.parse(dbState.insertValues[3] as string) }
    }
    const plain = await scan('<html><body><p>Plain page</p></body></html>')
    const trusted = await scan('<html><head><meta name="author" content="Jane"></head><body><p>Plain page</p><a href="/privacy">Privacy</a><a href="/terms">Terms</a></body></html>')
    expect(trusted.results.trust_signals.version).toBe('2026-10-10.v1')
    expect(trusted.results.trust_signals.signals).toHaveLength(10)
    expect(trusted.results.trust_signals.signals.find((s: { key: string }) => s.key === 'policies').status).toBe('pass')
    // A diagnostic: identical scores with and without the trust markup.
    expect(trusted.score).toBe(plain.score)
  })

  it('stores a GEO check diagnostic so later readers know it was not measured', async () => {
    // computeImpact reads the stored results; without the diagnostic an
    // unavailable c19 came back as a plain warn and was offered as a quick win.
    const { checkTopicalAuthority } = await import('@/lib/checks/topicalAuthority')
    vi.mocked(checkTopicalAuthority).mockResolvedValueOnce({
      status: 'warn', message: 'topical_authority_unavailable',
      diagnostic: { collection: 'failed', reason: 'provider-fallback' },
    })
    const { POST } = await import('@/app/api/scan/route')
    const res = await POST(new NextRequest('http://localhost/api/scan', { method: 'POST', body: JSON.stringify({ url: 'https://example.com' }) }))

    expect(res.status).toBe(200)
    const stored = JSON.parse(dbState.insertValues[3] as string)
    expect(stored.c19_topical_authority.diagnostic).toEqual({ collection: 'failed', reason: 'provider-fallback' })
  })

  it.each([
    ['interlinked', 'observed', 'pass', 20, 100],
    ['scattered', 'observed', 'fail', 19, 93],
    ['blocked', 'inferred', 'pass', 19, 100],
  ] as const)('scans the %s fixture site as %s with C19 %s and %i/20 passes', async (site, state, status, passes, score) => {
    const { checkTopicalAuthority } = await import('@/lib/checks/topicalAuthority')
    const real = await vi.importActual<typeof import('@/lib/checks/topicalAuthority')>('@/lib/checks/topicalAuthority')
    vi.mocked(checkTopicalAuthority).mockImplementationOnce(real.checkTopicalAuthority)
    const { callOpenRouter } = await import('@/lib/openrouter')
    vi.mocked(callOpenRouter).mockReset().mockResolvedValue(C19_MODEL_CLUSTERS)

    const pass = { status: 'pass' as const, message: 'fixture_pass' }
    vi.mocked((await import('@/lib/checks/llmsTxt')).checkLlmsTxt).mockResolvedValueOnce(pass)
    vi.mocked((await import('@/lib/checks/structuredData')).checkStructuredData).mockResolvedValueOnce(pass)
    vi.mocked((await import('@/lib/checks/llmsFullTxt')).checkLlmsFullTxt).mockResolvedValueOnce(pass)
    vi.mocked((await import('@/lib/checks/mcpCard')).checkMcpCard).mockResolvedValueOnce(pass)
    vi.mocked((await import('@/lib/checks/faqDetection')).checkFaqDetection).mockReturnValueOnce(pass)
    vi.mocked((await import('@/lib/checks/internalLinks')).checkInternalLinks).mockReturnValueOnce(pass)
    vi.mocked((await import('@/lib/checks/factualDensity')).checkFactualDensity).mockResolvedValueOnce({
      ...pass,
      geoDetails: {
        numberDensity: 4, namedEntityDensity: 5, dateReferences: 1, hasComparativeData: true, hasTimeSeriesData: false,
        uniquenessStatus: 'observed', uniquenessScore: 90, uniqueClaims: [], qualityScore: 90,
      },
    })

    const { createPublicUrlFetcher } = await import('@/lib/security/public-url')
    const transport = vi.fn(async (url: URL) => {
      if (url.pathname === '/') return new Response(C19_HOMEPAGE, { headers: { 'Content-Type': 'text/html' } })
      if (url.pathname === '/sitemap.xml') return new Response(C19_SITEMAP, { headers: { 'Content-Type': 'application/xml' } })
      return site === 'blocked' ? new Response(null, { status: 403 }) : c19Page(url, site === 'interlinked' ? 3 : 0)
    })
    fetchMock.mockImplementation(createPublicUrlFetcher({
      lookup: async () => [{ address: '93.184.216.34', family: 4 }],
      requestImpl: transport,
    }))
    vi.stubEnv('N8N_SCAN_WEBHOOK_URL', '')
    const { POST } = await import('@/app/api/scan/route')
    const response = await POST(new NextRequest('http://localhost/api/scan', {
      method: 'POST', body: JSON.stringify({ url: C19_ORIGIN }),
    }))
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ score })

    const results = JSON.parse(dbState.insertValues[3] as string)
    const evidence = readScanEvidence(results.evidence)
    expect(topicalAuthorityState(results.c19_topical_authority)).toBe(state)
    expect(results.c19_topical_authority.status).toBe(status)
    expect(evidence?.checks.c19_topical_authority).toMatchObject({
      collection: state === 'observed' ? 'complete' : 'partial', assessment: status, version: '2027-01-03.v1',
    })
    const observations = evidence?.observations.filter(row => row.check === 'c19_topical_authority') ?? []
    expect(observations).toHaveLength(6)
    expect(observations.every(row => row.target.origin === C19_ORIGIN && row.target.pathRedacted)).toBe(true)
    expect(JSON.stringify(observations)).not.toContain('/orchids/handbook')
    expect(transport.mock.calls.map(([url]) => url.href)).toEqual([C19_ORIGIN + '/', C19_ORIGIN + '/sitemap.xml', ...C19_URLS])
    expect(callOpenRouter).toHaveBeenCalledTimes(state === 'inferred' ? 1 : 0)
    vi.mocked(callOpenRouter).mockReset()
    vi.unstubAllEnvs()

    const html = renderWithIntl(createElement(ScanSummary, {
      scan: { id: 'scan-abc', created_at: '2027-01-03T00:00:00.000Z', domain: 'example.com', grade: 'A+', score, results },
    }))
    expect(html).toContain(`${passes}/20`)
    expect(html).toContain(passes === 20 ? '4/4' : '3/4')
  })

  it.each([{ industry: 'unknown' }, { industry: {} }, { region: 'unknown' }])('rejects an unsupported scan context before starting collection: %o', async context => {
    const { POST } = await import('@/app/api/scan/route')
    const res = await POST(new NextRequest('http://localhost/api/scan', { method: 'POST', body: JSON.stringify({ url: 'example.com', ...context }) }))
    expect(res.status).toBe(400)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(dbState.insertValues).toEqual([])
  })

  it('uses the normalized requested URL for redacted scope and the canonical codes for scoring', async () => {
    const { POST } = await import('@/app/api/scan/route')
    const res = await POST(new NextRequest('http://localhost/api/scan', { method: 'POST', body: JSON.stringify({ url: '  https://example.com/products?private  ', industry: ' Healthcare ', region: ' SG ' }) }))
    expect(res.status).toBe(200)
    expect(dbState.insertValues.slice(4, 6)).toEqual(['medical', 'SG'])
    const { evidence } = JSON.parse(dbState.insertValues[3] as string)
    expect(evidence.requested.origin).toBe('https://example.com')
    expect(JSON.stringify(evidence)).not.toMatch(/products|private/)
  })

  it('accepts a fully qualified host with a trailing dot', async () => {
    const { POST } = await import('@/app/api/scan/route')
    const res = await POST(new NextRequest('http://localhost/api/scan', { method: 'POST', body: JSON.stringify({ url: 'https://example.com./' }) }))

    expect(res.status).toBe(200)
  })

  it('refuses a site it cannot reach at all, and saves nothing', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('fetch failed'))
    const { POST } = await import('@/app/api/scan/route')
    const res = await POST(new NextRequest('http://localhost/api/scan', { method: 'POST', body: JSON.stringify({ url: 'https://unreachable.example' }) }))

    expect(res.status).toBe(422)
    expect(await res.json()).toEqual({ error: 'SCAN_UNREACHABLE' })
    expect(dbState.insertValues).toEqual([])
  })

  it.each([401, 403, 429])('retains a diagnostic without grading an access-denied homepage (%s)', async status => {
    vi.stubEnv('N8N_SCAN_WEBHOOK_URL', 'https://summary.example/fixture')
    vi.stubEnv('N8N_SCAN_WEBHOOK_SECRET', 'x'.repeat(32))
    const { createPublicUrlFetcher } = await import('@/lib/security/public-url')
    fetchMock.mockImplementationOnce(createPublicUrlFetcher({
      lookup: async () => [{ address: '93.184.216.34', family: 4 }],
      requestImpl: async () => new Response('<html>Access denied</html>', { status }),
    }))
    const { POST } = await import('@/app/api/scan/route')
    const res = await POST(new NextRequest('http://localhost/api/scan', { method: 'POST', body: JSON.stringify({ url: 'https://example.com' }) }))

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ id: 'scan-abc', score: null, grade: null })
    expect(dbState.insertValues[2]).toBeNull()
    expect(dbState.insertValues[6]).toBeNull()
    const saved = JSON.parse(dbState.insertValues[3] as string)
    expect(saved).not.toHaveProperty('trust_signals')
    expect(saved.evidence.completedPages).toBe(0)
    expect(saved.evidence.observations).toContainEqual(expect.objectContaining({ check: 'page', collection: 'failed', httpStatus: status }))
    expect(afterState.callbacks).toHaveLength(0)
  })

  it('saves the other checks when one HTML parser throws synchronously', async () => {
    const { checkHeadingStructure } = await import('@/lib/checks/headingStructure')
    vi.mocked(checkHeadingStructure).mockImplementationOnce(() => { throw new Error('fixture parser failure') })
    const { POST } = await import('@/app/api/scan/route')
    const res = await POST(new NextRequest('http://localhost/api/scan', { method: 'POST', body: JSON.stringify({ url: 'https://example.com' }) }))
    expect(res.status).toBe(200)
    const result = JSON.parse(dbState.insertValues[3] as string)
    expect(result.evidence.checks.c10_headings.collection).toBe('failed')
    expect(result.c11_faq.message).toBe('faq_missing')
  })

  it('preserves a rejected check benchmark while recording failed collection', async () => {
    const { checkLlmsTxt } = await import('@/lib/checks/llmsTxt')
    vi.mocked(checkLlmsTxt).mockRejectedValueOnce(new Error('private rejection'))
    const { POST } = await import('@/app/api/scan/route')
    const res = await POST(new NextRequest('http://localhost/api/scan', { method:'POST', body:JSON.stringify({url:'https://example.com/private?secret'}) }))
    expect(res.status).toBe(200)
    const result = JSON.parse(dbState.insertValues[3] as string)
    expect(result.c2_llms_txt).toEqual({status:'fail',message:'check_error'})
    expect(result.evidence.checks.c2_llms_txt.collection).toBe('failed')
    expect(JSON.stringify(result.evidence)).not.toMatch(/private|secret/)
  })

})
