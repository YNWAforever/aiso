import { describe, expect, it } from 'vitest'
import { rankScanFixes, splitCitations, studioCitationPrompt, studioCitationSources } from '@/lib/conversation-studio/citations'
import type { StudioReply } from '@/lib/conversation-studio/types'

const observation = (id: string) => ({ id, question: `Question ${id}?`, platform: 'gemini', scanWeek: '2026-11-30' }) as unknown as StudioReply['observations'][number]
const scan = (checks: { key: string; assessment: string; collection?: string }[]) => ({
  id: 'scan-1', recordedAt: null,
  evidence: { checks: checks.map(check => ({ collection: 'complete', ...check })) },
}) as unknown as NonNullable<StudioReply['scan']>

describe('studioCitationSources', () => {
  it('numbers saved answers first and the scan last, matching the evidence panel', () => {
    expect(studioCitationSources({ observations: [observation('a'), observation('b')], scan: scan([]) })).toEqual([
      { number: 1, target: 'source-0', kind: 'observation' },
      { number: 2, target: 'source-1', kind: 'observation' },
      { number: 3, target: 'scan', kind: 'scan' },
    ])
  })

  it('makes the scan [1] when a turn has no saved answers (the Improve task)', () => {
    expect(studioCitationSources({ observations: [], scan: scan([]) })).toEqual([{ number: 1, target: 'scan', kind: 'scan' }])
    expect(studioCitationSources(null)).toEqual([])
  })
})

describe('splitCitations', () => {
  it('turns markers into cites and collapses a repeated marker', () => {
    expect(splitCitations('Fix headings.[1][1] Then FAQ [2].')).toEqual([
      { kind: 'text', text: 'Fix headings.' }, { kind: 'cite', number: 1 },
      { kind: 'text', text: ' Then FAQ ' }, { kind: 'cite', number: 2 }, { kind: 'text', text: '.' },
    ])
  })

  it('drops markers that point at no source', () => {
    expect(splitCitations('A [16] B [1][20]', new Set([1, 2]))).toEqual([
      { kind: 'text', text: 'A ' }, { kind: 'text', text: ' B ' }, { kind: 'cite', number: 1 },
    ])
  })

  it('leaves Markdown links and plain text alone', () => {
    expect(splitCitations('no markers')).toEqual([{ kind: 'text', text: 'no markers' }])
    expect(splitCitations('[1](https://example.com)')).toEqual([{ kind: 'text', text: '[1](https://example.com)' }])
  })
})

describe('rankScanFixes', () => {
  it('puts failures before warnings, then heavier checks first, with plain titles', () => {
    const fixes = rankScanFixes(scan([
      { key: 'c10_headings', assessment: 'fail' },
      { key: 'c1_robots', assessment: 'warn' },
      { key: 'c2_llms_txt', assessment: 'fail' },
      { key: 'c9_meta_desc', assessment: 'pass' },
      { key: 'c4_structured_data', assessment: 'fail', collection: 'partial' },
    ]), 'en')
    expect(fixes.map(fix => fix.key)).toEqual(['c2_llms_txt', 'c10_headings', 'c1_robots'])
    expect(fixes[0]!.title).toBe('Review the website summary for tools')
    expect(fixes.every(fix => !fix.title.includes('_'))).toBe(true)
  })
})

describe('studioCitationPrompt', () => {
  it('lists every numbered source the model may cite, with the scan fixes in priority order', () => {
    const prompt = studioCitationPrompt({ observations: [observation('a')], scan: scan([{ key: 'c10_headings', assessment: 'fail' }, { key: 'c2_llms_txt', assessment: 'fail' }]) })!
    const lines = prompt.split('\n')
    expect(lines[0]).toMatch(/^\[1\] Saved \S+ answer, week of 2026-11-30: "Question a\?"$/)
    expect(lines[1]).toMatch(/^\[2\] Latest saved site scan/)
    expect(lines[1]!.indexOf('Review the website summary for tools')).toBeLessThan(lines[1]!.indexOf('heading'))
    expect(studioCitationPrompt({ observations: [], scan: null })).toBeNull()
  })
})
