import { expect, it } from 'vitest'
import { SCAN_CHECK_GROUPS } from '@/lib/result/scan-progress'

it('lists the 20 distinct diagnostic checks in their actual groups while waiting for a result', () => {
  expect(SCAN_CHECK_GROUPS.map(({ bucket, checks }) => [bucket, checks.length])).toEqual([
    ['core', 5], ['extended', 11], ['geo', 4],
  ])
  const checks = SCAN_CHECK_GROUPS.flatMap(group => group.checks.map(check => check.key))
  expect(new Set(checks).size).toBe(20)
})
