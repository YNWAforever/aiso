'use client'
import { useEffect, useState } from 'react'
import dynamic from 'next/dynamic'
import Link from 'next/link'
import { useParams, usePathname, useSearchParams } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { Check, ChevronDown, ChevronRight, CircleHelp, LogOut, Menu, Search, Wrench } from 'lucide-react'
import { planDisplayName } from '@/lib/format/plan-name'
import type { CommandItem } from '@/components/ui/command-palette'
import { NotificationBell } from '@/components/dashboard/NotificationBell'
import { MenuButton } from '@/components/dashboard/shell/MenuButton'
import { AssistantDock } from '@/components/operating/AssistantDock'
import { assistantContextFromLocation } from '@/lib/operating-loop/assistant'
import { brandHomeHref, buildDashboardNav, isAccountTodayPath, locateDashboard, smeBrandListHref, type NavFeatures } from '@/lib/dashboard-nav'
import { buildOperatingNav, locateOperatingRoute, operatingBrandHref, operatingBrandId, operatingBrandListHref } from '@/lib/operating-nav'
import { useDashboardMobileNav } from '@/components/dashboard/shell/dashboard-shell-context'
import { resolveGuidedShellMode, type GuidedShellScope } from '@/lib/operating-loop/scope'

// The palette (Radix Dialog) loads on first use, not with every dashboard page.
const CommandPalette = dynamic(() => import('@/components/ui/command-palette').then(m => m.CommandPalette), { ssr: false })

export interface ShellBrand { id: string; name: string; domain: string | null }

export interface ShellProfile {
  displayName: string | null
  email: string | null
  isAdmin: boolean
  plan: string
}

interface Props {
  lang: string
  /** The account's active brands; null when the list could not be read. */
  brands: ShellBrand[] | null
  unreadCount: number | null
  features: NavFeatures
  conversationStudio?: boolean
  /** Approved SME copilot IA: account pages live behind the avatar menu. */
  smeCopilot?: boolean
  profile?: ShellProfile
  guided?: boolean
  guidedScope?: GuidedShellScope | null
  guidedAssistantBrands?: readonly string[]
}

/**
 * The dashboard's top bar: brand switcher and breadcrumbs on the left; search
 * (?), notifications, help and (SME IA) the account menu on the right.
 * Everything is derived from the route and lib/dashboard-nav.ts, so it always
 * agrees with the sidebar.
 */
export function TopBar({ lang, brands, unreadCount, features, conversationStudio = false, smeCopilot: smeCopilotProp = false, profile, guided: guidedProp = false, guidedScope, guidedAssistantBrands = [] }: Props) {
  const t = useTranslations('dashboard')
  const shell = useTranslations('dashboard.shell')
  const ui = useTranslations('ui')
  const params = useParams<{ lang: string; clientId?: string; scanId?: string }>()
  const pathname = usePathname() ?? ''
  const resolved = resolveGuidedShellMode(guidedScope, pathname, { guided: guidedProp, smeCopilot: smeCopilotProp })
  const guided = resolved.guided
  const smeCopilot = resolved.smeCopilot
  const searchParams = useSearchParams()
  const accountToday = isAccountTodayPath(lang, pathname, searchParams?.get('view') ?? null, smeCopilot)
  const clientId = guided ? operatingBrandId(pathname, searchParams, brands) : params?.clientId ?? (accountToday && brands?.length === 1 ? brands[0]!.id : null)
  const { open: mobileNavOpen, toggle: toggleMobileNav } = useDashboardMobileNav()
  const [paletteOpen, setPaletteOpen] = useState(false)
  // Until the palette has loaded, ? / Ctrl+K is caught here; afterwards the
  // palette's own listener owns the shortcut, so it is never toggled twice.
  const [paletteLoaded, setPaletteLoaded] = useState(false)
  useEffect(() => {
    if (paletteLoaded) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() === 'k' && (event.metaKey || event.ctrlKey)) {
        event.preventDefault()
        setPaletteLoaded(true)
        setPaletteOpen(true)
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [paletteLoaded])
  const scanId = params?.scanId ?? searchParams?.get('scanId')
  const scanQuery = scanId ? `?scanId=${encodeURIComponent(scanId)}` : ''
  const nav = (guided ? buildOperatingNav : buildDashboardNav)({ lang, clientId, features, scanId, conversationStudio, smeCopilot })
  // Account pages are hidden from the sidebar but must still resolve in the
  // palette and the breadcrumb trail.
  const allSections = guided ? nav : buildDashboardNav({ lang, clientId, features, scanId, conversationStudio, smeCopilot, includeHidden: true })
  const accountSection = guided || smeCopilot ? allSections.find(section => section.key === 'account') ?? null : null
  const here = guided ? locateOperatingRoute(pathname, searchParams) : locateDashboard(pathname, clientId ? (searchParams?.get('step') ?? 'home') : null, smeCopilot)
  const assistantContext = guided && clientId
    ? assistantContextFromLocation(pathname, searchParams ?? new URLSearchParams()) ?? { brandId: clientId, surface: 'home' as const }
    : null
  const brand = clientId ? brands?.find(b => b.id === clientId) ?? null : null
  const root = `/${lang}/dashboard`
  const portfolioHref = guided ? operatingBrandListHref(lang) : smeCopilot ? smeBrandListHref(lang) : root
  const homeHref = (id: string) => brandHomeHref({ lang, clientId: id, conversationStudio, smeCopilot })
  const signOutHref = `/${lang}/auth/logout?next=${encodeURIComponent(`${pathname}${searchParams?.size ? `?${searchParams}` : ''}`)}`

  const crumbs: { label: string; href: string }[] = []
  if (!guided && (!smeCopilot || !clientId)) crumbs.push({ label: shell('brands'), href: portfolioHref })
  if (!guided && clientId && !smeCopilot) crumbs.push({ label: brand?.name ?? shell('brands'), href: homeHref(clientId) })
  // Resolve against every section, so a hidden one's pages (legacy Monitor's
  // question bank, the SME account pages) still get a trail; the hidden section
  // itself gets no crumb, because a link to it would advertise it.
  const section = allSections.find(s => s.key === here.section)
  const sectionHidden = !!section && !nav.some(s => s.key === section.key)
  const sectionVisible = !!section && (!sectionHidden || (smeCopilot && section.key === 'account'))
  if (section && !(section.key === 'overview' && !here.item) && !(section.key === 'today' && !here.item) && !(guided && here.item === 'assistant')) {
    if (sectionVisible) crumbs.push({ label: t(section.labelKey), href: section.href })
    const item = section.items.find(i => i.key === here.item)
    if (item && item.href !== section.href) crumbs.push({ label: t(item.labelKey), href: item.href })
    if (here.item === 'roi') crumbs.push({ label: t('local_visibility'), href: `${root}/${clientId}?step=roi` })
  }
  if (guided && here.item === 'assistant') crumbs.push({ label: t('operating.assistant'), href: `${pathname}` })
  if (!clientId && !smeCopilot && (here.section === 'overview' || here.section === 'today')) crumbs.splice(1)

  const commands: CommandItem[] = [
    ...nav.flatMap(s => [
      { id: `section-${s.key}`, label: t(s.labelKey), group: shell('group_go'), href: s.href },
      ...s.items.filter(i => i.href !== s.href).map(i => ({ id: `item-${s.key}-${i.key}`, label: `${t(s.labelKey)} › ${t(i.labelKey)}`, group: shell('group_go'), href: i.href })),
    ]),
    ...(nav.some(s => s.key === 'account') ? [] : accountSection?.items ?? []).map(i => ({ id: `account-${i.key}`, label: `${t('nav_account')} › ${t(i.labelKey)}`, group: shell('group_go'), href: i.href })),
    ...(brands ?? []).map(b => ({ id: `brand-${b.id}`, label: b.name, keywords: b.domain ? [b.domain] : [], group: shell('group_brands'), href: guided ? operatingBrandHref(lang, b.id, here, guidedAssistantBrands.includes(b.id)) : homeHref(b.id) })),
...(guided && clientId && guidedAssistantBrands.includes(clientId) ? [{ id: 'assistant', label: t('operating.assistant'), group: shell('group_actions'), href: `${root}/${clientId}/assistant` }] : []),
    { id: 'action-scan', label: shell('action_scan'), group: shell('group_actions'), href: clientId ? `${root}/${clientId}?step=scan${scanId ? `&scanId=${encodeURIComponent(scanId)}` : ''}` : `/${lang}#scan` },
    ...(clientId ? [{ id: 'action-report', label: shell('action_report'), group: shell('group_actions'), href: `${root}/${clientId}/reports/new${scanQuery}` }] : []),
  ]

  return (
    <header className="relative flex min-h-14 shrink-0 flex-nowrap items-center gap-1 border-b border-border bg-card px-3 py-2 sm:gap-2 sm:px-6 print:hidden">
      <button
        id="dashboard-mobile-nav-toggle"
        type="button"
        onClick={toggleMobileNav}
        aria-label={t('toggle_navigation')}
        aria-expanded={mobileNavOpen}
        aria-haspopup="dialog"
        aria-controls="dashboard-sidebar"
        className="inline-flex size-11 shrink-0 items-center justify-center rounded-lg border border-border text-foreground hover:bg-secondary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary md:hidden"
      >
        <Menu aria-hidden="true" className="size-5" />
      </button>
      {(clientId || guided) && (
        <MenuButton
          label={shell('brand_menu', { name: brand?.name ?? shell('switch_brand') })}
          className="min-w-0 flex-1 md:flex-none"
          triggerClassName="w-full min-w-0 justify-between gap-1 px-1.5 sm:gap-1.5 sm:px-2 md:w-auto"
          button={<><span className="min-w-0 text-left text-xs leading-tight [overflow-wrap:anywhere] sm:text-sm md:max-w-56">{brand?.name ?? shell('switch_brand')}</span><ChevronDown aria-hidden="true" className="size-3.5 shrink-0 sm:size-4" /></>}
        >
          {close => (
            <div className="flex flex-col">
              <p className="px-2 pb-1 pt-1.5 text-xs font-semibold text-muted-foreground">{shell('switch_brand')}</p>
              {brands === null && <p className="px-2 py-2 text-sm text-muted-foreground">{shell('brands_unavailable')}</p>}
              <ul className="max-h-72 overflow-y-auto">
                {(brands ?? []).map(b => (
                  <li key={b.id}>
                    <Link
                      href={guided ? operatingBrandHref(lang, b.id, here, guidedAssistantBrands.includes(b.id)) : homeHref(b.id)}
                      onClick={close}
                      aria-current={b.id === clientId ? 'true' : undefined}
                      className="flex min-h-11 items-center gap-2 rounded-lg px-2 text-sm text-foreground hover:bg-secondary"
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block font-medium [overflow-wrap:anywhere]">{b.name}</span>
                        {b.domain && <span className="block text-xs text-muted-foreground [overflow-wrap:anywhere]">{b.domain}</span>}
                      </span>
                      {b.id === clientId && <Check aria-hidden="true" className="size-4 shrink-0 text-primary-accessible" />}
                    </Link>
                  </li>
                ))}
              </ul>
              <Link href={portfolioHref} onClick={close} className="mt-1 flex min-h-11 items-center rounded-lg border-t border-border px-2 text-sm font-semibold text-foreground hover:bg-secondary">
                {shell('all_brands')}
              </Link>
            </div>
          )}
        </MenuButton>
      )}

      {crumbs.length > 0 && <nav aria-label={ui('breadcrumbs')} className="hidden min-w-0 flex-1 lg:block">
        <ol className="flex min-w-0 items-center gap-1 text-sm">
          {crumbs.map((crumb, index) => {
            const last = index === crumbs.length - 1
            return (
              <li key={`${crumb.href}-${index}`} className="flex min-w-0 items-center gap-1">
                {index > 0 && <ChevronRight aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />}
                {last
                  ? <span aria-current="page" className="truncate font-semibold text-foreground">{crumb.label}</span>
                  : <Link href={crumb.href} className="truncate text-muted-foreground hover:text-foreground">{crumb.label}</Link>}
              </li>
            )
          })}
        </ol>
      </nav>}

      <div className="ml-auto flex shrink-0 items-center gap-0.5">
        <button
          type="button"
          onClick={() => { setPaletteLoaded(true); setPaletteOpen(true) }}
          className="hidden size-11 items-center justify-center rounded-lg border border-border text-sm text-muted-foreground hover:bg-secondary hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary min-[360px]:inline-flex sm:w-auto sm:gap-2 sm:px-2.5"
        >
          <Search aria-hidden="true" className="size-4" />
          <span className="sr-only sm:not-sr-only">{shell('search')}</span>
          <kbd aria-hidden="true" className="hidden rounded border border-border px-1 text-[11px] font-medium sm:inline pointer-coarse:hidden">⌘K</kbd>
        </button>
        <NotificationBell key={unreadCount ?? 'unknown'} initialCount={unreadCount} lang={lang} />
        {guided && clientId && guidedAssistantBrands.includes(clientId) && assistantContext && <AssistantDock
          lang={lang}
          context={assistantContext}
          brandName={brands?.find(brand => brand.id === clientId)?.name}
        />}
        {(guided || smeCopilot) && profile && <MenuButton
          label={t('nav_account_menu')}
          align="end"
          button={<span className="inline-flex size-9 items-center justify-center rounded-full bg-primary/10 text-xs font-bold text-primary-accessible" aria-hidden="true">
            {(profile.displayName || profile.email || 'U')[0]?.toUpperCase()}
          </span>}
        >
          {close => (
            <div className="flex min-w-56 flex-col">
              <div className="px-2 pb-2 pt-1">
                <p className="truncate text-sm font-semibold text-foreground">{profile.displayName || profile.email || t('account_fallback')}</p>
                <p className="text-xs text-muted-foreground">{t(`plan_label`)}: {planDisplayName(profile.plan, lang)}</p>
              </div>
              <ul className="border-t border-border pt-1">
                {(accountSection?.items ?? []).map(item => (
                  <li key={item.key}>
                    <Link href={item.href} onClick={close} className="flex min-h-11 items-center rounded-lg px-2 text-sm text-foreground hover:bg-secondary">{t(item.labelKey)}</Link>
                  </li>
                ))}
                {profile.isAdmin && <li>
                  <Link href={`/admin?lang=${lang}`} onClick={close} className="flex min-h-11 items-center gap-2 rounded-lg px-2 text-sm text-foreground hover:bg-secondary">
                    <Wrench aria-hidden="true" className="size-4" />{t('admin')}
                  </Link>
                </li>}
              </ul>
              <div className="mt-1 border-t border-border pt-1">
                <Link href={signOutHref} onClick={close} className="flex min-h-11 items-center gap-2 rounded-lg px-2 text-sm text-foreground hover:bg-secondary">
                  <LogOut aria-hidden="true" className="size-4" />{t('sign_out')}
                </Link>
              </div>
            </div>
          )}
        </MenuButton>}
        <MenuButton className="hidden sm:block" label={shell('help')} align="end" button={<CircleHelp aria-hidden="true" className="size-5" />}>
          {close => (
            <ul className="flex flex-col">
              {[
                { href: `/${lang}/methodology`, label: shell('help_methodology') },
                { href: `/${lang}/sample-report`, label: shell('help_sample') },
                { href: `/${lang}/contact`, label: shell('help_contact') },
              ].map(link => (
                <li key={link.href}>
                  <Link href={link.href} onClick={close} className="flex min-h-11 items-center rounded-lg px-2 text-sm text-foreground hover:bg-secondary">{link.label}</Link>
                </li>
              ))}
              <li className="mt-1 border-t border-border px-2 pb-1 pt-2 text-xs text-muted-foreground">{shell('help_shortcuts')}</li>
            </ul>
          )}
        </MenuButton>
      </div>

      {paletteLoaded && <CommandPalette items={commands} open={paletteOpen} onOpenChange={setPaletteOpen} />}
    </header>
  )
}
