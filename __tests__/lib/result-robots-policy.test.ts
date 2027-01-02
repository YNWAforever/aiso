import { describe, expect, it } from 'vitest'
import { robotsPolicyScan } from '../fixtures/result-robots-policy'
import { buildPublicResultSummary } from '@/lib/result-access'

describe('homepage search crawl policy in the public result', () => {
  it('keeps training opt-outs, an unsuccessful scanner request, and legacy scoring distinct', async () => {
    const scan = await robotsPolicyScan({ rules: 'User-agent: GPTBot\nDisallow: /\nUser-agent: Claude-User\nDisallow: /' })
    const before = JSON.stringify(scan)
    const summary = buildPublicResultSummary(scan)

    expect(summary.teaser.searchRobotsPolicy).toBe('not_restricted')
    expect(summary.teaser.collectorAccess).toEqual(expect.arrayContaining([
      expect.objectContaining({ crawler: 'GPTBot', role: 'training', policy: 'blocked' }),
      expect.objectContaining({ crawler: 'Claude-User', role: 'user_triggered', policy: 'blocked' }),
      expect.objectContaining({ crawler: 'PerplexityBot', role: 'search', policy: 'allowed', probe: 'unreachable' }),
    ]))
    expect(summary.teaser.platformVisibility.every(platform => platform.status === 'not_measured')).toBe(true)
    expect(summary.checks.c1_robots).toBe('fail')
    expect(summary.score).toBe(62)
    expect(JSON.stringify(summary)).not.toContain('Disallow:')
    expect(JSON.stringify(scan)).toBe(before)
  })

  it.each([
    'User-agent: OAI-SearchBot\nDisallow: /',
    'User-agent: *\nDisallow: /\nUser-agent: GPTBot\nAllow: /',
  ])('recognizes a declared homepage restriction with %s', async rules => {
    const scan = await robotsPolicyScan({ rules })
    expect(buildPublicResultSummary(scan).teaser.searchRobotsPolicy).toBe('restricted')
  })

  it('does not generalize a private subtree rule to the homepage', async () => {
    const scan = await robotsPolicyScan({ rules: 'User-agent: Claude-SearchBot\nDisallow: /private' })
    expect(buildPublicResultSummary(scan).teaser.searchRobotsPolicy).toBe('not_restricted')
  })

  it.each([404, 410])('treats an observed %i as no published rules without changing the legacy verdict', async status => {
    const scan = await robotsPolicyScan({ status })
    expect(buildPublicResultSummary(scan)).toMatchObject({
      score: 62, checks: { c1_robots: 'fail' }, teaser: { searchRobotsPolicy: 'no_file' },
    })
  })

  it.each([401, 403, 429, 503, 204, 206])('keeps an inconclusive HTTP %i unknown', async status => {
    const scan = await robotsPolicyScan({ status })
    expect(buildPublicResultSummary(scan).teaser.searchRobotsPolicy).toBe('unknown')
  })

  it.each([
    { mime: 'text/html' },
    { mime: 'application/octet-stream' },
    { robotsOrigin: 'https://another-site.example' },
    { robotsOrigin: 'https://another-site.example', status: 404 },
    { pageOrigin: 'https://another-site.example' },
  ])('does not infer policy from mismatched evidence %j', async settings => {
    const scan = await robotsPolicyScan(settings)
    expect(buildPublicResultSummary(scan).teaser.searchRobotsPolicy).toBe('unknown')
  })

  it('does not infer missing rules from a legacy message alone', async () => {
    const scan = await robotsPolicyScan({ status: 404 })
    delete scan.results.evidence
    expect(buildPublicResultSummary(scan).teaser.searchRobotsPolicy).toBe('unknown')
  })

  it('does not infer permission from incomplete or contradictory search rows', async () => {
    const scan = await robotsPolicyScan()
    const robots = scan.results.c1_robots
    const rows = robots.collectorAccess!
    robots.collectorAccess = rows.filter(row => row.crawler !== 'OAI-SearchBot')
    expect(buildPublicResultSummary(scan).teaser.searchRobotsPolicy).toBe('unknown')

    robots.collectorAccess = [...rows, { crawler: 'OAI-SearchBot', role: 'search', policy: 'blocked', probe: 'not_measured' }]
    expect(buildPublicResultSummary(scan).teaser.searchRobotsPolicy).toBe('unknown')
  })

  it('does not accept network probe rows in place of the robots rules', async () => {
    const scan = await robotsPolicyScan()
    delete scan.results.c1_robots.collectorAccess
    scan.results.c3_bot_access.collectorAccess = [
      { crawler: 'OAI-SearchBot', role: 'search', policy: 'allowed', probe: 'reachable' },
      { crawler: 'Claude-SearchBot', role: 'search', policy: 'allowed', probe: 'reachable' },
      { crawler: 'PerplexityBot', role: 'search', policy: 'allowed', probe: 'reachable' },
    ]
    expect(buildPublicResultSummary(scan).teaser.searchRobotsPolicy).toBe('unknown')
  })
})
