import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { buildCompetitorComparison, type CompetitorEvidence, type CompetitorMention } from '@/lib/pulse/competitor-evidence'
import { buildCompetitorBars } from '@/lib/view-models/monitor-signals'
import { loadOwnedPulse } from '@/lib/workspace/load-owned-pulse'

const CLIENT = '11111111-1111-4111-8111-111111111111'
const scope = { clientId: CLIENT, profile: { account_id: 'account-a' } }
const { readEvidence, sql } = vi.hoisted(() => ({ readEvidence: vi.fn(), sql: vi.fn() }))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/db', () => ({ db: () => sql }))
vi.mock('@/lib/pulse/competitor-evidence', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/pulse/competitor-evidence')>(),
  readCompetitorEvidence: readEvidence,
}))

const morganStanley = { key: 'competitor:morgan stanley', label: 'Morgan Stanley', kind: 'competitor' } as const
const citi = { key: 'other:citi', label: 'Citi', kind: 'other' } as const
const week = '2026-10-05'
const evidence: CompetitorEvidence = {
  brandName: 'Acme',
  configured: [morganStanley, { key: 'competitor:hsbc', label: 'HSBC' }],
  weeks: [week],
  answers: [
    { observationId: 'a', week, platform: 'gpt-4o', promptId: null, question: null, brandMentioned: true, competitors: [morganStanley, morganStanley], ambiguous: false },
    { observationId: 'b', week, platform: 'gemini-flash', promptId: null, question: null, brandMentioned: false, competitors: [morganStanley, citi], ambiguous: false },
    { observationId: 'c', week, platform: 'gpt-4o', promptId: null, question: null, brandMentioned: false, competitors: [], ambiguous: true },
  ],
  ambiguous: true,
}
const comparison = {
  rows: [
    { key: null, name: null, kind: 'brand', mentions: 1, answers: 3 },
    { key: 'competitor:morgan stanley', name: 'Morgan Stanley', kind: 'competitor', mentions: 2, answers: 3 },
    { key: 'competitor:hsbc', name: 'HSBC', kind: 'competitor', mentions: 0, answers: 3 },
    { key: 'other:citi', name: 'Citi', kind: 'other', mentions: 1, answers: 3 },
  ],
  weeks: [week], ambiguous: true,
}

beforeEach(() => {
  vi.stubEnv('FEATURE_PULSE_COMPETITOR_TRUST', '1')
  readEvidence.mockReset().mockResolvedValue(evidence)
  sql.mockReset().mockImplementation(async (strings: TemplateStringsArray) => {
    const query = strings.join('?')
    if (query.includes('from clients c where c.id')) return [{ id: CLIENT, brand_name: 'Acme' }]
    if (query.includes('with recent as')) return [
      { name: null, mentions: 1, answers: 3 },
      { name: 'MS', mentions: 1, answers: 3 },
      { name: 'Morgan Stanley', mentions: 1, answers: 3 },
    ]
    return []
  })
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('Monitor competitor read', () => {
  it('uses one four-week evidence read only when enabled', async () => {
    const owned = await loadOwnedPulse({ ...scope, withSignals: true })
    expect(readEvidence).toHaveBeenCalledExactlyOnceWith(sql, { accountId: 'account-a', clientId: CLIENT }, 4)
    expect(owned?.competitors).toEqual({ status: 'ok', data: comparison })
    expect(sql.mock.calls.some(([strings]) => strings.join('?').includes('with recent as'))).toBe(false)
  })

  it('skips the evidence read when signals or the flag are off', async () => {
    expect((await loadOwnedPulse(scope))?.competitors).toBeUndefined()
    expect(readEvidence).not.toHaveBeenCalled()
    vi.stubEnv('FEATURE_PULSE_COMPETITOR_TRUST', '0')
    const legacy = await loadOwnedPulse({ ...scope, withSignals: true })
    expect(legacy?.competitors?.data).toMatchObject({
      weeks: [], ambiguous: false, rows: [
        { kind: 'brand', name: null, mentions: 1, answers: 3 },
        { kind: 'competitor', name: 'MS', mentions: 1, answers: 3 },
        { kind: 'competitor', name: 'Morgan Stanley', mentions: 1, answers: 3 },
      ],
    })
    expect(readEvidence).not.toHaveBeenCalled()
  })

  it.each(['rejects', 'cannot find the brand'])('reports an error when the evidence read %s', async failure => {
    if (failure === 'rejects') readEvidence.mockRejectedValueOnce(new Error('offline'))
    else readEvidence.mockResolvedValueOnce(null)
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const owned = await loadOwnedPulse({ ...scope, withSignals: true })
    expect(owned?.competitors).toEqual({ status: 'error', data: { rows: [], weeks: [], ambiguous: false } })
    expect(log).toHaveBeenCalledExactlyOnceWith('[pulse-view] competitors read failed')
  })
})

describe('Monitor competitor comparison', () => {
  it('keeps configured order and zero hits, then ranks others by mentions and label', () => {
    const other = (label: string): CompetitorMention => ({ key: `other:${label.toLowerCase()}`, label, kind: 'other' })
    const [first, second, third] = evidence.answers
    expect(buildCompetitorComparison(evidence)).toEqual(comparison)
    expect(buildCompetitorComparison({
      ...evidence,
      answers: [
        { ...first, competitors: [...first.competitors, other('Zulu'), other('Apex'), other('Zenith')] },
        { ...second, competitors: [...second.competitors, other('Zenith')] },
        third,
      ],
    }).rows.map(row => [row.name, row.mentions])).toEqual([
      [null, 1], ['Morgan Stanley', 2], ['HSBC', 0], ['Zenith', 2], ['Apex', 1], ['Citi', 1], ['Zulu', 1],
    ])
  })

  it('keeps a measured zero for the brand, caps ranked bars at five, and preserves identity and denominator', () => {
    const { rows } = buildCompetitorComparison(evidence)
    const [brand, competitor, zero, other] = rows
    const extra = ['A', 'B', 'D', 'E', 'F'].map(name => ({ ...other, key: `other:${name}`, name }))
    expect(buildCompetitorBars([{ ...brand, mentions: 0 }, competitor, zero, other, ...extra])).toEqual([
      { ...brand, mentions: 0, share: 0 },
      { ...competitor, share: 66.7 },
      ...[extra[0], extra[1], other, extra[2]].map(row => ({ ...row, share: 33.3 })),
    ])
    expect(buildCompetitorBars(buildCompetitorComparison({ ...evidence, weeks: [], answers: [], ambiguous: false }).rows)).toBeNull()
  })
})
