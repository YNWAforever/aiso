import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  conversationStudioRolloutClients, isConversationStudioEnabled, isFeatureEnabled,
} from '@/lib/flags'

afterEach(() => vi.unstubAllEnvs())

describe.each([
  'conversation_studio', 'search_console', 'activation_continuity', 'pulse_first_answer',
  'pulse_competitor_trust', 'delivery_verification', 'admin_activation_health',
  'admin_activation_cohorts', 'pulse_answer_recheck', 'studio_streaming',
] as const)('%s flag', flag => {
  it.each([undefined, '', '0', 'true', ' 1', '1 ', '1'])('requires exactly 1 (%s)', value => {
    vi.stubEnv('FEATURE_CONVERSATION_STUDIO', '1')
    vi.stubEnv('FEATURE_CONVERSATION_STUDIO_LIVE', '1')
    vi.stubEnv('FEATURE_PULSE_ATTEMPTS', '1')
    vi.stubEnv('FEATURE_ADMIN_ACTIVATION_HEALTH', '1')
    vi.stubEnv(`FEATURE_${flag.toUpperCase()}`, value)
    expect(isFeatureEnabled(flag)).toBe(value === '1')
  })
})

describe('conversation studio per-brand rollout allowlist', () => {
  const brand = 'ad73afa0-15ad-4790-8a7b-000f7efbec25'
  const other = '00000000-0000-4000-8000-000000000101'

  it.each([undefined, ' , ', 'invalid'])('keeps the global capability without valid ids (%s)', value => {
    vi.stubEnv('FEATURE_CONVERSATION_STUDIO', '1')
    vi.stubEnv('STUDIO_ROLLOUT_CLIENT_IDS', value)
    expect(conversationStudioRolloutClients()).toEqual([])
    expect(isConversationStudioEnabled(brand)).toBe(true)
    expect(isConversationStudioEnabled(other)).toBe(true)
    expect(isConversationStudioEnabled(null)).toBe(true)
  })

  it('normalizes and deduplicates valid ids before applying the 50-brand cap', () => {
    const brands = Array.from({ length: 51 }, (_, index) => `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`)
    vi.stubEnv('STUDIO_ROLLOUT_CLIENT_IDS', `invalid, ${brand.toUpperCase()}, ${brand},${brands.join(',')}`)
    expect(conversationStudioRolloutClients()).toEqual([brand, ...brands.slice(0, 49)])
  })

  it('narrows the pilot to listed brands and hides the global nav entry', () => {
    vi.stubEnv('FEATURE_CONVERSATION_STUDIO', '1')
    vi.stubEnv('STUDIO_ROLLOUT_CLIENT_IDS', ` ${brand} , not-a-uuid, ${brand} `)
    expect(conversationStudioRolloutClients()).toEqual([brand])
    expect(isConversationStudioEnabled(brand.toUpperCase())).toBe(true)
    expect(isConversationStudioEnabled(other)).toBe(false)
    expect(isConversationStudioEnabled(undefined)).toBe(false)
  })

  it('stays off for every brand when the feature flag is off', () => {
    vi.stubEnv('FEATURE_CONVERSATION_STUDIO', '0')
    vi.stubEnv('STUDIO_ROLLOUT_CLIENT_IDS', brand)
    expect(isConversationStudioEnabled(brand)).toBe(false)
  })
})

describe('capability dependencies', () => {
  it.each([undefined, '', '0', 'true', ' 1', '1 '])('requires Pulse attempts for answer rechecks (%s)', value => {
    vi.stubEnv('FEATURE_PULSE_ATTEMPTS', value)
    vi.stubEnv('FEATURE_PULSE_ANSWER_RECHECK', '1')
    expect(isFeatureEnabled('pulse_answer_recheck')).toBe(false)
  })

  it('requires both Studio and live answers to stream', () => {
    vi.stubEnv('FEATURE_STUDIO_STREAMING', '1')
    vi.stubEnv('FEATURE_CONVERSATION_STUDIO_LIVE', '1')
    vi.stubEnv('FEATURE_CONVERSATION_STUDIO', '0')
    expect(isFeatureEnabled('studio_streaming')).toBe(false)
    vi.stubEnv('FEATURE_CONVERSATION_STUDIO', '1')
    expect(isFeatureEnabled('studio_streaming')).toBe(true)
    vi.stubEnv('FEATURE_CONVERSATION_STUDIO_LIVE', '0')
    expect(isFeatureEnabled('studio_streaming')).toBe(false)
  })

  it.each([undefined, '', '0', 'true', ' 1', '1 '])('requires activation health for cohorts (%s)', value => {
    vi.stubEnv('FEATURE_ADMIN_ACTIVATION_HEALTH', value)
    vi.stubEnv('FEATURE_ADMIN_ACTIVATION_COHORTS', '1')
    expect(isFeatureEnabled('admin_activation_cohorts')).toBe(false)
  })

  it('keeps operator views off by default and independent of customer capabilities', () => {
    const example = readFileSync('.env.example', 'utf8')
    expect(example).toMatch(/^FEATURE_ADMIN_ACTIVATION_HEALTH=0$/m)
    expect(example).toMatch(/^FEATURE_ADMIN_ACTIVATION_COHORTS=0$/m)
    for (const flag of ['CONVERSATION_STUDIO', 'PULSE_ATTEMPTS', 'PULSE_FIRST_ANSWER', 'ACTIVATION_CONTINUITY']) {
      vi.stubEnv(`FEATURE_${flag}`, '0')
    }
    vi.stubEnv('FEATURE_ADMIN_ACTIVATION_HEALTH', '1')
    vi.stubEnv('FEATURE_ADMIN_ACTIVATION_COHORTS', '0')
    expect(isFeatureEnabled('admin_activation_health')).toBe(true)
    vi.stubEnv('FEATURE_ADMIN_ACTIVATION_COHORTS', '1')
    expect(isFeatureEnabled('admin_activation_cohorts')).toBe(true)
  })
})
