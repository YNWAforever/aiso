import { expect, it } from 'vitest'
import { createTranslator } from 'next-intl'
import { BRANCH_QUOTE_LIMIT, branchQuote, composeBriefDraft } from '@/lib/conversation-studio/brief'
import { STUDIO_PROMPT_LIMIT } from '@/lib/conversation-studio/live-types'
import en from '@/messages/en.json'
import zh from '@/messages/zh-HK.json'

it.each(['en', 'zh-HK'])('keeps goal, selected question and honest saved-result context editable within the prompt limit in %s', locale => {
  const t = createTranslator({ locale, messages: locale === 'en' ? en : zh, namespace: 'conversationStudio' })
  for (const template of ['brief', 'competitors', null]) {
    const summary = [t('evidence.insufficient'), t(template === 'competitors' ? 'evidence.comparisonLimit' : template ? 'evidence.summaryScope' : 'evidence.questionLimit'), t('honesty.searchDemandPending')].join(' ')
    const format = (context: { goal: string; prompt: string; summary: string }) => t('briefContextPrompt', context)
    const short = { goal: 'Original goal', prompt: 'Selected follow-up question', summary }
    expect(composeBriefDraft(short, format)).toBe(format(short))
    for (const context of [
      { ...short, goal: '目標'.repeat(500), prompt: '問題'.repeat(500) },
      { ...short, goal: '😀'.repeat(500), prompt: '🚀'.repeat(500) },
      { ...short, goal: 'x'.repeat(1000) },
      { ...short, prompt: 'y'.repeat(1000) },
    ]) {
      const draft = composeBriefDraft(context, format)
      expect(draft.length).toBeLessThanOrEqual(STUDIO_PROMPT_LIMIT)
      expect(draft.isWellFormed()).toBe(true)
      expect(draft).toContain(summary) // Preserve pending/insufficient, even with long user text.
      expect(draft).toContain(context.goal.slice(0, 8))
      expect(draft).toContain(context.prompt.slice(0, 8))
      expect(draft).toContain('…')
    }
  }
})

it('quotes a short question whole and cuts a long one to one line', () => {
  expect(branchQuote('Based on saved Pulse observations, what changed this week?')).toBe('Based on saved Pulse observations, what changed this week?')
  expect(branchQuote('  Two\n\nlines   here ')).toBe('Two lines here')
  const long = 'Page to improve: https://example.com/. Using the latest saved scan for this brand, which checks on this page need attention?'
  const quote = branchQuote(long)
  expect(quote.length).toBeLessThanOrEqual(BRANCH_QUOTE_LIMIT)
  expect(quote.endsWith('…')).toBe(true)
  expect(long.startsWith(quote.slice(0, -1))).toBe(true)
  const emoji = branchQuote('😀'.repeat(100))
  expect(emoji.isWellFormed()).toBe(true)
  expect(emoji.length).toBeLessThanOrEqual(BRANCH_QUOTE_LIMIT)
  expect(branchQuote('問題'.repeat(100))).toBe(`${'問題'.repeat(29)}問…`)
})
