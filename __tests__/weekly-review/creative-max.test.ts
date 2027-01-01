import { expect, it, vi, afterEach } from 'vitest'
import { checkCreativeMaxMapping, creativeMaxPreview, decodeStructuredResult, offlineMapping } from '@/lib/integrations/weekly-review/creative-max'
import { simulation } from '@/lib/integrations/weekly-review/adapter'
import { rehearseRecovery } from '@/lib/integrations/weekly-review/rehearsal'
import { rehearseSandbox } from '@/lib/integrations/weekly-review/sandbox'
import { reviewRelease } from '@/lib/integrations/weekly-review/release'
import type { Connection } from '@/lib/integrations/weekly-review/types'
import { diagnoseFixture, fixtureExchange, preflight, type OfflineExchange } from '@/lib/integrations/weekly-review/creative-max'

vi.mock('server-only', () => ({}))
afterEach(() => { vi.restoreAllMocks() })
const valid = { present: 18, classified: 30, unknown: 2, included: 32, available: 32 }

it('never continues discovery after a delayed handshake exceeds its deadline', async()=>{
  vi.useFakeTimers()
  try {
    let release!:()=>void
    const wait=new Promise<void>(resolve=>{release=resolve})
    const exchange=vi.fn<OfflineExchange>(async message=>{
      if(message.method==='initialize') await wait
      return fixtureExchange(message)
    })
    const pending=preflight(exchange)
    await vi.advanceTimersByTimeAsync(1501)
    expect(await pending).toBe('unavailable')
    release()
    await vi.advanceTimersByTimeAsync(1)
    expect(exchange.mock.calls.map(([message])=>message.method)).toEqual(['initialize'])
    expect(vi.getTimerCount()).toBe(0)
  } finally {vi.useRealTimers()}
})

it('checks elapsed time even when a busy event loop delays the timeout callback',async()=>{
  const clock=vi.spyOn(performance,'now').mockReturnValue(0)
  const late=vi.fn<OfflineExchange>(async message=>{
    if(message.method==='initialize') clock.mockReturnValue(1500)
    return fixtureExchange(message)
  })
  expect(await preflight(late)).toBe('unavailable')
  expect(late).toHaveBeenCalledOnce()
  const adapter=creativeMaxPreview([offlineMapping],async message=>{
    const response=await fixtureExchange(message)
    if(message.method==='tools/call') clock.mockReturnValue(4000)
    return response
  })!
  expect(await adapter.submit(valid)).toBeNull()
})

it('bounds an unanswered tool call, returns no receipt and never retries',async()=>{
  vi.useFakeTimers()
  try {
    const exchange=vi.fn<OfflineExchange>(async message=>message.method==='tools/call'?
      new Promise(()=>{}):fixtureExchange(message))
    const adapter=creativeMaxPreview([offlineMapping],exchange)!
    let result:unknown='waiting'
    void adapter.submit(valid).then(value=>{result=value})
    await vi.advanceTimersByTimeAsync(2501)
    expect(result).toBeNull()
    expect(exchange.mock.calls.filter(([m])=>m.method==='tools/call')).toHaveLength(1)
    expect(vi.getTimerCount()).toBe(0)
  } finally {vi.useRealTimers()}
})

it('discards a tool response if the mapping changes while the call is pending',async()=>{
  const entry=structuredClone(offlineMapping)
  const adapter=creativeMaxPreview([entry],async message=>{
    const reply=await fixtureExchange(message)
    if(message.method==='tools/call') Object.assign(entry,{maxUnits:1})
    return reply
  })!
  expect(await adapter.submit(valid)).toBeNull()
})

it('requires the offline UUID shape before attempting to read a receipt',async()=>{
  const exchange=vi.fn(fixtureExchange)
  const adapter=creativeMaxPreview([offlineMapping],exchange)!
  for(const reference of ['-'.repeat(36)+'.0','a'.repeat(36)+'.1']){
    await expect(adapter.read(reference)).rejects.toThrow('INVALID_RECEIPT')
  }
  expect(exchange).not.toHaveBeenCalled()
})

it('checks all four actions with a bounded in-process diagnostic and omits receipts and input', async () => {
  expect(await diagnoseFixture()).toEqual({ status: 'ready', passed: 4, total: 4, protocol: '2025-06-18' })
  const corrupt: OfflineExchange = async message => message.method === 'tools/call' && message.params.name === 'offline_weekly_read'
    ? { jsonrpc: '2.0', id: message.id, result: { structuredContent: { reference: 'foreign', status: 'done' } } }
    : fixtureExchange(message)
  expect(await diagnoseFixture(corrupt)).toMatchObject({ status: 'proposal', passed: 0 })
  const wrongEnvelope: OfflineExchange = async message => ({ ...await fixtureExchange(message) as object, extra: true })
  expect(await diagnoseFixture(wrongEnvelope)).toMatchObject({ status: 'protocol', passed: 0 })
})

it('accepts only the pinned negotiation and tool envelope, even with a valid result alongside extra fields', async () => {
  for (const method of ['initialize','tools/call']) {
    const exchange: OfflineExchange = async message => {
      const response = await fixtureExchange(message) as { result: Record<string,unknown> }
      if (message.method === method) response.result.extra = 'unrecognized'
      return response
    }
    if (method === 'initialize') expect(await preflight(exchange)).toBe('protocol')
    else expect(await creativeMaxPreview([offlineMapping], exchange)!.submit(valid)).toBeNull()
  }
})

it('rehearses bounded failure and recovery paths without resubmission, networking or receipt disclosure', async () => {
  const fetch = vi.spyOn(globalThis,'fetch').mockRejectedValue(Error('Unexpected network'))
  const submit = vi.spyOn(simulation,'submit')
  const result = await rehearseRecovery()
  expect(result.passed).toBe(8)
  expect(result.checks.every(check => check.passed)).toBe(true)
  expect(submit).toHaveBeenCalledTimes(8)
  expect(fetch).not.toHaveBeenCalled()
  expect(JSON.stringify(result)).not.toContain('structuredContent')
  expect(Object.keys(result.checks[0])).toEqual(['scenario','passed'])
  submit.mockRejectedValueOnce(Error('private message'))
  const failed = await rehearseRecovery()
  expect(failed.passed).toBe(7)
  expect(JSON.stringify(failed)).not.toContain('private message')
})

it('stops before catalogue discovery on a response to the initialized notification', async () => {
  const exchange = vi.fn<OfflineExchange>(async message => message.method === 'notifications/initialized'
    ? { result:{} } : fixtureExchange(message))
  expect(await preflight(exchange)).toBe('protocol')
  expect(exchange).toHaveBeenCalledTimes(2)
})

it('keeps a stale or failed rehearsal offline, bounded and redacted',async()=>{
  const view={
    manager:true,active:true,expires:new Date(Date.now()+3600000).toISOString(),preflight:'ready',
    diagnostic:{status:'ready',passed:4,total:4,guards:3,recoveryPassed:8,recoveryTotal:8,matches:true,
      checkedAt:new Date().toISOString(),protocol:'2025-06-18'},
  } as Connection
  const release=reviewRelease(view)
  const fetch=vi.spyOn(globalThis,'fetch').mockRejectedValue(Error('Unexpected network'))
  const submit=vi.spyOn(simulation,'submit')
  expect((await rehearseSandbox({...release,validUntil:new Date(0).toISOString()})).passed).toBe(false)
  expect(submit).not.toHaveBeenCalled()
  submit.mockRejectedValueOnce(Error('private error'))
  const failed=await rehearseSandbox(release)
  expect(failed).toMatchObject({passed:false,submissions:1,reads:0,liveRelease:'blocked'})
  expect(JSON.stringify(failed)).not.toContain('private error')
  vi.useFakeTimers()
  try {
    submit.mockImplementationOnce(()=>new Promise(()=>{}))
    const pending=rehearseSandbox(release)
    await vi.advanceTimersByTimeAsync(4001)
    expect(await pending).toMatchObject({passed:false,submissions:1,reads:0})
    expect(fetch).not.toHaveBeenCalled()
  } finally { vi.useRealTimers() }
})

it('times out an unresponsive transport before any submission', async () => {
  vi.useFakeTimers()
  try {
    const exchange = vi.fn<OfflineExchange>(() => new Promise(() => {}))
    const result = diagnoseFixture(exchange)
    await vi.advanceTimersByTimeAsync(1501)
    expect((await result).status).toBe('unavailable')
    expect(exchange).toHaveBeenCalledOnce()
  } finally { vi.useRealTimers() }
})

it('negotiates and pins tools before each fixture call, with no private report fields', async () => {
  const exchange = vi.fn(fixtureExchange)
  const preview = creativeMaxPreview([offlineMapping], exchange)!
  const ack = await preview.submit(valid) as { reference: string }
  await preview.read(ack.reference)
  const messages = exchange.mock.calls.map(([message]) => message)
  const methods = ['initialize','notifications/initialized','tools/list','tools/call']
  expect(messages.map(m => m.method)).toEqual([...methods, ...methods])
  expect(messages[3]).toMatchObject({ params: { name: 'offline_weekly_submit', arguments: valid } })
  expect(messages[7]).toMatchObject({ params: { name: 'offline_weekly_read', arguments: { reference: ack.reference } } })
  expect(JSON.stringify(messages)).not.toMatch(/clientId|account|artifact|sessions|conversions|prompt|pageUrl/)
})

it('refuses a foreign RPC ID, partial tool lists, incompatible initialization and transport failure', async () => {
  for (const [method, result, reason] of [
    ['initialize', { protocolVersion: 'unknown' }, 'protocol'],
    ['tools/list', { tools: offlineMapping.tools, nextCursor: 'more' }, 'catalogue'],
    ['tools/list', { tools: [...offlineMapping.tools, offlineMapping.tools[0]] }, 'catalogue'],
  ] as const) {
    const exchange: OfflineExchange = async m => m.method === method
      ? { jsonrpc: '2.0', id: m.id, result } : fixtureExchange(m)
    expect(await preflight(exchange)).toBe(reason)
    await expect(creativeMaxPreview([offlineMapping], exchange)!.submit(valid)).rejects.toThrow()
  }
  const wrongId: OfflineExchange = async m => m.method === 'tools/call'
    ? { jsonrpc: '2.0', id: 'not-the-request', result: { structuredContent: { status: 'accepted' } } } : fixtureExchange(m)
  expect(await creativeMaxPreview([offlineMapping], wrongId)!.submit(valid)).toBeNull()
  expect(await preflight(async () => { throw Error('unavailable') })).toBe('unavailable')
})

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
