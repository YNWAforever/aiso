import { checkRobots } from '@/lib/checks/robots'
import { buildScanEvidence, describeEvidenceUrl, parsedHeaderSignals } from '@/lib/scan-evidence'
import { createScanEvidenceCapture } from '@/lib/scan-evidence-capture'
import { emitFetchEvidence } from '@/lib/scan-evidence-context'
import type { Scan } from '@/lib/types'

const origin = 'https://sample-shop.example'

export async function robotsPolicyScan({
  status = 200,
  rules = 'User-agent: *\nAllow: /\n',
  mime = 'text/plain; charset=utf-8',
  robotsOrigin = origin,
  pageOrigin = origin,
}: {
  status?: number
  rules?: string
  mime?: string
  robotsOrigin?: string
  pageOrigin?: string
} = {}): Promise<Scan> {
  const capture = createScanEvidenceCapture(async input => {
    if (input !== `${origin}/robots.txt`) throw new Error('Unexpected fixture request')
    const response = new Response(status === 204 ? null : rules, { status, headers: { 'Content-Type': mime } })
    emitFetchEvidence({
      check: 'c1_robots',
      target: describeEvidenceUrl(`${robotsOrigin}/robots.txt`),
      collection: response.ok || status === 404 || status === 410 ? 'complete' : 'failed',
      httpStatus: status,
      signals: parsedHeaderSignals(response.headers),
    })
    return response
  })
  const robots = await checkRobots(origin, capture.forCheck('c1_robots'))
  return {
    id: 'robots-policy-sample',
    url: origin,
    domain: 'sample-shop.example',
    score: 62,
    grade: 'C',
    account_id: 'sample-account',
    created_at: '2026-12-30T09:00:00.000Z',
    results: {
      c1_robots: robots,
      c2_llms_txt: { status: 'pass', message: 'llms_txt_found' },
      c3_bot_access: { status: 'warn', message: 'bots_partially_blocked', collectorAccess: [
        { crawler: 'PerplexityBot', role: 'search', policy: 'unknown', probe: 'unreachable' },
      ] },
      c4_structured_data: { status: 'pass', message: 'schema_found' },
      c5_extractability: { status: 'pass', message: 'extractability_good' },
      evidence: buildScanEvidence({
        requestedUrl: origin,
        evaluatedUrl: origin,
        industry: null,
        region: null,
        sitemapSource: null,
        checks: {
          ...capture.checks([{ status: 'fulfilled', value: robots }], ['c1_robots']),
          c3_bot_access: { assessment: 'warn', collection: 'complete' },
        },
        observations: [
          { check: 'page', target: describeEvidenceUrl(pageOrigin), collection: 'complete', httpStatus: 200 },
          ...capture.observations,
        ],
      }),
    },
  }
}
