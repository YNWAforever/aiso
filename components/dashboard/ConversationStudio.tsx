'use client'

import { closeThreadMenu, dismissThreadMenu } from './studio-thread-menu'

import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { Activity, ArrowLeft, ArrowUpRight, Ellipsis, FilePenLine, FileText, Globe2, NotebookPen, Paperclip, ScanSearch, Search, Send, Sparkles } from 'lucide-react'
import type { ComposerDraft } from '@/lib/conversation-studio/composer-drafts'
import { studioDate } from '@/lib/conversation-studio/format-date'
import { focusWeeklyReply, selectedWeekFocus } from '@/lib/conversation-studio/selected-week'
import { readWeeklyPulse, weeklyFollowupFocus, weeklyObservation, weeklySuggestions } from '@/lib/conversation-studio/weekly-view'
import { composeSavedReply, isWeeklyPulseQuestion } from '@/lib/conversation-studio/reply'
import { composeConclusion } from '@/lib/conversation-studio/conclusion'
import { branchQuote, composeBriefDraft } from '@/lib/conversation-studio/brief'
import { type StudioEvidence, type StudioEvidenceTarget, type StudioInspectorReads, type StudioOpportunities } from '@/lib/conversation-studio/types'
import { StudioNextAction, StudioPulseAnswer, StudioPulseExcerpts, StudioReplyView } from './StudioReply'
import { StudioEvidenceInspector } from '@/components/dashboard/StudioEvidenceInspector'
import { StudioLiveActions, StudioLiveReplyView } from '@/components/dashboard/StudioLiveReply'
import { studioCitationSources } from '@/lib/conversation-studio/citations'
import { filledTemplateValue } from '@/lib/conversation-studio/template-title'
import { StudioGscSnapshotView } from '@/components/dashboard/StudioGscSnapshot'
import { StudioDfsSnapshotView } from '@/components/dashboard/StudioDfsSnapshot'
import { StudioFirecrawlSnapshotView } from '@/components/dashboard/StudioFirecrawlSnapshot'
import { StudioSaveToDocs } from '@/components/dashboard/StudioSaveToDocs'
import { StudioTurnTrace } from '@/components/dashboard/StudioTurnTrace'
import { StudioAttachedSource } from '@/components/dashboard/StudioAttachedSource'
import type { StudioGscRead } from '@/lib/conversation-studio/gsc-types'
import type { StudioDfsRead } from '@/lib/conversation-studio/dfs-types'
import type { StudioFirecrawlRead } from '@/lib/conversation-studio/firecrawl-types'
import { extractTurnUrl } from '@/lib/conversation-studio/firecrawl-url'
import { studioResearchReads } from '@/lib/conversation-studio/execution-preview'
import { STUDIO_PROMPT_LIMIT, type StudioAttachCandidate, type StudioLiveConfig, type StudioLiveReply } from '@/lib/conversation-studio/live-types'
import { requestStudioAnswer } from '@/lib/conversation-studio/stream-client'
import { StudioImprovementStart } from './StudioImprovementStart'
import type { ImprovementHome } from '@/lib/conversation-studio/improvement-starts'
import { evidenceForHomeTask, HOME_TASKS, STUDIO_FILTERS, STUDIO_HOME_TEMPLATES, type StudioFilter, type StudioHomeTemplate, type StudioSourceStatus } from '@/lib/conversation-studio/home'
import { skillForTask } from '@/lib/conversation-studio/skills'
import { readStudioTask } from '@/lib/conversation-studio/task-handoff'
import { useStudioActions } from '@/components/dashboard/StudioActionPanel'
import type { PlanFeatures } from '@/lib/plans/catalog'
import { StudioSessionProvider, useOptionalStudioSession, useStudioSession, type StudioThread, type StudioTurn } from '@/components/dashboard/StudioSession'
import { relativeTime } from '@/lib/conversation-studio/thread-list'
import type { StudioThreadUpdateInput } from '@/lib/conversation-studio/threads-types'
import Link from 'next/link'
import { StudioChatHistory } from '@/components/dashboard/StudioChatHistory'
import { StudioArchiveUndo } from '@/components/dashboard/StudioArchiveUndo'
import { platformName } from '@/lib/brand-month/labels'
import './conversation-studio.css'

const templateIcons = { opportunity: Search, improve: FilePenLine, brief: NotebookPen, competitors: ScanSearch, pulse: Activity, report: FileText }
// SME copilot landing keeps four outcomes visible and nests the rest, so the
// home screen stays under the ~8-control budget the audit measured.
const COPILOT_PRIMARY: StudioHomeTemplate[] = ['pulse', 'improve', 'opportunity', 'report']
const COPILOT_SECONDARY: StudioHomeTemplate[] = ['brief', 'competitors']
const THREAD_TITLE_LIMIT = 200

/** Server caps thread titles at 200 characters; keep the full prompt in `goal`. */
function boundedTitle(value: string): string {
  if (value.length <= THREAD_TITLE_LIMIT) return value
  const clipped = value.slice(0, THREAD_TITLE_LIMIT).replace(/[\uD800-\uDBFF]$/u, '')
  const wordEnd = clipped.lastIndexOf(' ')
  return wordEnd > 0 ? clipped.slice(0, wordEnd) : clipped
}

export function StudioThreadHeader({ thread, onHome, originTitle, onOpenOrigin, onUpdate, onArchive, onArchived, homeLabel }: {
  thread: Pick<StudioThread, 'title' | 'goal' | 'week' | 'kind' | 'sourceTitle' | 'saveState' | 'visibility' | 'turnCount' | 'updatedAt' | 'branchOf'> & { pinned?: boolean; mine?: boolean }
  onHome: () => void
  originTitle?: string | null
  onOpenOrigin?: () => void
  onUpdate?: (patch: StudioThreadUpdateInput) => Promise<boolean>
  /** Archives through the session so the archive can be undone; falls back to a plain update. */
  onArchive?: () => Promise<boolean>
  onArchived?: () => void
  /** The area's name as the shell shows it ("Back to Chat" in the copilot IA). */
  homeLabel?: string
}) {
  const t = useTranslations('conversationStudio')
  const [renaming, setRenaming] = useState(false)
  const [titleDraft, setTitleDraft] = useState(thread.title)
  const [actionFailed, setActionFailed] = useState(false)
  const [renameEmpty, setRenameEmpty] = useState(false)
  // Confirms the last header action (pin, share, rename), as the Discussions list does.
  const [notice, setNotice] = useState<string | null>(null)
  const menuSummary = useRef<HTMLElement>(null)
  const renameInput = useRef<HTMLInputElement>(null)
  /** Leaving the rename form returns focus to the menu it was opened from, not the page body. */
  function closeRename() { setRenaming(false); setRenameEmpty(false); requestAnimationFrame(() => menuSummary.current?.focus()) }
  async function archive() {
    setActionFailed(false)
    setNotice(null)
    // Archive is reversible (Undo on Studio home and in Archived discussions), so it
    // happens at once rather than behind a confirmation as well as an undo.
    const ok = onArchive ? await onArchive() : await patch({ archived: true })
    if (ok) onArchived?.()
    else setActionFailed(true)
  }
  async function patch(next: StudioThreadUpdateInput) {
    if (!onUpdate) return false
    setActionFailed(false)
    // The confirmation describes the last action only.
    setNotice(null)
    const ok = await onUpdate(next)
    if (!ok) setActionFailed(true)
    else setNotice(next.pinned !== undefined ? t(next.pinned ? 'pinnedLabel' : 'threadActions.unpinnedNotice')
      : next.visibility ? t(next.visibility === 'shared' ? 'sharedLabel' : 'threadActions.privateNotice')
      : next.title ? t('threadActions.renamed', { title: next.title }) : null)
    return ok
  }
  return <header className="space-y-3">
    {/* On a phone the title gets its own full-width line under Back and the menu, instead of a 60px gap between them. */}
    <div className="as-thread-header-row flex flex-wrap items-center gap-2">
      <button type="button" onClick={onHome} className="as-button inline-flex items-center gap-2 px-3"><ArrowLeft className="size-4" aria-hidden="true" />{homeLabel ?? t('title')}</button>
      <div className="order-last min-w-0 basis-full sm:order-none sm:basis-0 sm:flex-1"><h1 className="as-thread-heading" title={thread.title}>{thread.title}</h1></div>
      {onUpdate && thread.mine && <details className="as-thread-menu ml-auto sm:ml-0" onKeyDown={dismissThreadMenu}>
        <summary ref={menuSummary} className="as-button inline-flex items-center justify-center px-3" aria-label={t('threadActions.label')}><Ellipsis className="size-4" aria-hidden="true" /></summary>
        <div role="group" aria-label={t('threadActions.label')} className="as-thread-menu-panel" onClick={event => closeThreadMenu(event.currentTarget)}>
          <button type="button" aria-pressed={thread.pinned} onClick={() => void patch({ pinned: !thread.pinned })}>{t(thread.pinned ? 'threadActions.unpin' : 'threadActions.pin')}</button>
          <button type="button" aria-pressed={thread.visibility === 'shared'} onClick={() => void patch({ visibility: thread.visibility === 'shared' ? 'private' : 'shared' })}>{t(thread.visibility === 'shared' ? 'threadActions.unshare' : 'threadActions.share')}</button>
          <button type="button" onClick={() => { setRenaming(true); setTitleDraft(thread.title); setActionFailed(false); setRenameEmpty(false); setNotice(null) }}>{t('threadActions.rename')}</button>
          <button type="button" onClick={() => void archive()}>{t('threadActions.archive')}</button>
        </div>
      </details>}
    </div>
    {actionFailed && <p role="alert" className="as-note">{t('threadActions.failed')}</p>}
    {/* Always mounted, so the confirmation is announced when its text arrives. */}
    <p role="status" className="as-muted as-small empty:hidden">{notice}</p>
    {renaming && <form className="flex flex-wrap items-end gap-2" onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); closeRename() } }} onSubmit={event => {
      event.preventDefault()
      const title = titleDraft.trim()
      // An empty name is refused out loud, not silently ignored.
      if (!title) { setRenameEmpty(true); renameInput.current?.focus(); return }
      void patch({ title }).then(ok => { if (ok) closeRename() })
    }}>
      <label className="min-w-0 flex-1 space-y-1 text-sm"><span className="as-muted as-small block font-semibold">{t('threadActions.renameLabel')}</span><input ref={renameInput} className="as-search block w-full min-w-0" value={titleDraft} maxLength={200} aria-invalid={renameEmpty || undefined} aria-describedby={renameEmpty ? 'studio-rename-error' : undefined} onChange={event => { setTitleDraft(event.target.value); if (event.target.value.trim()) setRenameEmpty(false) }} autoFocus /></label>
      <button type="submit" className="as-button as-primary inline-flex min-h-11 items-center px-3 text-sm">{t('threadActions.save')}</button>
      <button type="button" className="as-button inline-flex min-h-11 items-center px-3 text-sm" onClick={closeRename}>{t('threadActions.cancel')}</button>
      {renameEmpty && <p id="studio-rename-error" className="as-small w-full font-semibold">{t('threadActions.renameEmpty')}</p>}
    </form>}
    {thread.saveState !== 'persisted' && <span className="as-badge">{t(thread.saveState === 'failed' ? 'saveUnknownLabel' : 'temporaryLabel')}</span>}
    {thread.saveState === 'persisted' && (thread.visibility === 'shared' || thread.mine === false) && <span className="as-badge">{t(thread.mine === false ? 'sharedReadOnlyBody' : 'sharedLabel')}</span>}
    {thread.pinned && <span className="as-badge">{t('pinnedLabel')}</span>}
    {thread.branchOf && (originTitle && onOpenOrigin
      ? <button type="button" onClick={onOpenOrigin} className="as-button inline-flex min-h-11 items-center gap-2 px-3 text-sm">{t('branchedFrom', { title: originTitle })}</button>
      : <span className="as-badge">{t('branchedFromUnknown')}</span>)}
    {!thread.branchOf && thread.sourceTitle && <p className="as-muted as-small [overflow-wrap:anywhere]">{t('briefContext', { title: thread.sourceTitle })}</p>}
  </header>
}

/** Saved evidence is local; the optional B2 transport sends one question only. */
type Props = { brandName: string; evidence: StudioEvidence; clientId?: string; opportunities?: StudioOpportunities; live?: StudioLiveConfig; sourceStatus?: StudioSourceStatus; inspector?: StudioInspectorReads; attachCandidates?: StudioAttachCandidate[] | null
  /** R3 A1 staff view: saved evidence only. No provider, Google or LIVE call, no attach, nothing saved. */
  staffView?: boolean
  /** A question carried in from an action card; prefills the home draft only. */
  initialDraft?: string
  /** The task that question is about, so Chat opens on the same unit as the card. */
  initialTask?: StudioHomeTemplate | null
  /** The page was opened from a link to one saved discussion. */
  linkedThread?: boolean
  /** Approved SME copilot IA: question-first landing and one-tap skills. */
  smeCopilot?: boolean
  /** Slice 4 action skills: the brand's domain (scan) and plan features (gates). */
  brandDomain?: string | null
  improvementHome?: ImprovementHome
  features?: PlanFeatures
  /** False when the plan or rollout has no Search Console: say nothing, rather than "Pending verification". */
  searchConsoleOffered?: boolean }
export function ConversationStudio(props: Props) {
  const session = useOptionalStudioSession()
  return session ? <StudioConversation {...props} embedded /> : <StudioSessionProvider key={props.clientId ?? props.brandName} clientId={props.clientId} initialDraft={props.initialDraft}><StudioConversation {...props} /></StudioSessionProvider>
}
function StudioConversation({ linkedThread = false, brandName, evidence, clientId, opportunities, live, sourceStatus = 'unavailable', inspector = { documents: null, searchConsole: null }, attachCandidates = null, embedded = false, staffView = false, smeCopilot = false, brandDomain = null, improvementHome, features, initialDraft = '', initialTask = null, searchConsoleOffered = true }: Props & { embedded?: boolean }) {
  const t = useTranslations('conversationStudio')
  const language = useLocale()
  const [platforms, setPlatforms] = useState<string[]>(live?.platforms.slice(0, 1) ?? [])
  const [liveRemaining, setLiveRemaining] = useState<number | null>(live?.remaining ?? null)
  const [liveExhausted, setLiveExhausted] = useState(live?.remaining === 0)
  const [confirmingLive, setConfirmingLive] = useState<{ prompt: string; task: StudioHomeTemplate | null } | null>(null)
  // An attachment belongs to the discussion it was chosen in: opening another discussion
  // or going home clears it, so it (and its token cost) is not carried into every later reply.
  const [attachment, setAttachment] = useState<StudioAttachCandidate | null>(null)
  const [pickerOpen, setPickerOpen] = useState(false)
  const { busy, isInFlight, beginLive, endLive, threads, setThreads, activeId, linkedTurnId, navigationVersion, setActiveId, selectThread, saveThread, saveTurn, refreshThread, refreshingThreadId, selectionError, feedback, setFeedback, composerDraft, drafts, setHomeDraft, allocateId, allocateThreadId, hydrated, readFailed, updateThread, archiveThread } = useStudioSession()
  const [filter, setFilter] = useState<StudioFilter>('all')
  const [lastThreadId, setLastThreadId] = useState<string | null>(null)
  const lastThreadKey = clientId ? `aiso:studio:last-thread:${clientId}` : null
  const [inspection, setInspection] = useState<{ navigationVersion: number; turnId: number; target: StudioEvidenceTarget; trigger: HTMLButtonElement } | null>(null)
  const pickerTrigger = useRef<HTMLButtonElement>(null)
  const composer = useRef<HTMLTextAreaElement>(null)
  const previousNavigation = useRef(navigationVersion)
  const focusBriefStart = useRef(false)
  const current = threads.find(thread => thread.id === activeId)
  const currentId = current?.id
  const currentSaveState = current?.saveState
  const currentMine = current?.mine
  const conversationPending = Boolean(current?.turns.some(turn => turn.live?.pending || turn.answerState === 'pending'))
  const carried = useRef<{ text: string; task: StudioHomeTemplate | null } | null>(null)
  const latestAnswer = useRef<HTMLDivElement>(null)
  const missingAnswer = useRef<HTMLParagraphElement>(null)
  const anchored = useRef<{ navigation: number; latest?: number } | null>(null)
  const answerAbort = useRef<AbortController | null>(null)
  const stopRequested = useRef(false)

  // A native GET preserves a tap made before any client event handler is ready.
  useEffect(() => {
    if (!smeCopilot || activeId) return
    const url = new URL(window.location.href)
    const skill = readStudioTask(url.searchParams.get('skill'))
    if (!skill) return
    setHomeDraft(t(`templates.${skill}.prompt`), skill)
    url.searchParams.delete('skill')
    window.history.replaceState(window.history.state, '', url)
    composer.current?.focus()
  }, [activeId, smeCopilot, setHomeDraft, t])

  // The session restores a linked discussion when it mounts. If it mounted earlier, on
  // another Studio page, open the link here so its loading state cannot stay up.
  useEffect(() => {
    if (!linkedThread || navigationVersion !== 0) return
    const timer = setTimeout(() => {
      const id = new URL(window.location.href).searchParams.get('thread')
      if (id && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id)) selectThread(id.toLowerCase())
    }, 100)
    return () => clearTimeout(timer)
  }, [linkedThread, navigationVersion, selectThread])

  useEffect(() => {
    if (activeId || (!initialDraft && !initialTask)) return
    if (carried.current?.text === initialDraft && carried.current.task === initialTask) return
    carried.current = { text: initialDraft, task: initialTask }
    const previous = drafts.read(null)
    if (!previous.text || (previous.text === initialDraft && !previous.template)) {
      setHomeDraft(initialDraft, initialTask)
    }
    // Consume this history entry's seed so a reload after discard stays empty.
    const url = new URL(window.location.href)
    if (url.searchParams.has('ask') || url.searchParams.has('task')) {
      url.searchParams.delete('ask')
      url.searchParams.delete('task')
      window.history.replaceState(window.history.state, '', url)
    }
  }, [initialDraft, initialTask, activeId, drafts, setHomeDraft])

  // Remember the last saved discussion this member opened, so landing can offer
  // one-tap resume even after the sidebar's Studio link drops `?thread=`.
  useEffect(() => {
    if (!lastThreadKey) return
    // eslint-disable-next-line react-hooks/set-state-in-effect -- hydration-safe mount gate: last-thread lives only in this browser
    try { setLastThreadId(window.localStorage.getItem(lastThreadKey)) } catch { /* Private mode: resume card simply stays hidden. */ }
  }, [lastThreadKey])
  useEffect(() => {
    if (!lastThreadKey || !currentId || currentSaveState !== 'persisted' || !currentMine) return
    if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(currentId)) return
    // eslint-disable-next-line react-hooks/set-state-in-effect -- mirrors client-only navigation state so the resume card updates without a reload
    try { window.localStorage.setItem(lastThreadKey, currentId); setLastThreadId(currentId) } catch { /* Storage unavailable. */ }
  }, [lastThreadKey, currentId, currentSaveState, currentMine])

  const onThread = Boolean(activeId)
  const turnsLoaded = current?.turnsLoaded
  const latestTurnId = current?.turns.at(-1)?.id
  const loadingTarget = linkedTurnId !== undefined && refreshingThreadId === activeId
  const missingTarget = linkedTurnId !== undefined && turnsLoaded && !loadingTarget && !current?.turnsError &&
    (linkedTurnId === null || current?.missingLinkedTurn === linkedTurnId || !current?.turns.some(turn => turn.serverId === linkedTurnId))
  // A branch's origin may no longer be in this list (archived, or another member's
  // private thread that was unshared); then the origin is shown without a link.
  const branchOrigin = current?.branchOf ? threads.find(thread => thread.id === current.branchOf!.threadId) ?? null : null
  // The answer a branch started from, when its discussion's turns are already loaded here.
  const originTurn = current?.branchOf ? branchOrigin?.turns.find(turn => turn.serverId === current.branchOf!.turnId) ?? null : null
  const originHeadline = originTurn ? composeConclusion(originTurn.reply).headline : null
  const inspectedTurn = inspection?.navigationVersion === navigationVersion ? current?.turns.find(turn => turn.id === inspection.turnId) : undefined
  const { text: draft, template, selectedAnswer } = composerDraft
  // A task prompt with a [placeholder] (the page to improve) arrives with the
  // placeholder selected, so typing replaces it straight away.
  const templatePrompt = template ? t(`templates.${template}.prompt`) : null
  const placeholderPending = templatePrompt !== null && draft === templatePrompt
  useEffect(() => {
    const field = composer.current
    if (!placeholderPending || !field || !templatePrompt) return
    const start = templatePrompt.indexOf('['), end = templatePrompt.indexOf(']', start)
    if (start < 0 || end <= start) return
    const frame = requestAnimationFrame(() => {
      if (document.activeElement === field && field.value === templatePrompt) field.setSelectionRange(start, end + 1)
    })
    return () => cancelAnimationFrame(frame)
  }, [placeholderPending, templatePrompt])
  const lastTurn = current?.turns.at(-1)
  const preceding = lastTurn?.saveState === 'failed' && current?.saveError ? current.turns.findLast(turn => turn.saveState === 'saved') : lastTurn
  const source = selectedAnswer ? current?.turns.find(turn => turn.serverId === selectedAnswer.id) : preceding
  const priorWeek = !selectedAnswer?.unavailable && clientId && current?.mine && source?.serverId && source.saveState === 'saved' && source.receipts?.some(receipt => receipt.kind === 'compose')
    ? readWeeklyPulse(source.reply.weeklyPulse) : undefined
  const observation = selectedAnswer && weeklyObservation(priorWeek, source?.reply.observations)
  const suggestions = [
    ...(selectedAnswer && priorWeek?.status === 'ready' ? ['figures' as const] : []),
    ...(observation ? ['example' as const] : []),
    ...weeklySuggestions(priorWeek),
  ]
  function usesSavedWeek(prompt: string, task: StudioHomeTemplate | null) {
    if (selectedAnswer) return Boolean(focusWeeklyReply(priorWeek, selectedWeekFocus(prompt), observation))
    const focus = task === null && weeklyFollowupFocus(prompt)
    return priorWeek?.status === 'ready' && (focus === 'changes' || focus === 'action')
  }
  const savedDraft = usesSavedWeek(draft, template)
  const lostSuggestionContext = Boolean(draft && composerDraft.suggestedPrompt === draft && !savedDraft)
  // Whether LIVE can run at all; an empty platform selection must not lock the
  // picker, or the user can never tick a platform again without reloading.
  const liveAvailable = Boolean(live && live.cap > 0 && live.platforms.length && !liveExhausted && liveRemaining !== 0)
  const liveReady = liveAvailable && platforms.length > 0
  // What Send will spend, computed with the same rule submitTurn uses to ask LIVE,
  // so the label on the button never promises a cost the send will not incur.
  const sendCost = liveReady && !savedDraft && !staffView && clientId ? platforms.length : 0
  // A discussion whose creation was not confirmed cannot take more messages (it was never
  // saved, and an unknown create is never retried); the failure note offers the way on.
  const unsavedThread = Boolean(current && current.saveState === 'failed' && current.id.startsWith('local-'))
  const unsupportedSelection = Boolean(selectedAnswer && (!priorWeek || (draft.trim() && !savedDraft)))
  const weeklyUnavailable = selectedAnswer && priorWeek?.status !== 'ready' && !observation
  const recoverSelection = selectedAnswer && (weeklyUnavailable || unsupportedSelection)
  const sendBlocked = unsupportedSelection || lostSuggestionContext || busy || conversationPending || unsavedThread || Boolean(current && (!current.turnsLoaded || current.turnsError))
  const home = !current
  const basePath = clientId ? `/${language}/dashboard/${encodeURIComponent(clientId)}` : null
  const actionPanel = useStudioActions({ clientId, brandName, brandDomain, features, evidence, enabled: smeCopilot && !staffView })

  // Anchor once at the beginning of a new or reopened answer. Streaming, saving
  // and settling the same turn must leave a reader's scroll position alone.
  useLayoutEffect(() => {
    if ((onThread && !turnsLoaded) || loadingTarget || (linkedTurnId !== undefined && selectionError)) return
    const prior = anchored.current
    if (prior?.navigation === navigationVersion && prior.latest === latestTurnId) return
    const opening = prior?.navigation !== navigationVersion
    const target = opening && linkedTurnId && !missingTarget ? document.getElementById(`studio-answer-${linkedTurnId}`) : null
    const answer = target ?? (opening ? missingAnswer.current : null) ?? latestAnswer.current
    if (answer) {
      answer.focus({ preventScroll: true })
      answer.scrollIntoView({ block: 'start' })
    } else if (previousNavigation.current !== navigationVersion || focusBriefStart.current) {
      composer.current?.focus()
      if (focusBriefStart.current && composer.current) {
        // The seed only names the answer being followed up; the person types after it.
        const end = composer.current.value.length
        composer.current.setSelectionRange(end, end)
        focusBriefStart.current = false
      }
    }
    anchored.current = { navigation: navigationVersion, latest: latestTurnId }
    previousNavigation.current = navigationVersion
  }, [latestTurnId, linkedTurnId, loadingTarget, missingTarget, navigationVersion, onThread, selectionError, turnsLoaded])

  function openHome() { setInspection(null); setAttachment(null); setActiveId(null) }
  function openThread(id: string, turnId?: string) { setInspection(null); selectThread(id, turnId) }
  /** A person choosing another saved discussion: the attachment stays with the one it was picked in. */
  function openOtherThread(id: string, turnId?: string) { setAttachment(null); openThread(id, turnId) }

  /**
   * Stop an open SSE answer. The server still commits what it generated, so the
   * caller reads the owned turn back instead of re-dispatching the paid request.
   */
  function stopAnswer() {
    stopRequested.current = true
    answerAbort.current?.abort()
  }

  function branchThread(source: StudioThread, turn: StudioTurn) {
    // Lineage needs a saved origin turn; a brand-new unsaved turn has no server id yet.
    if (source.saveState !== 'persisted' || turn.saveState !== 'saved' || !turn.serverId) {
      setFeedback({ id: turn.id, threadId: source.id, key: 'branchUnavailable' })
      return
    }
    const id = allocateThreadId()
    const title = boundedTitle(t('branchTitle', { title: source.title }))
    // One short line naming the answer it follows; the branch screen already shows the rest.
    const seed = composeBriefDraft({ goal: '', prompt: branchQuote(turn.prompt), summary: '' }, context => t('branchContextPrompt', context))
    const branchOf = { threadId: source.id, turnId: turn.serverId }
    const kind = source.kind
    const sourceTitle = kind === 'brief' ? source.title : undefined
    // The new thread keeps the origin's skill (when the turn has one) and records
    // where it came from; no turn is copied.
    setThreads(previous => [{ id, title, goal: source.goal, week: source.week, kind, sourceTitle, turns: [], saveState: 'unsaved', turnsLoaded: true, skill: skillForTask(turn.task), visibility: 'private', pinned: false, archived: false, mine: true, branchOf }, ...previous])
    drafts.edit(id, { text: seed, template: turn.task ?? null })
    // Nothing is written yet: the branch is saved, with its lineage, when its first message is sent.
    focusBriefStart.current = true
    openThread(id)
    setFeedback({ id: turn.id, threadId: id, key: 'branchOpened' })
  }

  function updateDraft(value: string, template: StudioHomeTemplate | null = null, suggestedPrompt?: string) {
    setConfirmingLive(null)
    drafts.edit(activeId, { text: value, template, suggestedPrompt })
  }

  function chooseAnswer(answer?: ComposerDraft['selectedAnswer']) {
    setConfirmingLive(null)
    setPickerOpen(false)
    drafts.edit(activeId, { selectedAnswer: answer, suggestedPrompt: undefined })
    composer.current?.focus()
  }

  /** Refill the composer with a failed question so the member can edit and resend. */
  function retryPrompt(prompt: string, task: StudioHomeTemplate | null) {
    updateDraft(prompt, task)
    composer.current?.focus()
    composer.current?.scrollIntoView({ block: 'center' })
  }

  /** Explicit Send is the only write/provider path; a selected task just fills the draft. */
  async function submitTurn(prompt: string, taskHint: StudioHomeTemplate | null) {
    if (!prompt || isInFlight() || sendBlocked || (current && !current.mine)) return
    if (drafts.read(activeId) !== composerDraft || prompt !== draft.trim() || taskHint !== template) return
    if (prompt.length > STUDIO_PROMPT_LIMIT) return
    // Exhausted or ungranted LIVE never blocks the send: the turn is still saved
    // as the evidence-only answer composed from this brand's own records.
    const askLive = Boolean(!usesSavedWeek(prompt, taskHint) && liveReady && !staffView && clientId)
    // Lock synchronously, before thread creation or append can yield.
    beginLive()
    try {
    setFeedback(null)
    const id = current?.id ?? allocateThreadId()
    const task = selectedAnswer ? null : taskHint
    // An edited template question is the member's own words, so it names the discussion.
    // An unedited one gets the task's name and today's date: otherwise every discussion
    // started from the same task would share one title in the history.
    const template = task ? t(`templates.${task}.prompt`).trim() : ''
    const edited = task !== null && prompt !== template
    // Filling in the template's [placeholder] (say, a page URL) keeps it the task: name it by the task and that value.
    const filled = task && edited ? filledTemplateValue(template, prompt) : null
    const title = boundedTitle(task && (!edited || filled) ? t('templateTitle', { label: t(`templates.${task}.label`), date: filled ?? studioDate(new Date().toISOString(), language) }) : prompt)
    const kind = task === 'brief' ? 'brief' : 'research'
    // A staff view reads no provider or Google data: those routes bill and scope to the viewer's own account.
    const research = studioResearchReads(task)
    const wantsGsc = Boolean(!selectedAnswer && clientId && !staffView && research.searchConsole && sourceStatus === 'bound')
    const wantsDfs = Boolean(!selectedAnswer && clientId && !staffView && research.keywords)
    const scrapeUrl = !selectedAnswer && clientId && !staffView && research.publicPage ? extractTurnUrl(prompt) : null
    const requestId = composerDraft.requestId ?? crypto.randomUUID()
    const retry = current?.turns.find(turn => turn.saveState === 'failed' && turn.requestId === requestId)
    const turn: StudioTurn = { id: retry?.id ?? allocateId(), requestId, prompt, task, reply: composeSavedReply(prompt, selectedAnswer ? 'pulse' : task ? HOME_TASKS[task].capability : null, evidenceForHomeTask(evidence, task), opportunities), ...(!selectedAnswer && attachment ? { attached: { label: attachment.label, versionNumber: attachment.versionNumber } } : {}), ...(askLive ? { live: { pending: true } } : {}), ...(wantsGsc ? { gsc: { pending: true } } : {}), ...(wantsDfs ? { dfs: { pending: true } } : {}), ...(scrapeUrl ? { firecrawl: { pending: true } } : {}) }
    const submitted = { ...composerDraft, requestId }
    drafts.write(id, submitted)
    if (current) {
      // A branch is only a local draft until now; save it before its first turn is appended.
      if (current.saveState === 'unsaved' && current.branchOf) {
        void saveThread(id, { kind: current.kind, title: current.title, goal: current.goal, week: current.week, sourceTitle: current.sourceTitle, branchOf: current.branchOf })
      }
      setThreads(previous => previous.map(thread => thread.id === activeId ? { ...thread, turns: [...thread.turns.filter(item => item.id !== turn.id), turn] } : thread))
    } else {
      setThreads(previous => [{ id, title, goal: prompt, week: evidence.week, kind, turns: [turn], saveState: 'unsaved', turnsLoaded: true, skill: skillForTask(task), visibility: 'private', pinned: false, archived: false, mine: true, branchOf: null }, ...previous])
      drafts.write(null, submitted)
      void saveThread(id, { kind, title, goal: prompt, week: evidence.week, sourceTitle: null, skill: skillForTask(task) }, requestId)
      openThread(id)
    }
    function applyGsc(next: StudioGscRead) {
      setThreads(previous => previous.map(thread => thread.turns.some(item => item.id === turn.id)
        ? { ...thread, turns: thread.turns.map(item => item.id === turn.id ? { ...item, gsc: next } : item) }
        : thread))
    }
    function applyDfs(next: StudioDfsRead) {
      setThreads(previous => previous.map(thread => thread.turns.some(item => item.id === turn.id)
        ? { ...thread, turns: thread.turns.map(item => item.id === turn.id ? { ...item, dfs: next } : item) }
        : thread))
    }
    function applyFirecrawl(next: StudioFirecrawlRead) {
      setThreads(previous => previous.map(thread => thread.turns.some(item => item.id === turn.id)
        ? { ...thread, turns: thread.turns.map(item => item.id === turn.id ? { ...item, firecrawl: next } : item) }
        : thread))
    }
    // Persist the user turn before any provider or research request.
    const followup = task === null && weeklyFollowupFocus(prompt)
    // A failed or unacknowledged turn has no saved reply to inherit. Use its server ID only after reconciliation.
    const previousTurnId = selectedAnswer ? current?.turns.findLast(item => item.saveState === 'saved')?.serverId : preceding ? preceding.serverId : null
    const saved = await saveTurn(id, turn.id, {
      prompt, task, reply: turn.reply, requestId: turn.requestId, language: language === 'zh-HK' ? 'zh-HK' : 'en', attached: turn.attached ?? null,
      ...((selectedAnswer || followup) && previousTurnId !== undefined && { previousTurnId }),
      ...(selectedAnswer && { sourceTurnId: selectedAnswer.id }),
    })
    if (!saved.ok) {
      if (saved.error === 'STUDIO_THREAD_CHANGED') return // The session restored the draft and refreshed the saved turns.
      // Reconcile unknown writes before a retry. An unchanged draft reuses its append key.
      const definite = Boolean(saved.error)
      setThreads(previous => previous.map(thread => thread.turns.some(item => item.id === turn.id)
        ? { ...thread, turns: thread.turns.map(item => item.id === turn.id ? { ...item, live: undefined, gsc: undefined, dfs: undefined, firecrawl: undefined } : item) } : thread))
      if ((!definite || saved.error === 'STUDIO_SOURCE_UNAVAILABLE') && saved.threadId) await refreshThread(saved.threadId)
      return
    }
    setFeedback({ id: turn.id, threadId: saved.threadId, key: 'followUpSent' })
    if (wantsGsc && clientId) {
      void (async () => {
        try {
          const response = await fetch(`/api/dashboard/clients/${encodeURIComponent(clientId)}/studio/search-console`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, cache: 'no-store', signal: AbortSignal.timeout(12_000),
          })
          const data = await response.json().catch(() => null) as { snapshot?: StudioGscRead['snapshot']; error?: string } | null
          applyGsc(response.ok && data?.snapshot ? { snapshot: data.snapshot } : { error: data?.error ?? 'STUDIO_UNAVAILABLE' })
        } catch {
          applyGsc({ error: 'STUDIO_UNAVAILABLE' })
        }
      })()
    }
    if (wantsDfs && clientId) {
      void (async () => {
        try {
          const response = await fetch(`/api/dashboard/clients/${encodeURIComponent(clientId)}/studio/dataforseo`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, cache: 'no-store',
            body: JSON.stringify({ keyword: prompt }), signal: AbortSignal.timeout(16_000),
          })
          const data = await response.json().catch(() => null) as { snapshot?: StudioDfsRead['snapshot']; error?: string } | null
          applyDfs(response.ok && data?.snapshot ? { snapshot: data.snapshot } : { error: data?.error ?? 'STUDIO_UNAVAILABLE' })
        } catch {
          applyDfs({ error: 'STUDIO_UNAVAILABLE' })
        }
      })()
    }
    if (scrapeUrl && clientId) {
      void (async () => {
        try {
          const response = await fetch(`/api/dashboard/clients/${encodeURIComponent(clientId)}/studio/firecrawl`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, cache: 'no-store',
            body: JSON.stringify({ url: scrapeUrl }), signal: AbortSignal.timeout(20_000),
          })
          const data = await response.json().catch(() => null) as { snapshot?: StudioFirecrawlRead['snapshot']; error?: string } | null
          applyFirecrawl(response.ok && data?.snapshot ? { snapshot: data.snapshot } : { error: data?.error ?? 'STUDIO_UNAVAILABLE' })
        } catch {
          applyFirecrawl({ error: 'STUDIO_UNAVAILABLE' })
        }
      })()
    }
    if (askLive && saved.ok) {
      let result: NonNullable<StudioTurn['live']>
      stopRequested.current = false
      const answerInput = { prompt, platforms, language: language === 'zh-HK' ? 'zh-HK' as const : 'en' as const, threadId: saved.threadId, position: saved.position, ...(attachment ? { attachedSourceId: attachment.id } : {}) }
      // While an SSE answer is open the turn shows partial text; the terminal
      // payload then replaces it with the same reply the buffered route returns.
      const applyStream = (platform: string, text: string) => setThreads(previous => previous.map(thread => thread.turns.some(item => item.id === turn.id)
        ? { ...thread, turns: thread.turns.map(item => item.id === turn.id
          ? { ...item, live: { pending: true, stream: { ...(item.live?.stream ?? {}), [platform]: (item.live?.stream?.[platform] ?? '') + text } } }
          : item) }
        : thread))
      try {
        if (live?.streaming) {
          const controller = new AbortController()
          answerAbort.current = controller
          const timeout = setTimeout(() => controller.abort(), 55_000)
          try {
            const outcome = await requestStudioAnswer({ clientId: clientId!, input: answerInput, signal: controller.signal, onDelta: applyStream })
            if (outcome.kind === 'reply') {
              result = { reply: outcome.reply }
              setLiveRemaining(outcome.reply.quota.remaining)
              if (outcome.reply.quota.remaining === 0) setLiveExhausted(true)
            } else if (outcome.kind === 'pending') {
              result = { pending: true }
            } else if (outcome.kind === 'error') {
              result = { error: outcome.error }
              if (outcome.error === 'STUDIO_QUOTA_EXCEEDED') { setLiveRemaining(0); setLiveExhausted(true) }
            } else {
              // Unconfirmed stream: either the member stopped it or it broke. In
              // both cases the server may already have committed the answer.
              result = stopRequested.current ? { pending: true } : { error: 'STUDIO_UNAVAILABLE' }
            }
          } finally {
            clearTimeout(timeout)
            answerAbort.current = null
          }
        } else {
          const response = await fetch(`/api/dashboard/clients/${encodeURIComponent(clientId!)}/studio/answer`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, cache: 'no-store',
            body: JSON.stringify(answerInput), signal: AbortSignal.timeout(45_000),
          })
          const data = await response.json()
          if (response.ok) {
            const reply = data as StudioLiveReply
            result = { reply }
            setLiveRemaining(reply.quota.remaining)
            if (reply.quota.remaining === 0) setLiveExhausted(true)
          } else {
            result = data.error === 'STUDIO_ANSWER_PENDING' ? { pending: true } : { error: data.error ?? 'STUDIO_UNAVAILABLE' }
            if (data.error === 'STUDIO_QUOTA_EXCEEDED') { setLiveRemaining(0); setLiveExhausted(true) }
          }
        }
      } catch { result = { error: 'STUDIO_UNAVAILABLE' } }
      const answerState: StudioTurn['answerState'] = result.pending ? 'pending'
        : result.reply ? result.reply.answers.some(answer => answer.coverage === 'present') ? 'complete' : 'failed'
          : result.error === 'STUDIO_ANSWER_UNKNOWN' ? 'unknown' : undefined
      setThreads(previous => previous.map(thread => thread.turns.some(item => item.id === turn.id) ? { ...thread, turns: thread.turns.map(item => item.id === turn.id ? { ...item, live: result, answerState } : item) } : thread))
      if (stopRequested.current) {
        setFeedback({ id: turn.id, threadId: saved.threadId, key: 'live.stopped' })
        // Stopping never re-sends the paid answer; this reads back what the server committed.
        await refreshThread(saved.threadId)
      } else if (result.error === 'STUDIO_UNAVAILABLE') {
        // The answer endpoint commits the assistant turn before it returns 200.
        // On a lost response, GET the owned thread; never re-dispatch a paid answer.
        await refreshThread(saved.threadId)
      }
    }
    } finally { endLive() }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const prompt = draft.trim()
    if (!prompt || sendBlocked) return
    const task = template
    // More than one model means more than one answer unit: confirm the cost once.
    if (!savedDraft && liveReady && platforms.length > 1) {
      setConfirmingLive({ prompt, task })
      return
    }
    void submitTurn(prompt, task)
  }

  function selectSkill(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const button = (event.nativeEvent as SubmitEvent).submitter
    const key = readStudioTask(button instanceof HTMLButtonElement ? button.value : null)
    if (!key || isInFlight()) return
    updateDraft(t(`templates.${key}.prompt`), key)
    composer.current?.focus()
  }

  function skillButton(key: StudioHomeTemplate) {
    const Icon = templateIcons[key]
    return <button key={key} name="skill" value={key} disabled={busy} aria-labelledby={`studio-template-${key}`} aria-describedby={`studio-template-${key}-description`} className="as-template space-y-2 text-left">
      <span className="flex items-start gap-2 font-semibold"><Icon className="as-blue mt-0.5 size-4 shrink-0" aria-hidden="true" /><span id={`studio-template-${key}`}>{t(`templates.${key}.label`)}</span></span>
      <span id={`studio-template-${key}-description`} className="block space-y-2 as-muted">
        <span className="block">{t(`templates.${key}.description`)}</span>
      </span>
    </button>
  }

  function closePicker() {
    setPickerOpen(false)
    pickerTrigger.current?.focus()
  }

  const composerForm = <form onSubmit={submit} className={`as-composer space-y-3${home ? '' : ' as-chat-composer'}`} aria-busy={busy}>
    {selectedAnswer && <div className="as-muted as-small space-y-2">
      <p role="status" className="font-semibold">{t('savedFollowups.selectedWeek', { week: studioDate(selectedAnswer.week, language) })}</p>
      {!recoverSelection && <button type="button" className="as-button px-3" onClick={() => chooseAnswer()}>{t('savedFollowups.useLatest')}</button>}
    </div>}
    {suggestions.length > 0 && !draft && (selectedAnswer || !template) && !sendBlocked && <div role="group" aria-label={t('savedFollowups.label')} className="flex flex-wrap gap-2">
      {suggestions.map(focus => <button key={focus} type="button" className="as-button px-3" onClick={() => {
        const prompt = t(`savedFollowups.${focus}`)
        updateDraft(prompt, null, prompt)
        composer.current?.focus()
      }}>{t(`savedFollowups.${focus}`)}</button>)}
    </div>}
    <label htmlFor="studio-composer" className="as-muted as-small block font-semibold">{t(home ? 'composerLabel' : 'followUpLabel')}</label>
    <textarea ref={composer} id="studio-composer" value={draft} maxLength={STUDIO_PROMPT_LIMIT} onChange={event => updateDraft(event.target.value, template)} onKeyDown={event => {
      if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && event.keyCode !== 229) { event.preventDefault(); event.currentTarget.form?.requestSubmit() }
    }} rows={home ? 3 : 2} placeholder={t(home ? 'composerPlaceholder' : 'followUpPlaceholder')} aria-describedby="studio-composer-help" className="block w-full min-w-0 resize-y" />
    <div className="as-composer-footer">
      {!selectedAnswer && <div className="as-composer-tools">
        {template && <>
          <span className="as-badge">{t('skillChip.label', { skill: t(`templates.${template}.label`) })}</span>
          <button type="button" onClick={() => updateDraft(draft, null)} className="as-button px-2 text-sm">{t('skillChip.clear')}</button>
        </>}
        {!staffView && <div className="flex min-w-0 max-w-full flex-col items-start gap-2" onKeyDown={event => {
          if (pickerOpen && event.key === 'Escape') {
            event.preventDefault()
            event.stopPropagation()
            closePicker()
          }
        }}>
          <button ref={pickerTrigger} type="button" onClick={() => setPickerOpen(open => !open)} disabled={!clientId} aria-expanded={pickerOpen} aria-controls="studio-attach-picker" className="as-button inline-flex items-center gap-2 whitespace-nowrap px-3 disabled:opacity-60"><Paperclip className="size-4" aria-hidden="true" />{t('chooseDocuments')}</button>
          {pickerOpen && <div id="studio-attach-picker" role="group" aria-label={t('attach.pickerLabel')} className="as-note space-y-2">
            {attachCandidates === null
              ? <p>{t('attach.unavailable')}</p>
              : attachCandidates.length === 0
                ? <p>{t('attach.empty')}{basePath && <> <Link href={`${basePath}/sources`} className="underline">{t('attach.manageSources')}</Link></>}</p>
                : <ul className="space-y-2">{attachCandidates.map(candidate => <li key={candidate.id}>
                  <button type="button" aria-pressed={attachment?.id === candidate.id} onClick={() => { setAttachment(candidate); closePicker() }} className="as-button flex w-full items-center justify-between gap-3 px-3 text-left">
                    <span className="[overflow-wrap:anywhere]">{candidate.label}</span>
                    <span className="as-muted as-small shrink-0">{t('attach.version', { version: candidate.versionNumber })}</span>
                  </button>
                </li>)}</ul>}
          </div>}
        </div>}
        {attachment && <>
          <span className="as-badge">{t('attach.badge')} · {attachment.label}</span>
          <button type="button" onClick={() => setAttachment(null)} className="as-button px-2 text-sm">{t('attach.clear')}</button>
        </>}
        {home && !smeCopilot && <span className="as-badge">{t('localeBadge')}</span>}
        {live && live.platforms.length > 0 && <details className="as-platform-picker">
          <summary>{liveReady ? t('live.selector', { count: platforms.length }) : t('live.savedMode')}</summary>
          <fieldset className="space-y-2" disabled={busy || !liveAvailable}>
            <legend className="as-muted as-small font-semibold">{t('live.platforms')}</legend>
            <div className="flex flex-wrap gap-2">{live.platforms.map(platform => <label key={platform} className="as-platform flex items-center gap-2 px-3">
              <input type="checkbox" checked={platforms.includes(platform)} onChange={event => { setConfirmingLive(null); setPlatforms(previous => event.target.checked ? [...previous, platform] : previous.filter(item => item !== platform)) }} />{platformName(platform)}
            </label>)}</div>
          </fieldset>
        </details>}
      </div>}
      <button type="submit" disabled={!draft.trim() || sendBlocked} aria-describedby={sendCost && !busy ? 'studio-send-cost' : undefined} className="as-button as-primary inline-flex items-center justify-center gap-2 px-4 font-semibold disabled:opacity-50">
        <Send className="size-4" aria-hidden="true" />{t(busy ? 'sending' : home ? 'send' : 'followUpSend')}
        {/* Visible cost; the button's name stays "Send" and the full sentence is its description. */}
        {sendCost > 0 && !busy && <span aria-hidden="true" className="as-send-cost">{liveRemaining === null ? t('live.sendCost', { count: sendCost }) : t('live.sendCostLeft', { count: sendCost, remaining: liveRemaining })}</span>}
      </button>
      {sendCost > 0 && !busy && <span id="studio-send-cost" className="sr-only">{liveRemaining === null ? t('live.sendCostDescription', { count: sendCost }) : t('live.sendCostDescriptionLeft', { count: sendCost, remaining: liveRemaining })}</span>}
    </div>
    {!selectedAnswer && !liveReady && attachment && <p className="as-muted as-small">{t('attach.savedNote')}</p>}
    {!selectedAnswer && live && !liveReady && <p role="status" className="as-muted as-small">{t(!live.platforms.length ? 'live.upgrade' : live.cap === 0 ? 'live.disabled' : liveExhausted || liveRemaining === 0 ? 'live.savedOnly' : 'live.selectPlatform')}</p>}
    <p id="studio-composer-help" className="as-muted as-small">{t(selectedAnswer ? weeklyUnavailable ? 'savedFollowups.unavailable' : unsupportedSelection ? 'savedFollowups.unsupported' : 'savedFollowups.scope' : lostSuggestionContext ? 'savedFollowups.contextChanged' : savedDraft ? 'savedFollowups.hint' : 'composerHelp')}</p>
    {recoverSelection && <button type="button" className="as-button px-3" onClick={() => { updateDraft(draft); chooseAnswer() }}>{t('savedFollowups.useGeneral')}</button>}
    {confirmingLive && live && <div role="group" aria-label={t('live.confirmTitle')} className="as-note space-y-2">
      <p className="font-semibold">{t('live.confirmTitle')}</p>
      <p>{t('live.confirmCost', { count: platforms.length, cap: live.cap })}</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="as-button as-primary px-3" onClick={() => { const confirmed = confirmingLive; setConfirmingLive(null); void submitTurn(confirmed.prompt, confirmed.task) }}>{t('live.confirmSend', { count: platforms.length })}</button>
        <button type="button" className="as-button px-3" onClick={() => setConfirmingLive(null)}>{t('threadActions.cancel')}</button>
      </div>
    </div>}
  </form>

  const visibleThreads = threads.filter(thread => !thread.archived)
  const lastThread = lastThreadId ? visibleThreads.find(thread => thread.id === lastThreadId) ?? null : null
  function threadMeta(thread: StudioThread): string {
    const when = relativeTime(thread.updatedAt, new Date(), language)
    const turns = thread.turnCount ?? thread.turns.length
    return [when, turns ? t('turnCount', { count: turns }) : null].filter(Boolean).join(' · ')
  }
  const continueSection = lastThread ? <button type="button" onClick={() => openOtherThread(lastThread.id)} className="as-thread as-resume flex w-full items-center justify-between gap-3 text-left">
    <span className="min-w-0"><span className="as-badge">{t('resumeLast')}</span><span className="mt-1 block truncate font-semibold">{lastThread.title}</span><span className="as-muted as-small block">{threadMeta(lastThread)}</span></span>
    <ArrowUpRight className="size-4 shrink-0" aria-hidden="true" />
  </button> : smeCopilot && hydrated && !readFailed && visibleThreads.length === 0 && <section className="space-y-2" aria-labelledby="studio-examples-title">
    <h2 id="studio-examples-title">{t('examplesTitle')}</h2>
    <div className="flex flex-wrap gap-2">
      {(['exampleOne', 'exampleTwo', 'exampleThree'] as const).map(key => <button key={key} type="button" onClick={() => { updateDraft(t(key)); composer.current?.focus() }} className="as-button px-3 text-left">{t(key)}</button>)}
    </div>
  </section>

  const homeActivity = <>
    <StudioArchiveUndo />
    {clientId && brandDomain && !staffView && improvementHome && <StudioImprovementStart home={improvementHome} lang={language} clientId={clientId} />}
    {continueSection}
  </>
  // With one dashboard shell there is no separate Studio rail to carry recent
  // discussions, so the embedded Assistant owns its history column in every
  // presentation. A staff viewer still sees no member history.
  const showChatHistory = !staffView
  return (
    <main id={embedded ? undefined : "aiso-studio"} className={embedded ? "as-page space-y-6" : "mx-auto w-full min-w-0 max-w-6xl space-y-6"}>
      {!embedded && !smeCopilot && <div className="as-topbar">
        <p className="as-breadcrumb"><span>{brandName}</span><span aria-hidden="true">/</span><span>{t(home ? 'title' : 'discussionTitle')}</span></p>
        {home && <span className="as-locale"><Globe2 className="size-3.5 shrink-0" aria-hidden="true" />{t('localeLabel')}</span>}
      </div>}
      <div className={showChatHistory ? 'as-chat-layout' : undefined}><div className={showChatHistory ? 'as-chat-columns' : undefined}>
      {showChatHistory && <StudioChatHistory base={basePath ? `${basePath}/assistant` : undefined} activeId={activeId} onSelect={openOtherThread} onNew={() => { setHomeDraft(''); openHome(); requestAnimationFrame(() => composer.current?.focus()) }} />}
      <div className="min-w-0">
      {home && (activeId || (linkedThread && navigationVersion === 0)) ? <section className="as-empty space-y-3" aria-busy={!selectionError}>
        <h1>{t('discussionTitle')}</h1>
        <p role={selectionError ? 'alert' : 'status'}>{t(selectionError ?? 'loadingThreads')}</p>
        {selectionError === 'readUnavailable' && activeId && <button type="button" className="as-button px-4" onClick={() => void refreshThread(activeId)}>{t('retry')}</button>}
        <button type="button" className="as-button px-4" onClick={openHome}>{t('newThread')}</button>
      </section> : home ? <div id="studio-home" className="as-home space-y-6">
        <header className="space-y-3">
          <div className="as-home-intro">
            <p className="as-eyebrow">{t(smeCopilot ? 'copilotEyebrow' : 'heroEyebrow')}</p>
            {smeCopilot && <form method="get" onSubmit={selectSkill} className="as-mobile-weekly">
              <button name="skill" value="pulse" disabled={busy} className="as-button">
                <Activity aria-hidden="true" />{t('templates.pulse.label')}
              </button>
            </form>}
          </div>
          <h1>{t(smeCopilot ? 'copilotTitle' : 'heroTitle')}</h1>
          <p className="as-muted">{t(smeCopilot ? 'copilotDescription' : 'description')}</p>
        </header>
        {composerForm}
        <div className="as-source-bar" aria-label={t('savedDataLabel')}>
          <span className="inline-flex items-center gap-2"><span className="as-source-dot" aria-hidden="true" />{t('savedDataLabel')}</span>
          {searchConsoleOffered && <>
            <span className={sourceStatus === 'bound' ? 'as-muted' : 'as-source-status'}>{t(`sources.${sourceStatus}`)}</span>
            <span className="as-muted">{t('sources.notQueried')}</span>
          </>}
          {embedded && basePath && !staffView && <Link href={`${basePath}/assistant/connections`} className="underline">{t('manageConnections')}</Link>}
        </div>
        {!smeCopilot && homeActivity}
        <details className="as-disclosure" open>
          {/* The summary is the section heading, so the label is not shown twice. */}
          <summary><h2 id="studio-templates-title" className="inline">{t('templatesTitle')}</h2> <span className="as-muted as-small">{t(smeCopilot ? 'oneTapHint' : 'templatesDescription')}</span></summary>
          <section aria-labelledby="studio-templates-title" className="mt-1 space-y-3 pb-3">
          {smeCopilot ? <form method="get" onSubmit={selectSkill} className="space-y-3">
            <div className="as-template-grid">{COPILOT_PRIMARY.map(skillButton)}</div>
            <details className="as-note as-disclosure">
              <summary>{t('moreSkills')}</summary>
              <div className="as-template-grid mt-3">{COPILOT_SECONDARY.map(skillButton)}</div>
            </details>
          </form> : <>
            <div className="as-filters" role="group" aria-label={t('templatesTitle')}>
              {STUDIO_FILTERS.map(key => <button key={key} type="button" aria-pressed={filter === key} onClick={() => setFilter(key)} className="as-filter">{t(`filters.${key}`)}</button>)}
            </div>
            <div className="as-template-grid">
              {STUDIO_HOME_TEMPLATES.filter(key => filter === 'all' || HOME_TASKS[key].category === filter).map(key => {
                const Icon = templateIcons[key]
                return <button key={key} type="button" aria-labelledby={`studio-template-${key}`} aria-describedby={`studio-template-${key}-description`} onClick={() => { updateDraft(t(`templates.${key}.prompt`), key); composer.current?.focus() }} className="as-template space-y-2 text-left">
                  <span className="flex items-start gap-2 font-semibold"><Icon className="as-blue mt-0.5 size-4 shrink-0" aria-hidden="true" /><span id={`studio-template-${key}`}>{t(`templates.${key}.label`)}</span></span>
                  <span id={`studio-template-${key}-description`} className="block space-y-2 as-muted">
                    <span className="block">{t(`templates.${key}.description`)}</span>
                    <span className="as-small block">{t(`templates.${key}.output`)}</span>
                    <span className="as-small block">{t(`templates.${key}.limit`)}</span>
                  </span>
                </button>
              })}
            </div>
          </>}
          </section>
        </details>
        {smeCopilot && homeActivity}
        {actionPanel}
        {smeCopilot && basePath && !staffView && <details className="as-note as-disclosure">
          <summary>{t('chatMoreTitle')}</summary>
          <ul className="as-record-list mt-3">
            {([
              ['threads', t('threadsTitle'), `${basePath}/assistant?panel=history`],
              ['weekly', t('nav.weekly'), `${basePath}/assistant?panel=weekly`],
              ['documents', t('nav.documents'), `${basePath}/assistant?panel=documents`],
              ['connections', t('nav.connections'), `${basePath}/assistant/connections`],
              ['tools', t('nav.tools'), `${basePath}/assistant?panel=tools`],
            ] as const).map(([key, label, href]) => <li key={key}>
              <Link href={href} className="as-record-link"><span className="min-w-0"><span className="block font-semibold">{label}</span><span className="as-muted as-small block">{t(`chatMore.${key}`)}</span></span><ArrowUpRight className="ml-auto size-4 shrink-0" aria-hidden="true" /></Link>
            </li>)}
          </ul>
        </details>}
      </div> : <div id="studio-discussion" className={`space-y-5${inspectedTurn ? ' as-inspector-open' : ''}`}>
        <StudioThreadHeader key={current.id} thread={current} onHome={openHome} originTitle={branchOrigin?.title ?? null} onOpenOrigin={branchOrigin ? () => openOtherThread(branchOrigin.id, current.branchOf?.turnId) : undefined} onUpdate={current.mine && !staffView ? async patch => (await updateThread(current.id, patch)).ok : undefined} onArchive={() => archiveThread(current.id, current.title)} onArchived={openHome} homeLabel={smeCopilot ? t('sections.backToStudioHome') : undefined} />
        {current.saveState === 'failed' && <div role="alert" className="as-note space-y-2">
          <p>{t(current.saveError === 'STUDIO_THREAD_FULL' ? (unsavedThread ? 'saveLimits.threads' : 'saveLimits.turns') : unsavedThread ? 'saveLimits.unconfirmed' : 'saveFailed')}</p>
          {(unsavedThread || current.saveError === 'STUDIO_THREAD_FULL') && <div className="flex flex-wrap gap-2">
            <button type="button" className="as-button px-3 font-semibold" onClick={openHome}>{t('newThread')}</button>
            {basePath && <Link className="as-button inline-flex items-center px-3" href={`${basePath}/assistant?panel=history`}>{t('allThreads')}</Link>}
          </div>}
        </div>}
        {missingTarget && <p role="status" tabIndex={-1} ref={missingAnswer} className="as-note">{t('threadSearch.missingQuestion')}</p>}
        {/* A branch starts empty; show what it was branched from, so the member is not facing a blank page. */}
        {current.branchOf && current.turnsLoaded && !current.turns.length && <section aria-labelledby="studio-branch-origin" className="as-note space-y-2 [overflow-wrap:anywhere]">
          <h2 id="studio-branch-origin" className="as-result-kicker">{t('branchOriginTitle')}</h2>
          {originTurn ? <>
            <p className="font-semibold">{originTurn.prompt}</p>
            {originHeadline && <p>{t(`conclusion.${originHeadline.key}`, originHeadline.values)}</p>}
          </> : <p className="as-muted">{t('branchOriginNotLoaded')}</p>}
        </section>}
        <h2 className="sr-only">{t('conversationLabel')}</h2>
        <div className="as-discussion-grid">
        <div role="log" aria-label={t('conversationLabel')} aria-live="polite" className="as-conversation space-y-8">
          {!current.turnsLoaded && !current.turnsError && <p className="as-muted as-small">{t('loadingThreads')}</p>}
          {current.turnsError && <p role="alert" className="as-note">{t('readUnavailable')} <button type="button" className="as-button px-3" onClick={() => void refreshThread(current.id)}>{t('retry')}</button></p>}
          {current.turns.map(({ id, serverId, prompt, reply, task, live: liveTurn, gsc, dfs, firecrawl, attached, receipts, saveState: turnSaveState, position }, index) => {
            const openEvidence = (trigger: HTMLButtonElement, target: StudioEvidenceTarget = 'saved') => setInspection({ navigationVersion, turnId: id, target, trigger })
            const pulse = reply.template === 'pulse' || isWeeklyPulseQuestion(prompt)
            const hasModelAnswer = Boolean(liveTurn?.reply?.answers.some(answer => answer.coverage === 'present' && answer.answer))
            const actionClient = staffView || !current.mine ? undefined : clientId
            const canBranch = turnSaveState === 'saved' && current.mine && !staffView
            const saved = turnSaveState !== 'failed'
            const awaitingPulse = pulse && !reply.weeklyPulse && turnSaveState === undefined && Boolean(clientId)
            const weekly = readWeeklyPulse(reply.weeklyPulse)
            const answerWeek = weekly?.status === 'ready' ? weekly.current.week : weekly?.selectedWeek
            const canAskAboutWeek = weekly?.status === 'ready' || Boolean(weeklyObservation(weekly, reply.observations))
            const comparison = weekly?.status === 'ready' ? weekly.comparison : undefined
            const evidenceIds = new Set(reply.observations.map(row => row.id))
            if (comparison?.status === 'matched') {
              for (const example of [comparison, comparison.opposite]) {
                if (example) { evidenceIds.add(example.current.id); evidenceIds.add(example.previous.id) }
              }
            }
            const observed = evidenceIds.size
            const model = liveTurn?.reply
            const partialOriginal = pulse && Object.values(liveTurn?.stream ?? {}).some(Boolean)
            const hasDetails = saved && !awaitingPulse && Boolean(observed || reply.scan || reply.researchSteps.length || reply.opportunities?.suggestions.length || model?.answers.length || partialOriginal || attached || receipts?.length || gsc || dfs || firecrawl)
            const citations = saved ? { sources: studioCitationSources(reply), label: (number: number) => t('citeSource', { number }), onOpen: openEvidence } : undefined
            const savedProps = { prompt, reply, clientId: actionClient, readOnly: !actionClient, evidence: evidenceForHomeTask(evidence, task), id: `studio-${current.id}-${index}`, number: index + 1, gsc, dfs, firecrawl, onOpenEvidence: openEvidence }
            const canExport = clientId && current.mine && !staffView && current.saveState === 'persisted' && turnSaveState === 'saved' && position !== undefined && (features?.platform_access?.length ?? 1) > 0
            const secondaryActions = (canBranch || canExport) && <div className="as-result-actions">
              {canBranch && <button type="button" className="as-button px-3" onClick={() => branchThread(current, current.turns[index])}>{t('branchBrief')}</button>}
              {canExport && <StudioSaveToDocs clientId={clientId} threadId={current.id} position={position} />}
            </div>
            return <div key={id} className="space-y-5">
              <div className="as-question p-4">
                <p className="as-muted as-small mb-2 font-semibold">{t('youLabel')}</p>
                <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{prompt}</p>
                {attached && <p className="as-muted as-small mt-2">{t('attach.badge')} · {attached.label}{!live ? ` — ${t('attach.savedNote')}` : ''}</p>}
              </div>
              <div id={serverId ? `studio-answer-${serverId}` : undefined} ref={index === current.turns.length - 1 ? latestAnswer : undefined} tabIndex={-1} role="group" aria-label={serverId && serverId === linkedTurnId ? t('threadSearch.matchedAnswer', { question: prompt }) : t('answerLabel')} className="as-answer space-y-3">
                {!liveTurn && <p className="as-answer-label"><Sparkles className="size-4" aria-hidden="true" />{t('answerLabel')}</p>}
                <div className="min-w-0 space-y-4">
                  {turnSaveState === 'failed' && <p role="alert" className="as-note">{t(current.saveError ? 'messageNotSent' : 'messageUnconfirmed')}</p>}
                  {awaitingPulse && !liveTurn && <p role="status" className="as-note">{t('loadingPulseEvidence')}</p>}
                  {saved && pulse && !awaitingPulse && <StudioPulseAnswer reply={reply} clientId={clientId} readOnly={!actionClient} />}
                  {current.mine && serverId && turnSaveState === 'saved' && answerWeek && canAskAboutWeek && receipts?.some(receipt => receipt.kind === 'compose') &&
                    <button type="button" className="as-button px-3" aria-label={t('savedFollowups.askAboutWeek', { week: studioDate(answerWeek, language), number: index + 1 })} aria-pressed={selectedAnswer?.id === serverId} onClick={() => chooseAnswer({ id: serverId, week: answerWeek })}>{t('savedFollowups.askAbout')}</button>}
                  {liveTurn && <StudioLiveReplyView {...liveTurn} number={index + 1} cap={live?.cap} feedbackOnly={pulse} showActions={false}
                    citations={citations}
                    refreshing={busy || refreshingThreadId === current.id} onRefresh={current.mine ? () => void refreshThread(current.id) : undefined}
                    onStop={live?.streaming && liveTurn.pending && busy ? stopAnswer : undefined}
                    onRetry={current.mine && liveTurn.error && liveTurn.error !== 'STUDIO_QUOTA_EXCEEDED' ? () => retryPrompt(prompt, task ?? null) : undefined} />}
                  {!pulse && hasModelAnswer && <StudioNextAction reply={reply} clientId={actionClient} onOpenEvidence={openEvidence} />}
                  {saved && !pulse && (!liveTurn || (!liveTurn.pending && !hasModelAnswer)) && <StudioReplyView {...savedProps} part="primary" />}
                  {gsc && !gsc.snapshot && <StudioGscSnapshotView gsc={gsc} />}
                  {dfs && !dfs.snapshot && <StudioDfsSnapshotView dfs={dfs} />}
                  {firecrawl && !firecrawl.snapshot && <StudioFirecrawlSnapshotView firecrawl={firecrawl} />}
                  {hasDetails ? <details className="as-turn-details">
                    <summary>{observed ? t('viewObservations', { count: observed }) : t('viewTurnDetails')}</summary>
                    <div className="space-y-4">
                      {pulse && <StudioPulseExcerpts reply={reply} clientId={staffView ? undefined : clientId} onOpenEvidence={openEvidence} />}
                      {pulse && (hasModelAnswer || partialOriginal) && <section className="space-y-2">
                        <h3>{t('pulseAnswer.originalReply')}</h3>
                        <StudioLiveReplyView stream={liveTurn?.stream} reply={model && { ...model, answers: model.answers.filter(answer => answer.coverage === 'present' && answer.answer) }} number={index + 1} showActions={false} citations={citations} />
                      </section>}
                      {model && <StudioLiveActions reply={model} onOpenEvidence={openEvidence} />}
                      {!pulse && <StudioReplyView {...savedProps} part="details" liveAnswered={hasModelAnswer} />}
                      <StudioTurnTrace attached={attached} gsc={gsc} dfs={dfs} firecrawl={firecrawl} live={liveTurn} receipts={receipts} />
                      <StudioAttachedSource attached={attached} liveAttachment={model?.attachment ?? null} documents={inspector.documents} />
                      {gsc?.snapshot && <StudioGscSnapshotView gsc={gsc} />}
                      {dfs?.snapshot && <StudioDfsSnapshotView dfs={dfs} />}
                      {firecrawl?.snapshot && <StudioFirecrawlSnapshotView firecrawl={firecrawl} />}
                      {secondaryActions}
                    </div>
                  </details> : secondaryActions}
                </div>
              </div>
            </div>
          })}
        </div>
        {inspection && inspectedTurn && <StudioEvidenceInspector reply={inspectedTurn.reply} evidence={evidenceForHomeTask(evidence, inspectedTurn.task)} liveReply={inspectedTurn.live?.reply} liveEnabled={Boolean(live)} gsc={inspectedTurn.gsc} dfs={inspectedTurn.dfs} firecrawl={inspectedTurn.firecrawl} reads={inspector} sourceStatus={sourceStatus} searchConsoleOffered={searchConsoleOffered} prompt={inspectedTurn.prompt} target={inspection.target} trigger={inspection.trigger} onClose={() => setInspection(null)} />}
        </div>
        {current.mine && composerForm}
      </div>}
      </div>
      </div></div>
      <div className="as-toast" role="status" aria-live="polite" aria-atomic="true">{feedback && feedback.threadId === activeId && <span key={feedback.id}>{t(feedback.key)}</span>}</div>
    </main>
  )
}
