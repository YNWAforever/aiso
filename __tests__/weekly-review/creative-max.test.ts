import { expect, it, vi, afterEach } from 'vitest'
import { checkCreativeMaxMapping, creativeMaxPreview, decodeStructuredResult, offlineMapping } from '@/lib/integrations/weekly-review/creative-max'
import { simulation } from '@/lib/integrations/weekly-review/adapter'

vi.mock('server-only', () => ({}))
afterEach(() => { vi.restoreAllMocks() })
const valid = { present: 18, classified: 30, unknown: 2, included: 32, available: 32 }

it('exercises the offline port without a provider, target or tool selection', async () => {
  const preview = creativeMaxPreview([structuredClone(offlineMapping)])!
  const submit = vi.spyOn(simulation, 'submit')
  const ack = await preview.submit(valid) as { reference: string }
  expect(submit.mock.calls).toEqual([[valid]])
  expect(await preview.read(ack.reference)).toMatchObject({ status: 'done', result: { action: 'REVIEW_UNMENTIONED_ANSWERS' } })
  await expect(preview.submit({ ...valid, prompt: 'do something else' } as typeof valid)).rejects.toThrow()
  await expect(preview.submit({ ...valid, unknown: 8 })).rejects.toThrow()
  await expect(preview.submit({ ...valid, present: null })).rejects.toThrow()
  expect(submit).toHaveBeenCalledOnce()
})

it('rejects drift after setup and before a read', async () => {
  const entry = structuredClone(offlineMapping)
  const bound = creativeMaxPreview([entry])!
  const ack = await bound.submit(valid) as { reference: string }
  Object.assign(entry.tools[0].inputSchema, { required: ['prompt'] })
  await expect(bound.read(ack.reference)).rejects.toThrow()
  await expect(bound.submit(valid)).rejects.toThrow()
})

it('fails closed for missing, duplicate, billable or expanded capabilities', () => {
  for (const entry of [[], [offlineMapping, offlineMapping], [{ ...offlineMapping, mode: 'live' }],
    [{ ...offlineMapping, operations: ['submit','read','publish'] }], [{ ...offlineMapping, maxUnits: 1 }],
    [{ ...offlineMapping, target: 'remote' }], [{ ...offlineMapping, output: 'unknown' }]]) {
    expect(creativeMaxPreview(entry)).toBeNull()
  }
  expect(checkCreativeMaxMapping([offlineMapping], { ...simulation, units: 1 })).toBe('budget')
  const changed = structuredClone(offlineMapping)
  Object.assign(changed.tools[1], { name: 'other_tool' })
  expect(creativeMaxPreview([changed])).toBeNull()
})

it('only consumes structured MCP results and refuses errors and free-text instructions', () => {
  const ack = { status: 'accepted', reference: 'local' }
  const content = [{ type: 'text', text: JSON.stringify(ack) }]
  expect(decodeStructuredResult({ content })).toBeNull()
  expect(decodeStructuredResult({ structuredContent: ack, isError: true })).toBeNull()
  expect(decodeStructuredResult({ structuredContent: ack, content })).toEqual(ack)
})
