import type { ReactElement, ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AnswerRecheck, AnswerRecheckPanelView } from '@/components/pulse/AnswerRecheck'
import {
  summarizeRecheckSubjects,
  type AnswerRecheckView,
  type RecheckSubjectView,
} from '@/lib/pulse/recheck/contract'
import { clientId, version } from './c9e-fixtures'

vi.mock('server-only', () => ({}))
vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}))

type Effect = { deps: readonly unknown[]; cleanup?: () => void }
const hooks = vi.hoisted(() => ({
  cursor: 0,
  slots: [] as unknown[],
  pending: [] as (() => void)[],
}))

vi.mock('react', async original => {
  const effect = (run: () => void | (() => void), deps: readonly unknown[]) => {
    const index = hooks.cursor++
    const prior = hooks.slots[index] as Effect | undefined
    if (prior && deps.every((value, i) => Object.is(value, prior.deps[i]))) return
    hooks.pending.push(() => {
      prior?.cleanup?.()
      const cleanup = run()
      hooks.slots[index] = { deps, cleanup }
    })
  }
  return {
    ...await original<typeof import('react')>(),
    useCallback<T>(callback: T, deps: readonly unknown[]) {
      const index = hooks.cursor++
      const prior = hooks.slots[index] as { deps: readonly unknown[]; callback: T } | undefined
      if (prior && deps.every((value, i) => Object.is(value, prior.deps[i]))) return prior.callback
      hooks.slots[index] = { deps, callback }
      return callback
    },
    useEffect: effect,
    useId() {
      const index = hooks.cursor++
      return `answer-recheck-${index}`
    },
    useRef(initial: unknown) {
      const index = hooks.cursor++
      return hooks.slots[index] ??= { current: initial }
    },
    useState(initial: unknown) {
      const index = hooks.cursor++
      if (!(index in hooks.slots)) hooks.slots[index] = initial
      return [hooks.slots[index], (value: unknown) => { hooks.slots[index] = value }]
    },
  }
})

type AnswerRecheckProps = Parameters<typeof AnswerRecheck>[0]
type PanelProps = Parameters<typeof AnswerRecheckPanelView>[0]
type ScopedElement = ReactElement<Record<string, unknown>, (props: Record<string, unknown>) => ReactNode>

const liveCheckId = '123e4567-e89b-42d3-a456-426614174022'
const otherLiveCheckId = '123e4567-e89b-42d3-a456-426614174023'
const viewerKey = 'viewer-a'
const otherViewerKey = 'viewer-b'
const planFingerprint = 'b'.repeat(64)
const recheckId = '123e4567-e89b-42d3-a456-426614174003'
const runId = '123e4567-e89b-42d3-a456-426614174004'
const observationId = '123e4567-e89b-42d3-a456-426614174101'
const baselineRunId = '123e4567-e89b-42d3-a456-426614174006'
const checkedAt = '2026-12-17T03:04:05.000Z'
const recordedAt = '2026-12-17T03:06:07.654321Z'
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const otherVersion = {
  ...version,
  id: '123e4567-e89b-42d3-a456-426614174099',
  contentHash: 'c'.repeat(64),
}
const fetchMock = vi.fn<typeof fetch>()

function subject(ordinal: number, platform = 'gemini-flash'): RecheckSubjectView {
  return {
    ordinal,
    question: `Saved question ${ordinal}?`,
    platform,
    state: 'awaiting',
    reason: null,
    baseline: {
      observationId: ordinal === 1 ? observationId : `123e4567-e89b-42d3-a456-426614174102`,
      runId: baselineRunId,
      week: '2026-12-14',
      recordedAt: '2026-12-15T01:02:03.456Z',
      mentioned: false,
    },
    followUp: null,
  }
}

function readyView(
  scope: { id: string; contentHash: string } = version,
  confirmedLiveCheckId = liveCheckId,
): AnswerRecheckView {
  const subjects = [subject(1)]
  return {
    versionId: scope.id,
    contentHash: scope.contentHash,
    planFingerprint,
    block: null,
    canStart: true,
    status: 'none',
    expectedAnswers: 1,
    platforms: ['gemini-flash'],
    confirmed: { liveCheckId: confirmedLiveCheckId, checkedAt },
    recheck: null,
    counts: summarizeRecheckSubjects(subjects),
    subjects,
  }
}

function changedPlanView(): AnswerRecheckView {
  const subjects = [subject(1), subject(2, 'gpt-4o')]
  return {
    ...readyView(),
    expectedAnswers: 2,
    platforms: ['gemini-flash', 'gpt-4o'],
    planFingerprint: 'd'.repeat(64),
    counts: summarizeRecheckSubjects(subjects),
    subjects,
  }
}

function persistedView(scope: { id: string; contentHash: string } = version): AnswerRecheckView {
  const subjects = [subject(1)]
  return {
    ...readyView(scope),
    planFingerprint: null,
    canStart: false,
    status: 'queued',
    recheck: { id: recheckId, runId, createdAt: checkedAt, updatedAt: recordedAt },
    counts: summarizeRecheckSubjects(subjects),
    subjects,
  }
}

const api = (view: AnswerRecheckView) => Response.json({ answerRecheck: view })
const methods = () => fetchMock.mock.calls.map(([, init]) => init?.method ?? 'GET')
const deferred = <T,>() => {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((next, fail) => {
    resolve = next
    reject = fail
  })
  return { promise, resolve, reject }
}
const settle = () => new Promise(resolve => setTimeout(resolve, 0))

let currentProps: AnswerRecheckProps
let sessionKey: string | null = null

function unmount() {
  for (const slot of hooks.slots) (slot as Partial<Effect> | undefined)?.cleanup?.()
  hooks.pending = []
}

function execute(): PanelProps {
  const scoped = AnswerRecheck(currentProps) as ScopedElement
  if (scoped.key !== sessionKey) {
    if (sessionKey !== null) unmount()
    hooks.slots = []
    hooks.pending = []
    sessionKey = scoped.key
  }
  hooks.cursor = 0
  const panel = scoped.type(scoped.props) as ReactElement<PanelProps>
  return panel.props
}

function render(patch?: Partial<AnswerRecheckProps>): PanelProps {
  if (patch) currentProps = { ...currentProps, ...patch }
  const first = execute()
  if (hooks.pending.length === 0) return first
  for (const effect of hooks.pending.splice(0)) effect()
  return execute()
}

function mount(props: AnswerRecheckProps): PanelProps {
  currentProps = props
  sessionKey = null
  hooks.slots = []
  hooks.pending = []
  hooks.cursor = 0
  return render()
}

async function mountReady(): Promise<PanelProps> {
  fetchMock.mockResolvedValueOnce(api(readyView()))
  mount({ clientId, version, viewerKey })
  await settle()
  return render()
}

function findElement(
  node: unknown,
  predicate: (element: ReactElement<Record<string, unknown>>) => boolean,
): ReactElement<Record<string, unknown>> | null {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findElement(child, predicate)
      if (found) return found
    }
    return null
  }
  if (!node || typeof node !== 'object' || !('props' in node)) return null
  const element = node as ReactElement<Record<string, unknown>>
  if (predicate(element)) return element
  return findElement((element.props as { children?: unknown }).children, predicate)
}

beforeEach(() => {
  vi.resetAllMocks()
  hooks.slots = []
  hooks.pending = []
  hooks.cursor = 0
  sessionKey = null
  currentProps = { clientId, version, viewerKey }
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  unmount()
  vi.unstubAllGlobals()
})

describe('AnswerRecheck lifecycle', () => {
  it('loads only on mount and explicit refresh, and never POSTs without confirmation', async () => {
    const loaded = await mountReady()
    const endpoint = `/api/clients/${clientId}/work-items/${version.workItemId}/versions/${version.id}/answer-recheck`
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0]?.[0]).toBe(endpoint)
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({ cache: 'no-store' })
    expect(fetchMock.mock.calls[0]?.[1]?.body).toBeUndefined()
    expect(methods()).toEqual(['GET'])
    expect(loaded.view).toEqual(readyView())
    expect(loaded.loading).toBe(false)
    expect(loaded.confirmationOpen).toBe(false)

    const repeated = render()
    expect(repeated.view).toEqual(loaded.view)
    expect(repeated.loading).toBe(loaded.loading)
    expect(repeated.busy).toBe(loaded.busy)
    expect(repeated.confirmationOpen).toBe(loaded.confirmationOpen)
    expect(repeated.confirmationChanged).toBe(loaded.confirmationChanged)
    expect(repeated.error).toBe(loaded.error)
    expect(fetchMock).toHaveBeenCalledTimes(1)

    render().onReview()
    expect(render().confirmationOpen).toBe(true)
    expect(methods()).toEqual(['GET'])
    render().onCancel()
    expect(render().confirmationOpen).toBe(false)
    expect(methods()).toEqual(['GET'])

    fetchMock.mockResolvedValueOnce(api(persistedView()))
    render().onRefresh()
    expect(render().loading).toBe(true)
    expect(methods()).toEqual(['GET', 'GET'])
    await settle()
    expect(render().view).toEqual(persistedView())

    fetchMock.mockResolvedValueOnce(api(persistedView()))
    const refreshing = render({ refreshKey: 1 })
    expect(refreshing.loading).toBe(true)
    expect(methods()).toEqual(['GET', 'GET', 'GET'])
    await settle()
    expect(render().view).toEqual(persistedView())
    expect(methods()).toHaveLength(3)
    expect(methods().every(method => method === 'GET')).toBe(true)
  })

  it('sends the exact pinned body only on confirm, locks double clicks and decodes the response', async () => {
    await mountReady()
    render().onReview()
    expect(render().confirmationOpen).toBe(true)
    expect(render().confirmationChanged).toBe(false)
    expect(methods()).toEqual(['GET'])

    const response = deferred<Response>()
    fetchMock.mockReturnValueOnce(response.promise)
    const beforeConfirm = render()
    beforeConfirm.onConfirm()
    beforeConfirm.onConfirm()
    const busy = render()
    expect(busy.busy).toBe(true)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(methods()).toEqual(['GET', 'POST'])
    busy.onConfirm()
    expect(methods()).toEqual(['GET', 'POST'])

    const init = fetchMock.mock.calls[1]?.[1]
    expect(init?.method).toBe('POST')
    expect(init?.headers).toEqual({ 'Content-Type': 'application/json' })
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>
    expect(Object.keys(body).sort()).toEqual(['contentHash', 'liveCheckId', 'planFingerprint', 'requestId'])
    expect(body.contentHash).toBe(version.contentHash)
    expect(body.liveCheckId).toBe(liveCheckId)
    expect(body.planFingerprint).toBe(planFingerprint)
    expect(body.requestId).toMatch(uuid)

    response.resolve(api(persistedView()))
    await settle()
    const done = render()
    expect(done.busy).toBe(false)
    expect(done.view).toEqual(persistedView())
    expect(done.confirmationOpen).toBe(false)
    expect(done.error).toBeNull()
  })

  it('retains the same requestId and body for an ambiguous retry without automatic retry or polling', async () => {
    await mountReady()
    render().onReview()
    const first = deferred<Response>()
    fetchMock.mockReturnValueOnce(first.promise)
    render().onConfirm()
    const firstBody = JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body)) as Record<string, unknown>
    first.reject(new Error('network unavailable'))
    await settle()

    const failed = render()
    expect(failed.busy).toBe(false)
    expect(failed.error).toBe('errors.unavailable')
    expect(failed.confirmationOpen).toBe(true)
    expect(failed.confirmationChanged).toBe(false)
    expect(methods()).toEqual(['GET', 'POST'])
    await new Promise(resolve => setTimeout(resolve, 25))
    expect(methods()).toEqual(['GET', 'POST'])

    const second = deferred<Response>()
    fetchMock.mockReturnValueOnce(second.promise)
    render().onConfirm()
    const secondBody = JSON.parse(String(fetchMock.mock.calls[2]?.[1]?.body)) as Record<string, unknown>
    expect(secondBody).toEqual(firstBody)
    second.resolve(api(persistedView()))
    await settle()
    expect(render().view).toEqual(persistedView())
    expect(render().confirmationOpen).toBe(false)
  })

  it('treats a 2xx preview without persisted recheck as ambiguous and retries the same request', async () => {
    await mountReady()
    render().onReview()
    const first = deferred<Response>()
    fetchMock.mockReturnValueOnce(first.promise)
    render().onConfirm()
    const firstBody = JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body)) as Record<string, unknown>
    first.resolve(api(readyView()))
    await settle()

    const preview = render()
    expect(preview.view).toEqual(readyView())
    expect(preview.error).toBe('errors.unavailable')
    expect(preview.busy).toBe(false)
    expect(preview.confirmationOpen).toBe(true)
    expect(preview.confirmationChanged).toBe(false)
    expect(preview.fresh).toBe(true)
    expect(preview.retryPending).toBe(true)
    expect(methods()).toEqual(['GET', 'POST'])
    await new Promise(resolve => setTimeout(resolve, 25))
    expect(methods()).toEqual(['GET', 'POST'])

    const second = deferred<Response>()
    fetchMock.mockReturnValueOnce(second.promise)
    render().onConfirm()
    const secondBody = JSON.parse(String(fetchMock.mock.calls[2]?.[1]?.body)) as Record<string, unknown>
    expect(secondBody).toEqual(firstBody)
    second.resolve(api(persistedView()))
    await settle()
    expect(render().view).toEqual(persistedView())
    expect(render().confirmationOpen).toBe(false)
  })

  it('keeps the last ready status after a GET failure but requires a fresh GET before new work', async () => {
    await mountReady()
    fetchMock.mockResolvedValueOnce(Response.json({ error: 'ANSWER_RECHECK_UNAVAILABLE' }, { status: 503 }))
    const loading = render({ refreshKey: 1 })
    expect(loading.loading).toBe(true)
    expect(loading.fresh).toBe(false)
    await settle()

    const stale = render()
    expect(stale.view).toEqual(readyView())
    expect(stale.error).toBe('errors.unavailable')
    expect(stale.loading).toBe(false)
    expect(stale.fresh).toBe(false)
    stale.onReview()
    expect(render().confirmationOpen).toBe(false)
    expect(methods()).toEqual(['GET', 'GET'])

    fetchMock.mockResolvedValueOnce(api(readyView()))
    render().onRefresh()
    await settle()
    const refreshed = render()
    expect(refreshed.error).toBeNull()
    expect(refreshed.fresh).toBe(true)
    expect(refreshed.view).toEqual(readyView())
    refreshed.onReview()
    expect(render().confirmationOpen).toBe(true)
  })

  it('blocks the first POST when a refresh fails during confirmation, then recovers after a fresh GET', async () => {
    await mountReady()
    render().onReview()
    expect(render().confirmationOpen).toBe(true)
    fetchMock.mockResolvedValueOnce(Response.json({ error: 'ANSWER_RECHECK_UNAVAILABLE' }, { status: 503 }))
    render({ refreshKey: 1 })
    await settle()

    const stale = render()
    expect(stale.view).toEqual(readyView())
    expect(stale.confirmationOpen).toBe(true)
    expect(stale.fresh).toBe(false)
    expect(stale.retryPending).toBe(false)
    stale.onConfirm()
    expect(render().busy).toBe(false)
    expect(methods()).toEqual(['GET', 'GET'])

    fetchMock.mockResolvedValueOnce(api(readyView()))
    render().onRefresh()
    await settle()
    const fresh = render()
    expect(fresh.fresh).toBe(true)
    expect(fresh.confirmationOpen).toBe(true)
    const post = deferred<Response>()
    fetchMock.mockReturnValueOnce(post.promise)
    fresh.onConfirm()
    expect(methods()).toEqual(['GET', 'GET', 'GET', 'POST'])
    post.resolve(api(persistedView()))
    await settle()
    expect(render().view).toEqual(persistedView())
  })

  it('preserves the explicit same-body retry after an ambiguous failure even if a later GET fails', async () => {
    await mountReady()
    render().onReview()
    const first = deferred<Response>()
    fetchMock.mockReturnValueOnce(first.promise)
    render().onConfirm()
    const firstBody = JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body)) as Record<string, unknown>
    first.reject(new Error('network unavailable'))
    await settle()
    expect(render().retryPending).toBe(true)

    fetchMock.mockResolvedValueOnce(Response.json({ error: 'ANSWER_RECHECK_UNAVAILABLE' }, { status: 503 }))
    render().onRefresh()
    await settle()
    const stale = render()
    expect(stale.view).toEqual(readyView())
    expect(stale.fresh).toBe(false)
    expect(stale.retryPending).toBe(true)
    expect(stale.confirmationOpen).toBe(true)

    const second = deferred<Response>()
    fetchMock.mockReturnValueOnce(second.promise)
    render().onConfirm()
    const secondBody = JSON.parse(String(fetchMock.mock.calls[3]?.[1]?.body)) as Record<string, unknown>
    expect(secondBody).toEqual(firstBody)
    second.resolve(api(persistedView()))
    await settle()
    expect(render().view).toEqual(persistedView())
    expect(render().confirmationOpen).toBe(false)
  })

  it('fences viewer identity in the remount key without sending it over HTTP', async () => {
    await mountReady()
    render().onReview()
    const firstKey = (AnswerRecheck({ clientId, version, viewerKey }) as ReactElement<Record<string, unknown>>).key
    const secondKey = (AnswerRecheck({
      clientId,
      version,
      viewerKey: otherViewerKey,
    }) as ReactElement<Record<string, unknown>>).key
    expect(firstKey).not.toBe(secondKey)
    expect(JSON.stringify(fetchMock.mock.calls)).not.toContain(viewerKey)

    fetchMock.mockResolvedValueOnce(api(readyView()))
    const switched = render({ viewerKey: otherViewerKey })
    expect(switched.confirmationOpen).toBe(false)
    expect(switched.loading).toBe(true)
    expect(switched.fresh).toBe(false)
    await settle()
    const ready = render()
    expect(ready.view).toEqual(readyView())
    expect(ready.fresh).toBe(true)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(fetchMock.mock.calls[1]?.[0]).toBe(fetchMock.mock.calls[0]?.[0])
    expect(JSON.stringify(fetchMock.mock.calls)).not.toContain(otherViewerKey)

    const post = deferred<Response>()
    fetchMock.mockReturnValueOnce(post.promise)
    render().onReview()
    render().onConfirm()
    const request = fetchMock.mock.calls[2]
    expect(JSON.stringify(request)).not.toContain(otherViewerKey)
    const body = JSON.parse(String(request?.[1]?.body)) as Record<string, unknown>
    expect(Object.keys(body).sort()).toEqual(['contentHash', 'liveCheckId', 'planFingerprint', 'requestId'])
    post.resolve(api(persistedView()))
    await settle()
  })

  it.each([
    [409, 'ANSWER_RECHECK_CONFLICT', 'errors.conflict'],
    [429, 'ANSWER_RECHECK_QUOTA_EXCEEDED', 'errors.quota_exceeded'],
  ] as const)('requires a fresh GET after definitive %s before starting new work with a fresh requestId', async (
    status,
    code,
    errorKey,
  ) => {
    await mountReady()
    render().onReview()
    const first = deferred<Response>()
    fetchMock.mockReturnValueOnce(first.promise)
    render().onConfirm()
    const firstBody = JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body)) as Record<string, unknown>
    first.resolve(Response.json({ error: code }, { status }))
    await settle()

    const refused = render()
    expect(refused.error).toBe(errorKey)
    expect(refused.busy).toBe(false)
    expect(refused.confirmationOpen).toBe(false)
    expect(refused.view).toEqual(readyView())
    expect(refused.fresh).toBe(false)
    refused.onReview()
    expect(render().confirmationOpen).toBe(false)
    expect(methods()).toEqual(['GET', 'POST'])

    fetchMock.mockResolvedValueOnce(api(readyView()))
    render().onRefresh()
    await settle()
    const refreshed = render()
    expect(refreshed.error).toBeNull()
    expect(refreshed.fresh).toBe(true)
    expect(refreshed.view).toEqual(readyView())
    refreshed.onReview()
    expect(render().confirmationOpen).toBe(true)

    const second = deferred<Response>()
    fetchMock.mockReturnValueOnce(second.promise)
    render().onConfirm()
    const secondBody = JSON.parse(String(fetchMock.mock.calls[3]?.[1]?.body)) as Record<string, unknown>
    expect(secondBody.requestId).toMatch(uuid)
    expect(secondBody.requestId).not.toBe(firstBody.requestId)
    second.resolve(api(persistedView()))
    await settle()
  })

  it('disables confirm and reports changed details when the eligible plan changes during confirmation', async () => {
    await mountReady()
    render().onReview()
    expect(render().confirmationOpen).toBe(true)

    fetchMock.mockResolvedValueOnce(api(changedPlanView()))
    const refreshing = render({ refreshKey: 1 })
    expect(refreshing.loading).toBe(true)
    expect(methods()).toEqual(['GET', 'GET'])
    await settle()

    const changed = render()
    expect(changed.view).toEqual(changedPlanView())
    expect(changed.confirmationOpen).toBe(true)
    expect(changed.confirmationChanged).toBe(true)
    changed.onConfirm()
    expect(render().busy).toBe(false)
    expect(methods()).toEqual(['GET', 'GET'])

    render().onCancel()
    render().onReview()
    expect(render().confirmationChanged).toBe(false)
  })

  it('maps read and action error codes while retaining the known view', async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ error: 'ANSWER_RECHECK_DENIED' }, { status: 403 }))
    mount({ clientId, version, viewerKey })
    await settle()
    const denied = render()
    expect(denied.view).toBeNull()
    expect(denied.error).toBe('errors.denied')
    expect(denied.loading).toBe(false)

    fetchMock.mockResolvedValueOnce(api(readyView()))
    render().onRefresh()
    await settle()
    expect(render().view).toEqual(readyView())

    render().onReview()
    const quota = deferred<Response>()
    fetchMock.mockReturnValueOnce(quota.promise)
    render().onConfirm()
    quota.resolve(Response.json({ error: 'ANSWER_RECHECK_QUOTA_EXCEEDED' }, { status: 429 }))
    await settle()
    const refused = render()
    expect(refused.error).toBe('errors.quota_exceeded')
    expect(refused.view).toEqual(readyView())
    expect(refused.confirmationOpen).toBe(false)
  })

  it('aborts an in-flight GET on unmount and ignores its late response', async () => {
    const response = deferred<Response>()
    fetchMock.mockReturnValueOnce(response.promise)
    mount({ clientId, version, viewerKey })
    const snapshotSlot = hooks.slots[0]
    const signal = fetchMock.mock.calls[0]?.[1]?.signal
    unmount()
    expect(signal?.aborted).toBe(true)
    response.resolve(api(readyView()))
    await settle()
    expect(hooks.slots[0]).toBe(snapshotSlot)
  })

  it('rejects a response for another version and never renders it', async () => {
    fetchMock.mockResolvedValueOnce(api({ ...readyView(), versionId: otherVersion.id }))
    mount({ clientId, version, viewerKey })
    await settle()
    const panel = render()
    expect(panel.view).toBeNull()
    expect(panel.error).toBe('unavailable')
    expect(panel.loading).toBe(false)
  })

  it('ignores a mismatched POST response and keeps the confirmation for a safe retry', async () => {
    await mountReady()
    render().onReview()
    const response = deferred<Response>()
    fetchMock.mockReturnValueOnce(response.promise)
    render().onConfirm()
    response.resolve(api(persistedView(otherVersion)))
    await settle()
    const panel = render()
    expect(panel.view).toEqual(readyView())
    expect(panel.error).toBe('errors.unavailable')
    expect(panel.busy).toBe(false)
    expect(panel.confirmationOpen).toBe(true)
    expect(panel.retryPending).toBe(true)
  })

  it('aborts an in-flight POST and clears scope state when the version scope changes', async () => {
    await mountReady()
    render().onReview()
    const oldPost = deferred<Response>()
    fetchMock.mockReturnValueOnce(oldPost.promise)
    render().onConfirm()
    const oldSignal = fetchMock.mock.calls[1]?.[1]?.signal

    fetchMock.mockResolvedValueOnce(api(readyView(otherVersion, otherLiveCheckId)))
    const switched = render({ version: otherVersion })
    expect(oldSignal?.aborted).toBe(true)
    expect(switched.confirmationOpen).toBe(false)
    expect(fetchMock.mock.calls[2]?.[0]).toContain(otherVersion.id)
    await settle()
    expect(render().view).toEqual(readyView(otherVersion, otherLiveCheckId))

    oldPost.resolve(api(persistedView()))
    await settle()
    expect(render().view).toEqual(readyView(otherVersion, otherLiveCheckId))
  })
})

describe('AnswerRecheckPanelView focus and keyboard behavior', () => {
  it('focuses the confirmation panel on open and handles Escape from the section even when Refresh has focus', () => {
    const confirmNode = { focus: vi.fn() }
    const startNode = { focus: vi.fn() }
    const cancel = vi.fn()
    hooks.slots = []
    hooks.pending = []
    hooks.cursor = 0
    hooks.slots[1] = { current: confirmNode }
    hooks.slots[2] = { current: startNode }
    const props: PanelProps = {
      view: readyView(),
      loading: false,
      busy: false,
      confirmationOpen: true,
      confirmationChanged: false,
      error: null,
      onReview: vi.fn(),
      onConfirm: vi.fn(),
      onCancel: cancel,
      onRefresh: vi.fn(),
    }
    const panel = AnswerRecheckPanelView(props) as ReactElement<Record<string, unknown>>
    for (const effect of hooks.pending.splice(0)) effect()
    expect(confirmNode.focus).toHaveBeenCalledTimes(1)

    const section = findElement(panel, element => element.type === 'section')
    expect(section).not.toBeNull()
    expect(findElement(section, element => (
      element.type === 'button' && element.props.onClick === props.onRefresh
    ))).not.toBeNull()
    const group = findElement(panel, element => element.props.role === 'group')
    expect(group).not.toBeNull()
    expect(group?.props.tabIndex).toBe(-1)
    const keyDown = section?.props.onKeyDown as (event: { key: string; preventDefault: () => void }) => void
    expect(typeof keyDown).toBe('function')
    const preventDefault = vi.fn()
    keyDown({ key: 'Enter', preventDefault })
    expect(cancel).not.toHaveBeenCalled()
    keyDown({ key: 'Escape', preventDefault })
    expect(preventDefault).toHaveBeenCalledTimes(1)
    expect(cancel).toHaveBeenCalledTimes(1)

    hooks.cursor = 0
    AnswerRecheckPanelView({ ...props, confirmationOpen: false })
    for (const effect of hooks.pending.splice(0)) effect()
    expect(startNode.focus).toHaveBeenCalledTimes(1)
  })

  it('preserves the busy guard so Escape cannot close an in-flight confirmation', () => {
    const cancel = vi.fn()
    hooks.slots = []
    hooks.pending = []
    hooks.cursor = 0
    const panel = AnswerRecheckPanelView({
      view: readyView(),
      loading: false,
      busy: true,
      confirmationOpen: true,
      confirmationChanged: false,
      error: null,
      onReview: vi.fn(),
      onConfirm: vi.fn(),
      onCancel: cancel,
      onRefresh: vi.fn(),
    }) as ReactElement<Record<string, unknown>>
    const section = findElement(panel, element => element.type === 'section')
    const keyDown = section?.props.onKeyDown as (event: { key: string; preventDefault: () => void }) => void
    const preventDefault = vi.fn()
    keyDown({ key: 'Escape', preventDefault })
    expect(preventDefault).toHaveBeenCalledTimes(1)
    expect(cancel).not.toHaveBeenCalled()
    expect(findElement(panel, element => element.props.role === 'group')).not.toBeNull()
  })
})
