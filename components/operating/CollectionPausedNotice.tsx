import Link from 'next/link'
import { PauseCircle } from 'lucide-react'
import { useTranslations } from 'next-intl'

export function CollectionPausedNotice({ lang, href }: { lang: string; href?: string }) {
  const t = useTranslations('operatingLoop.collectionPaused')
  const locale = lang === 'zh-HK' ? 'zh-HK' : 'en'
  return (
    <section lang={locale} aria-labelledby="collection-paused-title" className="min-w-0 rounded-2xl border border-border bg-card p-4 shadow-e1 sm:p-5">
      <div className="flex min-w-0 flex-wrap items-start gap-3">
        <PauseCircle aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-tone-info-fg" />
        <div className="min-w-0 flex-1 space-y-1">
          <h2 id="collection-paused-title" className="text-sm font-bold text-foreground">{t('title')}</h2>
          <p className="text-sm text-muted-foreground">{t('body')}</p>
          {href && (
            <Link href={href} className="inline-flex min-h-11 items-center text-sm font-semibold text-primary-accessible underline underline-offset-4">
              {t('action')}
            </Link>
          )}
        </div>
      </div>
    </section>
  )
}
