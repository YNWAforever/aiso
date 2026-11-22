const ZH = 'zh-HK'

export const MARKETING_ASSISTANTS = ['ChatGPT', 'Perplexity', 'Claude', 'Gemini'] as const

export function getMarketingAssistantList(locale: string): string {
  const lang = locale === ZH ? 'zh-HK' : 'en'
  return new Intl.ListFormat(lang, { style: 'long', type: 'conjunction' }).format(MARKETING_ASSISTANTS)
}
