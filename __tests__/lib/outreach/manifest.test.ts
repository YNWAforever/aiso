import { describe, expect, it } from 'vitest'
import { outreachManifestFor } from '@/lib/outreach/manifest'
import { pulsePlatformsFor, runtimePlatformsFor, PULSE_PLATFORM_BUDGET } from '@/lib/pulse/platforms'
import { getPlanDefinition } from '@/lib/plans/catalog'
import { groundingFor } from '@/lib/pulse/grounding'

const BUDGET_RUNTIME = runtimePlatformsFor(PULSE_PLATFORM_BUDGET)

describe('outreachManifestFor', () => {
  it('gives a Pro brand all five budget platforms', () => {
    const manifest = outreachManifestFor(pulsePlatformsFor(getPlanDefinition('pro').features.platform_access))
    expect(manifest.map(v => v.platform).sort()).toEqual([...BUDGET_RUNTIME].sort())
    expect(manifest).toHaveLength(5)
  })

  it('never includes a platform outside PULSE_PLATFORM_BUDGET, even when asked', () => {
    const manifest = outreachManifestFor(['perplexity-sonar-pro', 'gpt-4o', 'not-a-platform'])
    expect(manifest.map(v => v.platform)).toEqual(['gpt-4o'])
  })

  it('only holds platforms that search: natively, or when asked to', () => {
    for (const variant of outreachManifestFor(BUDGET_RUNTIME)) {
      expect(groundingFor(variant.platform, true)).not.toBe('none')
    }
  })

  it('is empty for a plan that grants nothing', () => {
    expect(outreachManifestFor([])).toEqual([])
  })
})
