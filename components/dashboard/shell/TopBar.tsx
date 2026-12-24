'use client'

import { useEffect, useState } from 'react'
import dynamic from 'next/dynamic'
import Link from 'next/link'
import { usePathname, useSearchParams } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { Check, ChevronDown, ChevronRight, CircleHelp, LogOut, Menu, Search, Wrench } from 'lucide-react'
import { planDisplayName } from '@/lib/format/plan-name'
import type { CommandItem } from '@/components/ui/command-palette'
import { NotificationBell } from '@/components/dashboard/NotificationBell'
import { MenuButton } from '@/components/dashboard/shell/MenuButton'
import { AssistantDock } from '@/components/operating/AssistantDock'
import { assistantContextFromLocation } from '@/lib/operating-loop/assistant'
import { guidedAssistantHref, guidedReportNewHref, guidedScanHref } from '@/lib/operating-loop/links'
import {
  buildOperatingNav, locateOperatingRoute, operatingBrandHref, operatingBrandId, operatingBrandListHref,
  operatingScanId, type NavFeatures,
} from '@/lib/operating-nav'
import { useDashboardMobileNav } from '@/components/dashboard/shell/dashboard-shell-context'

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
  weeklyFocusEnabled?: boolean
  features: NavFeatures
  profile?: ShellProfile
  /** Owned brands where Assistant capability is enabled. Foreign staff brands stay out. */
  assistantBrands?: readonly string[]
}

/**
 * The dashboard's shared top bar: current brand switcher, breadcrumbs, search
 * palette, notifications, help and account controls. Everything reads the one
 * operating navigation model so the sidebar, tabs and palette agree.
 */
export function TopBar({ lang, brands, unreadCount, features, profile, assistantBrands = [], weeklyFocusEnabled = false }: Props) {
  const t = useTranslations('dashboard')
  const shell = useTranslations('dashboard.shell')
  const ui = useTranslations('ui')
  const pathname = usePathname() ?? ''
  const searchParams = useSearchParams()
  const query = searchParams ?? new URLSearchParams()
  const { open: mobileNavOpen, toggle: toggleMobileNav } = useDashboardMobileNav()
  const [paletteOpen, setPaletteOpen] = useState(false)
  // This shell owns the shortcut. The controlled palette must never install a
  // second listener, or the same key event opens and immediately closes it.
  const [paletteLoaded, setPaletteLoaded] = useState(false)
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() === 'k' && (event.metaKey || event.ctrlKey)) {
        event.preventDefault()
        setPaletteLoaded(true)
        setPaletteOpen(open => !open)
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])

  const clientId = operatingBrandId(pathname, query, brands)
  const scanId = clientId ? operatingScanId(pathname, query) : undefined
  const nav = buildOperatingNav({ lang, clientId, features, scanId })
  const here = locateOperatingRoute(pathname, query)
  const accountSection = nav.find(section => section.key === 'account') ?? null
  const assistantAvailable = Boolean(clientId && assistantBrands.includes(clientId))
  const assistantHref = clientId ? guidedAssistantHref(lang, clientId) : null
  const assistantContext = clientId
    ? assistantContextFromLocation(pathname, query) ?? { brandId: clientId, surface: 'home' as const }
    : null
  const brand = clientId ? brands?.find(item => item.id === clientId) ?? null : null
  const root = `/${lang}/dashboard`
  const portfolioHref = operatingBrandListHref(lang)
  const signOutHref = `/${lang}/auth/logout?next=${encodeURIComponent(`${pathname}${query.size ? `?${query}` : ''}`)}`
  const showBrandMenu = !here.clientId || Boolean(clientId) || brands === null

  const crumbs: { label: string; href: string }[] = []
  const section = nav.find(item => item.key === here.section)
  if (section && !(section.key === 'home' && !here.item) && here.item !== 'assistant') {
    crumbs.push({ label: t(section.labelKey), href: section.href })
    const item = section.items.find(entry => entry.key === here.item)
    if (item && item.href !== section.href) crumbs.push({ label: t(item.labelKey), href: item.href })
    if (here.item === 'roi') {
      const roiBrand = clientId ?? here.clientId
      if (roiBrand) crumbs.push({ label: t('local_visibility'), href: `${root}/${encodeURIComponent(roiBrand)}?view=roi` })
    }
  }
  if (here.item === 'assistant') {
    crumbs.push({ label: t('operating.assistant'), href: assistantHref ?? pathname })
  }

  const commands: CommandItem[] = [
    ...nav.flatMap(s => [
      { id: `section-${s.key}`, label: t(s.labelKey), group: shell('group_go'), href: s.href },
      ...s.items.filter(i => i.href !== s.href).map(i => ({ id: `item-${s.key}-${i.key}`, label: `${t(s.labelKey)} › ${t(i.labelKey)}`, group: shell('group_go'), href: i.href })),
    ]),
    ...(brands ?? []).map(b => ({
      id: `brand-${b.id}`,
      label: b.name,
      keywords: b.domain ? [b.domain] : [],
      group: shell('group_brands'),
      href: operatingBrandHref(lang, b.id, here, assistantBrands.includes(b.id)),
    })),
    ...(assistantAvailable && assistantHref
      ? [{ id: 'assistant', label: t('operating.assistant'), group: shell('group_actions'), href: assistantHref }]
      : []),
    ...(clientId ? [
      { id: 'action-scan', label: shell('action_scan'), group: shell('group_actions'), href: guidedScanHref(lang, clientId, scanId ? { scanId } : {}) },
      { id: 'action-report', label: shell('action_report'), group: shell('group_actions'), href: guidedReportNewHref(lang, { brand: clientId, ...(scanId ? { scanId } : {}) }) },
    ] : [
      { id: 'action-scan', label: shell('action_scan'), group: shell('group_actions'), href: `/${lang}#scan` },
    ]),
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
      {showBrandMenu && (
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
                      href={operatingBrandHref(lang, b.id, here, assistantBrands.includes(b.id))}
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
                  : <Link href={crumb.href} className="inline-flex min-h-11 items-center truncate text-muted-foreground hover:text-foreground">{crumb.label}</Link>}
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
        <NotificationBell
          key={weeklyFocusEnabled ? `${lang}:${pathname}:${unreadCount}` : unreadCount ?? 'unknown'}
          initialCount={unreadCount}
          lang={lang}
          weeklyFocusEnabled={weeklyFocusEnabled}
        />
        {assistantAvailable && assistantContext && <AssistantDock
          lang={lang}
          context={assistantContext}
          brandName={brand?.name}
        />}
        {profile && <MenuButton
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
                <p className="text-xs text-muted-foreground">{t('plan_label')}: {planDisplayName(profile.plan, lang)}</p>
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

      {paletteLoaded && <CommandPalette items={commands} open={paletteOpen} onOpenChange={setPaletteOpen} shortcut={false} />}
    </header>
  )
}
