import { afterEach, expect, it, vi } from 'vitest'
import { createComposerDrafts } from '@/lib/conversation-studio/composer-drafts'

afterEach(() => vi.unstubAllGlobals())

function startTab() {
  const values = new Map<string, string>()
  vi.stubGlobal('window', { sessionStorage: {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  } })
  return values
}

it('restores text and its weekly context only for the same account, brand, member, conversation and tab', () => {
  startTab()
  const scope = 'account:brand:member'
  const store = createComposerDrafts(scope)
  const text = 'First line\n第二行'
  const selectedAnswer = { id: 'turn', week: '2026-10-19' }
  store.edit(null, { text, template: 'pulse' })
  store.edit('thread', { text: 'Changes?', selectedAnswer, suggestedPrompt: 'Changes?' })
  const restored = createComposerDrafts(scope)
  expect(restored.read(null)).toMatchObject({ text, template: 'pulse' })
  expect(restored.read('thread')).toMatchObject({ text: 'Changes?', selectedAnswer, suggestedPrompt: 'Changes?' })
  expect(restored.read('other-thread').text).toBe('')
  for (const other of ['other:brand:member', 'account:other:member', 'account:brand:other']) {
    expect(createComposerDrafts(other).read(null).text).toBe('')
  }
  startTab()
  expect(createComposerDrafts(scope).read(null).text).toBe('')
})

it('clears only the acknowledged edit, including when the user retypes identical text', () => {
  const storage = startTab()
  const store = createComposerDrafts('owner')
  store.edit('local-1', { text: 'First line', requestId: 'request-1' })
  expect(storage.size).toBe(0)
  store.move('local-1', 'saved-thread')
  expect(createComposerDrafts('owner').read('saved-thread').requestId).toBe('request-1')
  const remounted = createComposerDrafts('owner')
  remounted.edit('saved-thread', { text: 'Later edits' })
  remounted.edit('saved-thread', { text: 'First line' })
  store.acknowledge('saved-thread', 'request-1')
  expect(createComposerDrafts('owner').read('saved-thread').text).toBe('First line')
  store.edit('saved-thread', { requestId: 'request-2' })
  store.acknowledge('saved-thread', 'request-2')
  expect(storage.size).toBe(0)
})

it('keeps the composer usable when session storage is unavailable or contains an unreadable entry', () => {
  const values = startTab()
  const store = createComposerDrafts('owner')
  store.edit(null, { text: 'Existing draft' })
  for (const key of values.keys()) values.set(key, '{malformed')
  expect(createComposerDrafts('owner').read(null).text).toBe('')
  vi.stubGlobal('window', { get sessionStorage() { throw new Error('blocked') } })
  const blocked = createComposerDrafts('owner')
  blocked.edit(null, { text: 'Still editable' })
  expect(blocked.read(null).text).toBe('Still editable')
  expect(createComposerDrafts('owner').read(null).text).toBe('Still editable')
  blocked.edit(null, { text: '' })
  expect(blocked.read(null).text).toBe('')
})
