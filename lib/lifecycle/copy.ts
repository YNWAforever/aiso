import {
  isLifecycleLocale,
  LIFECYCLE_LOCALES,
  type LifecycleLocale,
  type LifecycleTouchpoint,
// @ts-expect-error -- plain-node consumers import this module directly
} from './contract.ts'

export type LifecycleCopyTemplate = {
  subject: string
  body: string
  actionLabel: string
}

export const LIFECYCLE_COPY_PLACEHOLDERS: Readonly<Record<LifecycleTouchpoint, readonly string[]>> = {
  weekly_next_move: ['brandName'],
  monthly_close: ['brandName', 'month'],
  approval_nudge: ['title'],
  delivery_nudge: ['title'],
}

export const LIFECYCLE_COPY_VALUE_LIMITS = {
  brandName: 120,
  month: 7,
  title: 160,
} as const

const LIFECYCLE_COPY_MONTH_RE = /^([1-9]\d{3})-(0[1-9]|1[0-2])$/
const LIFECYCLE_COPY_CONTROL_RE = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/
const LIFECYCLE_COPY_LINK_RE = /(?:[a-z][a-z0-9+.-]*:\/\/|www\.|(?:^|[^a-z0-9])(?:mailto|javascript|data):)/i

/** Plain-text bilingual templates; no HTML or links are embedded. */
export const LIFECYCLE_COPY: Readonly<Record<LifecycleTouchpoint, Readonly<Record<LifecycleLocale, LifecycleCopyTemplate>>>> = {
  weekly_next_move: {
    en: {
      subject: 'Your next move in Fimmick AISO',
      body: 'One next move is ready for {brandName}.',
      actionLabel: 'Open next move',
    },
    'zh-HK': {
      subject: '你在 Fimmick AISO 的下一步',
      body: '{brandName} 有一項下一步行動。',
      actionLabel: '開啟下一步',
    },
  },
  monthly_close: {
    en: {
      subject: 'Monthly close needs attention',
      body: '{brandName} · {month} close is ready for your next step.',
      actionLabel: 'Open monthly close',
    },
    'zh-HK': {
      subject: '月度結算需要處理',
      body: '{brandName} · {month} 月度結算等待你的下一步。',
      actionLabel: '開啟月度結算',
    },
  },
  approval_nudge: {
    en: {
      subject: 'A submitted change is waiting for review',
      body: '{title} is waiting for a decision.',
      actionLabel: 'Review submitted change',
    },
    'zh-HK': {
      subject: '有一項已提交的變更等待審閱',
      body: '「{title}」正等待決定。',
      actionLabel: '審閱已提交的變更',
    },
  },
  delivery_nudge: {
    en: {
      subject: 'Approved work is not yet delivered',
      body: '{title} is approved and waiting for delivery.',
      actionLabel: 'Open delivery',
    },
    'zh-HK': {
      subject: '已批准的變更等待交付',
      body: '「{title}」已獲批准，等待交付。',
      actionLabel: '開啟交付',
    },
  },
}

export function normalizeLifecycleCopyValue(key: string, value: unknown): string {
  if (typeof value !== 'string') throw new Error('MISSING_LIFECYCLE_COPY_VALUE')
  if (LIFECYCLE_COPY_CONTROL_RE.test(value)) throw new Error('INVALID_LIFECYCLE_COPY_VALUE')
  const normalized = value.trim()
  if (!normalized) throw new Error('MISSING_LIFECYCLE_COPY_VALUE')
  const limit = LIFECYCLE_COPY_VALUE_LIMITS[key as keyof typeof LIFECYCLE_COPY_VALUE_LIMITS]
  if (!limit || [...normalized].length > limit || LIFECYCLE_COPY_LINK_RE.test(normalized)
    || (key === 'month' && !LIFECYCLE_COPY_MONTH_RE.test(normalized))) {
    throw new Error('INVALID_LIFECYCLE_COPY_VALUE')
  }
  return normalized
}

export function renderLifecycleCopy(
  touchpoint: LifecycleTouchpoint,
  locale: LifecycleLocale,
  values: Record<string, string>,
): LifecycleCopyTemplate {
  if (!isLifecycleLocale(locale)) throw new Error('INVALID_LIFECYCLE_LOCALE')
  const template = LIFECYCLE_COPY[touchpoint]
  if (!template) throw new Error('INVALID_LIFECYCLE_TOUCHPOINT')
  const required = LIFECYCLE_COPY_PLACEHOLDERS[touchpoint]
  const normalized = Object.fromEntries(required.map(key => [key, normalizeLifecycleCopyValue(key, values[key])]))
  const render = (text: string) => text.replace(/\{([A-Za-z]\w*)\}/g, (_, key: string) => {
    if (!(required as readonly string[]).includes(key)) throw new Error('INVALID_LIFECYCLE_COPY_PLACEHOLDER')
    return normalized[key]!
  })
  return {
    subject: render(template[locale].subject),
    body: render(template[locale].body),
    actionLabel: render(template[locale].actionLabel),
  }
}

export { LIFECYCLE_LOCALES }
