'use client'

import Link from 'next/link'
import { useEffect, useRef } from 'react'
import { useParams, usePathname, useSearchParams } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { smeSectionLabelKey, smeTabState } from '@/lib/sme-tabs'

/**
 * DashboardChrome renders these tabs for What AI says, Improve and Reports.
 */
export function SmeSectionTabs() {
  const pathname = usePathname() ?? ''
  const searchParams = useSearchParams()
  const params = useParams<{ lang?: string; clientId?: string; scanId?: string }>()
  const t = useTranslations('smeTabs')
  const scroller = useRef<HTMLElement>(null)
  const query = searchParams.toString()
  useEffect(() => {
    const bar = scroller.current
    const current = bar?.querySelector('a[aria-current="page"]')
    if (!bar || !current) return
    const bounds = bar.getBoundingClientRect()
    const link = current.getBoundingClientRect()
    if (link.right > bounds.right) bar.scrollLeft += link.right - bounds.right + 16
    else if (link.left < bounds.left) bar.scrollLeft -= bounds.left - link.left + 16
  }, [pathname, query])
  const lang = typeof params?.lang === 'string' ? params.lang : null
  const clientId = typeof params?.clientId === 'string' ? params.clientId : null
  if (!lang || !clientId) return null
  const prefix = `/${lang}/dashboard/${clientId}`
  if (pathname !== prefix && !pathname.startsWith(`${prefix}/`)) return null
  const segment = pathname.slice(prefix.length).replace(/^\//, '')
  const state = smeTabState({ base: prefix, segment, step: searchParams.get('step'), month: searchParams.get('m'),
    reportKind: searchParams.getAll('kind').length === 1 ? searchParams.get('kind') : null,
    scanId: params?.scanId ?? searchParams.get('scanId'), accountBase: `/${lang}/dashboard/this-month` })
  if (!state) return null
  return <nav ref={scroller} aria-label={t(smeSectionLabelKey(state.section))} tabIndex={0} className="sticky top-0 z-20 shrink-0 overflow-x-auto border-b border-border bg-background/95 backdrop-blur focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
    <ul className="mx-auto flex w-full max-w-6xl gap-1 px-4 py-2 text-sm sm:px-6">
      {state.tabs.map(tab => {
        const active = tab.id === state.active
        return <li key={tab.id}>
          <Link
            href={tab.href}
            aria-current={active ? 'page' : undefined}
            className={active
              ? 'inline-flex min-h-11 items-center whitespace-nowrap rounded-full bg-primary px-4 py-2 font-semibold text-primary-foreground no-underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2'
              : 'inline-flex min-h-11 items-center whitespace-nowrap rounded-full px-4 py-2 text-muted-foreground no-underline hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2'}
          >{t(tab.labelKey)}</Link>
        </li>
      })}
    </ul>
  </nav>
}
