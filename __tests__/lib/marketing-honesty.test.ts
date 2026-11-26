import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { MARKETING_ASSISTANTS, getMarketingAssistantList } from '@/lib/marketing/platforms'
import { GET as getLlmsTxt } from '@/app/llms.txt/route'
import en from '@/messages/en.json'
import zh from '@/messages/zh-HK.json'

const marketingEn = JSON.stringify({
  landing: en.landing,
  seo: en.seo,
  publicPages: en.publicPages,
  pricing: en.pricing,
  scanPage: en.scanPage,
  methodologyPage: en.methodologyPage,
  sampleReport: en.sampleReport,
  navFooter: en.nav.footer_blurb,
  heroDemo: en.visuals.heroDemo,
})
const marketingZh = JSON.stringify({
  landing: zh.landing,
  seo: zh.seo,
  publicPages: zh.publicPages,
  pricing: zh.pricing,
  scanPage: zh.scanPage,
  methodologyPage: zh.methodologyPage,
  sampleReport: zh.sampleReport,
  navFooter: zh.nav.footer_blurb,
  heroDemo: zh.visuals.heroDemo,
})


describe('marketing assistant list', () => {
  it('lists only assistants that weekly Pulse already budgets, without Google AI or AIO', () => {
    expect([...MARKETING_ASSISTANTS]).toEqual(['ChatGPT', 'Perplexity', 'Claude', 'Gemini'])
    expect(MARKETING_ASSISTANTS).not.toContain('Google AI')
    expect(getMarketingAssistantList('en')).toMatch(/ChatGPT/)
    expect(getMarketingAssistantList('zh-HK')).toMatch(/ChatGPT/)
  })
})

describe('marketing honesty', () => {
  it('does not promise weekly Google AI Overviews on marketing surfaces', () => {
    for (const blob of [marketingEn, marketingZh]) {
      expect(blob).not.toMatch(/Google AI Overviews|Google AI 概覽|weekly Google AI/i)
    }
  })

  it('does not use the ambiguous standalone platform name “Google AI” on marketing surfaces', () => {
    expect(marketingEn).not.toMatch(/Google AI/)
    expect(marketingZh).not.toMatch(/Google AI/)
  })

  it('does not sell white-label / agency branding on the Pro client-report row', () => {
    expect(en.pricing.row_client_report).not.toMatch(/agency branding|white-?label/i)
    expect(zh.pricing.row_client_report).not.toMatch(/Agency 品牌|白標/i)
  })

  it('keeps weekly monitoring as a labelled pricing row', () => {
    expect(en.pricing.row_monitoring).toMatch(/weekly monitoring/i)
    expect(zh.pricing.row_monitoring).toMatch(/每週監測/)
  })

  it('keeps the FAQ readiness qualifier and avoids quote or recommend claims in the hero subtitle', () => {
    expect(en.landing.faq.platforms_a).toMatch(/not live mentions/)
    expect(zh.landing.faq.platforms_a).toMatch(/而非實際提及/)
    expect(en.landing.hero.subtitle).not.toMatch(/quote|recommend/i)
    expect(zh.landing.hero.subtitle).not.toMatch(/引用|推薦/)
  })

  it('keeps EN and zh-HK marketing home meta equally informative about the free scan', () => {
    const enHas = /sign-?up|credit card|free scan/i.test(en.seo.home.description)
    const zhHas = /毋須註冊|免費掃描/.test(zh.seo.home.description)
    expect(enHas).toBe(zhHas)
  })
})


  it('does not advertise Google AI on llms.txt', async () => {
    const res = getLlmsTxt()
    const body = await res.text()
    expect(body).not.toMatch(/Google AI/)
    expect(body).toMatch(/ChatGPT/)
  })

describe('marketing share image', () => {
  it('registers an open graph image for marketing pages', () => {
    const seo = readFileSync(resolve('lib/seo.ts'), 'utf8')
    expect(seo).toMatch(/openGraph:[\s\S]*images/)
  })
})
