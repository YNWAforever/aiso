import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactElement } from 'react'
import { signScanClaimIntent } from '@/lib/security/scan-claim-intent'

const mocks = vi.hoisted(() => ({
  readScan: vi.fn(),
  verified: vi.fn(),
  cookie: undefined as string | undefined,
}))

vi.mock('@/lib/auth', () => ({ getProfile: vi.fn(async () => ({ account_id: 'synthetic-account' })) }))
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw new Error(`redirect:${url}`) } }))
vi.mock('next/headers', () => ({
  cookies: vi.fn(async () => ({ get: () => mocks.cookie === undefined ? undefined : { value: mocks.cookie } })),
}))
vi.mock('@/lib/onboarding/store', () => ({
  readOnboardingScan: mocks.readScan,
  readVerifiedOnboardingContinuation: mocks.verified,
}))
vi.mock('@/components/onboarding/OnboardingWizard', () => ({
  OnboardingWizard: () => null,
}))

import OnboardingPage from '@/app/[lang]/onboarding/page'
import { getProfile } from '@/lib/auth'

type WizardProps = {
  lang: string
  scanId?: string
  scanState?: 'available' | 'missing' | 'unavailable'
  initialBrand: string
  initialDomain: string
  initialIndustry: string
  initialRegion: string
  continuity?: boolean
  verifiedClientId?: string
  verifiedScanId?: string
}

async function renderPage(scan?: string, lang = 'en'): Promise<WizardProps> {
  const element = await OnboardingPage({
    params: Promise.resolve({ lang }),
    searchParams: Promise.resolve({ scan }),
  })
  return (element as ReactElement<WizardProps>).props
}

const scanId = '11111111-1111-4111-8111-111111111111'
const clientId = '22222222-2222-4222-8222-222222222222'

describe('onboarding page scan pre-fill', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.readScan.mockReset()
    mocks.verified.mockReset()
    mocks.verified.mockResolvedValue(null)
    mocks.cookie = undefined
    process.env.REPORT_SHARE_SECRET = 'x'.repeat(40)
    vi.stubEnv('FEATURE_ACTIVATION_CONTINUITY', '1')
    vi.mocked(getProfile).mockResolvedValue({ account_id: 'synthetic-account' } as never)
  })
  afterEach(() => {
    delete process.env.REPORT_SHARE_SECRET
    vi.unstubAllEnvs()
  })

  it('returns an anonymous first-use visit to the served login route with safe context', async () => {
    vi.mocked(getProfile).mockResolvedValue(null as never)
    await expect(renderPage(scanId)).rejects.toThrow('redirect:/en/auth/login?next=%2Fen%2Fonboarding%3Fscan%3D11111111-1111-4111-8111-111111111111')
    expect(mocks.readScan).not.toHaveBeenCalled()
  })

  it('renders blank fields without touching the database when no scanId is supplied', async () => {
    const props = await renderPage()

    expect(mocks.readScan).not.toHaveBeenCalled()
    expect(props).toMatchObject({
      scanId: undefined,
      initialBrand: '',
      initialDomain: '',
      initialIndustry: '',
      initialRegion: '',
    })
  })

  it('ignores a blank scan query param the same way as a missing one', async () => {
    const props = await renderPage('   ')

    expect(mocks.readScan).not.toHaveBeenCalled()
    expect(props.scanId).toBeUndefined()
  })

  it('starts ordinary onboarding for a malformed scan link', async () => {
    const props = await renderPage('missing-scan')
    expect(mocks.readScan).not.toHaveBeenCalled()
    expect(props.scanId).toBeUndefined()
  })

  it('pre-fills domain, industry and region but leaves the brand name for confirmation', async () => {
    mocks.readScan.mockResolvedValue({ clientId: null, domain: 'testbrand.com', industry: 'technology', region: 'HK' })

    const props = await renderPage(scanId)
    expect(mocks.readScan).toHaveBeenCalledWith({ accountId: 'synthetic-account' }, scanId, false)

    expect(props).toMatchObject({
      scanId,
      scanState: 'available',
      initialDomain: 'testbrand.com',
      initialBrand: '',
      initialIndustry: 'technology',
      initialRegion: 'HK',
    })
  })

  it('uses a valid signed claim intent to prefill an unowned scan', async () => {
    mocks.cookie = signScanClaimIntent({
      scanId, lang: 'en', returnPath: `/en/result/${scanId}?claim=1`,
      attemptId: '33333333-3333-4333-8333-333333333333',
    })
    mocks.readScan.mockResolvedValueOnce(null).mockResolvedValueOnce({
      clientId: null, domain: 'unowned.example', industry: 'retail_ecommerce', region: 'TW',
    })
    const props = await renderPage(scanId)
    expect(mocks.readScan).toHaveBeenNthCalledWith(1, { accountId: 'synthetic-account' }, scanId, false)
    expect(mocks.readScan).toHaveBeenNthCalledWith(2, { accountId: 'synthetic-account' }, scanId, true)
    expect(props).toMatchObject({ scanState: 'available', initialDomain: 'unowned.example', initialBrand: '' })
  })

  it('leaves fields blank when the scan id does not resolve to a row', async () => {
    mocks.readScan.mockResolvedValue(null)

    const props = await renderPage(scanId)

    expect(props).toMatchObject({
      scanId,
      scanState: 'unavailable',
      initialBrand: '',
      initialDomain: '',
      initialIndustry: '',
      initialRegion: '',
    })
    expect(mocks.readScan).toHaveBeenCalledTimes(1)
  })

  it('reports a missing scan after a valid intent finds no row', async () => {
    mocks.cookie = signScanClaimIntent({
      scanId, lang: 'en', returnPath: `/en/result/${scanId}?claim=1`,
      attemptId: '44444444-4444-4444-8444-444444444444',
    })
    mocks.readScan.mockResolvedValue(null)
    expect((await renderPage(scanId)).scanState).toBe('missing')
  })

  it('routes an owner of a linked scan directly to that brand workspace', async () => {
    mocks.readScan.mockResolvedValue({ clientId, domain: 'testbrand.com', industry: 'technology', region: 'HK' })
    await expect(renderPage(scanId)).rejects.toThrow(`redirect:/en/dashboard/${clientId}?step=overview&scanId=${scanId}`)
  })

  it('passes only a server-verified progress association to a resumed draft', async () => {
    mocks.readScan.mockResolvedValue({ clientId: null, domain: 'testbrand.com', industry: 'technology', region: 'HK' })
    mocks.verified.mockResolvedValue({ clientId, scanId })
    const props = await renderPage(scanId)
    expect(mocks.verified).toHaveBeenCalledWith({ accountId: 'synthetic-account' }, scanId)
    expect(props).toMatchObject({ continuity: true, verifiedClientId: clientId, verifiedScanId: scanId })
  })

  it('restores the previous onboarding presentation when the flag is off', async () => {
    vi.stubEnv('FEATURE_ACTIVATION_CONTINUITY', '0')
    mocks.readScan.mockResolvedValue({ clientId, domain: 'testbrand.com', industry: 'technology', region: 'HK' })
    const props = await renderPage(scanId)
    expect(props).toMatchObject({ continuity: false, scanState: undefined, initialDomain: 'testbrand.com', initialBrand: '' })
    expect(mocks.verified).not.toHaveBeenCalled()
    expect(props.verifiedClientId).toBeUndefined()
  })

  it('degrades to blank fields, not a thrown error, when the lookup fails', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    mocks.readScan.mockRejectedValue(new Error('connection terminated'))

    const props = await renderPage(scanId)

    expect(props).toMatchObject({
      scanId,
      scanState: 'unavailable',
      initialBrand: '',
      initialDomain: '',
      initialIndustry: '',
      initialRegion: '',
    })
    expect(consoleError).toHaveBeenCalled()
    consoleError.mockRestore()
  })
})
