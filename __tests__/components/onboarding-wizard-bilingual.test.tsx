import { afterAll, describe, expect, it, vi } from 'vitest'
import { writeOnboardingFixture } from './onboarding-fixture-writer'
import { renderToStaticMarkup } from 'react-dom/server'
import { OnboardingWizard } from '@/components/onboarding/OnboardingWizard'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {}, replace: () => {} }) }))
afterAll(writeOnboardingFixture)

/**
 * The first-run wizard, in both languages and at a phone's width.
 *
 * This surface had no render coverage while nothing linked to it. Now the
 * portfolio's empty state does, and its copy lives in two in-file constants
 * (`COPY_EN` / `COPY_ZH_HK`) rather than in `messages/*.json` — so
 * `message-catalogue-parity.test.ts` does not see it, and never did. A missing
 * Chinese string here would fall back to English silently, on the very first
 * screen a new owner sees.
 */

const LANGS = ['en', 'zh-HK'] as const

const render = (lang: (typeof LANGS)[number], props: Record<string, unknown> = {}) =>
  renderToStaticMarkup(
    <OnboardingWizard
      lang={lang}
      scanId="scan-abc"
      initialBrand=""
      initialDomain=""
      initialIndustry=""
      initialRegion=""
      {...props}
    />,
  )

describe('the onboarding wizard renders in both languages', () => {
  it.each(LANGS)('offers website assistance without removing manual setup (%s)', lang => {
    const markup = render(lang)
    expect(markup).toContain('brand-assist-url')
    expect(markup).toContain('brand-assist-language')
    expect(markup).toContain('brand-assist-market')
    expect(markup).toContain('onboarding-brand')
  })
  it.each(LANGS)('renders step one (%s)', lang => {
    const markup = render(lang)

    expect(markup).toContain('onboarding-brand')
    expect(markup.length).toBeGreaterThan(200)
  })
  it.each(LANGS)('confirms the scanned website with an edit control before skipping the site step (%s)', lang => {
    const markup = render(lang, { initialDomain: 'example.hk', scanState: 'available' })
    expect(markup).toContain('onboarding-brand')
    expect(markup).not.toContain('id="onboarding-domain"')
    expect(markup).toContain('example.hk')
    expect(markup).toContain(lang === 'en' ? 'Edit website' : '修改網站')
    expect(markup).not.toContain('value="Example Brand"')
  })
  it.each(LANGS)('does not present an unavailable scan as a confirmed website (%s)', lang => {
    const markup = render(lang, { initialDomain: 'example.hk', scanState: 'unavailable' })
    expect(markup).not.toContain('example.hk')
    expect(markup).not.toContain(lang === 'en' ? 'Edit website' : '修改網站')
  })

  it('says different things in each language', () => {
    // Byte-identical renders would mean one copy constant is answering for both,
    // which is precisely what a silent English fallback looks like.
    expect(render('en')).not.toBe(render('zh-HK'))
  })

  it('does not leak the English step-one heading into the Chinese render', () => {
    // Matched without the apostrophe: React escapes it to `&#x27;`, so the
    // literal string never appears in the markup in either language.
    expect(render('en')).toContain('your brand name?')
    expect(render('zh-HK')).not.toContain('your brand name?')
  })

  it.each(LANGS)('gives every control a touch-sized target (%s)', lang => {
    const markup = render(lang)
    const controls = markup.match(/<(button|input|select|a)\b[^>]*>/g) ?? []
    const tooSmall = controls.filter(control => {
      if (control.includes('type="hidden"')) return false
      if (control.includes('sr-only')) return false // the skip link, visible only on focus
      return !/min-h-1[124]|h-1[124]|py-[3-9]|min-h-\[4[0-9]px\]/.test(control)
    })

    expect(tooSmall, `controls without a touch-sized height:\n${tooSmall.join('\n')}`).toEqual([])
  })
})
