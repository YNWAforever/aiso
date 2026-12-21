'use client'

import Link from 'next/link'
import { useSearchParams } from 'next/navigation'

type Labels = Record<'en' | 'zh-HK', { console: string; dashboard: string }>

export function AdminNavigation({ labels }: { labels: Labels }) {
  const lang = useSearchParams().get('lang') === 'zh-HK' ? 'zh-HK' : 'en'
  const copy = labels[lang]
  return (
    <nav lang={lang} aria-label={copy.console} className="flex items-center gap-3 bg-slate-900 px-3 py-2 text-sm text-white sm:px-6">
      <Link className="inline-flex min-h-11 items-center gap-2" href={`/admin?lang=${lang}`}>
        <span className="font-black text-blue-300">AISO</span>
        <span className="hidden sm:inline">{copy.console}</span>
      </Link>
      <Link href={`/${lang}/dashboard`} className="ml-auto inline-flex min-h-11 items-center gap-2 text-slate-200 hover:text-white">
        <span aria-hidden="true">←</span>{copy.dashboard}
      </Link>
    </nav>
  )
}
