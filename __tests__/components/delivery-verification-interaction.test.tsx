import type { ReactElement, ReactNode } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { DeliveryVerification, type DeliveryVerificationPanelView } from '@/components/delivery/DeliveryVerification'
import type { DeliveryVerificationView } from '@/lib/delivery/verification'
import { clientId, version } from './c9e-fixtures'

vi.mock('server-only', () => ({}))

type Effect = { deps: readonly unknown[]; cleanup?: () => void }
const hooks = vi.hoisted(() => ({
  cursor: 0, slots: [] as unknown[], pending: [] as (() => void)[],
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
    useLayoutEffect: effect,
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

const fetchMock = vi.fn<typeof fetch>()
const recorded = vi.fn()
const serverDate = new Date('2026-12-17T12:10:30Z').toUTCString()
const ready: DeliveryVerificationView = {
  versionId: version.id, contentHash: version.contentHash, canCheck: true, block: null,
  nextCheckAt: null, delivery: { state: 'exported', at: '2026-12-17T12:00:00Z' }, check: null,
}
const cooling: DeliveryVerificationView = {
  ...ready, canCheck: false, block: 'too_soon', nextCheckAt: '2026-12-17T12:11:00Z',
}
const status = (verification: DeliveryVerificationView, date?: string) =>
  Response.json({ verification }, date ? { headers: { Date: date } } : undefined)
const refused = () => Response.json({ error: 'DELIVERY_VERIFICATION_TOO_SOON' }, { status: 429 })
const methods = () => fetchMock.mock.calls.map(([, init]) => init?.method ?? 'GET')

function render() {
  hooks.cursor = 0
  const scoped = DeliveryVerification({ clientId, version, onRecordedChange: recorded }) as
    ReactElement<Record<string, unknown>, (props: Record<string, unknown>) => ReactNode>
  const panel = scoped.type(scoped.props) as ReactElement<Parameters<typeof DeliveryVerificationPanelView>[0]>
  for (const effect of hooks.pending.splice(0)) effect()
  return panel.props
}

function unmount() {
  for (const slot of hooks.slots) (slot as Effect | undefined)?.cleanup?.()
}

async function mount(response: Response) {
  fetchMock.mockResolvedValueOnce(response)
  render()
  await vi.advanceTimersByTimeAsync(0)
  return render()
}

beforeEach(() => {
  vi.resetAllMocks()
  hooks.slots = []
  hooks.pending = []
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-17T12:20:00Z'))
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => {
  unmount()
  vi.useRealTimers()
})

it('reconciles a POST cooldown refusal with one status GET and keeps checks blocked', async () => {
  const panel = await mount(status(ready))
  fetchMock.mockResolvedValueOnce(refused()).mockResolvedValueOnce(status(cooling, serverDate))
  panel.onCheck()
  await vi.advanceTimersByTimeAsync(0)
  const reconciled = render()
  expect(methods()).toEqual(['GET', 'POST', 'GET'])
  expect(reconciled.view).toEqual(cooling)
  expect(reconciled.error).toBeNull()
  reconciled.onCheck()
  expect(methods()).toEqual(['GET', 'POST', 'GET'])
  expect(recorded).not.toHaveBeenCalled()
})

it('waits relative to the server clock and rereads once when the same deadline is returned', async () => {
  await mount(status(cooling, serverDate))
  fetchMock.mockResolvedValueOnce(status(cooling, serverDate)).mockResolvedValueOnce(status(ready))
  await vi.advanceTimersByTimeAsync(5_000)
  expect(methods()).toEqual(['GET'])
  await vi.advanceTimersByTimeAsync(27_000)
  expect(methods()).toEqual(['GET', 'GET'])
  expect(render().view).toEqual(cooling)
  await vi.advanceTimersByTimeAsync(62_000)
  expect(methods()).toEqual(['GET', 'GET', 'GET'])
  expect(render().view).toEqual(ready)
  await vi.advanceTimersByTimeAsync(180_000)
  expect(methods()).toEqual(['GET', 'GET', 'GET'])
})

it('falls back to the full cooldown without a server Date and caps the automatic reads', async () => {
  await mount(status(cooling))
  fetchMock.mockImplementation(() => Promise.resolve(status(cooling)))
  await vi.advanceTimersByTimeAsync(59_000)
  expect(methods()).toEqual(['GET'])
  for (const elapsed of [3_000, 62_000, 180_000]) {
    await vi.advanceTimersByTimeAsync(elapsed)
    expect(render().view?.canCheck).toBe(false)
  }
  expect(methods()).toEqual(['GET', 'GET', 'GET'])
})

it('aborts an in-flight reconciliation on unmount and discards its late cooldown response', async () => {
  const panel = await mount(status(ready))
  let respond!: (response: Response) => void
  fetchMock.mockResolvedValueOnce(refused()).mockImplementationOnce(() => new Promise(resolve => { respond = resolve }))
  panel.onCheck()
  await vi.advanceTimersByTimeAsync(0)
  expect(methods()).toEqual(['GET', 'POST', 'GET'])
  const signal = fetchMock.mock.lastCall?.[1]?.signal
  const pendingSnapshot = hooks.slots[0]
  unmount()
  respond(status(cooling, serverDate))
  await vi.advanceTimersByTimeAsync(180_000)
  expect(signal?.aborted).toBe(true)
  expect(hooks.slots[0]).toBe(pendingSnapshot)
  expect(methods()).toEqual(['GET', 'POST', 'GET'])
  expect(recorded).not.toHaveBeenCalled()
})
