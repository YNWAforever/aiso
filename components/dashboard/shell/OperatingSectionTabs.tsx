'use client'

import Link from 'next/link'
import { usePathname, useSearchParams } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { Lock } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { buildOperatingNav, locateOperatingRoute, operatingBrandId } from '@/lib/operating-nav'
import type { NavFeatures } from '@/lib/dashboard-nav'
import { cn } from '@/lib/utils'
import { resolveGuidedShellMode, type GuidedShellScope } from '@/lib/operating-loop/scope'

export function OperatingSectionTabs({ lang, brands, features, guided = true, guidedScope }: {
  lang: string
  brands: readonly { id: string }[] | null
  features: NavFeatures
  guided?: boolean
  guidedScope?: GuidedShellScope | null
}) {
  const pathname = usePathname() ?? ''
  const mode = resolveGuidedShellMode(guidedScope, pathname, { guided, smeCopilot: false })
  const query = useSearchParams()
  const t = useTranslations('dashboard')
  const scroller = useRef<HTMLElement>(null)
  const here = locateOperatingRoute(pathname, query)
  const clientId = operatingBrandId(pathname, query, brands)
  const scanId = here.item === 'results' && pathname.includes('/result/') ? pathname.split('/').at(-1) : query.get('scanId')
  const section = buildOperatingNav({ lang, clientId, features, scanId }).find(item => item.key === here.section)
  const queryString = query.toString()
  useEffect(() => {
    const bar = scroller.current
    const current = bar?.querySelector('a[aria-current="page"]')
    if (!bar || !current) return
    const bounds = bar.getBoundingClientRect()
    const link = current.getBoundingClientRect()
    if (link.right > bounds.right) bar.scrollLeft += link.right - bounds.right + 12
    else if (link.left < bounds.left) bar.scrollLeft -= bounds.left - link.left + 12
  }, [pathname, queryString])
  if (!mode.guided || !section?.items.length || here.item === 'assistant') return null
  return <nav ref={scroller} aria-label={t(section.labelKey)} className="min-w-0 shrink-0 overflow-x-auto border-b border-border bg-background print:hidden">
    <ul className="mx-auto flex w-max min-w-full max-w-6xl gap-1 px-4 py-1.5 text-sm">
      {section.items.map(item => <li key={item.key}>
        <Link href={item.href} aria-current={item.key === here.item ? 'page' : undefined} className={cn(
          'inline-flex min-h-11 items-center gap-1.5 whitespace-nowrap rounded-lg px-3 font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary',
          item.key === here.item ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-secondary hover:text-foreground',
        )}>
          {t(item.labelKey)}
          {item.locked && <Lock className="size-3" aria-label={t('plan_required')} />}
          {item.badge && <span className="text-xs">{item.badge}</span>}
        </Link>
      </li>)}
    </ul>
  </nav>
}
