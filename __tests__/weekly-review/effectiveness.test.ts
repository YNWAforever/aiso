import { expect, it } from 'vitest'
import { evaluateRecommendation, healthDirection, summarizeRecommendations } from '@/lib/integrations/weekly-review/effectiveness'
import { contractBytes, inspectContract, template } from '@/lib/integrations/weekly-review/contract'
import type { HealthPoint } from '@/lib/integrations/weekly-review/types'

const baseline = { present: 18, classified: 30, unknown: 2, included: 32, available: 32 }
const action = 'REVIEW_UNMENTIONED_ANSWERS' as const
it('uses the action-specific denominator and reports unknown evidence separately', () => {
  const check = (latest: typeof baseline | null) => evaluateRecommendation({ action, baseline, latest })
  expect(check(null)).toBe('pending')
  expect(check({ ...baseline, present: 0 })).toBe('lower')
  expect(check({ ...baseline, present: 30 })).toBe('higher')
  expect(check({ ...baseline, present: 15, classified: 25, unknown: 7 })).toBe('unchanged')
  expect(check({ ...baseline, classified: 31 })).toBe('insufficient')
  expect(check({ ...baseline, available: 40 })).toBe('insufficient')
  expect(evaluateRecommendation({ action, baseline, latest: { ...baseline, present: null, classified: 0, unknown: 32 } })).toBe('insufficient')
  expect(evaluateRecommendation({ action:'CHECK_CLASSIFICATION', baseline: { ...baseline, classified: 0, unknown: 32, present: null },
    latest: baseline })).toBe('higher')
  expect(evaluateRecommendation({ action:'CHECK_SAMPLE', baseline: { ...baseline, available: 40 }, latest: baseline })).toBe('higher')
  expect(evaluateRecommendation({ action:'REVIEW_CITATION_EVIDENCE', baseline, latest: baseline })).toBe('insufficient')
})

it('aggregates completed items by action and preserves missing and inconclusive observations', () => {
  const result = summarizeRecommendations([
    { action, baseline, latest: { ...baseline, present: 20 } }, { action, baseline, latest: null },
    { action, baseline, latest: { ...baseline, available: 500 } },
    { action: 'CHECK_SAMPLE', baseline, latest: baseline },
  ])
  expect(result).toMatchObject([{ action, completed: 3, higher: 1, insufficient: 1, pending: 1 },
    { action: 'CHECK_SAMPLE', completed: 1, unchanged: 1 }])
})

it('compares only a consecutive pair of active weekly health observations', () => {
  const point: HealthPoint = { week: '2026-12-14', health: 'watch', overdue: 0, escalations: 0,
    exceptions: 0, open: 2, unmeasured: 0, blocked: 0 }
  expect(healthDirection({ health:'attention',history:[point] }, point.week)).toBe('worsening')
  expect(healthDirection({ health:'clear',history:[point] }, point.week)).toBe('improving')
  expect(healthDirection({ health:'watch',history:[point] }, point.week)).toBe('stable')
  expect(healthDirection({ health:'quiet',history:[point] }, point.week)).toBe('unknown')
  expect(healthDirection({ health:'clear',history:[point] }, '2026-12-21')).toBe('unknown')
  expect(healthDirection({ health:'clear',history:[] }, point.week)).toBe('unknown')
})

it('checks the local contract without accepting a new mapping, cost, destination or unbounded document', () => {
  const inspect = (value: object) => inspectContract(JSON.stringify(value))
  expect(inspect(template)).toBe('matched')
  expect(inspectContract('x'.repeat(contractBytes+1))).toBe('size')
  expect(inspectContract('{')).toBe('invalid')
  expect(inspect({ ...template, target: 'other' })).toBe('invalid')
  expect(inspect({ ...template, maxUnits: 1 })).toBe('allowance')
  expect(inspect({ ...template, mode: 'live' })).toBe('allowance')
  expect(inspect({ ...template, protocol: 'new' })).toBe('protocol')
  expect(inspect({ ...template, output: 'text' })).toBe('mapping')
  expect(inspect({ ...template, tools: [] })).toBe('tools')
  expect(inspect({ ...template, tools: [{ ...template.tools[0], prompt: true }, template.tools[1]] })).toBe('submit')
  expect(inspect({ ...template, tools: [template.tools[0], { ...template.tools[1], name: 'other' }] })).toBe('read')
  expect(inspect(template)).toBe('matched')
})
