import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = process.cwd()
const BRAND_A = '20000000-0000-4000-8000-000000000091'
const BRAND_B = '20000000-0000-4000-8000-000000000092'

function cleanEnv(overrides: Record<string, string | undefined> = {}): NodeJS.ProcessEnv {
  const env: Record<string, string | undefined> = { ...process.env }
  for (const key of Object.keys(env)) {
    if (
      key.startsWith('PULSE_') || key.startsWith('FEATURE_PULSE_')
      || key === 'DATABASE_URL' || key.startsWith('PHASE9_')
    ) delete env[key]
  }
  for (const [key, value] of Object.entries(overrides)) {
    if (value === undefined) delete env[key]
    else env[key] = value
  }
  return env as NodeJS.ProcessEnv
}

function run(args: string[], overrides: Record<string, string | undefined> = {}) {
  return spawnSync(process.execPath, ['scripts/operator/phase9-operator.ts', ...args], {
    cwd: ROOT, env: cleanEnv(overrides), encoding: 'utf8', timeout: 20_000,
  })
}

describe('Phase 9 operator CLI', () => {
  it('prints usage and rejects missing or unexpected arguments', () => {
    const help = run(['--help'])
    expect(help.status).toBe(0)
    expect(help.stdout).toContain('phase9-operator.ts status')
    expect(help.stdout).toContain('phase9-operator.ts closeout')
    expect(run([]).status).toBe(1)
    expect(run(['bogus']).status).toBe(1)
    expect(run(['status', '--bogus']).status).toBe(1)
    expect(run(['closeout', '--out']).status).toBe(1)
    expect(run(['status', '--hosted']).status).toBe(1)
  })

  it('reports PAUSED with no pilot config, no database contact and the committed hosted register at 0/6', () => {
    const result = run(['status', '--json'])
    expect(result.status).toBe(0)
    const snapshot = JSON.parse(result.stdout)
    expect(snapshot).toMatchObject({
      schemaVersion: 1, ruleVersion: '2026-12-23.v1', readOnly: true, outcome: 'paused', closeoutDue: false,
      reasons: ['pilot_not_configured'],
      window: { state: 'not_configured', startAt: null, endAt: null, closeoutDueAt: null },
      hosted: { valid: true, ready: false, observed: 0, total: 6, fullyCovered: 0, failedRows: [], prematureRows: [] },
      pilot: { available: false, reason: 'not_requested' },
      friction: { available: false, totalHits: null, rows: null, unavailableReason: 'not_requested' },
    })
    expect(snapshot.hosted.blockers).toEqual([
      'controlled_scan_target', 'designated_mailbox', 'distinct_approver', 'isolated_test_owner', 'stripe_test_mode',
    ])
    expect(result.stdout).not.toContain('DATABASE_URL')
    expect(result.stdout).not.toContain('postgresql://')
  })

  it('prints a human snapshot and writes an explicit --out receipt, exiting 0 for paused', () => {
    const dir = mkdtempSync(join(tmpdir(), 'phase9-operator-'))
    try {
      const out = join(dir, 'nested', 'closeout.json')
      const result = run(['closeout', '--out', out])
      expect(result.status).toBe(0)
      expect(result.stdout).toContain('Outcome: PAUSED')
      expect(result.stdout).toContain('Hosted acceptance: 0/6 observed')
      const snapshot = JSON.parse(readFileSync(out, 'utf8'))
      expect(snapshot).toMatchObject({ outcome: 'paused', readOnly: true, ruleVersion: '2026-12-23.v1' })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('never echoes provider keys or a database URL even when configuration is invalid', () => {
    const providerValue = ['phase9', 'cli', 'provider', 'sentinel'].join('-')
    const dbValue = ['phase9', 'cli', 'db', 'sentinel'].join('-')
    const dsn = ['postgresql://user', ':', dbValue, '@cli-sentinel.invalid/db'].join('')
    const result = run(['closeout', '--json'], {
      PULSE_PILOT_CLIENT_IDS: 'not-a-uuid',
      PULSE_PILOT_START_AT: 'not-a-timestamp',
      PULSE_PILOT_OPENROUTER_API_KEY: providerValue,
      DATABASE_URL: dsn,
      PULSE_COLLECTION_PAUSED: '1',
    })
    expect(result.status).toBe(0)
    const snapshot = JSON.parse(result.stdout)
    expect(snapshot.outcome).toBe('paused')
    expect(snapshot.reasons).toEqual(expect.arrayContaining(['pilot_window_invalid:client_ids_count', 'pilot_window_invalid:start_at_format']))
    expect(result.stdout + result.stderr).not.toContain(providerValue)
    expect(result.stdout + result.stderr).not.toContain(dbValue)
    expect(result.stdout + result.stderr).not.toContain('postgresql://')
  })

  it('marks an unreadable hosted register invalid without crashing when no window exists', () => {
    const dir = mkdtempSync(join(tmpdir(), 'phase9-hosted-'))
    try {
      const missing = join(dir, 'missing.json')
      const result = run(['status', '--json', '--hosted', missing])
      expect(result.status).toBe(0)
      expect(JSON.parse(result.stdout)).toMatchObject({
        outcome: 'paused',
        hosted: { valid: false, ready: false, observed: 0, total: 6 },
      })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('exits 10 for a stop closeout while still writing the JSON receipt', () => {
    const dir = mkdtempSync(join(tmpdir(), 'phase9-stop-'))
    try {
      const out = join(dir, 'stop.json')
      const result = run(['closeout', '--json', '--hosted', join(dir, 'missing.json'), '--out', out], {
        PULSE_PILOT_CLIENT_IDS: `${BRAND_A},${BRAND_B}`,
        PULSE_PILOT_START_AT: '2026-11-01T00:00:00Z',
      })
      expect(result.status).toBe(10)
      const snapshot = JSON.parse(result.stdout)
      expect(snapshot).toMatchObject({
        outcome: 'stop', closeoutDue: true, reasons: ['hosted_register_invalid'], stopReasons: ['hosted_register_invalid'],
      })
      expect(JSON.parse(readFileSync(out, 'utf8'))).toEqual(snapshot)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
