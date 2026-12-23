import { spawnSync } from 'node:child_process'
import { describe, expect, it } from 'vitest'

const FIXTURE = 'tests/fixtures/phase11-weekly-dry-run.json'

function run(args: string[], overrides: Record<string, string | undefined> = {}) {
  return spawnSync(process.execPath, ['scripts/lifecycle/phase11-weekly-dry-run.ts', ...args], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      FEATURE_LIFECYCLE_EMAIL: undefined,
      FEATURE_LIFECYCLE_INAPP: undefined,
      ...overrides,
    } as NodeJS.ProcessEnv,
    encoding: 'utf8',
    timeout: 20_000,
  })
}

describe('Phase 11 weekly dry-run CLI', () => {
  it('prints help and validates required arguments', () => {
    const help = run(['--help'])
    expect(help.status).toBe(0)
    expect(help.stdout).toContain('--input <snapshot.json>')
    expect(help.stdout).toContain('Read-only Phase 11.0')
    expect(run([]).status).toBe(1)
    expect(run(['--input']).status).toBe(1)
    expect(run(['--input', FIXTURE, '--bogus']).status).toBe(1)
    expect(run(['--input', FIXTURE, '--now']).status).toBe(1)
  })

  it('prints deterministic read-only JSON without activating email or in-app writes', () => {
    const result = run(['--input', FIXTURE, '--json'], {
      FEATURE_LIFECYCLE_EMAIL: '1',
      FEATURE_LIFECYCLE_INAPP: '1',
    })
    expect(result.status).toBe(0)
    const snapshot = JSON.parse(result.stdout)
    expect(snapshot).toMatchObject({
      schemaVersion: 1,
      phase: 11,
      stage: '11.0',
      readOnly: true,
      periodKey: '2026-W52',
      writesEnabled: false,
      inAppDeliveryImplemented: false,
      emailSenderImplemented: false,
      summary: { recipients: 2, selected: 1, skipped: 1 },
    })
    expect(snapshot.results[0].candidate.brandName).toBe('Harbour Works')
    expect(snapshot.results[1].reason).toBe('already_reserved')
    expect(result.stdout).not.toContain('DATABASE_URL')
    expect(result.stdout).not.toContain('postgresql://')
  })

  it('supports a now override and prints readable text', () => {
    const result = run(['--input', FIXTURE, '--now', '2026-12-28T00:00:00.000Z'])
    expect(result.status).toBe(0)
    expect(result.stdout).toContain('Phase 11.0 weekly in-app dry run')
    expect(result.stdout).toContain('period 2026-W53')
    expect(result.stdout).toContain('Summary: 2 selected / 2 recipients (0 skipped)')
    expect(result.stdout).toContain('review_run')
  })

  it('returns a bounded invalid-input error', () => {
    const missing = run(['--input', 'tests/fixtures/does-not-exist.json'])
    expect(missing.status).toBe(1)
    expect(missing.stderr).toContain('input file could not be read as JSON')

    const invalidShape = run(['--input', 'package.json', '--json', '--now', '2026-12-23T09:00:00Z'])
    expect(invalidShape.status).toBe(1)
    expect(invalidShape.stderr).toContain('INVALID_WEEKLY_DRY_RUN')

    const invalidNow = run(['--input', FIXTURE, '--now', 'not-a-date'])
    expect(invalidNow.status).toBe(1)
    expect(invalidNow.stderr).toContain('INVALID_LIFECYCLE_PERIOD')
  })
})
