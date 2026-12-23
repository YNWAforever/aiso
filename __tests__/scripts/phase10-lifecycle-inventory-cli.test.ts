import { spawnSync } from 'node:child_process'
import { describe, expect, it } from 'vitest'

function env(overrides: Record<string, string | undefined> = {}): NodeJS.ProcessEnv {
  return { ...process.env, ...overrides } as NodeJS.ProcessEnv
}

function run(args: string[], overrides: Record<string, string | undefined> = {}) {
  const childEnv = env({ FEATURE_LIFECYCLE_EMAIL: undefined, ...overrides })
  return spawnSync(process.execPath, ['scripts/lifecycle/phase10-inventory.ts', ...args], {
    cwd: process.cwd(), env: childEnv, encoding: 'utf8', timeout: 20_000,
  })
}

describe('Phase 10 lifecycle inventory CLI', () => {
  it('prints help and rejects unexpected arguments', () => {
    const help = run(['--help'])
    expect(help.status).toBe(0)
    expect(help.stdout).toContain('phase10-inventory.ts [--json]')
    expect(run(['--bogus']).status).toBe(1)
  })

  it('reports default-off email and no sender in JSON', () => {
    const result = run(['--json'])
    expect(result.status).toBe(0)
    const snapshot = JSON.parse(result.stdout)
    expect(snapshot).toMatchObject({
      phase: 10, stage: '10.0', readOnly: true, emailMasterEnabled: false, senderImplemented: false,
      touchpoints: ['weekly_next_move', 'monthly_close', 'approval_nudge', 'delivery_nudge'],
    })
    expect(snapshot.inventory).toHaveLength(8)
    expect(snapshot.gaps).toHaveLength(8)
    expect(result.stdout).not.toContain('DATABASE_URL')
    expect(result.stdout).not.toContain('postgresql://')
  })

  it('offers no sender even when the future master flag is set', () => {
    const result = run(['--json'], { FEATURE_LIFECYCLE_EMAIL: '1' })
    expect(result.status).toBe(0)
    expect(JSON.parse(result.stdout)).toMatchObject({ emailMasterEnabled: true, senderImplemented: false })
  })

  it('prints a readable read-only summary', () => {
    const result = run([])
    expect(result.status).toBe(0)
    expect(result.stdout).toContain('Phase 10 lifecycle inventory')
    expect(result.stdout).toContain('Lifecycle email master flag FEATURE_LIFECYCLE_EMAIL: disabled (default)')
    expect(result.stdout).toContain('Lifecycle sender implemented: no')
    expect(result.stdout).toContain('Existing channels (8)')
    expect(result.stdout).toContain('Gaps (8)')
  })
})
