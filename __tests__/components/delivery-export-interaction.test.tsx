import { Children, isValidElement, type ReactElement, type ReactNode } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import { DeliveryWorkspace } from '@/components/delivery/DeliveryWorkspace'
import type { DeliveryPage } from '@/lib/delivery/types'
import { clientId, version } from './c9e-fixtures'

vi.mock('server-only', () => ({}))

const hooks = vi.hoisted(() => ({
  cursor: 0, slots: [] as unknown[], cleanup: undefined as (() => void) | undefined,
  effects: [] as (() => unknown)[],
}))

vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useCallback: (callback: unknown) => callback,
  useEffect: (effect: () => unknown) => { hooks.effects.push(effect) },
  useId: () => 'delivery-export',
  useLayoutEffect: (effect: () => () => void) => { hooks.cleanup = effect() },
  useRef(initial: unknown) {
    const index = hooks.cursor++
    return hooks.slots[index] ??= { current: initial }
  },
  useState(initial: unknown) {
    const index = hooks.cursor++
    if (!(index in hooks.slots)) hooks.slots[index] = initial
    return [hooks.slots[index], (next: unknown) => {
      hooks.slots[index] = typeof next === 'function' ? next(hooks.slots[index]) : next
    }]
  },
}))
vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }))

const page: DeliveryPage = {
  events: [], activeAttestationId: null, nextCursor: null,
  capabilities: { canExport: true, canAttest: true, canWithdraw: false, attestReason: null, withdrawReason: 'no_active_attestation' },
}
const url = `/api/clients/${clientId}/work-items/${version.workItemId}/versions/${version.id}/export?format=text`
const filename = `delivery-${version.id}.txt`
const anchor = { href: '', download: '', click: vi.fn(), remove: vi.fn() }
const append = vi.fn()
const createElement = vi.fn()
const fetchMock = vi.fn<typeof fetch>()
const onDeliveryChange = vi.fn()

type Element = ReactElement<{ children?: ReactNode; disabled?: boolean; onClick?: () => Promise<void> }>
function elements(node: ReactNode): Element[] {
  return Children.toArray(node).flatMap(child => {
    if (!isValidElement<Element['props']>(child)) return []
    return [child, ...elements(child.props.children)]
  })
}

function exportResponse(filenameOverride = filename) {
  return new Response('approved change', { headers: {
    'Content-Disposition': `attachment; filename="${filenameOverride}"`,
    'X-Aiso-Export-Sha256': 'a'.repeat(64),
    'Content-Type': 'text/plain; charset=utf-8',
  } })
}

function render(onExportRecorded?: () => void) {
  hooks.cursor = 0
  hooks.effects = []
  const props = { clientId, version, onDirtyChange: vi.fn(), onDeliveryChange }
  return elements(DeliveryWorkspace(onExportRecorded ? { ...props, onExportRecorded } : props))
}

async function click(label: string, onExportRecorded?: () => void) {
  const control = render(onExportRecorded).find(node => node.type === 'button' && node.props.children === label)
  expect(control?.props.disabled).toBe(false)
  await control?.props.onClick?.()
}

beforeEach(async () => {
  vi.resetAllMocks()
  hooks.slots = []
  hooks.cleanup = undefined
  fetchMock.mockResolvedValueOnce(Response.json(page))
  createElement.mockReturnValue(anchor)
  vi.stubGlobal('fetch', fetchMock)
  vi.stubGlobal('document', { createElement, body: { append } })
  render()
  hooks.effects[0]?.()
  await vi.waitFor(() => {
    const exportButton = render().find(node => node.type === 'button' && node.props.children === 'exportText')
    expect(exportButton?.props.disabled).toBe(false)
  })
})

it('notifies exactly once after the accepted export starts downloading', async () => {
  const recorded = vi.fn(() => { expect(anchor.click).toHaveBeenCalledOnce() })
  fetchMock.mockResolvedValueOnce(exportResponse())
  await click('exportText', recorded)
  expect(recorded).toHaveBeenCalledOnce()
  expect(anchor.download).toBe(filename)
  expect(onDeliveryChange).not.toHaveBeenCalled()
})

it.each([
  ['a failed response', () => new Response(null, { status: 409 })],
  ['a rejected artifact', () => exportResponse('unrecognized.txt')],
])('does not notify or download for %s', async (_label, response) => {
  const recorded = vi.fn()
  fetchMock.mockResolvedValueOnce(response())
  await click('exportText', recorded)
  expect(recorded).not.toHaveBeenCalled()
  expect(anchor.click).not.toHaveBeenCalled()
})

it('finishes an accepted download after scope cleanup without notifying the stale workspace', async () => {
  const recorded = vi.fn()
  const response = exportResponse()
  let receiveBody!: (body: Blob) => void
  const body = new Promise<Blob>(resolve => { receiveBody = resolve })
  vi.spyOn(response, 'blob').mockReturnValueOnce(body)
  fetchMock.mockResolvedValueOnce(response)
  const pending = click('exportText', recorded)
  await vi.waitFor(() => { expect(response.blob).toHaveBeenCalledOnce() })
  hooks.cleanup?.()
  receiveBody(new Blob(['approved change']))
  await pending
  expect(fetchMock).toHaveBeenLastCalledWith(url, { cache: 'no-store' })
  expect(recorded).not.toHaveBeenCalled()
  expect(anchor.click).toHaveBeenCalledOnce()
  expect(anchor.download).toBe(filename)
})

it('keeps the legacy download and success status with the export notification omitted', async () => {
  fetchMock.mockResolvedValueOnce(exportResponse())
  await click('exportText')
  expect(fetchMock).toHaveBeenLastCalledWith(url, { cache: 'no-store' })
  expect(anchor.click).toHaveBeenCalledOnce()
  expect(onDeliveryChange).not.toHaveBeenCalled()
  expect(render().some(node => node.props.children === 'downloaded')).toBe(true)
})
