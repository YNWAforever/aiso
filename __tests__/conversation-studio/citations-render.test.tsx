import { expect, it, vi } from 'vitest'
import { renderWithIntl } from '@/__tests__/helpers/intl'
import { StudioMarkdown } from '@/components/dashboard/StudioMarkdown'
import { StudioNextAction, StudioSavedEvidence } from '@/components/dashboard/StudioReply'
import { savedStudioEvidence, savedStudioScan } from '@/__tests__/helpers/studio-evidence'
import type { StudioReply } from '@/lib/conversation-studio/types'
import en from '@/messages/en.json'
import zh from '@/messages/zh-HK.json'

it('renders cited [n] markers as source buttons and drops markers with no source', () => {
  const html = renderWithIntl(<StudioMarkdown text={'Fix headings first.[1][1] See also [16].'}
    citations={{ sources: [{ number: 1, target: 'scan', kind: 'scan' }], label: n => `Open source ${n}`, onOpen: vi.fn() }} />, 'en')
  expect(html.match(/<button/g)).toHaveLength(1)
  expect(html).toContain('aria-label="Open source 1"')
  expect(html).not.toContain('[16]')
  // Without numbered sources (a saved reply), markers stay plain text.
  expect(renderWithIntl(<StudioMarkdown text="Plain [1]" />, 'en')).not.toContain('<button')
})

it.each(['en', 'zh-HK'])('leads a page brief with the three heaviest fixes and a work-item action in %s', locale => {
  const copy = (locale === 'en' ? en : zh).conversationStudio
  const scan = { ...savedStudioScan!, evidence: { ...savedStudioScan!.evidence, checks: [
    { key: 'c10_headings', collection: 'complete', assessment: 'fail' },
    { key: 'c1_robots', collection: 'complete', assessment: 'fail' },
    { key: 'c7_mcp_card', collection: 'complete', assessment: 'fail' },
    { key: 'c6_llms_full_txt', collection: 'complete', assessment: 'warn' },
    { key: 'c9_meta_desc', collection: 'complete', assessment: 'pass' },
  ] } } as NonNullable<StudioReply['scan']>
  const reply = { status: 'evidenced', template: 'brief', observations: [], scan, researchSteps: [],
    coverage: { pulse: 'missing', citations: 'missing', scan: 'present', live: 'unsupported' } } as StudioReply
  const html = renderWithIntl(<StudioNextAction reply={reply} clientId="cove" />, locale).replaceAll('&amp;', '&')
  expect(html).toContain(copy.answerAction.fixFirst)
  expect(html.match(/<li>/g)).toHaveLength(3)
  expect(html).not.toContain('c10_headings')
  expect(html).toContain(copy.answerAction.workItem)
  expect(html).toContain(`/${locale}/dashboard/cove/opportunities`)
})

it.each(['en', 'zh-HK'])('numbers each scan check in the evidence panel, after the saved answers, in %s', locale => {
  const copy = (locale === 'en' ? en : zh).conversationStudio
  const scan = { ...savedStudioScan!, evidence: { ...savedStudioScan!.evidence, checks: [
    { key: 'c1_robots', collection: 'complete', assessment: 'pass' },
    { key: 'c10_headings', collection: 'complete', assessment: 'fail' },
  ] } } as NonNullable<StudioReply['scan']>
  const reply = { status: 'evidenced', template: 'brief', observations: savedStudioEvidence.observations, scan, researchSteps: [],
    coverage: { pulse: 'present', citations: 'missing', scan: 'present', live: 'unsupported' } } as StudioReply
  const html = renderWithIntl(<StudioSavedEvidence reply={reply} evidence={savedStudioEvidence} id="panel" />, locale)
  // One saved answer is [1]; the failing check comes before the passing one.
  expect(html).toMatch(/id="panel-check-c10_headings"[^>]*>\[2\]/)
  expect(html).toMatch(/id="panel-check-c1_robots"[^>]*>\[3\]/)
  expect(html).toContain(copy.answerAction.checkFail)
  expect(html).toContain(copy.answerAction.checkPass)
})
