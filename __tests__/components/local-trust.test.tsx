import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { NextIntlClientProvider } from 'next-intl'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { AgentCompetitor, LocalTrustAction, LocalTrustBucketScore, LocalTrustProfile, LocalTrustSnapshot } from '@/lib/types'
import { getPlanFeatures } from '@/lib/tier'

vi.mock('next/navigation', () => ({
  useRouter: () => ({
    refresh: () => undefined,
  }),
}))

const repoRoot = process.cwd()

function read(path: string) {
  return readFileSync(join(repoRoot, path), 'utf8')
}

function messages(locale: 'en' | 'zh-HK') {
  return JSON.parse(read(`messages/${locale}.json`))
}

describe('Local Trust dashboard wiring', () => {
  it('wires the ROI step into the client dashboard page', () => {
    // DashboardSidebar lists 'roi' as a top-level nav step again — it and the
    // Pulse links were removed during the Supabase-to-Neon cleanup and restored
    // once their targets came back, covered in dashboard-sidebar.test.ts. The
    // wizard step itself never moved and lives on in the dashboard page.
    const page = read('components/workspace/BrandRoiScreen.tsx')
    const route = read('app/[lang]/dashboard/[clientId]/page.tsx')

    expect(page).toContain('LocalTrustStep')
    expect(route).toContain('BrandRoiScreen')
    expect(route).toContain("view === 'roi'")
  })

  it('scopes every scan query on the workspace page by client_id, not account_id alone', () => {
    const page = read('components/workspace/BrandRoiScreen.tsx')

    expect(page).toContain("import { db } from '@/lib/db'")
    expect(page).not.toContain('supabase-server')

    // Every "from scans" query must carry both client_id and account_id — an
    // account-only filter would show whichever scan ran most recently
    // anywhere on the account, not this brand's scan.
    // Scan-history metadata now uses loadOwnedScanChoices, whose parameter
    // binding is exercised in __tests__/lib/scan-choices.test.ts.
    const scanQueryBlocks = page.split('from scans').slice(1)
    expect(scanQueryBlocks.length).toBeGreaterThanOrEqual(3)
    for (const block of scanQueryBlocks) {
      const clause = block.slice(0, block.indexOf('`'))
      expect(clause).toContain('client_id = ${clientId}')
      expect(clause).toContain('account_id = ${profile.account_id}')
    }

    // The ?scanId= deep link must also be brand-scoped, or a scan id from
    // another brand could render inside this workspace.
    expect(page).toContain('where id = ${scanId} and account_id = ${profile.account_id} and client_id = ${clientId}')
  })

  it('renders an error state instead of notFound() when the database fails', () => {
    const page = read('components/workspace/BrandRoiScreen.tsx')

    expect(page).toContain('let loadError = false')
    expect(page).toContain('if (clientMissing) notFound()')
    expect(page).toContain('if (loadError || !workspace)')
    expect(page).toContain("t('workspace_load_error_title')")
    expect(page).toContain("t('workspace_load_error_body')")

    const en = read('messages/en.json')
    const zh = read('messages/zh-HK.json')
    for (const messages of [en, zh]) {
      expect(messages).toContain('workspace_load_error_title')
      expect(messages).toContain('workspace_load_error_body')
    }
  })

  it('keeps Local Trust ROI reachable from Overview and locked in place for plans without access', () => {
    // Phase 4 moved it out of the sidebar into Overview's "Local visibility"
    // card. The link is never removed for a plan limit: the step renders its
    // own locked state with the upgrade path.
    const home = read('components/operating/GuidedBrandHome.tsx')
    const step = read('components/dashboard/local-trust/LocalTrustStep.tsx')

    expect(home).toContain('?view=roi')
    expect(home).not.toContain('local_trust_roi')
    expect(step).toContain('if (!features.local_trust_roi)')
    expect(home + step).not.toContain('🔒')
  })

  it('guards Local Trust snapshot generation to scans belonging to this brand', () => {
    const page = read('components/workspace/BrandRoiScreen.tsx')

    // The ROI scan list is fetched scoped to client_id (and account_id), so the
    // newest row is already this brand's scan — no domain-matching heuristic is
    // needed now that client_id ties each scan to its brand.
    expect(page).toContain('const localTrustScanRows')
    expect(page).toContain('const localTrustScan = localTrustScanRows[0] ?? null')
    expect(page).not.toContain('findNewestMatchingScan')
    expect(page).not.toContain('const localTrustScan = domainsMatch(scan?.domain, typedClient.domain) ? scan : null')
    expect(page).toContain('const localTrustCompetitors = localTrustScan')
    expect(page).toContain('localTrustScan.id === scan?.id ? agentCompetitors')
    expect(page).toContain('latestScan: localTrustScan')
    expect(page).toContain('competitors: localTrustCompetitors')
    expect(page).toContain('competitors={localTrustCompetitors}')
  })

  it('uses translated locked preview copy with sample movement and a pricing CTA', () => {
    const step = read('components/dashboard/local-trust/LocalTrustStep.tsx')
    const preview = read('components/dashboard/local-trust/LocalTrustLockedPreview.tsx')
    const en = read('messages/en.json')
    const zh = read('messages/zh-HK.json')

    expect(step).toContain("useTranslations('dashboard')")
    expect(step).toContain('LocalTrustLockedPreview')
    expect(step).toContain("t('local_trust_preview_body')")
    expect(step).toContain("t('local_trust_upgrade_cta')")
    expect(step).toContain("t('local_trust_sample_score')")
    expect(preview).toContain('62')
    expect(preview).toContain('71')
    expect(preview).toContain('`/${lang}/pricing`')
    expect(step).not.toContain('Preview how Pro turns')

    for (const messages of [en, zh]) {
      expect(messages).toContain('local_trust_preview_body')
      expect(messages).toContain('local_trust_upgrade_cta')
      expect(messages).toContain('local_trust_sample_score')
    }
  })

  it('fetches Local Trust data only for the ROI step using account-scoped helpers', () => {
    const page = read('components/workspace/BrandRoiScreen.tsx')

    expect(page).toContain('select id, brand_name, domain, industry, competitors, status, created_at')
    expect(page).toContain("getLocalTrustProfile(clientId, profile.account_id)")
    expect(page).toContain('features.local_trust_roi && hasLocalTrustBaseline')
    expect(page).toContain('getOrCreateLocalTrustSnapshot')
    expect(page).toContain('accountId: profile.account_id')
    expect(page).toContain('const typedClient = client as Client')
    expect(page).toContain('client: typedClient')
  })

  it('does not create an integrated Local Trust snapshot without scan or aggregate Pulse baseline', () => {
    const page = read('components/workspace/BrandRoiScreen.tsx')

    expect(page).toContain('const hasAggregatePulseBaseline = summary.some(row => !row.platform)')
    expect(page).toContain('const hasLocalTrustBaseline = Boolean(localTrustScan || hasAggregatePulseBaseline)')
    expect(page).toContain('features.local_trust_roi && hasLocalTrustBaseline')
    expect(page).not.toContain('const hasLocalTrustBaseline = Boolean(localTrustScan || summary.length > 0)')
    expect(page).toContain('missed,')
    expect(page).toContain('snapshot={hasLocalTrustBaseline ? (localTrustData?.snapshot ?? null) : null}')
    expect(page).toContain('actions={hasLocalTrustBaseline ? (localTrustData?.actions ?? []) : []}')
  })

  it('contains English and Traditional Chinese Local Trust copy keys', () => {
    const en = read('messages/en.json')
    const zh = read('messages/zh-HK.json')

    for (const messages of [en, zh]) {
      expect(messages).toContain('step_roi_title')
      expect(messages).toContain('step_roi_body')
      expect(messages).toContain('step_roi_locked')
      expect(messages).toContain('nav_roi')
      expect(messages).toContain('nav_roi_desc')
      expect(messages).toContain('local_trust_score')
    }
  })
})

const bucketScores: LocalTrustBucketScore[] = [
  {
    key: 'local_visibility',
    label: 'Local visibility',
    score: 18,
    maxScore: 25,
    explanation: 'Good local service-area signals.',
    strongestSignal: 'Hong Kong service-area copy',
    weakestSignal: 'Local schema',
    topAction: 'Clarify priority services',
  },
  {
    key: 'proof_depth',
    label: 'Proof depth',
    score: 14,
    maxScore: 25,
    explanation: 'Proof is present but thin.',
    strongestSignal: 'Director credentials',
    weakestSignal: 'Client case studies',
    topAction: 'Add two client proof points',
  },
  {
    key: 'ai_answer_readiness',
    label: 'AI answer readiness',
    score: 20,
    maxScore: 25,
    explanation: 'Service content is easy to extract.',
    strongestSignal: 'Readable service pages',
    weakestSignal: 'Comparison FAQs',
    topAction: 'Add buyer FAQs',
  },
  {
    key: 'market_authority',
    label: 'Market authority',
    score: 19,
    maxScore: 25,
    explanation: 'Authority is improving.',
    strongestSignal: 'Pulse visibility',
    weakestSignal: 'Industry citations',
    topAction: 'Earn local citations',
  },
]

const snapshot: LocalTrustSnapshot = {
  id: 'snapshot-1',
  client_id: 'client-1',
  account_id: 'account-1',
  snapshot_month: '2026-06-01',
  local_trust_score: 71,
  bucket_scores: bucketScores,
  trust_gaps: [],
  roi_estimate: null,
  source_scan_id: 'scan-1',
  source_pulse_week: '2026-06-22',
  created_at: '2026-06-28T00:00:00.000Z',
}

const actions: LocalTrustAction[] = [
  {
    id: 'action-1',
    client_id: 'client-1',
    snapshot_id: 'snapshot-1',
    stable_key: 'proof_depth_case_studies',
    title: 'Add two client proof points',
    bucket: 'proof_depth',
    impact: 'high',
    effort: 'medium',
    status: 'open',
    created_at: '2026-06-28T00:00:00.000Z',
    updated_at: '2026-06-28T00:00:00.000Z',
  },
]

function localTrustProfile(overrides: Partial<LocalTrustProfile> = {}): LocalTrustProfile {
  return {
    id: 'profile-1',
    client_id: 'client-1',
    account_id: 'account-1',
    primary_services: ['AISO consulting'],
    service_area: 'Hong Kong',
    average_lead_value: 8000,
    close_rate: 0.25,
    competitors: ['rival.example'],
    created_at: '2026-06-28T00:00:00.000Z',
    updated_at: '2026-06-28T00:00:00.000Z',
    ...overrides,
  }
}

function responseJson(body: unknown, status = 200) {
  return Response.json(body, { status })
}

describe('Local Trust read-only UI components', () => {
  it('renders a Basic locked preview with sample movement and pricing CTA', async () => {
    const { LocalTrustLockedPreview } = await import('@/components/dashboard/local-trust/LocalTrustLockedPreview')

    const html = renderToStaticMarkup(<LocalTrustLockedPreview lang="en" />)

    expect(html).toContain('Local Trust ROI')
    expect(html).toContain('62')
    expect(html).toContain('71')
    expect(html).toContain('Upgrade to Pro')
    expect(html).toContain('/en/pricing')
  })

  it('renders overall score buckets with strongest, weakest, and top actions', async () => {
    const { LocalTrustScorePanel } = await import('@/components/dashboard/local-trust/LocalTrustScorePanel')

    const html = renderToStaticMarkup(<LocalTrustScorePanel score={71} buckets={bucketScores} />)

    expect(html).toContain('71')
    expect(html).toContain('Local visibility')
    expect(html).toContain('Proof depth')
    expect(html).toContain('Strongest')
    expect(html).toContain('Client case studies')
    expect(html).toContain('Add two client proof points')
  })

  it('summarizes the weakest bucket and first open action for owners', async () => {
    const { OwnerSummary } = await import('@/components/dashboard/local-trust/OwnerSummary')

    const html = renderToStaticMarkup(
      <OwnerSummary summary="Local trust score 71/100. Biggest gap: Proof depth - Add two client proof points. Next best action: Add two client proof points." />,
    )

    expect(html).toContain('Owner Summary')
    expect(html).toContain('71/100')
    expect(html).toContain('Biggest gap: Proof depth')
    expect(html).toContain('Next best action: Add two client proof points')
  })

  it('shows no-open-action copy and preserves bucket label casing', async () => {
    const { OwnerSummary } = await import('@/components/dashboard/local-trust/OwnerSummary')

    const html = renderToStaticMarkup(
      <OwnerSummary
        summary="Local trust score 71/100. Biggest gap: AI answer readiness - Add buyer FAQs. No open action available."
      />,
    )

    expect(html).toContain('AI answer readiness')
    expect(html).toContain('No open action available.')
    expect(html).not.toContain('ai answer readiness')
    expect(html).not.toContain('Next best action: Add two client proof points')
  })

  it('shows a no-estimate ROI prompt when assumptions are missing', async () => {
    const { RoiTimeline } = await import('@/components/dashboard/local-trust/RoiTimeline')

    const html = renderToStaticMarkup(<RoiTimeline snapshots={[snapshot]} />)

    // "ROI Proof Timeline" was retired: the figure it headed cannot move with
    // the Local Trust Score it sits under. See __tests__/lib/roi-scenario.test.ts.
    expect(html).toContain('Enquiry value scenario')
    expect(html).toContain('Jun 2026')
    expect(html).toContain('Add average lead value and close rate')
  })

  it('shows cautious ROI estimate ranges when assumptions exist', async () => {
    const { RoiTimeline } = await import('@/components/dashboard/local-trust/RoiTimeline')

    const html = renderToStaticMarkup(
      <RoiTimeline
        snapshots={[
          {
            ...snapshot,
            roi_estimate: {
              low: 12000,
              high: 28000,
              currency: 'HKD',
              assumptions: {
                averageLeadValue: 8000,
                closeRate: 0.2,
                estimatedExtraEnquiriesLow: 8,
                estimatedExtraEnquiriesHigh: 18,
              },
              confidence: 'directional',
            },
          },
        ]}
      />,
    )

    // The money assertion stays. A test that stopped asserting the number renders
    // would hide a regression that blanks the panel entirely.
    expect(html).toContain('HKD 12,000-28,000')
    expect(html).toContain('Estimated')
    // The basis and the limitation must render in the same block as the figure,
    // so the number cannot be screenshotted apart from what qualifies it.
    expect(html).toContain('8–18 extra enquiries')
    expect(html).toContain('20%')
    expect(html).toContain('Estimated, not observed')
    expect(html).toContain('not proven search or revenue uplift')
  })

  it('formats assumptions that arrive as strings from the numeric columns', async () => {
    // local_trust_profiles.average_lead_value and .close_rate are `numeric`, and
    // nothing installs a type parser, so the driver hands them back as strings.
    // Rendered raw they would read "8000.00" and "0.2" in a sentence about money.
    const { RoiTimeline } = await import('@/components/dashboard/local-trust/RoiTimeline')

    const html = renderToStaticMarkup(
      <RoiTimeline
        snapshots={[
          {
            ...snapshot,
            roi_estimate: {
              low: 1600,
              high: 3200,
              currency: 'HKD',
              assumptions: {
                averageLeadValue: '8000.00' as unknown as number,
                closeRate: '0.20' as unknown as number,
                estimatedExtraEnquiriesLow: 1,
                estimatedExtraEnquiriesHigh: 2,
              },
              confidence: 'directional',
            },
          },
        ]}
      />,
    )

    expect(html).not.toContain('8000.00')
    expect(html).not.toContain('(0.20)')
    expect(html).toContain('20%')
    expect(html).toMatch(/HK\$8,000|HKD\s?8,000/)
  })

  it('states the score movement the money is keyed to, and that the conversion is unmeasured', async () => {
    // The figure now moves with a real month-over-month rise, which makes the link
    // between the score and the money an actual claim rather than an implied one.
    // The step that turns points into enquiries is the invention in it, so it is
    // printed beside the number instead of living only in the source.
    const { RoiTimeline } = await import('@/components/dashboard/local-trust/RoiTimeline')

    const html = renderToStaticMarkup(
      <RoiTimeline
        snapshots={[
          {
            ...snapshot,
            roi_estimate: {
              low: 12000,
              high: 28000,
              currency: 'HKD',
              assumptions: {
                averageLeadValue: 8000,
                closeRate: 0.2,
                estimatedExtraEnquiriesLow: 8,
                estimatedExtraEnquiriesHigh: 18,
                previousScore: 30,
                scoreDelta: 41,
                comparedToMonth: '2026-04-01',
                pointsPerEnquiryLow: 10,
                pointsPerEnquiryHigh: 4,
              },
              confidence: 'directional',
            },
          },
        ]}
      />,
    )

    expect(html).toContain('HKD 12,000-28,000')
    expect(html).toContain('41-point rise since Apr 2026')
    expect(html).toContain('one per 10 points')
    expect(html).toContain('an assumption Fimmick AISO has not measured')
  })

  it('omits the movement line for a row written before a real baseline was required', async () => {
    // Those rows were computed against the fabricated `score - 5` and genuinely
    // have no earlier month to name. Inventing one to fill the sentence would be
    // the same defect in a new place, so the line is simply absent.
    const { RoiTimeline } = await import('@/components/dashboard/local-trust/RoiTimeline')

    const html = renderToStaticMarkup(
      <RoiTimeline
        snapshots={[
          {
            ...snapshot,
            roi_estimate: {
              low: 1600,
              high: 3200,
              currency: 'HKD',
              assumptions: {
                averageLeadValue: 8000,
                closeRate: 0.2,
                estimatedExtraEnquiriesLow: 1,
                estimatedExtraEnquiriesHigh: 2,
              },
              confidence: 'directional',
            },
          },
        ]}
      />,
    )

    expect(html).toContain('HKD 1,600-3,200')
    expect(html).not.toContain('rise since')
    expect(html).toContain('Estimated, not observed')
  })

  it.each(['en', 'zh-HK'] as const)('tells a %s owner which absence they are looking at', async locale => {
    // Requiring a real baseline makes "no figure" the ordinary case for a first
    // month and for a flat month. Printing "add average lead value and close rate"
    // at an owner who entered both is the lie this state exists to end — and it has
    // to end in both languages, or the Chinese surface keeps telling it.
    const { LocalTrustStep } = await import('@/components/dashboard/local-trust/LocalTrustStep')

    const render = (roiUnavailable: 'assumptions_missing' | 'no_earlier_snapshot' | 'no_increase') =>
      renderToStaticMarkup(
        <NextIntlClientProvider locale={locale} messages={messages(locale)} timeZone="Asia/Hong_Kong">
          <LocalTrustStep
            lang={locale}
            clientId="client-1"
            features={getPlanFeatures('pro')}
            profile={null}
            snapshot={{ ...snapshot, roi_estimate: null }}
            actions={actions}
            competitors={[]}
            roiUnavailable={roiUnavailable}
          />
        </NextIntlClientProvider>,
      )

    const catalogue = messages(locale).dashboard as Record<string, string>
    const firstMonth = render('no_earlier_snapshot')
    const flatMonth = render('no_increase')

    expect(firstMonth).toContain(catalogue.local_trust_timeline_no_earlier_snapshot)
    expect(flatMonth).toContain(catalogue.local_trust_timeline_no_increase)
    // Each state must reach a different sentence: three reasons collapsing to one
    // string is the defect, and a missing translation falling back to English
    // would show up here as the two locales agreeing.
    expect(firstMonth).not.toContain(catalogue.local_trust_timeline_no_estimate)
    expect(render('assumptions_missing')).toContain(catalogue.local_trust_timeline_no_estimate)
  })

  it('renders Enterprise report actions with an encoded export URL', async () => {
    const { ReportActions } = await import('@/components/dashboard/local-trust/ReportActions')

    const html = renderToStaticMarkup(<ReportActions clientId="client/1 #" />)

    expect(html).toContain('Export report')
    expect(html).toContain('Print report')
    expect(html).toContain('/api/dashboard/clients/client%2F1%20%23/local-trust/export')
  })

  it('renders competitor rows and a graceful empty state', async () => {
    const { CompetitorSnapshot } = await import('@/components/dashboard/local-trust/CompetitorSnapshot')
    const competitors: AgentCompetitor[] = [
      {
        id: 'competitor-1',
        scan_id: 'scan-1',
        platform: 'perplexity',
        competitor_domain: 'rival.example',
        competitor_name: 'Rival Advisory',
        mention_rate: 44,
        your_rate: 18,
        gap_analysis: 'Competitor has stronger local case-study proof.',
        created_at: '2026-06-28T00:00:00.000Z',
      },
    ]

    expect(renderToStaticMarkup(<CompetitorSnapshot competitors={competitors} />)).toContain('Rival Advisory')
    expect(renderToStaticMarkup(<CompetitorSnapshot competitors={[]} />)).toContain('Add competitors or run agent analysis')
  })

  it('localizes integrated score and owner summary copy instead of raw stored English', async () => {
    const { LocalTrustStep } = await import('@/components/dashboard/local-trust/LocalTrustStep')

    const html = renderToStaticMarkup(
      <NextIntlClientProvider locale="zh-HK" messages={messages('zh-HK')} timeZone="Asia/Hong_Kong">
        <LocalTrustStep
          lang="zh-HK"
          clientId="client-1"
          features={getPlanFeatures('pro')}
          profile={null}
          snapshot={snapshot}
          actions={actions}
          competitors={[]}
          roiUnavailable={null}
        />
      </NextIntlClientProvider>,
    )

    expect(html).toContain('證明深度')
    expect(html).toContain('優先補強客戶證明')
    expect(html).toContain('本地信任評分 71/100。最大缺口是證明深度：優先補強客戶證明。下一步：優先補強客戶證明。')
    expect(html).not.toContain('Proof depth')
    expect(html).not.toContain('Proof is present but thin')
    expect(html).not.toContain('Director credentials')
    expect(html).not.toContain('Add two client proof points')
  })

  it('omits the Enterprise competitor placeholder for Pro users', async () => {
    const { LocalTrustStep } = await import('@/components/dashboard/local-trust/LocalTrustStep')

    const html = renderToStaticMarkup(
      <NextIntlClientProvider locale="en" messages={messages('en')} timeZone="Asia/Hong_Kong">
        <LocalTrustStep
          lang="en"
          clientId="client-1"
          features={getPlanFeatures('pro')}
          profile={null}
          snapshot={snapshot}
          actions={actions}
          competitors={[]}
          roiUnavailable={null}
        />
      </NextIntlClientProvider>,
    )

    expect(html).not.toContain('Local Competitor Snapshot')
    expect(html).not.toContain('Available on Enterprise')
  })

  it('renders translated Enterprise report actions only when export is allowed', async () => {
    const { LocalTrustStep } = await import('@/components/dashboard/local-trust/LocalTrustStep')

    const enterpriseHtml = renderToStaticMarkup(
      <NextIntlClientProvider locale="zh-HK" messages={messages('zh-HK')} timeZone="Asia/Hong_Kong">
        <LocalTrustStep
          lang="zh-HK"
          clientId="client-1"
          features={getPlanFeatures('enterprise')}
          profile={null}
          snapshot={snapshot}
          actions={actions}
          competitors={[]}
          roiUnavailable={null}
        />
      </NextIntlClientProvider>,
    )
    const proHtml = renderToStaticMarkup(
      <NextIntlClientProvider locale="en" messages={messages('en')} timeZone="Asia/Hong_Kong">
        <LocalTrustStep
          lang="en"
          clientId="client-1"
          features={getPlanFeatures('pro')}
          profile={null}
          snapshot={snapshot}
          actions={actions}
          competitors={[]}
          roiUnavailable={null}
        />
      </NextIntlClientProvider>,
    )

    expect(enterpriseHtml).toContain('匯出報告')
    expect(enterpriseHtml).toContain('列印報告')
    expect(enterpriseHtml).toContain('/api/dashboard/clients/client-1/local-trust/export')
    expect(proHtml).not.toContain('Export report')
    expect(proHtml).not.toContain('/api/dashboard/clients/client-1/local-trust/export')
  })

  it('shows a read-only missing-data checklist when no snapshot exists', async () => {
    const { LocalTrustStep } = await import('@/components/dashboard/local-trust/LocalTrustStep')
    const profile: LocalTrustProfile = {
      id: 'profile-1',
      client_id: 'client-1',
      account_id: 'account-1',
      primary_services: ['AISO consulting'],
      service_area: null,
      average_lead_value: 5000,
      close_rate: null,
      competitors: ['rival.example'],
      created_at: '2026-06-28T00:00:00.000Z',
      updated_at: '2026-06-28T00:00:00.000Z',
    }

    const html = renderToStaticMarkup(
      <NextIntlClientProvider locale="en" messages={messages('en')} timeZone="Asia/Hong_Kong">
        <LocalTrustStep
          lang="en"
          clientId="client-1"
          features={getPlanFeatures('pro')}
          profile={profile}
          snapshot={null}
          actions={[]}
          competitors={[]}
          roiUnavailable={null}
        />
      </NextIntlClientProvider>,
    )

    expect(html).toContain('Run first scan')
    expect(html).toContain('Primary services')
    expect(html).toContain('Service area')
    expect(html).toContain('Lead value and close rate')
    expect(html).toContain('Competitors')
    expect(html).toContain('Pulse visibility')
    expect(html).toContain('Found')
    expect(html).toContain('Missing')
  })
})

describe('Local Trust interactive controls', () => {
  it('renders setup form fields', async () => {
    const { LocalTrustSetupForm } = await import('@/components/dashboard/local-trust/LocalTrustSetupForm')

    const html = renderToStaticMarkup(<LocalTrustSetupForm clientId="client-1" profile={null} />)

    expect(html).toContain('name="primary_services"')
    expect(html).toContain('name="service_area"')
    expect(html).toContain('name="average_lead_value"')
    expect(html).toContain('name="close_rate"')
    expect(html).toContain('name="competitors"')
  })

  it('renders numeric setup fields with browser validation constraints', async () => {
    const { LocalTrustSetupForm } = await import('@/components/dashboard/local-trust/LocalTrustSetupForm')

    const html = renderToStaticMarkup(<LocalTrustSetupForm clientId="client-1" profile={localTrustProfile()} />)

    expect(html).toContain('name="average_lead_value"')
    expect(html).toContain('type="number"')
    expect(html).toContain('min="0"')
    expect(html).toContain('step="0.01"')
    expect(html).toContain('name="close_rate"')
    expect(html).toContain('max="1"')
  })

  it('submits setup values to the encoded profile route with normalized JSON', async () => {
    const { submitLocalTrustSetup } = await import('@/components/dashboard/local-trust/LocalTrustSetupForm')
    const fetcher = vi.fn().mockResolvedValue(responseJson({ profile: localTrustProfile() }))

    await submitLocalTrustSetup({
      clientId: 'client/1 #',
      values: {
        primaryServices: ' AISO consulting, , Local SEO ',
        serviceArea: ' Hong Kong ',
        averageLeadValue: '15000',
        closeRate: '0.25',
        competitors: ' Rival One, , Rival Two ',
      },
      errorMessage: 'Unable to save assumptions.',
      fetcher,
    })

    const [[url, init]] = fetcher.mock.calls as Array<[string, RequestInit]>
    expect(url).toBe('/api/dashboard/clients/client%2F1%20%23/local-trust/profile')
    expect(init.method).toBe('PUT')
    expect(init.headers).toEqual({ 'Content-Type': 'application/json' })
    expect(JSON.parse(String(init.body))).toEqual({
      primary_services: ['AISO consulting', 'Local SEO'],
      service_area: ' Hong Kong ',
      average_lead_value: 15000,
      close_rate: 0.25,
      competitors: ['Rival One', 'Rival Two'],
    })
  })

  it('does not submit invalid numeric setup assumptions', async () => {
    const { submitLocalTrustSetup } = await import('@/components/dashboard/local-trust/LocalTrustSetupForm')
    const fetcher = vi.fn()
    const setError = vi.fn()
    const setSaving = vi.fn()

    const result = await submitLocalTrustSetup({
      clientId: 'client-1',
      values: {
        primaryServices: 'AISO consulting',
        serviceArea: 'Hong Kong',
        averageLeadValue: '-50',
        closeRate: '1.5',
        competitors: 'rival.example',
      },
      errorMessage: 'Unable to save assumptions.',
      fetcher,
      onError: setError,
      onSavingChange: setSaving,
    })

    expect(result).toEqual({ ok: false, error: 'Unable to save assumptions.' })
    expect(fetcher).not.toHaveBeenCalled()
    expect(setError).toHaveBeenLastCalledWith('Unable to save assumptions.')
    expect(setSaving.mock.calls).toEqual([[true], [false]])
  })

  it('refreshes and reconciles setup fields from the returned saved profile', async () => {
    const { submitLocalTrustSetup } = await import('@/components/dashboard/local-trust/LocalTrustSetupForm')
    const refresh = vi.fn()
    const reconcile = vi.fn()
    const fetcher = vi.fn().mockResolvedValue(responseJson({
      profile: localTrustProfile({
        primary_services: ['AISO consulting'],
        service_area: null,
        average_lead_value: null,
        close_rate: 0.4,
        competitors: [],
      }),
    }))

    const result = await submitLocalTrustSetup({
      clientId: 'client-1',
      values: {
        primaryServices: 'AISO consulting',
        serviceArea: 'Hong Kong',
        averageLeadValue: '10000',
        closeRate: '0.4',
        competitors: 'rival.example',
      },
      errorMessage: 'Unable to save assumptions.',
      fetcher,
      onReconcile: reconcile,
      onRefresh: refresh,
    })

    expect(result.ok).toBe(true)
    expect(reconcile).toHaveBeenCalledWith({
      primaryServices: 'AISO consulting',
      serviceArea: '',
      averageLeadValue: '',
      closeRate: '0.4',
      competitors: '',
    })
    expect(refresh).toHaveBeenCalledTimes(1)
  })

  it('reports setup non-OK responses and clears saving state', async () => {
    const { submitLocalTrustSetup } = await import('@/components/dashboard/local-trust/LocalTrustSetupForm')
    const fetcher = vi.fn().mockResolvedValue(responseJson({ error: 'Nope' }, 500))
    const setError = vi.fn()
    const setSaving = vi.fn()
    const refresh = vi.fn()

    const result = await submitLocalTrustSetup({
      clientId: 'client-1',
      values: {
        primaryServices: '',
        serviceArea: '',
        averageLeadValue: '',
        closeRate: '',
        competitors: '',
      },
      errorMessage: 'Unable to save assumptions.',
      fetcher,
      onError: setError,
      onSavingChange: setSaving,
      onRefresh: refresh,
    })

    expect(result.ok).toBe(false)
    expect(setError).toHaveBeenLastCalledWith('Unable to save assumptions.')
    expect(setSaving.mock.calls).toEqual([[true], [false]])
    expect(refresh).not.toHaveBeenCalled()
  })

  it('renders action status controls', async () => {
    const { TrustGapChecklist } = await import('@/components/dashboard/local-trust/TrustGapChecklist')

    const html = renderToStaticMarkup(
      <TrustGapChecklist
        clientId="client-1"
        actions={[{
          id: 'action-1',
          client_id: 'client-1',
          snapshot_id: 'snapshot-1',
          stable_key: 'add-local-proof',
          title: 'Add local proof',
          bucket: 'proof_depth',
          impact: 'high',
          effort: 'low',
          status: 'open',
          created_at: '',
          updated_at: '',
        }]}
      />,
    )

    expect(html).toContain('Add local proof')
    expect(html).toContain('Done')
    expect(html).toContain('Skip')
  })

  it.each(['done', 'skipped'] as const)('offers an enabled Reopen control for a %s item', async status => {
    const { TrustGapChecklist } = await import('@/components/dashboard/local-trust/TrustGapChecklist')
    const html = renderToStaticMarkup(
      <TrustGapChecklist clientId="client-1" actions={[{ ...actions[0], status }]} />,
    )
    const buttons = [...html.matchAll(/<button([^>]*)>([^<]*)<\/button>/g)]
      .map(([, attributes, label]) => ({ label, disabled: /\bdisabled=/.test(attributes) }))

    expect(buttons.filter(button => !button.disabled).map(button => button.label)).toEqual(['Reopen'])
    expect(buttons.filter(button => button.disabled).map(button => button.label)).toEqual(['Done', 'Skip'])
  })

  it.each(['open', 'planned'] as const)('keeps Done and Skip available for a %s item', async status => {
    const { TrustGapChecklist } = await import('@/components/dashboard/local-trust/TrustGapChecklist')
    const html = renderToStaticMarkup(
      <TrustGapChecklist clientId="client-1" actions={[{ ...actions[0], status }]} />,
    )
    const buttons = [...html.matchAll(/<button([^>]*)>([^<]*)<\/button>/g)]
      .map(([, attributes, label]) => ({ label, disabled: /\bdisabled=/.test(attributes) }))

    expect(buttons.filter(button => !button.disabled).map(button => button.label)).toEqual(['Done', 'Skip'])
    expect(buttons.some(button => button.label === 'Reopen')).toBe(false)
  })

  it.each([
    ['en', 'Reopen'],
    ['zh-HK', '重新開啟'],
  ] as const)('localizes the integrated Reopen control in %s', async (locale, label) => {
    const { LocalTrustStep } = await import('@/components/dashboard/local-trust/LocalTrustStep')
    const html = renderToStaticMarkup(
      <NextIntlClientProvider locale={locale} messages={messages(locale)} timeZone="Asia/Hong_Kong">
        <LocalTrustStep
          lang={locale}
          clientId="client-1"
          features={getPlanFeatures('pro')}
          profile={null}
          snapshot={snapshot}
          actions={[{ ...actions[0], status: 'done' }]}
          competitors={[]}
          roiUnavailable={null}
        />
      </NextIntlClientProvider>,
    )

    expect(html).toMatch(new RegExp('<button[^>]*>' + label + '</button>'))
    if (locale === 'zh-HK') expect(html).not.toContain('>Reopen</button>')
  })

  it.each(['done', 'skipped'] as const)('persists reopening a %s item and reconciles it to Open', async status => {
    const { patchTrustGapActionStatus } = await import('@/components/dashboard/local-trust/TrustGapChecklist')
    let savedStatus: string = status
    let refreshed = false
    const pending = new Set<string>()
    const result = await patchTrustGapActionStatus({
      clientId: 'client/1 #',
      actionId: 'action/1 #',
      status: 'open',
      errorMessage: 'Unable to update action.',
      fetcher: async (url, init) => {
        expect(url).toBe('/api/dashboard/clients/client%2F1%20%23/local-trust/actions/action%2F1%20%23')
        expect(init.method).toBe('PATCH')
        expect(JSON.parse(String(init.body))).toEqual({ status: 'open' })
        expect(pending.has('action/1 #')).toBe(true)
        return responseJson({ action: { ...actions[0], id: 'action/1 #', status: 'open' } })
      },
      isPending: id => pending.has(id),
      setPending: (id, busy) => { if (busy) pending.add(id); else pending.delete(id) },
      setError: () => undefined,
      setStatus: (_id, value) => { savedStatus = value },
      onRefresh: () => { refreshed = true },
    })

    expect(result).toEqual({ ok: true, status: 'open' })
    expect(savedStatus).toBe('open')
    expect(pending.size).toBe(0)
    expect(refreshed).toBe(true)
  })

  it('patches an encoded action route with the requested status', async () => {
    const { patchTrustGapActionStatus } = await import('@/components/dashboard/local-trust/TrustGapChecklist')
    const fetcher = vi.fn().mockResolvedValue(responseJson({ action: { ...actions[0], id: 'action/1 #', status: 'done' } }))
    const setPending = vi.fn()
    const setError = vi.fn()
    const setStatus = vi.fn()
    const refresh = vi.fn()

    const result = await patchTrustGapActionStatus({
      clientId: 'client/1 #',
      actionId: 'action/1 #',
      status: 'done',
      errorMessage: 'Unable to update action.',
      fetcher,
      isPending: () => false,
      setPending,
      setError,
      setStatus,
      onRefresh: refresh,
    })

    const [[url, init]] = fetcher.mock.calls as Array<[string, RequestInit]>
    expect(result.ok).toBe(true)
    expect(url).toBe('/api/dashboard/clients/client%2F1%20%23/local-trust/actions/action%2F1%20%23')
    expect(init.method).toBe('PATCH')
    expect(JSON.parse(String(init.body))).toEqual({ status: 'done' })
    expect(setStatus).toHaveBeenCalledWith('action/1 #', 'done')
    expect(refresh).toHaveBeenCalledTimes(1)
  })

  it.each(['done', 'open'] as const)('keeps pending state per action and ignores duplicate %s clicks', async requestedStatus => {
    const { patchTrustGapActionStatus } = await import('@/components/dashboard/local-trust/TrustGapChecklist')
    const pending = new Set<string>()
    const statuses = new Map<string, string>()
    const resolvers: Array<(response: Response) => void> = []
    const fetcher = vi.fn().mockImplementation(() => new Promise<Response>(resolve => {
      resolvers.push(resolve)
    }))

    const baseOptions = {
      clientId: 'client-1',
      status: requestedStatus,
      errorMessage: 'Unable to update action.',
      fetcher,
      isPending: (actionId: string) => pending.has(actionId),
      setPending: (actionId: string, isPending: boolean) => {
        if (isPending) pending.add(actionId)
        else pending.delete(actionId)
      },
      setError: vi.fn(),
      setStatus: (actionId: string, status: string) => {
        statuses.set(actionId, status)
      },
      onRefresh: vi.fn(),
    }

    const first = patchTrustGapActionStatus({ ...baseOptions, actionId: 'action-1' })
    const duplicate = patchTrustGapActionStatus({ ...baseOptions, actionId: 'action-1' })
    const secondAction = patchTrustGapActionStatus({ ...baseOptions, actionId: 'action-2' })

    expect(fetcher).toHaveBeenCalledTimes(2)
    expect(await duplicate).toEqual({ ok: false, skipped: true })

    resolvers[0](responseJson({ action: { ...actions[0], status: requestedStatus } }))
    resolvers[1](responseJson({ action: { ...actions[0], id: 'action-2', status: requestedStatus } }))

    await Promise.all([first, secondAction])

    expect(pending.size).toBe(0)
    expect(statuses.get('action-1')).toBe(requestedStatus)
    expect(statuses.get('action-2')).toBe(requestedStatus)
  })

  it.each(['skipped', 'open'] as const)('records %s update errors against the failing action only', async requestedStatus => {
    const { patchTrustGapActionStatus } = await import('@/components/dashboard/local-trust/TrustGapChecklist')
    const pending = new Set<string>()
    const errors = new Map<string, string | null>()
    const fetcher = vi.fn().mockResolvedValue(responseJson({ error: 'Nope' }, 500))

    const result = await patchTrustGapActionStatus({
      clientId: 'client-1',
      actionId: 'action-1',
      status: requestedStatus,
      errorMessage: 'Unable to update action.',
      fetcher,
      isPending: actionId => pending.has(actionId),
      setPending: (actionId, isPending) => {
        if (isPending) pending.add(actionId)
        else pending.delete(actionId)
      },
      setError: (actionId, message) => errors.set(actionId, message),
      setStatus: vi.fn(),
      onRefresh: vi.fn(),
    })

    expect(result.ok).toBe(false)
    expect(errors.get('action-1')).toBe('Unable to update action.')
    expect(errors.has('action-2')).toBe(false)
    expect(pending.has('action-1')).toBe(false)
  })

  it('keeps dynamic errors announced and restores visible focus styles', () => {
    const setupForm = read('components/dashboard/local-trust/LocalTrustSetupForm.tsx')
    const checklist = read('components/dashboard/local-trust/TrustGapChecklist.tsx')

    expect(setupForm).toContain('role="alert"')
    expect(setupForm).toContain('focus-visible:')
    expect(checklist).toContain('role="alert"')
    expect(checklist).toContain('focus-visible:')
  })
})
