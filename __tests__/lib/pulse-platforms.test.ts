import { readFile } from 'node:fs/promises'

import { describe, it, expect, vi } from 'vitest'

vi.mock('server-only', () => ({}))

import { PLAN_IDS, getPlanDefinition } from '@/lib/plans/catalog'
import { PLATFORM_KEYS, modelVariantsFor } from '@/lib/openrouter'
import { pulseManifestFor } from '@/lib/pulse/manifest'
import {
  CITATION_PLATFORMS,
  ENTITLEMENT_TO_RUNTIME,
  PULSE_PLATFORM_BUDGET,
  RUNTIME_TO_CITATION,
  citationPlatformFor,
  pulsePlatformsFor,
  runtimePlatformsFor,
} from '@/lib/pulse/platforms'

/**
 * Reads the allowed set straight out of the CHECK rather than restating it, so
 * editing the migration without editing the map fails here instead of at
 * runtime — which is how the pre-fence producer's inserts came to violate it
 * for its entire life without anyone noticing.
 */
async function allowedCitationPlatforms(): Promise<string[]> {
  const sql = await readFile(
    new URL('../../supabase/migrations/012_aiso_v3.sql', import.meta.url),
    'utf8',
  )
  const check = sql.match(/platform\s+text not null check \(platform in\s*\(([^)]*)\)/i)
  if (!check) throw new Error('ai_citation_log platform CHECK not found in 012_aiso_v3.sql')
  return [...check[1].matchAll(/'([^']+)'/g)].map(m => m[1])
}

describe('pulse platform vocabularies', () => {
  it('the entitlement and runtime vocabularies genuinely share no key', async () => {
    // The premise of this module. If they ever converge the translation can be
    // deleted — but until then, passing platform_access straight to
    // callMultiPlatform's `only` filter selects nothing at all.
    const entitlementKeys = new Set(
      PLAN_IDS.flatMap(id => getPlanDefinition(id).features.platform_access),
    )
    const shared = PLATFORM_KEYS.filter(key => entitlementKeys.has(key))

    expect(shared).toEqual([])
  })

  it('every entitlement key any plan grants produces exactly one run item', () => {
    for (const id of PLAN_IDS) {
      for (const key of getPlanDefinition(id).features.platform_access) {
        const runtime = ENTITLEMENT_TO_RUNTIME[key]
        expect(runtime, `plan ${id} grants untranslatable "${key}"`).toBeDefined()
        // Served either by an OpenRouter model or, for Google AI Overviews, by the
        // DataForSEO collector — what matters is that it becomes one item, not that
        // every platform is a model.
        expect(pulseManifestFor([runtime as string]), `plan ${id}: "${key}" creates no item`).toHaveLength(1)
      }
    }
  })

  it('every runtime platform translates to a citation key the CHECK allows', async () => {
    const allowed = new Set(await allowedCitationPlatforms())
    for (const key of PLATFORM_KEYS) {
      const citation = citationPlatformFor(key)
      expect(citation, `runtime platform "${key}" has no citation key`).not.toBeNull()
      expect(allowed.has(citation as string)).toBe(true)
    }
  })

  it('mirrors the migration CHECK exactly', async () => {
    expect([...CITATION_PLATFORMS].sort()).toEqual((await allowedCitationPlatforms()).sort())
  })

  it('does not confuse the two vocabularies that spell keys identically', () => {
    // "gemini" and "claude" are members of BOTH the entitlement and citation
    // vocabularies while meaning different things — the reason a single
    // canonical map would mistranslate precisely the platforms it seems to get
    // right. An entitlement key must never be usable as a runtime key.
    expect(citationPlatformFor('gemini')).toBeNull()
    expect(citationPlatformFor('claude')).toBeNull()
    expect(RUNTIME_TO_CITATION['gemini-flash']).toBe('gemini')
    expect(RUNTIME_TO_CITATION['claude-haiku']).toBe('claude')
  })

  it('resolves each plan to the platform count it advertises', () => {
    expect(runtimePlatformsFor(getPlanDefinition('free').features.platform_access)).toEqual([])
    expect(runtimePlatformsFor(getPlanDefinition('basic').features.platform_access))
      .toEqual(['gemini-flash'])
    expect(runtimePlatformsFor(getPlanDefinition('pro').features.platform_access))
      .toHaveLength(5)
    expect(runtimePlatformsFor(getPlanDefinition('enterprise').features.platform_access))
      .toHaveLength(5)
  })

  it('drops unrecognised entitlement keys rather than querying them', () => {
    expect(runtimePlatformsFor(['gemini', 'nonsense', 'gpt4o']))
      .toEqual(['gemini-flash', 'gpt-4o'])
  })

  it('routes google_aio to a collector, not to an OpenRouter model', () => {
    // The one platform with no OpenRouter model. Its runtime key exists so the run
    // ledger and citation log can name it; the answer comes from lib/pulse/aio.ts.
    expect(CITATION_PLATFORMS).toContain('google_aio')
    expect(citationPlatformFor(ENTITLEMENT_TO_RUNTIME['google-aio']!)).toBe('google_aio')
    expect(modelVariantsFor([ENTITLEMENT_TO_RUNTIME['google-aio']!])).toEqual([])
  })

  it('pins the approved weekly Pulse platform budget (Q2)', () => {
    // Q2 was approved on 2026-11-08 with the measured cost: one Pulse week for
    // one brand at 8 questions over these five platforms cost $0.574 in
    // collection plus ~$0.006 classification ≈ $3.10/month at the 10-question
    // budget. Adding a platform here raises recurring spend, so it is a
    // deliberate change, not a default.
    expect([...PULSE_PLATFORM_BUDGET].sort()).toEqual(
      ['claude', 'gemini', 'google-aio', 'gpt4o', 'perplexity-s'],
    )
    // Every budgeted key must be a real entitlement key that translates.
    for (const key of PULSE_PLATFORM_BUDGET) expect(ENTITLEMENT_TO_RUNTIME[key], key).toBeDefined()
  })

  it('a Pulse run queries the plan access intersected with the budget', () => {
    expect(pulsePlatformsFor(getPlanDefinition('free').features.platform_access)).toEqual([])
    expect(pulsePlatformsFor(getPlanDefinition('basic').features.platform_access)).toEqual(['gemini-flash'])
    // Today's pro/enterprise plans grant exactly the approved budget.
    expect(pulsePlatformsFor(getPlanDefinition('pro').features.platform_access))
      .toEqual(runtimePlatformsFor(getPlanDefinition('pro').features.platform_access))
    // A plan entitlement added outside the budget cannot raise weekly spend.
    expect(pulsePlatformsFor(['gemini', 'gpt4o', 'some-future-platform']))
      .toEqual(['gemini-flash', 'gpt-4o'])
  })
})
