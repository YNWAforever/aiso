import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { conversationStudioNavEnabled, conversationStudioRolloutClients, isConversationStudioEnabled, isFeatureEnabled, isSmeCopilotUiEnabled } from '@/lib/flags'

describe('conversation_studio flag', () => {
  afterEach(() => vi.unstubAllEnvs())
  it.each([undefined, '', '0', 'true', '1 ', '1'])('enables only the exact value 1 (%s)', value => {
    vi.stubEnv('FEATURE_CONVERSATION_STUDIO', value)
    expect(isFeatureEnabled('conversation_studio')).toBe(value === '1')
  })
})

describe('isFeatureEnabled', () => {
  const envKey = 'FEATURE_DONOR_UI_SHELL'
  let original: string | undefined

  beforeEach(() => {
    original = process.env[envKey]
  })

  afterEach(() => {
    if (original === undefined) delete process.env[envKey]
    else process.env[envKey] = original
  })

  it('defaults to off when the env var is unset', () => {
    delete process.env[envKey]
    expect(isFeatureEnabled('donor_ui_shell')).toBe(false)
  })

  it('defaults to off for any value other than exactly "1"', () => {
    process.env[envKey] = 'true'
    expect(isFeatureEnabled('donor_ui_shell')).toBe(false)
  })

  it('turns on only when the env var is exactly "1"', () => {
    process.env[envKey] = '1'
    expect(isFeatureEnabled('donor_ui_shell')).toBe(true)
  })
})

describe('search_console flag', () => {
  afterEach(() => { delete process.env.FEATURE_SEARCH_CONSOLE })

  it('is off by default', () => {
    expect(isFeatureEnabled('search_console')).toBe(false)
  })

  it('turns on only for the exact value 1', () => {
    process.env.FEATURE_SEARCH_CONSOLE = 'true'
    expect(isFeatureEnabled('search_console')).toBe(false)
    process.env.FEATURE_SEARCH_CONSOLE = '1'
    expect(isFeatureEnabled('search_console')).toBe(true)
  })
})

describe('conversation studio per-brand rollout allowlist', () => {
  const brand = 'ad73afa0-15ad-4790-8a7b-000f7efbec25'
  const other = '00000000-0000-4000-8000-000000000101'
  afterEach(() => vi.unstubAllEnvs())

  it('is brand-agnostic while no allowlist is configured (previous behaviour)', () => {
    vi.stubEnv('FEATURE_CONVERSATION_STUDIO', '1')
    expect(conversationStudioRolloutClients()).toEqual([])
    expect(isConversationStudioEnabled(brand)).toBe(true)
    expect(isConversationStudioEnabled(other)).toBe(true)
    expect(isConversationStudioEnabled(null)).toBe(true)
    expect(conversationStudioNavEnabled()).toBe(true)
  })

  it('narrows the pilot to listed brands and hides the global nav entry', () => {
    vi.stubEnv('FEATURE_CONVERSATION_STUDIO', '1')
    vi.stubEnv('STUDIO_ROLLOUT_CLIENT_IDS', ` ${brand} , not-a-uuid, ${brand} `)
    expect(conversationStudioRolloutClients()).toEqual([brand])
    expect(isConversationStudioEnabled(brand)).toBe(true)
    expect(isConversationStudioEnabled(other)).toBe(false)
    expect(isConversationStudioEnabled(undefined)).toBe(false)
    expect(conversationStudioNavEnabled()).toBe(false)
  })

  it('stays off for every brand when the feature flag is off, whatever the allowlist says', () => {
    vi.stubEnv('FEATURE_CONVERSATION_STUDIO', '0')
    vi.stubEnv('STUDIO_ROLLOUT_CLIENT_IDS', brand)
    expect(isConversationStudioEnabled(brand)).toBe(false)
    expect(conversationStudioNavEnabled()).toBe(false)
  })
})

describe('sme_copilot_ui flag', () => {
  it('defaults off and turns on only for exactly "1"', () => {
    expect(isSmeCopilotUiEnabled()).toBe(false)
    for (const value of ['0', 'true', '1 ', '']) {
      vi.stubEnv('FEATURE_SME_COPILOT_UI', value)
      expect(isSmeCopilotUiEnabled(), value).toBe(false)
    }
    vi.stubEnv('FEATURE_SME_COPILOT_UI', '1')
    expect(isSmeCopilotUiEnabled()).toBe(true)
  })
})

describe('guided operating loop successor', () => {
  afterEach(() => vi.unstubAllEnvs())
  it.each([
    ['0', '0', false, false],
    ['1', '0', true, false],
    ['0', '1', true, true],
    ['1', '1', true, true],
    ['0', 'true', false, false],
  ])('chooses shared compact presentation for SME %s and guided %s', (sme, guided, compact, successor) => {
    vi.stubEnv('FEATURE_SME_COPILOT_UI', sme)
    vi.stubEnv('FEATURE_GUIDED_OPERATING_LOOP', guided)
    expect(isSmeCopilotUiEnabled()).toBe(compact)
    expect(isFeatureEnabled('guided_operating_loop')).toBe(successor)
  })
})

describe('activation_continuity flag', () => {
  afterEach(() => vi.unstubAllEnvs())

  it('defaults off and turns on only for exactly "1"', () => {
    expect(isFeatureEnabled('activation_continuity')).toBe(false)
    for (const value of ['0', 'true', '1 ', '']) {
      vi.stubEnv('FEATURE_ACTIVATION_CONTINUITY', value)
      expect(isFeatureEnabled('activation_continuity'), value).toBe(false)
    }
    vi.stubEnv('FEATURE_ACTIVATION_CONTINUITY', '1')
    expect(isFeatureEnabled('activation_continuity')).toBe(true)
  })
})

describe('pulse_first_answer flag', () => {
  afterEach(() => vi.unstubAllEnvs())
  it('defaults off and enables only for exactly "1"', () => {
    expect(isFeatureEnabled('pulse_first_answer')).toBe(false)
    for (const value of ['0', 'true', '1 ', '']) {
      vi.stubEnv('FEATURE_PULSE_FIRST_ANSWER', value)
      expect(isFeatureEnabled('pulse_first_answer'), value).toBe(false)
    }
    vi.stubEnv('FEATURE_PULSE_FIRST_ANSWER', '1')
    expect(isFeatureEnabled('pulse_first_answer')).toBe(true)
  })
})

describe('pulse_competitor_trust flag', () => {
  afterEach(() => vi.unstubAllEnvs())
  it('defaults off and enables only for exactly "1"', () => {
    vi.stubEnv('FEATURE_PULSE_COMPETITOR_TRUST', undefined)
    expect(isFeatureEnabled('pulse_competitor_trust')).toBe(false)
    for (const value of ['0', 'true', '1 ', '']) {
      vi.stubEnv('FEATURE_PULSE_COMPETITOR_TRUST', value)
      expect(isFeatureEnabled('pulse_competitor_trust')).toBe(false)
    }
    vi.stubEnv('FEATURE_PULSE_COMPETITOR_TRUST', '1')
    expect(isFeatureEnabled('pulse_competitor_trust')).toBe(true)
  })
})

describe('pulse_answer_recheck flag', () => {
  afterEach(() => vi.unstubAllEnvs())

  it.each([undefined, '', '0', 'true', ' 1', '1 ', '1'])('requires its own exact value 1 (%s)', value => {
    vi.stubEnv('FEATURE_PULSE_ATTEMPTS', '1')
    vi.stubEnv('FEATURE_PULSE_ANSWER_RECHECK', value)
    expect(isFeatureEnabled('pulse_answer_recheck')).toBe(value === '1')
  })

  it.each([undefined, '', '0', 'true', ' 1', '1 '])('stays off when pulse_attempts is off (%s)', value => {
    vi.stubEnv('FEATURE_PULSE_ATTEMPTS', value)
    vi.stubEnv('FEATURE_PULSE_ANSWER_RECHECK', '1')
    expect(isFeatureEnabled('pulse_answer_recheck')).toBe(false)
  })
})

describe('delivery_verification flag', () => {
  afterEach(() => vi.unstubAllEnvs())

  it.each([undefined, '', '0', 'true', '1 ', '1'])('enables only the exact value 1 (%s)', value => {
    vi.stubEnv('FEATURE_DELIVERY_VERIFICATION', value)
    expect(isFeatureEnabled('delivery_verification')).toBe(value === '1')
  })
})

describe('studio_streaming flag', () => {
  afterEach(() => vi.unstubAllEnvs())

  // Streaming changes only how a LIVE answer is delivered, so it can never be
  // on without a LIVE answer being possible in the first place.
  it('requires the LIVE flag, which itself requires the Studio flag', () => {
    vi.stubEnv('FEATURE_STUDIO_STREAMING', '1')
    expect(isFeatureEnabled('studio_streaming')).toBe(false)
    vi.stubEnv('FEATURE_CONVERSATION_STUDIO_LIVE', '1')
    expect(isFeatureEnabled('studio_streaming')).toBe(false)
    vi.stubEnv('FEATURE_CONVERSATION_STUDIO', '1')
    expect(isFeatureEnabled('studio_streaming')).toBe(true)
  })

  it('stays off unless its own value is exactly 1', () => {
    vi.stubEnv('FEATURE_CONVERSATION_STUDIO', '1')
    vi.stubEnv('FEATURE_CONVERSATION_STUDIO_LIVE', '1')
    for (const value of ['0', 'true', '', '1 ']) {
      vi.stubEnv('FEATURE_STUDIO_STREAMING', value)
      expect(isFeatureEnabled('studio_streaming'), value).toBe(false)
    }
  })
})

describe('admin_activation_health flag', () => {
  afterEach(() => vi.unstubAllEnvs())

  it('requires exact server opt-in and one selected account', () => {
    vi.stubEnv('FEATURE_SME_COPILOT_UI', '0')
    vi.stubEnv('FEATURE_CONVERSATION_STUDIO', '0')
    vi.stubEnv('FEATURE_PULSE_ATTEMPTS', '0')
    vi.stubEnv('FEATURE_PULSE_FIRST_ANSWER', '0')
    vi.stubEnv('FEATURE_ACTIVATION_CONTINUITY', '0')
    const enabled = [undefined, '', '0', 'true', ' 1', '1 ', '1'].map(value => {
      vi.stubEnv('FEATURE_ADMIN_ACTIVATION_HEALTH', value)
      return isFeatureEnabled('admin_activation_health')
    })
    expect(enabled).toEqual([false, false, false, false, false, false, true])
    expect(readFileSync('.env.example', 'utf8')).toMatch(/^FEATURE_ADMIN_ACTIVATION_HEALTH=0$/m)
  })
})

describe('admin_activation_cohorts flag', () => {
  afterEach(() => vi.unstubAllEnvs())

  it('requires exact cohort opt-in and Activation Health dependency', () => {
    vi.stubEnv('FEATURE_SME_COPILOT_UI', '0')
    vi.stubEnv('FEATURE_CONVERSATION_STUDIO', '0')
    vi.stubEnv('FEATURE_PULSE_ATTEMPTS', '0')
    vi.stubEnv('FEATURE_PULSE_FIRST_ANSWER', '0')
    vi.stubEnv('FEATURE_ACTIVATION_CONTINUITY', '0')
    vi.stubEnv('FEATURE_ADMIN_ACTIVATION_HEALTH', '1')
    const enabled = [undefined, '', '0', 'true', ' 1', '1 ', '1'].map(value => {
      vi.stubEnv('FEATURE_ADMIN_ACTIVATION_COHORTS', value)
      return isFeatureEnabled('admin_activation_cohorts')
    })
    expect(enabled).toEqual([false, false, false, false, false, false, true])

    vi.stubEnv('FEATURE_ADMIN_ACTIVATION_COHORTS', '1')
    for (const value of [undefined, '', '0', 'true', ' 1', '1 ']) {
      vi.stubEnv('FEATURE_ADMIN_ACTIVATION_HEALTH', value)
      expect(isFeatureEnabled('admin_activation_cohorts'), String(value)).toBe(false)
    }

    vi.stubEnv('FEATURE_ADMIN_ACTIVATION_HEALTH', '1')
    vi.stubEnv('FEATURE_ADMIN_ACTIVATION_COHORTS', '0')
    expect(isFeatureEnabled('admin_activation_health')).toBe(true)
    vi.stubEnv('FEATURE_ADMIN_ACTIVATION_COHORTS', '1')
    expect(isFeatureEnabled('admin_activation_health')).toBe(true)

    vi.stubEnv('FEATURE_PULSE_ATTEMPTS', '1')
    vi.stubEnv('FEATURE_PULSE_ANSWER_RECHECK', '1')
    expect(isFeatureEnabled('pulse_answer_recheck')).toBe(true)
    vi.stubEnv('FEATURE_PULSE_ATTEMPTS', '0')
    expect(isFeatureEnabled('pulse_answer_recheck')).toBe(false)

    vi.stubEnv('FEATURE_STUDIO_STREAMING', '1')
    vi.stubEnv('FEATURE_CONVERSATION_STUDIO_LIVE', '1')
    vi.stubEnv('FEATURE_CONVERSATION_STUDIO', '1')
    expect(isFeatureEnabled('studio_streaming')).toBe(true)
    vi.stubEnv('FEATURE_CONVERSATION_STUDIO_LIVE', '0')
    expect(isFeatureEnabled('studio_streaming')).toBe(false)

    const envExample = readFileSync('.env.example', 'utf8')
    expect(envExample).toMatch(/^FEATURE_ADMIN_ACTIVATION_COHORTS=0$/m)
    expect(envExample).toMatch(/^FEATURE_ADMIN_ACTIVATION_HEALTH=0$/m)
  })
})
