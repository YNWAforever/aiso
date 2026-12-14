import { describe, expect, it } from 'vitest'
import { loadPitchBrief, parsePitchBrief, savePitchBrief } from '@/lib/outreach/pitch-brief'

const valid = { offer: 'A free data study', points: ['One'], signerName: 'Ann', signerRole: 'Editor', link: null }

describe('parsePitchBrief', () => {
  it('accepts a minimal brief with link null', () => {
    expect(parsePitchBrief({ ...valid, link: '' })).toEqual({ ok: true, value: valid })
    expect(parsePitchBrief({ ...valid, link: undefined })).toEqual({ ok: true, value: valid })
  })
  it('trims fields and an https link', () => {
    expect(parsePitchBrief({ ...valid, offer: '  hi  ', link: ' https://a.example/x ' })).toEqual({
      ok: true, value: { ...valid, offer: 'hi', link: 'https://a.example/x' } })
  })
  it('rejects a fourth point', () => {
    expect(parsePitchBrief({ ...valid, points: ['a', 'b', 'c', 'd'] })).toEqual({ ok: false, field: 'points' })
  })
  it('rejects an http link', () => {
    expect(parsePitchBrief({ ...valid, link: 'http://a.example' })).toEqual({ ok: false, field: 'link' })
  })
  it('rejects a 501-char offer', () => {
    expect(parsePitchBrief({ ...valid, offer: 'x'.repeat(501) })).toEqual({ ok: false, field: 'offer' })
  })
  it('drops blank point lines then requires at least one', () => {
    expect(parsePitchBrief({ ...valid, points: ['', '  ', 'keep'] })).toMatchObject({ ok: true, value: { points: ['keep'] } })
    expect(parsePitchBrief({ ...valid, points: ['', ' '] })).toEqual({ ok: false, field: 'points' })
  })
  it('rejects a 201-char point and bad signer fields and non-objects', () => {
    expect(parsePitchBrief({ ...valid, points: ['x'.repeat(201)] })).toEqual({ ok: false, field: 'points' })
    expect(parsePitchBrief({ ...valid, signerName: '' })).toEqual({ ok: false, field: 'signerName' })
    expect(parsePitchBrief({ ...valid, signerRole: 'x'.repeat(101) })).toEqual({ ok: false, field: 'signerRole' })
    expect(parsePitchBrief(null)).toEqual({ ok: false, field: 'offer' })
  })
})

describe('pitch brief store', () => {
  const scope = { accountId: 'acc-1', clientId: 'cl-1' }
  const record = () => {
    const statements: { text: string; values: unknown[] }[] = []
    const row = { offer: 'o', points: ['p'], signer_name: 'n', signer_role: 'r', link: null, version: 2, updated_at: new Date('2026-12-14T00:00:00Z') }
    const sql = ((strings: TemplateStringsArray, ...values: unknown[]) => {
      statements.push({ text: strings.join('?'), values })
      return Promise.resolve([row])
    }) as never
    return { sql, statements }
  }
  it('upsert increments version and filters by account_id', async () => {
    const { sql, statements } = record()
    const saved = await savePitchBrief(sql, scope, 'u1', { ...valid })
    expect(statements[0].text).toMatch(/outreach_pitch_briefs\.version\s*\+\s*1/)
    expect(statements[0].text).toMatch(/outreach_pitch_briefs\.account_id\s*=\s*\?/)
    expect(statements[0].text).not.toMatch(/returning \*/i)
    expect(statements[0].values).toContain('acc-1')
    expect(saved).toEqual({ offer: 'o', points: ['p'], signerName: 'n', signerRole: 'r', link: null, version: 2, updatedAt: '2026-12-14T00:00:00.000Z' })
  })
  it('load filters by account_id and returns null when absent', async () => {
    const { sql, statements } = record()
    expect((await loadPitchBrief(sql, scope))?.version).toBe(2)
    expect(statements[0].text).toMatch(/account_id\s*=\s*\?/)
    const empty = (() => Promise.resolve([])) as never
    expect(await loadPitchBrief(empty, scope)).toBeNull()
  })
})
