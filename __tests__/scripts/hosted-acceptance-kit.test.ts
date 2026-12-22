import { describe, expect, it } from 'vitest'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const REGISTER = join(process.cwd(), 'docs', 'ux', 'phase6-hosted-acceptance.json')
const SCRIPT = join(process.cwd(), 'scripts', 'acceptance', 'hosted-kit.mjs')

import { formatPreflight, formatStatus, preflightRegister, registerStatus, validateRegister } from '../../scripts/acceptance/hosted-kit.mjs'

type Attempt = {
  row: string; utc: string; buildSha: string; locale: string; viewport: string
  actor: string; result: string; evidenceRef: string
}
type Prerequisite = { id: string; state: string; note: string }
type Row = { id: string; title: string; status: string; blocker: string | null; attempts: Attempt[] }
type Register = {
  schemaVersion: number; phase: number; baselineBuild: string; cutoff: string
  prerequisites: Prerequisite[]; rows: Row[]
}
type Status = {
  baselineBuild: string; cutoff: string; total: number; observed: number; fullyCovered: number
  rows: {
    id: string; title: string; status: string; blocker: string | null; attempts: number
    coverage: { expected: number; passed: number; failed: number; complete: boolean }
  }[]
  prerequisites: Prerequisite[]
}
const load = () => JSON.parse(readFileSync(REGISTER, 'utf8')) as Register
const clone = () => JSON.parse(JSON.stringify(load())) as Register

const BUILD = '3244d9ffb3d9feaf4144371291dc9a537248340d'
const attempt = (over: Partial<Attempt> = {}): Attempt => ({
  row: 'scan_creation', utc: '2026-12-23T02:15:00.000Z', buildSha: BUILD, locale: 'en', viewport: 'desktop',
  actor: 'owner', result: 'pass', evidenceRef: 'private-evidence/2026-12-23/scan-creation-en-desktop', ...over,
})
const observe = (row = 'scan_creation', over: Partial<Attempt> = {}): Register => {
  const register = clone()
  const target = register.rows.find(item => item.id === row)!
  target.status = 'observed-pass'
  target.blocker = null
  target.attempts = [attempt({ row, ...over })]
  return register
}
const errorsOf = (register: unknown) => validateRegister(register).errors.join('\n')

describe('Phase 6 hosted acceptance kit', () => {
  it('validates the committed register as unobserved with named blockers', () => {
    const register = load()
    expect(validateRegister(register)).toEqual({ ok: true, errors: [] })
    const status = registerStatus(register) as Status
    expect(status.total).toBe(6)
    expect(status.observed).toBe(0)
    expect(status.fullyCovered).toBe(0)
    expect(status.rows.map(row => row.id)).toEqual([
      'scan_creation', 'onboarding_to_home', 'independent_approval',
      'delivery_and_outcome', 'email_delivery', 'payment_test_mode',
    ])
    for (const row of status.rows) {
      expect(row.status).toBe('blocked')
      expect(row.blocker).toBeTruthy()
      expect(row.coverage).toEqual({ expected: 4, passed: 0, failed: 0, complete: false })
    }
    expect(status.prerequisites.map(item => `${item.id}=${item.state}`)).toEqual([
      'isolated_test_owner=missing', 'distinct_approver=missing', 'designated_mailbox=missing',
      'stripe_test_mode=unconfirmed', 'controlled_scan_target=missing',
    ])
    expect(formatStatus(status)).toContain('Observed 0/6 rows')
  })

  it('accepts an observed row with a dated attempt and updates the summary', () => {
    const register = observe()
    expect(validateRegister(register)).toEqual({ ok: true, errors: [] })
    const status = registerStatus(register) as Status
    expect(status.observed).toBe(1)
    expect(status.fullyCovered).toBe(0)
    expect(status.rows[0]!.coverage).toEqual({ expected: 4, passed: 1, failed: 0, complete: false })
    expect(formatStatus(status)).toContain('1/4 cells passing')
    expect(formatStatus(status)).toContain('fully passing locale × viewport coverage 0/6')
    // An observed-fail followed by a later pass is an observed-pass.
    const fixed = observe()
    fixed.rows[0].attempts.unshift(attempt({ utc: '2026-12-23T01:00:00.000Z', result: 'fail' }))
    expect(validateRegister(fixed)).toEqual({ ok: true, errors: [] })
  })

  it('separates attempt count from full locale × viewport coverage per row', () => {
    const register = clone()
    const row = register.rows[0]!
    row.status = 'observed-pass'
    row.blocker = null
    row.attempts = [
      attempt({ utc: '2026-12-23T02:00:00.000Z' }),
      attempt({ utc: '2026-12-23T02:01:00.000Z' }),
      attempt({ utc: '2026-12-23T02:02:00.000Z' }),
      attempt({ utc: '2026-12-23T02:03:00.000Z' }),
    ]
    expect(validateRegister(register)).toEqual({ ok: true, errors: [] })
    let status = registerStatus(register) as Status
    expect(status.rows[0]!.attempts).toBe(4)
    expect(status.rows[0]!.coverage).toEqual({ expected: 4, passed: 1, failed: 0, complete: false })
    expect(status.fullyCovered).toBe(0)

    row.attempts = [
      attempt({ utc: '2026-12-23T02:00:00.000Z', locale: 'en', viewport: 'desktop' }),
      attempt({ utc: '2026-12-23T02:01:00.000Z', locale: 'en', viewport: 'mobile' }),
      attempt({ utc: '2026-12-23T02:02:00.000Z', locale: 'zh-HK', viewport: 'desktop' }),
      attempt({ utc: '2026-12-23T02:03:00.000Z', locale: 'zh-HK', viewport: 'mobile' }),
    ]
    expect(validateRegister(register)).toEqual({ ok: true, errors: [] })
    status = registerStatus(register) as Status
    expect(status.rows[0]!.coverage).toEqual({ expected: 4, passed: 4, failed: 0, complete: true })
    expect(status.fullyCovered).toBe(1)
    expect(formatStatus(status)).toContain('4/4 cells passing')

    row.attempts.push(attempt({
      utc: '2026-12-23T03:00:00.000Z', locale: 'zh-HK', viewport: 'mobile', result: 'fail',
    }))
    row.status = 'observed-fail'
    expect(validateRegister(register)).toEqual({ ok: true, errors: [] })
    status = registerStatus(register) as Status
    expect(status.rows[0]!.coverage).toEqual({ expected: 4, passed: 3, failed: 1, complete: false })
    expect(status.fullyCovered).toBe(0)
    expect(formatStatus(status)).toContain('3/4 cells passing, 1 failing (5 attempt(s))')
  })

  it('refuses malformed rows, unknown vocabulary and missing attempts or blockers', () => {
    expect(errorsOf({ ...clone(), rows: clone().rows.slice(0, 5) })).toMatch(/rows: expected exactly 6 rows/)
    expect(errorsOf({ ...clone(), rows: clone().rows.slice(0, 5) })).toMatch(/missing payment_test_mode/)
    const unknown = clone(); unknown.rows[0].id = 'not_a_row'
    expect(errorsOf(unknown)).toMatch(/unknown row/)
    const badStatus = clone(); badStatus.rows[0].status = 'pass'
    expect(errorsOf(badStatus)).toMatch(/status: expected/)
    const observedNoAttempt = clone(); observedNoAttempt.rows[0].status = 'observed-pass'; observedNoAttempt.rows[0].blocker = null
    expect(errorsOf(observedNoAttempt)).toMatch(/needs at least one dated attempt/)
    const noBlocker = clone(); noBlocker.rows[0].blocker = null
    expect(errorsOf(noBlocker)).toMatch(/needs a named blocker/)
    const attemptOnBlocked = clone(); attemptOnBlocked.rows[0].attempts = [attempt()]
    expect(errorsOf(attemptOnBlocked)).toMatch(/attempts belong to an observed row/)
    const mismatched = observe()
    mismatched.rows[0]!.attempts[0]!.result = 'fail'
    expect(errorsOf(mismatched)).toMatch(/must match the latest attempt result/)
  })

  it('refuses incomplete attempts and secret-looking fields anywhere', () => {
    const keys = ['utc', 'buildSha', 'locale', 'viewport', 'actor', 'result', 'evidenceRef', 'row'] as const
    for (const key of keys) {
      const register = observe()
      delete (register.rows[0]!.attempts[0] as unknown as Record<string, unknown>)[key]
      expect(errorsOf(register), key).toMatch(/unexpected or missing fields/)
    }
    expect(errorsOf(observe('scan_creation', { buildSha: 'abc' }))).toMatch(/buildSha/)
    expect(errorsOf(observe('scan_creation', { locale: 'fr' }))).toMatch(/locale/)
    expect(errorsOf(observe('scan_creation', { viewport: 'tablet' }))).toMatch(/viewport/)
    expect(errorsOf(observe('scan_creation', { actor: 'admin' }))).toMatch(/actor/)
    expect(errorsOf(observe('scan_creation', { result: 'skip' }))).toMatch(/result/)
    expect(errorsOf(observe('scan_creation', { utc: '2026-12-23 02:15' }))).toMatch(/utc/)
    expect(errorsOf(observe('onboarding_to_home', { row: 'scan_creation' }))).toMatch(/expected onboarding_to_home/)
    expect(errorsOf(observe('scan_creation', { evidenceRef: '../private/evidence' }))).toMatch(/evidenceRef/)
    expect(errorsOf(observe('scan_creation', { evidenceRef: 'https://example.com/x' }))).toMatch(/evidenceRef/)
    expect(errorsOf(observe('scan_creation', { evidenceRef: 'person@example.com' }))).toMatch(/evidenceRef/)

    for (const field of ['token', 'cookie', 'magicLink', 'email', 'totp', 'secret']) {
      const register = clone()
      ;(register.rows[0] as unknown as Record<string, unknown>)[field] = 'should not be here'
      expect(errorsOf(register), field).toMatch(/secret-looking field/)
    }
    const unknownField: Record<string, unknown> = clone()
    unknownField.extra = true
    expect(errorsOf(unknownField)).toMatch(/expected keys/)
  })

  it('refuses incomplete prerequisites', () => {
    const missing = clone(); missing.prerequisites = missing.prerequisites.slice(0, 4)
    expect(errorsOf(missing)).toMatch(/prerequisites: expected exactly 5 entries/)
    expect(errorsOf(missing)).toMatch(/missing controlled_scan_target/)
    const badState = clone(); badState.prerequisites[0].state = 'ready'
    expect(errorsOf(badState)).toMatch(/state: expected met, missing or unconfirmed/)
    const unknown = clone(); unknown.prerequisites[0].id = 'nope'
    expect(errorsOf(unknown)).toMatch(/unknown prerequisite/)
  })

  it('runs as a CLI for validate and status, and exits non-zero on an invalid register', () => {
    const info = execFileSync(process.execPath, [SCRIPT, 'validate'], { encoding: 'utf8' })
    expect(info).toContain('hosted acceptance register: valid')
    const json = JSON.parse(execFileSync(process.execPath, [SCRIPT, 'status', '--json'], { encoding: 'utf8' })) as Status
    expect(json.observed).toBe(0)
    expect(json.total).toBe(6)
    const dir = mkdtempSync(join(tmpdir(), 'hosted-kit-'))
    const broken = join(dir, 'broken.json')
    writeFileSync(broken, JSON.stringify({ ...clone(), phase: 5 }))
    const failed = (() => {
      try {
        execFileSync(process.execPath, [SCRIPT, 'validate', '--file', broken], { encoding: 'utf8', stdio: 'pipe' })
        return null
      } catch (error) {
        return error as { status?: number; stderr?: string }
      }
    })()
    expect(failed?.status).toBe(1)
    expect(String(failed?.stderr)).toContain('phase: expected 6')
  })

  it('reports the committed register as NOT READY with the five named blockers', () => {
    const result = preflightRegister(load())
    expect(result.valid).toBe(true)
    expect(result.ok).toBe(true)
    expect(result.ready).toBe(false)
    expect(result.errors).toEqual([])
    expect(result.prematureRows).toEqual([])
    expect(result.blockers.map((blocker: { id: string; state: string }) => `${blocker.id}=${blocker.state}`)).toEqual([
      'isolated_test_owner=missing', 'distinct_approver=missing', 'designated_mailbox=missing',
      'stripe_test_mode=unconfirmed', 'controlled_scan_target=missing',
    ])
    expect(formatPreflight(result)).toContain('hosted acceptance preflight: NOT READY')
  })

  it('is READY only when all five prerequisites are met', () => {
    const register = clone()
    for (const prerequisite of register.prerequisites) {
      prerequisite.state = 'met'
      prerequisite.note = 'Confirmed privately for the isolated test workspace.'
    }
    expect(preflightRegister(register)).toEqual({
      valid: true, ok: true, ready: true, errors: [], blockers: [], prematureRows: [],
    })
    const observed = observe()
    for (const prerequisite of observed.prerequisites) {
      prerequisite.state = 'met'
      prerequisite.note = 'Confirmed privately for the isolated test workspace.'
    }
    const withAttempt = preflightRegister(observed)
    expect(withAttempt).toMatchObject({ valid: true, ok: true, ready: true, prematureRows: [] })
    expect(formatPreflight(withAttempt)).toBe('hosted acceptance preflight: READY')
  })

  it('refuses an observed claim while any prerequisite is unmet', () => {
    const result = preflightRegister(observe())
    expect(result).toMatchObject({
      valid: true, ok: false, ready: false, errors: [], prematureRows: ['scan_creation'],
    })
    expect(result.blockers).toHaveLength(5)
    expect(formatPreflight(result)).toContain('hosted acceptance preflight: REFUSED')
    const malformed = preflightRegister({ ...clone(), phase: 5 })
    expect(malformed).toMatchObject({ valid: false, ok: false, ready: false })
    expect(formatPreflight(malformed)).toContain('hosted acceptance preflight: INVALID')
  })

  it('exposes preflight through the CLI with exit 2 for blocked/refused and 0 for ready', () => {
    const run = (args: string[]) => {
      try {
        return { status: 0, stdout: execFileSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8', stdio: 'pipe' }), stderr: '' }
      } catch (error) {
        const failure = error as { status?: number; stdout?: string; stderr?: string }
        return { status: failure.status ?? -1, stdout: String(failure.stdout ?? ''), stderr: String(failure.stderr ?? '') }
      }
    }
    const blocked = run(['preflight'])
    expect(blocked.status).toBe(2)
    expect(blocked.stdout).toContain('NOT READY')
    expect(blocked.stdout).toContain('isolated_test_owner')
    const json = run(['preflight', '--json'])
    expect(json.status).toBe(2)
    const parsed = JSON.parse(json.stdout) as { ready: boolean; blockers: unknown[] }
    expect(parsed.ready).toBe(false)
    expect(parsed.blockers).toHaveLength(5)

    const dir = mkdtempSync(join(tmpdir(), 'hosted-preflight-'))
    const ready = clone()
    for (const prerequisite of ready.prerequisites) {
      prerequisite.state = 'met'
      prerequisite.note = 'Confirmed privately for the isolated test workspace.'
    }
    const readyFile = join(dir, 'ready.json')
    writeFileSync(readyFile, JSON.stringify(ready))
    const readyRun = run(['preflight', '--file', readyFile])
    expect(readyRun.status).toBe(0)
    expect(readyRun.stdout).toContain('hosted acceptance preflight: READY')

    const prematureFile = join(dir, 'premature.json')
    writeFileSync(prematureFile, JSON.stringify(observe()))
    const refused = run(['preflight', '--file', prematureFile, '--json'])
    expect(refused.status).toBe(2)
    const refusedResult = JSON.parse(refused.stdout) as { ok: boolean; prematureRows: string[] }
    expect(refusedResult.ok).toBe(false)
    expect(refusedResult.prematureRows).toEqual(['scan_creation'])

    const brokenFile = join(dir, 'broken.json')
    writeFileSync(brokenFile, JSON.stringify({ ...clone(), phase: 5 }))
    const invalid = run(['preflight', '--file', brokenFile])
    expect(invalid.status).toBe(1)
    expect(invalid.stdout).toContain('INVALID')
  })
})
