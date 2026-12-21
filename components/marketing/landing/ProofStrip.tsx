import { useTranslations } from 'next-intl'
import { PRODUCT_FACTS } from '@/lib/product-facts'
import { MARKETING_ASSISTANTS } from '@/lib/marketing/platforms'

/**
 * Product facts, not traffic numbers: every figure here is a property of the
 * product (decision 2026-10-22). AI platforms are named, not shown as logos,
 * until logo use is cleared.
 */
export function ProofStrip() {
  const t = useTranslations('landing.proof')
  const facts = [
    { value: String(PRODUCT_FACTS.checkCount), label: t('checks') },
    { value: '3', label: t('areas') },
    { value: String(PRODUCT_FACTS.scoreMaximum), label: t('points') },
    { value: String(MARKETING_ASSISTANTS.length), label: t('platforms') },
  ]
  return (
    <section aria-label={t('label')} className="min-w-0 border-b border-border bg-card py-8">
      <div className="mx-auto flex min-w-0 max-w-6xl flex-col gap-6 px-4 sm:px-6 lg:flex-row lg:items-center lg:justify-between">
        <dl className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(9rem,100%),1fr))] gap-x-8 gap-y-4">
          {facts.map(fact => (
            <div key={fact.label} className="flex min-w-0 flex-col">
              <dt className="order-2 min-w-0 text-sm text-muted-foreground">{fact.label}</dt>
              <dd className="order-1 text-3xl font-black tabular-nums text-foreground">{fact.value}</dd>
            </div>
          ))}
        </dl>
        <ul aria-label={t('platforms_list')} className="flex min-w-0 max-w-full flex-wrap gap-2">
          {MARKETING_ASSISTANTS.map(platform => (
            <li key={platform} className="inline-flex min-w-0 max-w-full items-center gap-2 rounded-full border border-border bg-background px-3 py-1.5 text-sm font-semibold text-foreground">
              <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-primary" /><span className="min-w-0">{platform}</span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  )
}
