import { expect, it } from 'vitest'
import { acceptanceBytes, acceptanceExample, inspectAcceptance } from '@/lib/integrations/weekly-review/acceptance'

const check = (value:unknown)=>inspectAcceptance(JSON.stringify(value))
it('requires all eight expected recovery paths, accepts normalized references and emits only fixed labels',()=>{
  const text = JSON.stringify(acceptanceExample(),null,2).replaceAll('test-1','another-reference')
  const report = inspectAcceptance(text)
  expect(report).toMatchObject({passed:true,liveVerified:false,externalSpend:0})
  expect(report?.checks).toHaveLength(8)
  expect(JSON.stringify(report)).not.toMatch(/another-reference|jsonrpc|request|structuredContent|available|message/)
  expect(new TextEncoder().encode(text).length).toBeLessThan(acceptanceBytes)
})

it('rejects resubmissions, extra reads, drift on the final poll and ambiguous receipts',()=>{
  const example=acceptanceExample()
  const poll=example.tests[1]
  Object.assign(poll.connections[6].catalogue.response.result,{nextCursor:'not permitted'})
  expect(check(example)?.checks[1].verdict).toBe('negotiation')
  poll.connections.push(poll.connections[1])
  expect(check(example)?.checks[1].verdict).toBe('sequence')
  expect(inspectAcceptance(JSON.stringify(acceptanceExample()).replaceAll('test-2','test-1'))?.passed).toBe(false)
  const repeated=acceptanceExample()
  repeated.tests[0].connections[1].call.request.params.name='offline_weekly_submit'
  expect(check(repeated)?.passed).toBe(false)
})

it('cannot turn a different error, additional text or spend into a passing check',()=>{
  const example=acceptanceExample()
  Object.assign(example.tests[7].connections[1].call.response,{error:{code:-1,message:'private failure'}})
  const result=check(example)
  expect(result?.checks[7].verdict).toBe('call')
  expect(JSON.stringify(result)).not.toContain('private failure')
  expect(check({...example,maxUnits:1})).toBeNull()
  expect(check({...example,target:'remote'})).toBeNull()
  expect(inspectAcceptance('x'.repeat(acceptanceBytes+1))).toBeNull()
  example.tests[1]=example.tests[0]
  expect(check(example)?.passed).toBe(false)
})
