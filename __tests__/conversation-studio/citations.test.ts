import { describe, expect, it } from 'vitest'
import { FIX_FIRST_COUNT, orderedScanChecks, rankScanFixes, splitCitations, studioCitationPrompt, studioCitationSources } from '@/lib/conversation-studio/citations'
import type { StudioReply } from '@/lib/conversation-studio/types'

const observation = (id: string) => ({ id, question: `Question ${id}?`, platform: 'gemini', scanWeek: '2026-11-30' }) as unknown as StudioReply['observations'][number]
const scan = (checks: { key: string; assessment: string; collection?: string }[]) => ({
  id: 'scan-1', recordedAt: null,
  evidence: { checks: checks.map(check => ({ collection: 'complete', ...check })) },
}) as unknown as NonNullable<StudioReply['scan']>

describe('studioCitationSources', () => {
  it('numbers saved answers first, then each scan check in priority order', () => {
    expect(studioCitationSources({ observations: [observation('a'), observation('b')], scan: scan([
      { key: 'c10_headings', assessment: 'fail' }, { key: 'c1_robots', assessment: 'pass' }, { key: 'c2_llms_txt', assessment: 'fail' },
    ]) })).toEqual([
      { number: 1, target: 'source-0', kind: 'observation' },
      { number: 2, target: 'source-1', kind: 'observation' },
      { number: 3, target: 'check-c2_llms_txt', kind: 'check' },
      { number: 4, target: 'check-c10_headings', kind: 'check' },
      { number: 5, target: 'check-c1_robots', kind: 'check' },
    ])
  })

  it('keeps a scan with no recorded checks as one source', () => {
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

describe('orderedScanChecks', () => {
  it('orders failing, warning, passing, then unverifiable checks', () => {
    expect(orderedScanChecks(scan([
      { key: 'c19_topical_authority', assessment: 'fail', collection: 'not_collected' },
      { key: 'c9_meta_desc', assessment: 'pass' },
      { key: 'c6_llms_full_txt', assessment: 'warn' },
      { key: 'c10_headings', assessment: 'fail' },
    ]), 'en').map(check => `${check.key}:${check.state}`)).toEqual(['c10_headings:fail', 'c6_llms_full_txt:warn', 'c9_meta_desc:pass', 'c19_topical_authority:unverified'])
  })
})

describe('studioCitationPrompt', () => {
  it('gives every check its own number, matching studioCitationSources', () => {
    const reply = { observations: [observation('a')], scan: scan([{ key: 'c10_headings', assessment: 'fail' }, { key: 'c2_llms_txt', assessment: 'fail' }]) }
    const lines = studioCitationPrompt(reply)!.split('\n')
    expect(lines).toHaveLength(studioCitationSources(reply).length)
    expect(lines[0]).toMatch(/^\[1\] Saved \S+ answer, week of 2026-11-30: "Question a\?"$/)
    expect(lines[1]).toMatch(/^\[2\] Latest site scan check "Review the website summary for tools": failing \(weight 10\)/)
    expect(lines[2]).toMatch(/^\[3\] Latest site scan check "[^"]+": failing \(weight 3\)/)
    expect(lines.join(' ')).not.toContain('c10_headings')
    expect(studioCitationPrompt({ observations: [], scan: null })).toBeNull()
    expect(studioCitationPrompt({ observations: [], scan: scan([]) })).toMatch(/^\[1\] Latest saved site scan/)
  })
})

describe('FIX FIRST marking', () => {
  it('marks exactly the three fixes the Fix these first box shows, in its order', () => {
    // Three checks tie at weight 10; one passes, so the box shows the other two after crawler rules.
    const reply = { observations: [], scan: scan([
      { key: 'c5_extractability', assessment: 'fail' }, { key: 'c4_structured_data', assessment: 'fail' },
      { key: 'c3_bot_access', assessment: 'pass' }, { key: 'c2_llms_txt', assessment: 'fail' },
      { key: 'c1_robots', assessment: 'fail' }, { key: 'c17_citation_density', assessment: 'fail' },
    ]) }
    const box = rankScanFixes(reply.scan, 'en').slice(0, FIX_FIRST_COUNT).map(fix => fix.title)
    const marked = studioCitationPrompt(reply)!.split('\n').flatMap(line => {
      const match = line.match(/check "([^"]+)".*FIX FIRST #(\d)/)
      return match ? [[Number(match[2]), match[1]] as const] : []
    }).sort((a, b) => a[0] - b[0]).map(([, title]) => title)
    expect(marked).toEqual(box)
    expect(marked).toHaveLength(3)
  })

  it('marks nothing when no check fails or warns', () => {
    expect(studioCitationPrompt({ observations: [], scan: scan([{ key: 'c1_robots', assessment: 'pass' }]) })).not.toContain('FIX FIRST')
  })
})

