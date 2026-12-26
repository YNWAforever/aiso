import { expect, it } from 'vitest'
import { exampleSession, inspectSession, suiteBytes } from '@/lib/integrations/weekly-review/replay'

const check = (session: object) => inspectSession(JSON.stringify(session))

it('rechecks negotiation on every reconnect and emits only bounded verdicts', () => {
  expect(check(exampleSession)).toEqual({format:'weekly-session-result.v1',mode:'offline',externalSpend:0,
    liveVerified:false,protocol:'2025-06-18',status:'matched',checked:3})
  const changed = structuredClone(exampleSession)
  Object.assign(changed.connections[2].catalogue.response.result,{ nextCursor:'private-value' })
  const receipt = check(changed)
  expect(receipt).toMatchObject({status:'catalogue',checked:2})
  expect(JSON.stringify(receipt)).not.toContain('private-value')
})

it('rejects missing notification, extra capabilities, repeated RPC IDs and workflow drift', () => {
  const session = () => structuredClone(exampleSession)
  const extra = session()
  Object.assign(extra.connections[1].initialized,{id:99})
  expect(check(extra).status).toBe('handshake')
  const capability = session()
  Object.assign(capability.connections[1].hello.response.result.capabilities,{resources:{}})
  expect(check(capability).status).toBe('handshake')
  const ids = session()
  ids.connections[2].hello.request.id = ids.connections[2].hello.response.id = ids.connections[0].call.request.id
  expect(check(ids).status).toBe('id')
  const drift = session()
  Object.assign(drift.connections[1].call.request.params.arguments,{reference:'other'})
  expect(check(drift).status).toBe('workflow')
})

it('requires offline zero spend and limits session size and read count', () => {
  expect(inspectSession('x'.repeat(suiteBytes+1)).status).toBe('size')
  expect(inspectSession('{').status).toBe('format')
  for (const patch of [{mode:'live'},{endpoint:'not-allowed'},{maxUnits:1},{connections:Array(8).fill(null)}]) {
    expect(check({...exampleSession,...patch}).status).toBe('format')
  }
})
