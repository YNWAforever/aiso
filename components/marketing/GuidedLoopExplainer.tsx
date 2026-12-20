import Link from 'next/link'
import { getTranslations } from 'next-intl/server'
import { Activity, Lightbulb, LineChart, Send, Wrench } from 'lucide-react'

const STAGES = [
  { key: 'monitor', href: '/sample-report', Icon: Activity },
  { key: 'decide', href: '/scan', Icon: Lightbulb },
  { key: 'act', href: '/pricing', Icon: Wrench },
  { key: 'deliver', href: '/how-it-works', Icon: Send },
  { key: 'measure', href: '/sample-report', Icon: LineChart },
] as const

export async function GuidedLoopExplainer({ lang, id = 'guided-loop', compact = false }: {
  lang: string
  id?: string
  compact?: boolean
}) {
  const t = await getTranslations({ locale: lang, namespace: 'operatingLoop' })
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="mx-auto max-w-6xl scroll-mt-4 px-4 py-10 sm:px-6">
      <div className="max-w-2xl">
        <h2 id={`${id}-title`} className="text-2xl font-black tracking-tight text-foreground sm:text-3xl">
          {t('acquisition.loop.title')}
        </h2>
        {!compact && <p className="mt-2 text-sm leading-6 text-muted-foreground">{t('acquisition.loop.intro')}</p>}
      </div>
      <ol className="mt-6 grid gap-3 sm:grid-cols-5">
        {STAGES.map(({ key, href, Icon }, index) => (
          <li key={key} className="min-w-0">
            <Link
              href={`/${lang}${href}`}
              className="flex h-full min-h-11 min-w-0 flex-col gap-2 rounded-2xl border border-border bg-card p-4 transition-colors hover:border-primary/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
            >
              <span className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.12em] text-muted-foreground">
                <span aria-hidden="true" className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary-accessible">{index + 1}</span>
                <Icon aria-hidden="true" className="size-4 text-primary-accessible" />
              </span>
              <span className="text-sm font-bold text-foreground">{t(`loop.stages.${key}`)}</span>
              {!compact && <span className="text-xs leading-5 text-muted-foreground">{t(`acquisition.loop.stages.${key}`)}</span>}
            </Link>
          </li>
        ))}
      </ol>
    </section>
  )
}
