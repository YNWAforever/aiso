'use client'

import Link from 'next/link'
import { useEffect, useRef } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import { useParams, usePathname, useSearchParams } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { LogOut, Wrench, Brain, Settings, Lock, LayoutDashboard, MessageSquare, ScanSearch, Radio, FileText, Settings2, Home, X, type LucideIcon } from 'lucide-react'
import { planDisplayName } from '@/lib/format/plan-name'
import type { CommercialEntitlement } from '@/lib/tier'
import { ThemeToggle } from '@/components/dashboard/ThemeToggle'
import { buildDashboardNav, isAccountTodayPath, locateDashboard, type SectionKey } from '@/lib/dashboard-nav'
import { buildOperatingNav, locateOperatingRoute, operatingBrandId } from '@/lib/operating-nav'
import { useDashboardMobileNav } from '@/components/dashboard/shell/dashboard-shell-context'
import { resolveGuidedShellMode, type GuidedShellScope } from '@/lib/operating-loop/scope'
import { cn } from '@/lib/utils'
import { Wordmark } from '@/components/brand/Wordmark'

const SECTION_ICONS: Record<SectionKey, LucideIcon> = {
  overview: LayoutDashboard, studio: MessageSquare, scan: ScanSearch, monitor: Radio, reports: FileText, settings: Settings2,
  today: Home, chat: MessageSquare, what_ai_says: Radio, improve: ScanSearch, account: Settings2,
  home: Home, actions: Wrench,
}

type Props = {
  profile: {
    display_name?: string | null
    /** Label fallback: profiles are provisioned without a display name. */
    email?: string | null
    is_admin?: boolean
  }
  entitlement: CommercialEntitlement
  /** The account’s only active brand, if the layout could establish one. */
  singleBrandId?: string
  /** Evaluated on the server; never read feature env vars in this component. */
  conversationStudio?: boolean
  /** Approved SME copilot IA: five destinations, account pages in the avatar menu. */
  smeCopilot?: boolean
  guided?: boolean
  guidedScope?: GuidedShellScope | null
  guidedBrands?: readonly { id: string }[] | null
}

/**
 * Five sections (lib/dashboard-nav.ts). In the legacy IA: Overview, Scan & Fix,
 * Monitor (hidden until Pulse is scheduled), Reports and Settings. In the SME
 * copilot IA: Today, Chat, What AI says, Improve and Reports — account pages
 * move to the top bar's avatar menu. The current section opens to show its
 * pages. A missing brand sends brand-only sections to the brand list; a plan
 * limit shows a lock but never blocks the link, because the page itself
 * carries the upgrade path.
 */
export function DashboardSidebar({ profile, entitlement, singleBrandId, conversationStudio = false, smeCopilot: smeCopilotProp = false, guided: guidedProp = false, guidedScope, guidedBrands = null }: Props) {
  const t = useTranslations('dashboard')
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
  const params = useParams<{ lang: string; clientId?: string; scanId?: string }>()
  const searchParams = useSearchParams()
  const pathname = usePathname()
  const lang = params?.lang ?? 'en'
  const resolved = resolveGuidedShellMode(guidedScope, pathname ?? '', { guided: guidedProp, smeCopilot: smeCopilotProp })
  const guided = resolved.guided
  const smeCopilot = resolved.smeCopilot
  const accountToday = isAccountTodayPath(lang, pathname, searchParams?.get('view') ?? null, smeCopilot)
  const clientId = guided ? operatingBrandId(pathname ?? '', searchParams, guidedBrands) : params?.clientId ?? (accountToday ? singleBrandId : undefined)
  const { plan, features } = entitlement
  const scanId = params?.scanId ?? searchParams?.get('scanId')
  const nav = (guided ? buildOperatingNav : buildDashboardNav)({ lang, clientId, features, scanId, conversationStudio, smeCopilot })
  const here = guided ? locateOperatingRoute(pathname ?? '', searchParams) : locateDashboard(pathname ?? '', clientId ? (searchParams?.get('step') ?? 'home') : null, smeCopilot)

  const navigation = (
    <aside id="dashboard-sidebar" className={cn(
      'shrink-0 flex-col border-r border-border bg-card print:hidden',
      mobileNavOpen ? 'flex h-full shadow-e3' : 'hidden md:flex md:w-60',
    )}>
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
            const inSection = here.section === section.key
            // The section page itself is current only when no item of it is. The
            // copilot has tabs inside the destination instead of sidebar children, so
            // the destination itself is always the current link there.
            const current = guided || smeCopilot ? inSection : inSection && (section.items.length === 0 || here.item === null || section.items.every(item => item.key !== here.item))
            return (
              <div key={section.key}>
                <Link
                  href={section.href}
                  aria-current={current ? 'page' : undefined}
                  onClick={closeMobileNav}
                  className={cn(
                    'flex min-h-11 items-center gap-3 rounded-xl px-3 py-2 transition-colors duration-150',
                    inSection ? 'bg-primary text-primary-foreground shadow-sm' : 'text-muted-foreground hover:bg-secondary hover:text-foreground',
                  )}
                >
                  <Icon className="size-4 shrink-0" aria-hidden="true" />
                  <span className="min-w-0 flex-1 text-sm font-semibold">{t(section.labelKey)}</span>
                </Link>
                {inSection && !guided && !smeCopilot && section.items.length > 0 && (
                  <ul className="mt-1 mb-2 ml-5 space-y-0.5 border-l border-border pl-3">
                    {section.items.map(item => {
                      const active = here.item === item.key
                      return (
                        <li key={item.key}>
                          <Link
                            href={item.href}
                            aria-current={active ? 'page' : undefined}
                            onClick={closeMobileNav}
                            className={cn(
                              'flex min-h-11 items-center gap-2 rounded-lg px-2 text-[13px] font-medium transition-colors duration-150',
                              active ? 'bg-secondary text-foreground' : 'text-muted-foreground hover:bg-secondary hover:text-foreground',
                            )}
                          >
                            <span className="min-w-0 flex-1 truncate">{t(item.labelKey)}</span>
                            {item.locked && <Lock className="size-3 shrink-0" aria-label={t('plan_required')} />}
                            {item.badge && <span className="shrink-0 rounded-full bg-primary/10 px-1.5 py-0.5 text-[10px] font-bold text-primary-accessible">{item.badge}</span>}
                          </Link>
                        </li>
                      )
                    })}
                  </ul>
                )}
              </div>
            )
          })}
        </nav>

        <div className="px-3 pb-2">
          <ThemeToggle />
        </div>

        {!guided && !smeCopilot && <div className="px-3 pb-3">
          <div className="rounded-xl border border-border bg-neutral-2 p-3">
            <div className="mb-1.5 flex items-center justify-between">
              <p className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground">{t('plan_label')}</p>
              <span className="rounded-md bg-primary/10 px-1.5 py-0.5 text-[10px] font-black text-primary-accessible">
                {planDisplayName(plan, lang)}
              </span>
            </div>
            <Link href={`/${lang}/dashboard/settings`} onClick={closeMobileNav}
              className="flex min-h-11 items-center gap-1 text-xs text-muted-foreground transition-colors hover:text-foreground">
              <Settings className="size-3" aria-hidden="true" /> {t('manage_plan')}
            </Link>
          </div>
        </div>}

        {!guided && !smeCopilot && <div className="border-t border-border px-3 pb-4 pt-2">
          <div className="flex items-center gap-2 px-2">
            <div className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary/10">
              <span className="text-[10px] font-bold text-primary-accessible">
                {(profile.display_name || profile.email || 'U')[0]?.toUpperCase()}
              </span>
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate text-[11px] font-medium text-foreground">{profile.display_name || profile.email || t('account_fallback')}</p>
              {/* The plan's display name, never the stored id ("pro"). */}
              <p className="text-[10px] text-muted-foreground">{planDisplayName(plan, lang)}</p>
            </div>
            {profile.is_admin && (
              <Link href={`/admin?lang=${lang}`} className="inline-flex size-11 items-center justify-center text-muted-foreground transition-colors hover:text-foreground" title={t('admin')} aria-label={t('admin')}>
                <Wrench size={13} aria-hidden="true" />
              </Link>
            )}
            <Link href={`/${lang}/auth/logout?next=${encodeURIComponent(`${pathname}${searchParams?.size ? `?${searchParams}` : ''}`)}`} className="inline-flex size-11 items-center justify-center text-muted-foreground transition-colors hover:text-destructive" title={t('sign_out')} aria-label={t('sign_out')}>
              <LogOut size={13} aria-hidden="true" />
            </Link>
          </div>
        </div>}
      <details className="border-t border-border px-4 py-2 text-sm sm:hidden">
        <summary className="min-h-11 cursor-pointer py-3 font-semibold text-foreground">{t('shell.help')}</summary>
        <div className="flex flex-col pb-2">
          <Link href={`/${lang}/methodology`} onClick={closeMobileNav} className="flex min-h-11 items-center text-muted-foreground hover:text-foreground">{t('shell.help_methodology')}</Link>
          <Link href={`/${lang}/sample-report`} onClick={closeMobileNav} className="flex min-h-11 items-center text-muted-foreground hover:text-foreground">{t('shell.help_sample')}</Link>
          <Link href={`/${lang}/contact`} onClick={closeMobileNav} className="flex min-h-11 items-center text-muted-foreground hover:text-foreground">{t('shell.help_contact')}</Link>
        </div>
      </details>
      </div>
    </aside>
  )

  if (!mobileNavOpen) return navigation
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
        {navigation}
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>
}
