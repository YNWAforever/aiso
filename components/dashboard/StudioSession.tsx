'use client'

import { createContext, useCallback, useContext, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { createComposerDrafts } from '@/lib/conversation-studio/composer-drafts'
import type { StudioReply } from '@/lib/conversation-studio/types'
import type { StudioLiveReply } from '@/lib/conversation-studio/live-types'
import type { StudioGscRead } from '@/lib/conversation-studio/gsc-types'
import type { StudioDfsRead } from '@/lib/conversation-studio/dfs-types'
import type { StudioFirecrawlRead } from '@/lib/conversation-studio/firecrawl-types'
import type { StudioHomeTemplate } from '@/lib/conversation-studio/home'
import type { StudioReceipt } from '@/lib/conversation-studio/receipts'
import type { StudioSkillId } from '@/lib/conversation-studio/skills'
import { appendStudioTurn, checkStudioThreadAccess, createStudioThread, fetchArchivedStudioThreads, fetchStudioThread, fetchStudioThreads, finalizeStudioTurn, updateStudioThread } from '@/lib/conversation-studio/threads-client'
import type {
  StudioThreadCreateInput,
  StudioThreadRecord,
  StudioThreadUpdateInput,
  StudioTurnCreateInput,
  StudioTurnLiveInput,
  StudioTurnRecord,
} from '@/lib/conversation-studio/threads-types'

/** One recent archive and what has happened to it since. */
export type StudioArchiveUndoEntry = { threadId: string; title: string; state: 'archived' | 'failed' | 'restored' }
const ARCHIVE_UNDO_LIMIT = 5

export type StudioTurn = {
  id: number
  prompt: string
  reply: StudioReply
  task: StudioHomeTemplate | null
  attached?: { label: string; versionNumber: number }
  live?: { pending?: boolean; reply?: StudioLiveReply; error?: string; /** Partial answer text per platform while SSE is open. */ stream?: Record<string, string> }
  gsc?: StudioGscRead
  dfs?: StudioDfsRead
  firecrawl?: StudioFirecrawlRead
  /** Client idempotency key; the server composes and deduplicates this append. */
  requestId?: string
  /** Server-owned answer state; a pending/unknown attempt must only be read back. */
  answerState?: 'pending' | 'complete' | 'failed' | 'unknown'
  /** Server-composed provenance for this turn, once saved. */
  receipts?: StudioReceipt[] | null
  serverId?: string
  position?: number
  saveState?: 'saved' | 'failed'
}
export type StudioThread = {
  id: string
  title: string
  goal: string
  week: string | null
  kind: 'research' | 'brief'
  sourceTitle?: string
  turns: StudioTurn[]
  saveState: 'persisted' | 'unsaved' | 'failed'
  /**
   * Why the last save failed, when the server said so ('STUDIO_THREAD_FULL', …).
   * Absent when the outcome is unknown (network loss), which is never retried.
   */
  saveError?: string
  turnsLoaded: boolean
  turnsError?: boolean
  /** A linked turn absent from the last authorized detail read. */
  missingLinkedTurn?: string
  /** Server metadata projection for list items; local unsaved threads have none. */
  createdAt?: string
  updatedAt?: string
  turnCount?: number
  matchedTurn?: StudioThreadRecord['matchedTurn']
  /** Skill the thread started from (first turn's task). Absent while unknown. */
  skill?: StudioSkillId | null
  /** Saved visibility; a shared thread is read-only to everyone but its creator. */
  visibility: 'private' | 'shared'
  pinned: boolean
  archived: boolean
  /** False for a teammate's shared thread. */
  mine: boolean
  /** The message this thread branched from, or null when it started fresh. */
  branchOf: { threadId: string; turnId: string } | null
}

export function threadFromRecord(record: StudioThreadRecord): StudioThread {
  return {
    id: record.id,
    title: record.title,
    goal: record.goal,
    week: record.week,
    kind: record.kind,
    sourceTitle: record.sourceTitle ?? undefined,
    turns: [],
    saveState: 'persisted',
    turnsLoaded: false,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    turnCount: record.turnCount,
    matchedTurn: record.matchedTurn,
    skill: record.skill ?? null,
    visibility: record.visibility,
    pinned: record.pinned,
    archived: record.archived,
    mine: record.mine,
    branchOf: record.branchOf ?? null,
  }
}

function turnFromRecord(record: StudioTurnRecord, id: number): StudioTurn {
  return {
    id,
    prompt: record.prompt,
    reply: record.reply,
    task: record.task,
    attached: record.attached ?? undefined,
    live: record.live ?? undefined,
    requestId: record.requestId ?? undefined,
    answerState: record.answerState,
    receipts: record.receipts,
    serverId: record.id,
    position: record.position,
    saveState: 'saved',
  }
}

type StudioNavigation = { activeId: string | null; turnId?: string | null; version: number }
const savedId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i

/** Chat is the bare Assistant route; `?panel=` renders a separate Assistant view. */
function isChatPath(pathname: string, clientId: string, query: Pick<URLSearchParams, 'has'>): boolean {
  const base = `/dashboard/${encodeURIComponent(clientId)}`
  return (pathname.endsWith(`${base}/assistant`) || pathname.endsWith(`${base}/studio`)) && !query.has('panel')
}

function useSessionState(clientId?: string, initialDraft = '', historyScope?: string) {
  const [threads, setThreads] = useState<StudioThread[]>([])
  // Recent archives that can still be undone, newest first (the API accepts archived:false; no list
  // shows archived threads). Each keeps its own Undo, so archiving a second one does not lose the first.
  const [archivedUndos, setArchivedUndos] = useState<StudioArchiveUndoEntry[]>([])
  const [navigation, setNavigationState] = useState<StudioNavigation>({ activeId: null, version: 0 })
  const navigationIntent = useRef(navigation)
  const outsideChat = useRef(false)
  // Record intent before React can flush an older commit's passive URL effect.
  const setNavigation = useCallback((update: (previous: StudioNavigation) => StudioNavigation) => {
    const next = update(navigationIntent.current)
    navigationIntent.current = next
    setNavigationState(next)
  }, [])
  const [feedback, setFeedback] = useState<{ id: number; threadId: string; key: 'briefOpened' | 'branchOpened' | 'branchUnavailable' | 'followUpSent' | 'threadChanged' | 'live.stopped' } | null>(null)
  const [drafts] = useState(() => createComposerDrafts(clientId ? historyScope : undefined, initialDraft))
  const composerDraft = useSyncExternalStore(drafts.subscribe, () => drafts.read(navigation.activeId), () => drafts.initial(navigation.activeId))
  const setHomeDraft = useCallback((text: string, template: StudioHomeTemplate | null = null) => {
    drafts.edit(null, { text, template })
  }, [drafts])
  const [busy, setBusy] = useState(false)
  const [hydrated, setHydrated] = useState(!clientId)
  const [readFailed, setReadFailed] = useState(false)
  const [historyAttempt, setHistoryAttempt] = useState(0)
  const [historyRevision, setHistoryRevision] = useState(0)
  const [refreshingThreadId, setRefreshingThreadId] = useState<string | null>(null)
  const [readError, setReadError] = useState<{ id: string; message: 'conversationUnavailable' | 'readUnavailable' } | null>(null)
  const [locationReady, setLocationReady] = useState(!clientId)
  const loadGenerations = useRef(new Map<string, number>())
  const inFlight = useRef(false)
  const nextTurnId = useRef(1)
  const nextThreadId = useRef(1)
  const loadedThreads = useRef(new Set<string>())
  const pendingCreates = useRef(new Map<string, Promise<string | null>>())
  const allocateId = useCallback(() => nextTurnId.current++, [])
  const allocateThreadId = () => `local-${nextThreadId.current++}`

  useEffect(() => {
    if (!clientId) return
    let cancelled = false
    void fetchStudioThreads(clientId).then(result => {
      if (cancelled) return
      if (!result.ok) { setReadFailed(true); setHydrated(true); return }
      const records = result.data.threads.map(threadFromRecord)
      setThreads(previous => {
        // A late initial GET must not delete a thread created or edited while it ran.
        const existing = new Set(previous.map(thread => thread.id))
        return [...previous, ...records.filter(thread => !existing.has(thread.id))]
      })
      setReadFailed(false)
      setHydrated(true)
    })
    return () => { cancelled = true }
  }, [clientId, historyAttempt])

  const loadThread = useCallback(async (id: string, force = false) => {
    if (!clientId || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id) || (!force && loadedThreads.current.has(id))) return
    const generation = (loadGenerations.current.get(id) ?? 0) + 1
    loadGenerations.current.set(id, generation)
    loadedThreads.current.add(id)
    setRefreshingThreadId(id)
    const targetId = navigationIntent.current.activeId === id ? navigationIntent.current.turnId : undefined
    const result = await fetchStudioThread(clientId, id)
    if (loadGenerations.current.get(id) !== generation) return
    setRefreshingThreadId(previous => previous === id ? null : previous)
    if (!result.ok) {
      const denied = [401, 403, 404].includes(result.status)
      loadedThreads.current.delete(id)
      setReadError({ id, message: denied ? 'conversationUnavailable' : 'readUnavailable' })
      if (denied) setHistoryRevision(previous => previous + 1)
      setThreads(previous => denied
        ? previous.filter(item => item.id !== id)
        : previous.map(item => item.id === id ? { ...item, turnsError: true } : item))
      return
    }
    setReadError(previous => previous?.id === id ? null : previous)
    const pendingDraft = drafts.read(id).requestId
    if (pendingDraft && result.data.turns.some(turn => turn.requestId === pendingDraft)) drafts.acknowledge(id, pendingDraft)
    setThreads(previous => {
      const existing = previous.find(item => item.id === id)
      const serverTurns = result.data.turns.map(record => {
        const local = existing?.turns.find(turn => turn.serverId === record.id || Boolean(record.requestId && turn.requestId === record.requestId))
        const saved = turnFromRecord(record, local?.id ?? allocateId())
        // A GET snapshot may precede a response or append already acknowledged
        // in this tab. An absent/older model state cannot erase that knowledge.
        const keepLive = local?.live && (!saved.live || Boolean(local.live.reply && (record.answerState === 'pending' || record.answerState === 'unknown')))
        return { ...local, ...saved, ...(keepLive ? { live: local.live, answerState: local.answerState } : {}) }
      })
      const savedIds = new Set(serverTurns.map(turn => turn.serverId))
      const savedRequests = new Set(serverTurns.map(turn => turn.requestId).filter(Boolean))
      // Turns are append-only. Keep even a newly ACKed turn missing from an
      // older read; requestId deduplicates an append whose acknowledgement was lost.
      const unsaved = existing?.turns.filter(turn => !savedIds.has(turn.serverId) && (!turn.requestId || !savedRequests.has(turn.requestId))) ?? []
      const updated: StudioThread = { ...existing, ...threadFromRecord(result.data.thread),
        turns: [...serverTurns, ...unsaved], turnsLoaded: true, turnsError: false,
        missingLinkedTurn: targetId && !savedIds.has(targetId) ? targetId : undefined,
        saveState: unsaved.some(turn => turn.saveState === 'failed') ? 'failed' : 'persisted' }
      return existing ? previous.map(item => item.id === id ? updated : item) : [updated, ...previous]
    })
  }, [clientId, allocateId, drafts])

  const sharedViewId = threads.find(thread => thread.id === navigation.activeId && !thread.mine && thread.turnsLoaded)?.id
  useEffect(() => {
    if (!clientId || !sharedViewId) return
    const controller = new AbortController()
    let checking = false
    const check = async () => {
      if (checking || document.visibilityState === 'hidden') return
      checking = true
      try {
        const status = await checkStudioThreadAccess(clientId, sharedViewId, controller.signal)
        if (!controller.signal.aborted && [401, 403, 404].includes(status)) {
          loadGenerations.current.set(sharedViewId, (loadGenerations.current.get(sharedViewId) ?? 0) + 1)
          loadedThreads.current.delete(sharedViewId)
          setRefreshingThreadId(previous => previous === sharedViewId ? null : previous)
          setReadError({ id: sharedViewId, message: 'conversationUnavailable' })
          setThreads(previous => previous.filter(thread => thread.id !== sharedViewId))
          setHistoryRevision(previous => previous + 1)
        }
      } catch {
        // Retry a transport failure on the next tick or focus.
      } finally {
        checking = false
      }
    }
    const timer = window.setInterval(check, 10_000)
    window.addEventListener('focus', check)
    window.addEventListener('pageshow', check)
    document.addEventListener('visibilitychange', check)
    return () => {
      controller.abort()
      window.clearInterval(timer)
      window.removeEventListener('focus', check)
      window.removeEventListener('pageshow', check)
      document.removeEventListener('visibilitychange', check)
    }
  }, [clientId, sharedViewId])

  const selectThread = useCallback((id: string, turnId?: string) => {
    outsideChat.current = false
    setNavigation(previous => ({ activeId: id, turnId, version: previous.version + 1 }))
    setFeedback(null)
    void loadThread(id, Boolean(turnId))
  }, [loadThread, setNavigation])

  // Keep a saved discussion addressable across refresh and browser Back/Forward.
  // Other Studio destinations and offline embeds do not rewrite their route.
  useEffect(() => {
    if (!clientId) return
    function restore(event?: PopStateEvent) {
      const url = new URL(window.location.href)
      if (!isChatPath(url.pathname, clientId!, url.searchParams)) { outsideChat.current = true; setLocationReady(true); return }
      const reentered = outsideChat.current
      outsideChat.current = false
      const requested = url.searchParams.get('thread')
      const id = requested && savedId.test(requested) ? requested.toLowerCase() : null
      const target = url.searchParams.get('turn')
      // An explicit malformed target follows the same fallback as an unavailable saved turn.
      const turnId = id && target !== null ? (savedId.test(target) ? target.toLowerCase() : null) : undefined
      setLocationReady(true)
      const previous = navigationIntent.current
      if (previous.version > 0 && (!event || (!reentered && previous.activeId === id && previous.turnId === turnId))) return
      setNavigation(() => ({ activeId: id, turnId, version: previous.version + 1 }))
      if (id) void loadThread(id, turnId !== undefined)
    }
    const start = setTimeout(restore, 0)
    window.addEventListener('popstate', restore)
    return () => { clearTimeout(start); window.removeEventListener('popstate', restore) }
  }, [clientId, loadThread, setNavigation])

  useEffect(() => {
    if (!clientId || !locationReady || navigation !== navigationIntent.current) return
    const url = new URL(window.location.href)
    if (!isChatPath(url.pathname, clientId, url.searchParams)) return
    const id = navigation.activeId
    if (id && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id)) { url.searchParams.set('thread', id); url.searchParams.delete('ask') }
    else url.searchParams.delete('thread')
    if (navigation.turnId) url.searchParams.set('turn', navigation.turnId)
    else if (navigation.turnId === undefined) url.searchParams.delete('turn')
    if (url.href !== window.location.href) window.history.replaceState(window.history.state, '', url)
  }, [clientId, locationReady, navigation])

  async function saveThread(localId: string, input: StudioThreadCreateInput, homeRequestId?: string): Promise<string | null> {
    if (!clientId) return null
    const existing = pendingCreates.current.get(localId)
    if (existing) return existing
    const creation = createStudioThread(clientId, input).then(result => {
      if (!result.ok || !result.data?.thread || typeof result.data.thread.id !== 'string' || !result.data.thread.id || result.data.thread.id.startsWith('local-')) {
        // A definite client-error answer (4xx) means nothing was created; anything else
        // (5xx, network) is unknown and stays unknown — create has no idempotency key.
        const definite = !result.ok && result.status >= 400 && result.status < 500
        setThreads(previous => previous.map(thread => thread.id === localId ? { ...thread, saveState: 'failed', saveError: definite ? result.error : undefined } : thread))
        return null
      }
      const record = result.data.thread
      drafts.move(localId, record.id)
      // The unsent text now belongs to the saved conversation, even if append fails.
      if (homeRequestId) drafts.acknowledge(null, homeRequestId)
      loadedThreads.current.add(record.id)
      setThreads(previous => previous.map(thread => thread.id === localId
        ? { ...thread, id: record.id, saveState: 'persisted', updatedAt: record.updatedAt, branchOf: record.branchOf ?? thread.branchOf ?? null }
        : thread))
      setNavigation(previous => previous.activeId === localId ? { ...previous, activeId: record.id } : previous)
      setFeedback(previous => previous && previous.threadId === localId ? { ...previous, threadId: record.id } : previous)
      setHistoryRevision(previous => previous + 1)
      return record.id
    }).catch(() => {
      setThreads(previous => previous.map(thread => thread.id === localId ? { ...thread, saveState: 'failed' } : thread))
      return null
    })
    // Retain even an unacknowledged create: the server may already have inserted it.
    pendingCreates.current.set(localId, creation)
    return creation
  }

  async function saveTurn(threadIdHint: string, turnId: number, input: StudioTurnCreateInput): Promise<{ ok: true; position: number; threadId: string } | { ok: false; error?: string; threadId?: string }> {
    if (!clientId) {
      // Offline embeds have already appended their temporary turn in this tab.
      if (input.requestId) {
        drafts.acknowledge(threadIdHint, input.requestId)
        drafts.acknowledge(null, input.requestId)
      }
      return { ok: false }
    }
    const pending = pendingCreates.current.get(threadIdHint)
    const threadId = pending ? await pending : threadIdHint
    if (!threadId) {
      markTurnFailed(turnId)
      return { ok: false }
    }
    const result = await appendStudioTurn(clientId, threadId, input)
    if (!result.ok && result.status === 409 && result.error === 'STUDIO_THREAD_CHANGED') {
      // This append definitely lost. Keep the question editable and show the actual reply it would follow.
      setThreads(previous => previous.map(thread => thread.turns.some(turn => turn.id === turnId)
        ? { ...thread, turns: thread.turns.filter(turn => turn.id !== turnId) }
        : thread))
      setFeedback({ id: turnId, threadId, key: 'threadChanged' })
      await loadThread(threadId, true)
      return { ok: false, error: result.error }
    }
    if (!result.ok) {
      const selected = drafts.read(threadId).selectedAnswer
      if (result.error === 'STUDIO_SOURCE_UNAVAILABLE' && selected && selected.id === input.sourceTurnId) {
        drafts.edit(threadId, { selectedAnswer: { ...selected, unavailable: true } })
      }
      markTurnFailed(turnId, result.status >= 400 && result.status < 500 ? result.error : undefined)
      return { ok: false, threadId, error: result.status >= 400 && result.status < 500 ? result.error : undefined }
    }
    const record = result.data?.turn
    if (!record?.id || !record.reply || (input.sourceTurnId && (record.requestId !== input.requestId || record.reply.weeklyPulse?.sourceTurnId !== input.sourceTurnId))) {
      markTurnFailed(turnId)
      return { ok: false, threadId }
    }
    if (input.requestId) drafts.acknowledge(threadId, input.requestId)
    setThreads(previous => previous.map(thread => {
      if (!thread.turns.some(turn => turn.id === turnId)) return thread
      const turns = thread.turns.map(turn => turn.id === turnId
        ? { ...turn, reply: record.reply, receipts: record.receipts, serverId: record.id, position: record.position, saveState: 'saved' as const }
        : turn)
      return {
        ...thread,
        saveState: turns.some(turn => turn.saveState === 'failed') ? 'failed' as const : 'persisted' as const,
        updatedAt: new Date().toISOString(),
        turnCount: turns.length,
        turns,
      }
    }))
    setHistoryRevision(previous => previous + 1)
    return { ok: true, position: record.position, threadId }
  }

  function markTurnFailed(turnId: number, error?: string) {
    setThreads(previous => previous.map(thread => thread.turns.some(turn => turn.id === turnId)
      ? { ...thread, saveState: 'failed', saveError: error, turns: thread.turns.map(turn => turn.id === turnId ? { ...turn, saveState: 'failed' } : turn) }
      : thread))
  }

  async function saveLive(threadId: string, position: number, live: StudioTurnLiveInput): Promise<boolean> {
    if (!clientId) return false
    const result = await finalizeStudioTurn(clientId, threadId, position, live)
    if (!result.ok) {
      setThreads(previous => previous.map(thread => thread.id === threadId ? { ...thread, saveState: 'failed' } : thread))
      return false
    }
    return true
  }

  /** Owner-only lifecycle; a teammate's shared thread is read-only server-side too. */
  async function updateThread(id: string, patch: StudioThreadUpdateInput): Promise<{ ok: true } | { ok: false; error: string }> {
    if (!clientId) return { ok: false, error: 'STUDIO_THREADS_UNAVAILABLE' }
    const result = await updateStudioThread(clientId, id, patch)
    if (!result.ok) return { ok: false, error: result.error }
    const record = result.data.thread
    if (patch.visibility !== undefined && record.visibility !== patch.visibility) return { ok: false, error: 'VISIBILITY_UPDATE_FAILED' }
    setThreads(previous => previous.map(thread => thread.id === id
      ? { ...thread, title: record.title, visibility: record.visibility, pinned: record.pinned, archived: record.archived, mine: record.mine, updatedAt: record.updatedAt }
      : thread))
    setHistoryRevision(previous => previous + 1)
    return { ok: true }
  }

  /** Archive and remember it so the person can undo straight away. */
  async function archiveThread(id: string, title: string): Promise<boolean> {
    const result = await updateThread(id, { archived: true })
    if (result.ok) setArchivedUndos(previous => [{ threadId: id, title, state: 'archived' as const }, ...previous.filter(entry => entry.threadId !== id)].slice(0, ARCHIVE_UNDO_LIMIT))
    return result.ok
  }
  async function undoArchive(threadId: string): Promise<boolean> {
    if (!archivedUndos.some(entry => entry.threadId === threadId)) return false
    const result = await updateThread(threadId, { archived: false })
    // A restore is confirmed in place, so the person hears it and has somewhere to go next.
    setArchivedUndos(previous => previous.map(entry => entry.threadId === threadId ? { ...entry, state: result.ok ? 'restored' : 'failed' } : entry))
    return result.ok
  }

  /** The viewer's own archived discussions, read on demand (null when the read failed). */
  async function loadArchived(): Promise<StudioThreadRecord[] | null> {
    if (!clientId) return []
    const result = await fetchArchivedStudioThreads(clientId)
    return result.ok ? result.data.threads : null
  }
  /** Restore an archived discussion and put it back in every list from the server's answer. */
  async function restoreArchived(id: string): Promise<boolean> {
    if (!clientId) return false
    const result = await updateStudioThread(clientId, id, { archived: false })
    if (!result.ok) return false
    setArchivedUndos(previous => previous.filter(entry => entry.threadId !== id))
    const restored = threadFromRecord(result.data.thread)
    setThreads(previous => previous.some(thread => thread.id === id)
      ? previous.map(thread => thread.id === id ? { ...thread, archived: false, updatedAt: restored.updatedAt } : thread)
      : [restored, ...previous])
    setHistoryRevision(previous => previous + 1)
    return true
  }

  // Keep mutable refs private to their owning hook. Consumers use actions.
  return { threads, setThreads, activeId: navigation.activeId, linkedTurnId: navigation.turnId, navigationVersion: navigation.version, historyScope,
    setActiveId: (activeId: string | null) => { setNavigation(previous => ({ activeId, version: previous.version + 1 })); setFeedback(null) },
    selectThread, refreshThread: (id: string) => loadThread(id, true), refreshingThreadId,
    selectionError: readError?.id === navigation.activeId ? readError.message : null, saveThread, saveTurn, saveLive, updateThread, archiveThread, undoArchive, archivedUndos, loadArchived, restoreArchived, dismissArchivedUndo: (threadId: string) => setArchivedUndos(previous => previous.filter(entry => entry.threadId !== threadId)), hydrated, readFailed, retryHistory: () => setHistoryAttempt(previous => previous + 1), historyRevision, historyClientId: clientId,
    feedback, setFeedback, drafts, composerDraft, setHomeDraft, busy,
    allocateId, allocateThreadId,
    isInFlight: () => inFlight.current,
    beginLive: () => { inFlight.current = true; setBusy(true) },
    endLive: () => { inFlight.current = false; setBusy(false) },
  }
}
const Session = createContext<ReturnType<typeof useSessionState> | null>(null)

/**
 * Hydrates the owning principal's saved threads; the guarded layout keys this provider by
 * account AND brand. `persist={false}` keeps every thread in this tab only (no thread
 * endpoint is read or written); the Studio layout no longer uses it, since a staff view
 * now exists only under a live grant and saves like any other, but offline fixtures do.
 */
export function StudioSessionProvider({ children, clientId, persist = true, initialDraft = '', historyScope }: { children: ReactNode; clientId?: string; persist?: boolean; initialDraft?: string; historyScope?: string }) {
  const value = useSessionState(persist ? clientId : undefined, persist ? initialDraft : '', historyScope)
  return <Session.Provider value={value}>{children}</Session.Provider>
}
export function useOptionalStudioSession() { return useContext(Session) }
export function useStudioSession() {
  const value = useContext(Session)
  if (!value) throw Error('StudioSessionProvider required')
  return value
}
