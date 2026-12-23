import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  formatWeeklyDryRun,
  runWeeklyDryRun,
  WEEKLY_DRY_RUN_SCHEMA_VERSION,
} from '@/lib/lifecycle/weekly-dry-run'

const FIXTURE_PATH = resolve(process.cwd(), 'tests/fixtures/phase11-weekly-dry-run.json')

function fixture(): Record<string, unknown> {
  return JSON.parse(readFileSync(FIXTURE_PATH, 'utf8')) as Record<string, unknown>
}

describe('Phase 11 weekly dry run', () => {
  it('produces a deterministic read-only snapshot from the fixture', () => {
    const snapshot = runWeeklyDryRun(fixture())
    expect(snapshot).toMatchObject({
      schemaVersion: WEEKLY_DRY_RUN_SCHEMA_VERSION,
      phase: 11,
      stage: '11.0',
      ruleVersion: '2026-12-23.v1',
      readOnly: true,
      now: '2026-12-23T09:00:00.000Z',
      periodKey: '2026-W52',
      writesEnabled: false,
      inAppDeliveryImplemented: false,
      emailSenderImplemented: false,
      summary: { recipients: 2, selected: 1, skipped: 1 },
    })
    expect(snapshot.results).toHaveLength(2)
    expect(snapshot.results[0]).toMatchObject({
      recipientProfileId: '22222222-2222-4222-8222-222222222222',
      status: 'selected',
      reason: 'selected',
      candidate: {
        brandName: 'Harbour Works',
        action: {
          kind: 'review_work',
          href: '/en/dashboard/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb/opportunities?draft=bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
        },
      },
    })
    expect(snapshot.results[0]?.evaluatedBrands).toEqual([
      expect.objectContaining({
        brandId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        eligible: false,
        reason: 'action_not_eligible',
      }),
      expect.objectContaining({
        brandId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
        eligible: true,
        reason: 'eligible',
      }),
    ])
    expect(snapshot.results[1]).toMatchObject({
      recipientProfileId: '33333333-3333-4333-8333-333333333333',
      status: 'skipped',
      reason: 'already_reserved',
      candidate: null,
    })
    expect(snapshot.results[1]?.evaluatedBrands[0]).toMatchObject({ eligible: true })
  })

  it('is independent of recipient and brand array order', () => {
    const raw = fixture()
    const reversed = fixture()
    reversed.recipients = [...(reversed.recipients as unknown[])].reverse().map(item => {
      const entry = item as Record<string, unknown>
      return { ...entry, brands: [...(entry.brands as unknown[])].reverse() }
    })
    expect(runWeeklyDryRun(reversed)).toEqual(runWeeklyDryRun(raw))
  })

  it('supports a deterministic now override across ISO week boundaries', () => {
    const snapshot = runWeeklyDryRun(fixture(), { now: '2026-12-28T00:00:00.000Z' })
    expect(snapshot.now).toBe('2026-12-28T00:00:00.000Z')
    expect(snapshot.periodKey).toBe('2026-W53')
    expect(snapshot.summary).toEqual({ recipients: 2, selected: 2, skipped: 0 })
    expect(snapshot.results[1]?.candidate?.dedupeKey).toContain(':2026-W53:1')
    expect(snapshot.results[1]?.candidate?.action.kind).toBe('review_run')
  })

  it('formats a readable summary without hiding exclusions or skip reasons', () => {
    const text = formatWeeklyDryRun(runWeeklyDryRun(fixture()))
    expect(text).toContain('Phase 11.0 weekly in-app dry run')
    expect(text).toContain('Writes enabled: no')
    expect(text).toContain('in-app delivery implemented: no')
    expect(text).toContain('email sender implemented: no')
    expect(text).toContain('Summary: 1 selected / 2 recipients (1 skipped)')
    expect(text).toContain('selected "Harbour Works" review_work')
    expect(text).toContain('excluded (action_not_eligible)')
    expect(text).toContain('skipped (already_reserved)')
  })

  it('fails closed on malformed snapshot input', () => {
    const valid = fixture()
    const badInputs: unknown[] = [
      null,
      [],
      {},
      { now: 'not-a-date', recipients: [] },
      { now: '2026-12-23T09:00:00Z', recipients: 'no' },
      { now: '2026-12-23T09:00:00Z', recipients: [{ ...(valid.recipients as Record<string, unknown>[])[0], brands: null }] },
      { now: '2026-12-23T09:00:00Z', recipients: [{ ...(valid.recipients as Record<string, unknown>[])[0], reservedScopeKeys: 'no' }] },
    ]
    for (const input of badInputs) {
      expect(() => runWeeklyDryRun(input), JSON.stringify(input)).toThrow()
    }
    const duplicated = fixture()
    const entries = duplicated.recipients as Record<string, unknown>[]
    duplicated.recipients = [entries[0], entries[0]]
    expect(() => runWeeklyDryRun(duplicated)).toThrow('INVALID_WEEKLY_DRY_RUN')
    expect(() => runWeeklyDryRun(fixture(), { now: 'nope' })).toThrow('INVALID_LIFECYCLE_PERIOD')
  })

  it('normalizes malformed booleans to fail-closed values', () => {
    const raw = fixture()
    const entries = raw.recipients as Record<string, unknown>[]
    const first = entries[0]!
    const preferences = first.preferences as Record<string, unknown>
    first.active = 'true'
    preferences.inAppEnabled = 1
    const snapshot = runWeeklyDryRun(raw)
    expect(snapshot.results[0]).toMatchObject({
      status: 'skipped',
      reason: 'recipient_inactive',
      candidate: null,
      evaluatedBrands: [],
    })
  })

  it('contains no database, network, sender or storage-write path', () => {
    const moduleFiles = [
      'lib/lifecycle/in-app.ts',
      'lib/lifecycle/weekly-selection.ts',
      'lib/lifecycle/weekly-dry-run.ts',
    ]
    for (const file of moduleFiles) {
      const source = readFileSync(resolve(process.cwd(), file), 'utf8')
      expect(source, file).not.toMatch(/from\s+['"]@\/lib\/db['"]|from\s+['"]@\/lib\/resend['"]|from\s+['"]resend['"]|\.fetch\(|(^|[^.\w])fetch\s*\(|writeFileSync|appendFileSync|node:fs/)
    }
    const cliSource = readFileSync(resolve(process.cwd(), 'scripts/lifecycle/phase11-weekly-dry-run.ts'), 'utf8')
    expect(cliSource).not.toMatch(/writeFileSync|appendFileSync|mkdirSync|@\/lib\/db|@\/lib\/resend|\bfetch\s*\(/)
  })
})
