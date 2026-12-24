import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = process.cwd()
const ACCOUNT_A = '10000000-0000-4000-8000-000000000141'
const ACCOUNT_B = '10000000-0000-4000-8000-000000000142'
const CLOSED_WINDOW = ['--since', '2026-12-01', '--until', '2026-12-22']

function cleanEnv(overrides: Record<string, string | undefined> = {}): NodeJS.ProcessEnv {
  const env: Record<string, string | undefined> = { ...process.env }
  delete env.DATABASE_URL
  for (const [key, value] of Object.entries(overrides)) {
    if (value === undefined) delete env[key]
    else env[key] = value
  }
  return env as NodeJS.ProcessEnv
}

function run(args: string[], overrides: Record<string, string | undefined> = {}) {
  return spawnSync(process.execPath, ['scripts/lifecycle/receipt.ts', ...args], {
    cwd: ROOT, env: cleanEnv(overrides), encoding: 'utf8', timeout: 20_000,
  })
}

describe('Phase 12.0 lifecycle receipt CLI', () => {
  it('prints help and rejects invalid usage with exit 1', () => {
    const help = run(['--help'])
    expect(help.status).toBe(0)
    expect(help.stdout).toContain('node scripts/lifecycle/receipt.ts --since <time> --until <time>')
    expect(help.stdout).toContain('--account <uuid>')

    const invalid = [
      [[], '--since is required'],
      [['--since', '2026-12-01'], '--until is required'],
      [['--since', '2026-12-22', '--until', '2026-12-01'], 'invalid --since/--until'],
      [['--since', '2026-01-01', '--until', '2026-12-01'], 'invalid --since/--until'],
      [['--since', '2026-02-30', '--until', '2026-12-01'], 'invalid --since/--until'],
      [[...CLOSED_WINDOW, '--account', 'not-a-uuid'], 'invalid --account'],
      [[...CLOSED_WINDOW, '--bogus'], 'unexpected argument'],
      [['--until', '2026-12-22', '--since'], 'missing --since value'],
    ] as const
    for (const [args, expected] of invalid) {
      const result = run([...args])
      expect(result.status, args.join(' ')).toBe(1)
      expect(result.stderr).toContain(expected)
    }
  })

  it('returns a hold JSON receipt when DATABASE_URL is missing and prints no secrets', () => {
    const result = run([...CLOSED_WINDOW, '--json'])
    expect(result.status).toBe(0)
    const snapshot = JSON.parse(result.stdout)
    expect(snapshot).toMatchObject({
      schemaVersion: 1, phase: 12, stage: '12.0', ruleVersion: '2026-12-24.v1', readOnly: true,
      outcome: 'hold',
      window: { state: 'closed', since: '2026-12-01T00:00:00.000Z', until: '2026-12-22T00:00:00.000Z' },
      scope: { accounts: null },
      evidence: { available: false, reason: 'database_url_missing' },
      reasons: ['facts_unavailable'],
      nextActions: ['keep_lifecycle_inapp_disabled', 'restore_database_access'],
    })
    expect(snapshot.touchpoints).toHaveLength(4)
    for (const touchpoint of snapshot.touchpoints) {
      expect(touchpoint).toMatchObject({ decision: 'hold', reasons: ['facts_unavailable'] })
      expect(touchpoint.counts.reserved).toBe(0)
    }
    expect(result.stdout).not.toContain('postgresql://')
    expect(result.stdout).not.toContain('DATABASE_URL')

    const human = run(CLOSED_WINDOW)
    expect(human.status).toBe(0)
    expect(human.stdout).toContain('Phase 12.0 lifecycle receipt')
    expect(human.stdout).toContain('Outcome: HOLD')
    expect(human.stdout).toContain('Evidence: unavailable (database_url_missing)')
    expect(human.stdout).toContain('- weekly_next_move: HOLD (facts_unavailable)')
  })

  it('holds an open window even without reader facts', () => {
    const now = Date.now()
    const since = new Date(now - 24 * 60 * 60 * 1000).toISOString()
    const until = new Date(now + 60 * 60 * 1000).toISOString()
    const result = run(['--since', since, '--until', until, '--json'])
    expect(result.status).toBe(0)
    const snapshot = JSON.parse(result.stdout)
    expect(snapshot.window.state).toBe('open')
    expect(snapshot.outcome).toBe('hold')
    expect(snapshot.reasons).toEqual(['window_open'])
    expect(snapshot.nextActions).toEqual(['await_window_close', 'keep_lifecycle_inapp_disabled'])
    expect(snapshot.touchpoints.every((entry: { reasons: string[] }) => entry.reasons.join(',') === 'window_open')).toBe(true)
  })

  it('normalizes the account scope without hiding invalid input', () => {
    const result = run([
      ...CLOSED_WINDOW, '--account', ACCOUNT_B, '--account', ACCOUNT_A,
      '--account', ACCOUNT_B.toUpperCase(), '--json',
    ])
    expect(result.status).toBe(0)
    const snapshot = JSON.parse(result.stdout)
    expect(snapshot.scope).toEqual({ accounts: [ACCOUNT_A, ACCOUNT_B] })
    expect(snapshot.evidence.reason).toBe('database_url_missing')
  })

  it('writes the explicit --out JSON receipt and keeps human stdout', () => {
    const dir = mkdtempSync(join(tmpdir(), 'lifecycle-receipt-'))
    try {
      const out = join(dir, 'nested', 'receipt.json')
      const result = run([...CLOSED_WINDOW, '--out', out])
      expect(result.status).toBe(0)
      expect(result.stdout).toContain('Outcome: HOLD')
      const snapshot = JSON.parse(readFileSync(out, 'utf8'))
      expect(snapshot).toMatchObject({
        outcome: 'hold', readOnly: true, stage: '12.0',
        evidence: { available: false, reason: 'database_url_missing' },
      })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('turns a failed database read into a query_failed hold without echoing the URL', () => {
    const sentinel = ['receipt', 'sentinel', 'do-not-print'].join('-')
    const result = run([...CLOSED_WINDOW, '--json'], { DATABASE_URL: sentinel })
    expect(result.status).toBe(0)
    const snapshot = JSON.parse(result.stdout)
    expect(snapshot.outcome).toBe('hold')
    expect(snapshot.evidence).toEqual({ available: false, reason: 'query_failed' })
    expect(result.stdout + result.stderr).not.toContain(sentinel)
    expect(result.stdout + result.stderr).not.toContain('postgresql://')
  })
})
