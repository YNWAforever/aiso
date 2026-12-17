import { readFileSync } from 'node:fs'
import { NextIntlClientProvider } from 'next-intl'
import { renderToString } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { VersionWorkspace } from '@/components/change-sets/VersionWorkspace'
import {
  fixtureProps,
  hydratedVariants,
  smeWebsitePendingProps,
  smeWebsiteProps,
} from './c9e-fixtures'
import en from '@/messages/en.json'
import zh from '@/messages/zh-HK.json'

vi.mock('server-only', () => ({}))

const render = (node: React.ReactNode, lang: string) => renderToString(
  <NextIntlClientProvider locale={lang} messages={lang === 'en' ? en : zh} timeZone="UTC">
    {node}
  </NextIntlClientProvider>,
)
const headingCount = (html: string, title: string) => (
  html.match(new RegExp(`<h2[^>]*>${renderToString(<>{title}</>)}</h2>`, 'g')) ?? []
).length

describe.each(['en', 'zh-HK'] as const)('answer recheck workspace wiring (%s)', lang => {
  const messages = lang === 'en' ? en : zh
  const copy = messages.answerRecheck

  it('keeps omitted and false flags identical to legacy UI and mounts no panel', () => {
    for (const props of [hydratedVariants.smeWebsite, hydratedVariants.legacyWebsite]) {
      const legacy = render(<VersionWorkspace {...props} />, lang)
      expect(legacy).toBe(render(<VersionWorkspace {...props} answerRecheckEnabled={false} />, lang))
      expect(headingCount(legacy, copy.title)).toBe(0)
    }
  })

  it('mounts exactly one panel for an approved edit-spec version when enabled', () => {
    for (const props of [hydratedVariants.smeWebsite, hydratedVariants.legacyWebsite]) {
      const html = render(<VersionWorkspace {...props} answerRecheckEnabled />, lang)
      expect(headingCount(html, copy.title)).toBe(1)
      expect(html).toContain(copy.limitations)
    }
    for (const props of [smeWebsitePendingProps, fixtureProps]) {
      const html = render(<VersionWorkspace {...props} answerRecheckEnabled />, lang)
      expect(headingCount(html, copy.title)).toBe(0)
    }
  })

  it('keeps answer recheck, delivery verification and SME combinations independent', () => {
    for (const smeCopilot of [false, true]) {
      for (const deliveryVerificationEnabled of [false, true]) {
        for (const answerRecheckEnabled of [false, true]) {
          const html = render(
            <VersionWorkspace
              {...smeWebsiteProps}
              smeCopilot={smeCopilot}
              deliveryVerificationEnabled={deliveryVerificationEnabled}
              answerRecheckEnabled={answerRecheckEnabled}
            />,
            lang,
          )
          expect(headingCount(html, copy.title)).toBe(answerRecheckEnabled ? 1 : 0)
          expect(headingCount(html, messages.deliveryVerification.title)).toBe(deliveryVerificationEnabled ? 1 : 0)
        }
      }
    }
  })
})

it('places the panel after DeliveryVerification and before OutcomeWorkspace with the shared refresh and viewer keys', () => {
  const workspace = readFileSync('components/change-sets/VersionWorkspace.tsx', 'utf8')
  const deliveryIndex = workspace.indexOf('<DeliveryVerification')
  const answerIndex = workspace.indexOf('<AnswerRecheck')
  const outcomeIndex = workspace.indexOf('<OutcomeWorkspace')
  expect(deliveryIndex).toBeGreaterThan(0)
  expect(answerIndex).toBeGreaterThan(deliveryIndex)
  expect(outcomeIndex).toBeGreaterThan(answerIndex)
  expect(workspace).toContain('answerRecheckEnabled = false')
  expect(workspace).toContain("answerRecheckEnabled && selected.decision?.decision === 'approved' && selected.editSpec")
  expect(workspace).toMatch(/<AnswerRecheck[^>]*refreshKey=\{outcomeRefresh\}/)
  expect(workspace).toMatch(/<AnswerRecheck[^>]*viewerKey=\{outcomeViewerKey\}/)
})

it('passes the server pulse_answer_recheck flag from the versions page', () => {
  const page = readFileSync(
    'app/[lang]/dashboard/[clientId]/work-items/[workItemId]/versions/page.tsx',
    'utf8',
  )
  expect(page).toMatch(/answerRecheckEnabled=\{isFeatureEnabled\('pulse_answer_recheck'\)\}/)
})
