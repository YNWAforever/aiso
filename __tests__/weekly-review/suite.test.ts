import { expect, it } from 'vitest'
import { exampleSuite, inspectSuite, suiteBytes } from '@/lib/integrations/weekly-review/replay'

it('requires all four independently checked actions and returns only fixed receipt fields', () => {
  const result = inspectSuite(JSON.stringify(exampleSuite))
  expect(result).toMatchObject({ passed:true,liveVerified:false,externalSpend:0,mode:'offline' })
  expect(result?.checks).toHaveLength(4)
  expect(JSON.stringify(result)).not.toMatch(/reference|example-1|counts|request|present|classified|tools\/call/)
})
it('refuses missing cases, duplicate names, extra destinations and mismatched scenarios', () => {
  const repeated = structuredClone(exampleSuite)
  repeated.cases[1] = repeated.cases[0]
  expect(inspectSuite(JSON.stringify(repeated))?.passed).toBe(false)
  expect(inspectSuite(JSON.stringify({ ...exampleSuite, cases:[] }))).toBeNull()
  expect(inspectSuite(JSON.stringify({ ...exampleSuite, endpoint:'unexpected' }))).toBeNull()
  expect(inspectSuite('x'.repeat(suiteBytes+1))).toBeNull()
  const swapped = structuredClone(exampleSuite)
  ;[swapped.cases[0].transcript,swapped.cases[1].transcript] = [swapped.cases[1].transcript,swapped.cases[0].transcript]
  expect(inspectSuite(JSON.stringify(swapped))?.passed).toBe(false)
})
it('detects reused receipts and redacts mismatches', () => {
  const text = JSON.stringify(exampleSuite).replaceAll('example-2','example-1')
  const report = inspectSuite(text)
  expect(report?.checks[1].verdict).toBe('reference')
  expect(JSON.stringify(report)).not.toContain('example-1')
  const bad = structuredClone(exampleSuite)
  Object.assign(bad.cases[2].transcript.exchanges[0].request.params.arguments, { prompt:'should not be echoed' })
  const denied = inspectSuite(JSON.stringify(bad))
  expect(denied?.passed).toBe(false)
  expect(JSON.stringify(denied)).not.toContain('should not be echoed')
})
