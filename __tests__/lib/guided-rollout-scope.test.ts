import { describe, expect, it } from 'vitest'
import { guidedOperatingLoopAccess } from '@/lib/guided-rollout'
import {
  buildGuidedShellScope, dashboardBrandIdFromPath, resolveGuidedShellMode, type GuidedShellScope,
} from '@/lib/operating-loop/scope'

const ACCOUNT = '11111111-1111-4111-8111-111111111111'
const BRAND = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const BRAND_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'

describe('dashboardBrandIdFromPath', () => {
  it('reads only the trusted brand segment of a dashboard pathname', () => {
    expect(dashboardBrandIdFromPath(`/en/dashboard/${BRAND}/actions`)).toBe(BRAND)
    expect(dashboardBrandIdFromPath(`/zh-HK/dashboard/${BRAND.toUpperCase()}`)).toBe(BRAND)
    expect(dashboardBrandIdFromPath(`/en/dashboard/${BRAND}?step=monitor#x`)).toBe(BRAND)
  })

  it('returns undefined for account-level, non-dashboard and malformed paths', () => {
    expect(dashboardBrandIdFromPath('/en/dashboard')).toBeUndefined()
    expect(dashboardBrandIdFromPath('/en/dashboard/reports')).toBeUndefined()
    expect(dashboardBrandIdFromPath('/en/dashboard/not-a-uuid/tasks')).toBeUndefined()
    expect(dashboardBrandIdFromPath('/en/pricing')).toBeUndefined()
    expect(dashboardBrandIdFromPath('')).toBeUndefined()
  })
})

describe('buildGuidedShellScope', () => {
  it('marks global/off access as unrestricted so the server-resolved props stand', () => {
    const global = buildGuidedShellScope({
      access: guidedOperatingLoopAccess({ flag: '1', accounts: undefined, clients: undefined }),
      accountId: ACCOUNT, ownedClientIds: [BRAND], smeCopilotLegacy: false,
    })
    expect(global).toEqual({ unrestricted: true, accountListed: false, guidedBrandIds: [], smeCopilotLegacy: false })
    const off = buildGuidedShellScope({
      access: guidedOperatingLoopAccess({ flag: '0', accounts: ACCOUNT, clients: BRAND }),
      accountId: ACCOUNT, ownedClientIds: [BRAND], smeCopilotLegacy: false,
    })
    expect(off.unrestricted).toBe(true)
  })

  it('lists only owned brands that resolve to guided when the account is not listed', () => {
    const scope = buildGuidedShellScope({
      access: guidedOperatingLoopAccess({ flag: '1', accounts: undefined, clients: BRAND }),
      accountId: ACCOUNT, ownedClientIds: [BRAND_B, BRAND, 'not-a-uuid'], smeCopilotLegacy: false,
    })
    expect(scope).toEqual({ unrestricted: false, accountListed: false, guidedBrandIds: [BRAND], smeCopilotLegacy: false })
  })

  it('marks every owned brand guided when the account itself is listed', () => {
    const scope = buildGuidedShellScope({
      access: guidedOperatingLoopAccess({ flag: '1', accounts: ACCOUNT.toUpperCase(), clients: undefined }),
      accountId: ACCOUNT, ownedClientIds: [BRAND, BRAND_B], smeCopilotLegacy: true,
    })
    expect(scope).toEqual({ unrestricted: false, accountListed: true, guidedBrandIds: [BRAND, BRAND_B], smeCopilotLegacy: true })
  })
})

describe('resolveGuidedShellMode', () => {
  const restricted: GuidedShellScope = { unrestricted: false, accountListed: false, guidedBrandIds: [BRAND], smeCopilotLegacy: false }
  const fallback = { guided: false, smeCopilot: false }

  it('keeps server fallback for unrestricted scopes', () => {
    expect(resolveGuidedShellMode(undefined, `/en/dashboard/${BRAND_B}`, { guided: true, smeCopilot: true })).toEqual({ guided: true, smeCopilot: true })
    expect(resolveGuidedShellMode({ unrestricted: true, accountListed: false, guidedBrandIds: [], smeCopilotLegacy: false }, `/en/dashboard/${BRAND_B}`, { guided: true, smeCopilot: false })).toEqual({ guided: true, smeCopilot: false })
  })

  it('re-resolves brand paths per brand across mixed-brand soft navigation', () => {
    expect(resolveGuidedShellMode(restricted, `/en/dashboard/${BRAND}/actions`, fallback)).toEqual({ guided: true, smeCopilot: true })
    expect(resolveGuidedShellMode(restricted, `/en/dashboard/${BRAND_B}`, { guided: true, smeCopilot: true })).toEqual({ guided: false, smeCopilot: false })
  })

  it('guides account-level paths when a listed account or any listed owned brand exists', () => {
    expect(resolveGuidedShellMode(restricted, '/en/dashboard/reports', fallback)).toEqual({ guided: true, smeCopilot: true })
    const accountListed: GuidedShellScope = { unrestricted: false, accountListed: true, guidedBrandIds: [], smeCopilotLegacy: false }
    expect(resolveGuidedShellMode(accountListed, `/en/dashboard/${BRAND_B}/actions`, fallback)).toEqual({ guided: true, smeCopilot: true })
    const nothing: GuidedShellScope = { unrestricted: false, accountListed: false, guidedBrandIds: [], smeCopilotLegacy: false }
    expect(resolveGuidedShellMode(nothing, `/en/dashboard/${BRAND}/actions`, fallback)).toEqual({ guided: false, smeCopilot: false })
    expect(resolveGuidedShellMode(nothing, '/en/dashboard/reports', fallback)).toEqual({ guided: false, smeCopilot: false })
  })

  it('keeps a global legacy SME flag visible even where guided is off', () => {
    const legacySme: GuidedShellScope = { unrestricted: false, accountListed: false, guidedBrandIds: [BRAND], smeCopilotLegacy: true }
    expect(resolveGuidedShellMode(legacySme, `/en/dashboard/${BRAND_B}`, fallback)).toEqual({ guided: false, smeCopilot: true })
  })
})
