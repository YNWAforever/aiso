import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createTranslator } from 'next-intl'
import { buildPricingAllowanceProjection, PLAN_CATALOG } from '@/lib/plans/catalog'
import { PRODUCT_FACTS, getLocalizedProductFacts } from '@/lib/product-facts'
import enMessages from '@/messages/en.json'
import zhMessages from '@/messages/zh-HK.json'

describe('PRODUCT_FACTS', () => {
  // "Everywhere" here means in-app product facts, dashboard, and upsell copy.
  // Public marketing surfaces use MARKETING_ASSISTANTS in lib/marketing/platforms.ts instead.
  it('uses the approved five-platform claim everywhere', () => {
    expect(PRODUCT_FACTS.platforms).toEqual([
      'ChatGPT',
      'Google AI',
      'Perplexity',
      'Claude',
      'Gemini',
    ])
    expect(PRODUCT_FACTS.platforms).toHaveLength(5)
  })

  it('defines the core Fix Pack without marketing drift', () => {
    expect(PRODUCT_FACTS.fixPack).toEqual([
      'llms.txt',
      'robots.txt patch',
      'FAQ JSON-LD',
    ])
  })

  it('keeps critical English and Hong Kong Chinese facts aligned', () => {
    const en = getLocalizedProductFacts('en')
    const zh = getLocalizedProductFacts('zh-HK')
    expect(en.platformCount).toBe(zh.platformCount)
    expect(en.checkCount).toBe(zh.checkCount)
    expect(en.fixPack).toEqual(zh.fixPack)
  })

  it('keeps pricing Fix Pack claims exact in both locales', () => {
    expect(enMessages.pricing.row_fixpack).toBe(
      'Fix Pack (llms.txt · robots.txt patch · FAQ JSON-LD)',
    )
    expect(zhMessages.pricing.row_fixpack).toBe(
      '修復包（llms.txt · robots.txt 修補檔 · FAQ JSON-LD）',
    )
  })

  it('describes the released report as an agency-branded online report in both locales', () => {
    expect(enMessages.pricing.row_client_report).toBe(
      'Online client report with your agency branding',
    )
    expect(zhMessages.pricing.row_client_report).toBe(
      '具備你嘅 Agency 品牌設定嘅網上客戶報告',
    )
    expect(enMessages.pricing.row_client_report).not.toMatch(/pdf|white[- ]label|AISO/i)
    expect(zhMessages.pricing.row_client_report).not.toMatch(/PDF|白標|AISO/i)
  })

  it('uses the approved platform list in conversion and dashboard copy', () => {
    expect(enMessages.upsell.body).toBe(
      'See your Share of Voice across ChatGPT, Google AI, Perplexity, Claude, and Gemini — automatically.',
    )
    expect(zhMessages.upsell.body).toBe(
      '自動監測你在 ChatGPT、Google AI、Perplexity、Claude 及 Gemini 的品牌佔有率。',
    )
    expect(enMessages.dashboard.add_first_brand_body).toBe(
      'Track your Share of Voice across ChatGPT, Google AI, Perplexity, Claude, and Gemini. Each brand gets a full diagnostic dashboard with 20 AI readiness checks and agent analysis.',
    )
    expect(zhMessages.dashboard.add_first_brand_body).toBe(
      '追蹤你在 ChatGPT、Google AI、Perplexity、Claude 及 Gemini 的聲音份額。每個品牌都有完整診斷儀表板，包含 20 項 AI 就緒檢查及代理分析。',
    )
  })

  it('separates website draft recommendations from measured visibility and comparable observations', () => {
    expect(enMessages.dashboard.step_improve_body).toContain('saved website checks')
    expect(enMessages.dashboard.step_improve_body).toContain('do not establish')
    expect(enMessages.dashboard.step_improve_locked).toContain('comparisons require compatible observations')
    expect(zhMessages.dashboard.step_improve_body).toContain('逐項對照來源證據覆核')
    expect(zhMessages.dashboard.step_improve_body).toContain('不能據此判定')
    expect(zhMessages.dashboard.step_improve_locked).toContain('只有相容的觀測結果才可作比較')
    for (const copy of [enMessages.dashboard.step_improve_body,enMessages.dashboard.step_improve_locked,zhMessages.dashboard.step_improve_body,zhMessages.dashboard.step_improve_locked]) {
      expect(copy).not.toMatch(/GPT-4o|platform-specific|before-and-after metrics|平台專屬建議|前後對比指標/)
    }
  })

  it('does not advertise six tracked platforms', () => {
    expect(JSON.stringify(enMessages)).not.toMatch(/6 AI platforms|6 AI Platforms/)
    expect(JSON.stringify(zhMessages)).not.toMatch(/6 個 AI 平台/)
  })

  it('distinguishes the free account from paid subscriptions', () => {
    expect(enMessages.pricing.faq_4_a).not.toMatch(/Starter plan is permanently free/i)
    expect(zhMessages.pricing.faq_4_a).not.toMatch(/入門版永久免費/)
    expect(enMessages.pricing.free_account_body).toMatch(/saved scan/i)
    expect(enMessages.pricing.free_account_body).toMatch(/owned report/i)
    expect(enMessages.pricing.free_account_body).toMatch(/no (credit )?card/i)
    expect(zhMessages.pricing.free_account_body).toContain('儲存掃描')
    expect(zhMessages.pricing.free_account_body).toContain('專屬報告')
    expect(zhMessages.pricing.free_account_body).toContain('無需信用卡')
  })

  it.each([
    ['en', enMessages],
    ['zh-HK', zhMessages],
  ] as const)('keeps Basic and free-account scan allowances consistent in %s', (locale, messages) => {
    const translate = createTranslator({ locale, messages, namespace: 'pricing' })
    const basic = buildPricingAllowanceProjection(
      'basic',
      (key, values) => translate(key as never, values as never),
    )
    const faq = translate('faq_1_a', {
      basicScans: basic.scans,
      proScans: '',
      enterpriseScans: '',
    })

    expect(basic.scans).toContain(String(PLAN_CATALOG.basic.monthlyScanLimit))
    expect(faq).toContain(basic.scans)
    expect(messages.pricing.faq_4_a).toMatch(locale === 'en' ? /first scan/i : /首次掃描/)
  })
  it('uses the core Fix Pack outputs in the public promise', () => {
    const englishCopy = enMessages.home.cta_bottom_body + ' ' + enMessages.pricing.bottom_body
    const chineseCopy = zhMessages.home.cta_bottom_body + ' ' + zhMessages.pricing.bottom_body
    for (const item of PRODUCT_FACTS.fixPack) {
      expect(englishCopy).toContain(item)
      expect(chineseCopy).toContain(item)
    }
  })

  it('keeps the pricing interaction contract accessible', () => {
    const source = readFileSync(resolve(process.cwd(), 'app/[lang]/(marketing)/pricing/page.tsx'), 'utf8')
    expect(source).not.toContain('role="switch"')
    expect(source).not.toMatch(/\bannual\b/i)
    expect(source).toContain('min-h-11')
    expect(source).toContain('transition-colors')
    expect(source).toContain('role="alert"')
    expect(source).toContain('overflow-x-auto')
    expect(source).toContain('table-fixed')
    expect(source).toContain("aria-label={t('comparison_label')}")
    expect(source).not.toContain('scale-[1.02]')
    expect(source).not.toContain("`${t('coming_soon')}: ${t('row_client_report')}`")
    expect(source).not.toContain("t('row_pdf')")
  })


  it('defines the complete client-report browser contract', () => {
    const source = readFileSync(resolve(process.cwd(), 'e2e/client-reports.spec.ts'), 'utf8')

    for (const contract of [
      'eligible scan CTA',
      'ineligible scan CTA',
      'branding save and initials fallback',
      'baseline draft',
      'comparable draft with improvement and regression',
      'AI failure preserves editable deterministic summary',
      'manual edit, preview, first publish, copy, and open',
      'newer draft leaves published version unchanged',
      'publish update changes public content',
      'counters and contact redirect',
      'rotate and revoke invalidate old links',
      'invalid public link is a neutral 404',
      'Free and Basic API denial and upgrade state',
      'keyboard focus, live announcements, and target sizes',
      'no console errors or horizontal overflow',
      'client payload excludes private fields and secrets',
    ]) {
      expect(source).toContain(contract)
    }

    expect(source).toContain("['en', 'zh-HK']")
    expect(source).toContain('width: 375, height: 812')
    expect(source).toContain('width: 1440, height: 900')
    expect(source).toContain('const redirectPromise = publicPage.waitForResponse')
    expect(source).toContain('await contactLink.click()')
    expect(source).not.toContain('const redirect = await context.request.get(new URL(contactHref!')
  })

  it('keeps both E2E roots discoverable by the repository Playwright config', () => {
    const source = readFileSync(resolve(process.cwd(), 'playwright.config.ts'), 'utf8')
    expect(source).toContain("testDir: '.'")
    expect(source).toContain("'tests/e2e/**/*.spec.ts'")
    expect(source).toContain("'e2e/**/*.spec.ts'")
    // Whether the `mobile` project actually excludes the root e2e/ tree (as
    // opposed to merely appearing to, per the config text) is asserted
    // behaviourally in __tests__/config/playwright-projects.test.ts, by
    // asking Playwright's own project resolution rather than pattern-matching
    // the config source. A previous version of this test required the exact
    // string `testIgnore: [...testIgnore, 'e2e/**/*.spec.ts'` here -- which
    // was precisely the bug: that testIgnore pattern matches the ABSOLUTE
    // path, so it also excluded every spec under tests/e2e/, and the
    // `mobile` project discovered zero tests for its entire existence while
    // this assertion passed the whole time.
  })

  it('exposes the pricing comparison as a semantic table', () => {
    const source = readFileSync(resolve(process.cwd(), 'app/[lang]/(marketing)/pricing/page.tsx'), 'utf8')
    expect(source).toContain('<table')
    expect(source).toContain('<thead>')
    expect(source).toContain('<tbody>')
    expect(source).toContain('scope="col"')
    expect(source).toContain('scope="row"')
    expect(source).toContain('<td')
    expect(source).toContain('className="sr-only"')
    expect(enMessages.pricing.included).toBe('Included')
    expect(enMessages.pricing.not_included).toBe('Not included')
    expect(zhMessages.pricing.included).toBe('包括')
    expect(zhMessages.pricing.not_included).toBe('不包括')
  })

})
