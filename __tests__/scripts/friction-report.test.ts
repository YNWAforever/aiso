import { describe, expect, it } from 'vitest'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'

import { formatReport, isUtcDay, parseArgs } from '../../scripts/observability/friction-report.mjs'

const SCRIPT = join(process.cwd(), 'scripts', 'observability', 'friction-report.mjs')

describe('friction report CLI', () => {
  it('accepts an inclusive UTC day range with optional JSON and rejects reversed or malformed ranges', () => {
    expect(parseArgs(['--from', '2026-12-22', '--to', '2026-12-29'])).toEqual({ from: '2026-12-22', to: '2026-12-29', json: false })
    expect(parseArgs(['--json', '--to', '2026-12-29', '--from', '2026-12-22'])).toEqual({ from: '2026-12-22', to: '2026-12-29', json: true })
    for (const argv of [
      [],
      ['--from', '2026-12-29', '--to', '2026-12-22'],
      ['--from', '2026-02-30', '--to', '2026-03-01'],
      ['--from', '2026-13-01', '--to', '2026-12-22'],
      ['--from', '2026-1-1', '--to', '2026-12-22'],
      ['--from', '--to', '2026-12-22'],
    ]) {
      expect(parseArgs(argv).error, JSON.stringify(argv)).toContain('--from YYYY-MM-DD --to YYYY-MM-DD')
    }
    expect(parseArgs(['--from', '2026-12-22', '--to', '2026-12-22', '--json', '--extra']).error).toBe('unexpected argument: --extra')
  })

  it('validates real calendar days', () => {
    expect(isUtcDay('2028-02-29')).toBe(true)
    expect(isUtcDay('2027-02-29')).toBe(false)
    expect(isUtcDay('2026-02-30')).toBe(false)
    expect(isUtcDay('2026-12-22T00:00:00Z')).toBe(false)
    expect(isUtcDay('')).toBe(false)
  })

  it('formats aggregate rows and the empty range without exposing free text', () => {
    expect(formatReport({ from: '2026-12-22', to: '2026-12-22', rows: [] })).toContain('no funnel aggregates in this range')
    const report = formatReport({
      from: '2026-12-22',
      to: '2026-12-29',
      rows: [
        { day: '2026-12-22', name: 'scan_completed', locale: 'en', variant: '', hits: 3 },
        { day: '2026-12-22', name: 'guided_work_viewed', locale: 'zh-HK', variant: 'durationBucket=1_5m&view=delivery', hits: 2 },
      ],
    })
    expect(report).toContain('directional only')
    expect(report).toContain('2026-12-22  scan_completed')
    expect(report).toContain('zh-HK')
    expect(report).toContain('durationBucket=1_5m&view=delivery')
    expect(report).toContain(' 2')
  })

  it('exits 2 with a constant message when required arguments or DATABASE_URL are missing', () => {
    const run = (args: string[]) => {
      try {
        execFileSync(process.execPath, [SCRIPT, ...args], {
          encoding: 'utf8', stdio: 'pipe', env: { ...process.env, DATABASE_URL: '' },
        })
        return null
      } catch (error) {
        return error as { status?: number; stderr?: string }
      }
    }
    const noArgs = run([])
    expect(noArgs?.status).toBe(2)
    expect(String(noArgs?.stderr)).toContain('usage: friction-report.mjs --from YYYY-MM-DD --to YYYY-MM-DD')
    const noUrl = run(['--from', '2026-12-22', '--to', '2026-12-22'])
    expect(noUrl?.status).toBe(2)
    expect(String(noUrl?.stderr)).toContain('DATABASE_URL is required')
  })
})
