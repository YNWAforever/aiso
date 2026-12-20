'use client'

import Link from 'next/link'
import { useEffect, useRef } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import { useParams, usePathname, useSearchParams } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { Brain, FileText, Home, Languages, Radio, Settings2, Wrench, X, type LucideIcon } from 'lucide-react'
import type { CommercialEntitlement } from '@/lib/tier'
import { ThemeToggle } from '@/components/dashboard/ThemeToggle'
import { buildOperatingNav, locateOperatingRoute, operatingBrandId, operatingScanId, type OperatingSection } from '@/lib/operating-nav'
import { useDashboardMobileNav } from '@/components/dashboard/shell/dashboard-shell-context'
import { cn } from '@/lib/utils'
import { Wordmark } from '@/components/brand/Wordmark'

const SECTION_ICONS: Record<OperatingSection, LucideIcon> = {
  home: Home,
  monitor: Radio,
  actions: Wrench,
  reports: FileText,
  account: Settings2,
}

type Props = {
  entitlement: CommercialEntitlement
  /** The account's active brands; null when the list could not be read. */
  brands?: readonly { id: string }[] | null
}

/**
 * One customer destination rail. Section tabs in OperatingSectionTabs navigate
 * inside the active destination; the account controls live in TopBar.
 */
export function DashboardSidebar({ entitlement, brands = null }: Props) {
  const t = useTranslations('dashboard')
  const conversation = useTranslations('conversationStudio')
  const { open: mobileNavOpen, close: closeMobileNav } = useDashboardMobileNav()
  const closeButton = useRef<HTMLButtonElement>(null)
  const wasOpen = useRef(false)
  useEffect(() => {
    if (mobileNavOpen) {
      wasOpen.current = true
      closeButton.current?.focus()
    } else if (wasOpen.current) {
      wasOpen.current = false
      document.getElementById('dashboard-mobile-nav-toggle')?.focus()
    }
  }, [mobileNavOpen])
  const params = useParams<{ lang: string }>()
  const searchParams = useSearchParams()
  const pathname = usePathname() ?? ''
  const lang = params?.lang ?? 'en'
  const query = searchParams ?? new URLSearchParams()
  const clientId = operatingBrandId(pathname, query, brands)
  const scanId = operatingScanId(pathname, query)
  const nav = buildOperatingNav({ lang, clientId, features: entitlement.features, scanId })
  const here = locateOperatingRoute(pathname, query)
  const otherLang = lang === 'en' ? 'zh-HK' : 'en'
  const pathWithoutLang = pathname.replace(new RegExp(`^/${lang}(?=/|$)`), '')
  const otherLanguageHref = `/${otherLang}${pathWithoutLang || '/dashboard'}${query.size ? `?${query}` : ''}`

  const content = <>
      <div className="flex min-h-14 shrink-0 items-center justify-between gap-2 border-b border-border px-5 py-2">
        <Link href={`/${lang}/dashboard`} onClick={closeMobileNav} className="flex min-h-11 items-center gap-2.5">
          <div className="size-7 rounded-lg bg-primary flex items-center justify-center shadow-sm">
            <Brain className="size-4 text-primary-foreground" aria-hidden="true" />
          </div>
          <Wordmark className="font-black text-foreground text-sm" accentClassName="text-primary-accessible" />
        </Link>
        <button ref={closeButton} type="button" onClick={closeMobileNav} aria-label={t('shell.close_navigation')} className="inline-flex size-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-secondary hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary md:hidden">
          <X aria-hidden="true" className="size-5" />
        </button>
      </div>

      <div id="workspace-sidebar-navigation" className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto overscroll-contain">
        <nav aria-label={t('workspace_navigation')} className="flex-1 space-y-1 px-3 py-4">
          {nav.map(section => {
            const Icon = SECTION_ICONS[section.key]
            const current = here.section === section.key
            return <Link
              key={section.key}
              href={section.href}
              aria-current={current ? 'page' : undefined}
              onClick={closeMobileNav}
              className={cn(
                'flex min-h-11 items-center gap-3 rounded-xl px-3 py-2 transition-colors duration-150',
                current ? 'bg-primary text-primary-foreground shadow-sm' : 'text-muted-foreground hover:bg-secondary hover:text-foreground',
              )}
            >
              <Icon className="size-4 shrink-0" aria-hidden="true" />
              <span className="min-w-0 flex-1 text-sm font-semibold">{t(section.labelKey)}</span>
            </Link>
          })}
        </nav>

        <div className="space-y-1 border-t border-border px-3 py-2">
          <ThemeToggle />
          <Link href={otherLanguageHref} hrefLang={otherLang} onClick={closeMobileNav} className="flex min-h-11 items-center gap-2 rounded-lg px-3 py-2 text-sm text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
            <Languages aria-hidden="true" className="size-4" />{conversation('otherLanguage')}
          </Link>
        </div>

        <details className="border-t border-border px-4 py-2 text-sm sm:hidden">
          <summary className="min-h-11 cursor-pointer py-3 font-semibold text-foreground">{t('shell.help')}</summary>
          <div className="flex flex-col pb-2">
            <Link href={`/${lang}/methodology`} onClick={closeMobileNav} className="flex min-h-11 items-center text-muted-foreground hover:text-foreground">{t('shell.help_methodology')}</Link>
            <Link href={`/${lang}/sample-report`} onClick={closeMobileNav} className="flex min-h-11 items-center text-muted-foreground hover:text-foreground">{t('shell.help_sample')}</Link>
            <Link href={`/${lang}/contact`} onClick={closeMobileNav} className="flex min-h-11 items-center text-muted-foreground hover:text-foreground">{t('shell.help_contact')}</Link>
          </div>
        </details>
      </div>
    </>

  if (!mobileNavOpen) return <aside id="dashboard-sidebar" className="hidden shrink-0 flex-col border-r border-border bg-card md:flex md:w-60 print:hidden">
    {content}
  </aside>
  return <Dialog.Root open onOpenChange={closeMobileNav}>
    <Dialog.Portal>
      <Dialog.Overlay className="fixed inset-0 z-40 bg-neutral-12/40" />
      <Dialog.Content
        className="fixed inset-y-0 left-0 z-50 w-72 max-w-[88vw]"
        aria-describedby={undefined}
        onOpenAutoFocus={event => {
          event.preventDefault()
          closeButton.current?.focus()
        }}
      >
        <Dialog.Title className="sr-only">{t('workspace_navigation')}</Dialog.Title>
        <aside id="dashboard-sidebar" className="flex h-full flex-col border-r border-border bg-card shadow-e3">
          {content}
        </aside>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>
}
