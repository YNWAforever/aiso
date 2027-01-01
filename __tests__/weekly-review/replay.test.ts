import { expect, it } from 'vitest'
import { exampleReplay, replayTranscript } from '@/lib/integrations/weekly-review/replay'

const run = (exchanges: unknown[]) => replayTranscript(JSON.stringify({ ...exampleReplay, exchanges }))
it('accepts the normalized offline transcript with or without an intermediate status', () => {
  expect(run(exampleReplay.exchanges)).toBe('matched')
  expect(run([exampleReplay.exchanges[0], exampleReplay.exchanges[2]])).toBe('matched')
})
it('rejects extra input, mismatched RPC identity and foreign receipts', () => {
  const [submit, read, done] = structuredClone(exampleReplay.exchanges)
  Object.assign(submit.request.params.arguments, { email: 'unapproved' })
  expect(run([submit,done])).toBe('counts')
  read.response.id++
  expect(run([exampleReplay.exchanges[0],read,done])).toBe('id')
  Object.assign(done.request.params.arguments, { reference:'other' })
  expect(run([exampleReplay.exchanges[0],done])).toBe('reference')
})
it('rejects wrong order, duplicate IDs, excess reads and results that disagree with the local rule', () => {
  const [submit, read, done] = structuredClone(exampleReplay.exchanges)
  expect(run([read,done])).toBe('sequence')
  expect(run([submit,read,read,done])).toBe('id')
  expect(run([submit,...Array(7).fill(read),done])).toBe('limit')
  Object.assign(done.response.result.structuredContent, { result: { action:'CHECK_SAMPLE',owner:'search_editor',evidence:['visibility'] } })
  expect(run([submit,done])).toBe('proposal')
  expect(replayTranscript(JSON.stringify({ ...exampleReplay, url:'untrusted' }))).toBe('contract')
  expect(replayTranscript('x'.repeat(32769))).toBe('size')
  expect(replayTranscript('{')).toBe('invalid')
})
