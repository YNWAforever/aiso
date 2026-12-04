import { readStudioTask } from './task-handoff'
import type { StudioHomeTemplate } from './home'

export type ComposerDraft = {
  text: string
  template: StudioHomeTemplate | null
  selectedAnswer?: { id: string; week: string; unavailable?: boolean }
  suggestedPrompt?: string
  /** Retain the append key until the server acknowledges this exact revision. */
  requestId?: string
}

const empty: ComposerDraft = { text: '', template: null }
type Conversation = string | null
// A pending request may finish after Studio remounts. Notify the current
// composer and compare against the tab's latest stored revision before clearing.
const listeners = new Set<() => void>()
const failedWrites = new Map<string, string | null>()

function decode(raw: string | null): ComposerDraft | undefined {
  if (!raw) return
  let value
  try { value = JSON.parse(raw) } catch { return }
  if (typeof value?.text !== 'string') return
  const answer = value.selectedAnswer
  if (answer && (typeof answer.id !== 'string' || typeof answer.week !== 'string')) return
  return {
    text: value.text, template: readStudioTask(value.template),
    selectedAnswer: answer || undefined,
    suggestedPrompt: typeof value.suggestedPrompt === 'string' ? value.suggestedPrompt : undefined,
    requestId: typeof value.requestId === 'string' ? value.requestId : undefined,
  }
}

export function createComposerDrafts(scope?: string, initialText = '') {
  const entries = new Map<Conversation, { raw: string | null; value: ComposerDraft }>()
  const initial = initialText ? { ...empty, text: initialText } : empty
  function storageKey(id: Conversation) {
    // Local IDs have no address after reload. They move to a saved ID on create.
    return scope && !id?.startsWith('local-') ? `aiso:studio:draft:${scope}:${id ?? 'home'}` : null
  }
  function read(id: Conversation) {
    const cached = entries.get(id)
    const key = storageKey(id)
    let raw = cached?.raw ?? null
    if (key && failedWrites.has(key)) raw = failedWrites.get(key) ?? null
    else if (key) try { raw = window.sessionStorage.getItem(key) } catch { /* Remain editable in memory. */ }
    if (cached && cached.raw === raw) return cached.value
    const value = decode(raw) ?? (id === null && !cached ? initial : empty)
    entries.set(id, { raw, value })
    return value
  }
  function write(id: Conversation, value: ComposerDraft) {
    const raw = value.text ? JSON.stringify(value) : null
    const key = storageKey(id)
    if (key) try {
      if (raw) window.sessionStorage.setItem(key, raw)
      else window.sessionStorage.removeItem(key)
      failedWrites.delete(key)
    } catch {
      // Keep edits across client-side navigation even when storage is denied.
      failedWrites.set(key, raw)
    }
    entries.set(id, { raw, value })
    for (const notify of listeners) notify()
  }
  function acknowledge(id: Conversation, requestId: string) {
    const value = read(id)
    if (value.requestId === requestId) write(id, { ...empty, selectedAnswer: value.selectedAnswer })
  }
  return {
    read, write, acknowledge,
    initial: (id: Conversation) => id === null ? initial : empty,
    subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } },
    edit: (id: Conversation, changes: Partial<ComposerDraft>) => write(id, { ...read(id), requestId: undefined, ...changes }),
    move: (localId: string, savedId: string) => {
      const entry = entries.get(localId)
      entries.delete(localId)
      if (entry) write(savedId, entry.value)
    },
  }
}
