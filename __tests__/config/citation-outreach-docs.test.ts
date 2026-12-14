import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

// M8: the operator-facing notes for citation outreach name everything it depends on.
const read = (path: string) => readFileSync(path, 'utf8')

describe('citation outreach operator docs', () => {
  it('.env.example says outreach needs the run ledger flag, names the slot table and the shared SerpAPI balance', () => {
    const env = read('.env.example')
    const block = env.slice(env.lastIndexOf('# Citation outreach targets'), env.indexOf('FEATURE_CITATION_OUTREACH=') + 1)
    expect(block).toContain('FEATURE_PULSE_ATTEMPTS=1')
    expect(block).toContain('outreach_page_check_slots')
    expect(block).toContain('outreach_search_slots')
    expect(block).toMatch(/google-aio[\s\S]*SERPAPI_API_KEY/)
  })

  it("CLAUDE.md's migration 121 line says the same", () => {
    const line = read('CLAUDE.md').split(/\r?\n/).find(l => l.includes('**`121` (citation outreach targets)')) ?? ''
    expect(line).toContain('FEATURE_PULSE_ATTEMPTS=1')
    expect(line).toContain('outreach_page_check_slots')
    expect(line).toContain('outreach_search_slots')
    expect(line).toMatch(/google-aio[\s\S]*SerpAPI/)
  })

  it("CLAUDE.md's migration 122 line names its four tables, the weekly cap and that nothing is sent", () => {
    const line = read('CLAUDE.md').split(/\r?\n/).find(l => l.includes('**`122` (citation outreach pitch drafts)')) ?? ''
    for (const table of ['outreach_pitch_briefs', 'outreach_pitch_drafts', 'outreach_pitch_draft_slots', 'outreach_target_dismissals']) expect(line).toContain(table)
    expect(line).toMatch(/recorded 2026-12-14\*\* \(`--verify`: `all present recorded`\)/)
    expect(line).not.toContain('not yet recorded')
    expect(line).toMatch(/20 draft attempts per brand per UTC-Monday week/)
    expect(line).toContain('never send')
  })

  it('the design spec is approved', () => {
    expect(read('docs/superpowers/specs/2026-12-13-citation-outreach-targets-design.md')).toMatch(/^Status: approved/m)
  })
})
