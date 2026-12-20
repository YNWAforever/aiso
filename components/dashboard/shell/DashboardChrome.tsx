'use client'

import { usePathname } from 'next/navigation'
import { Suspense, useEffect, useMemo, useState, type ReactNode } from 'react'
import { SmeSectionTabs } from '@/components/dashboard/shell/SmeSectionTabs'
import { DashboardMobileNavProvider } from '@/components/dashboard/shell/dashboard-shell-context'
import { resolveGuidedShellMode, type GuidedShellScope } from '@/lib/operating-loop/scope'

/** Route-aware presentation only. Server layouts/pages retain all authorization. */
export function DashboardChrome({ children, sidebar, topbar, banner, conversationStudio, smeCopilot: smeCopilotProp = false, guided: guidedProp = false, guidedScope, sectionTabs }: {
  children: ReactNode; sidebar: ReactNode; topbar: ReactNode; banner?: ReactNode; conversationStudio: boolean
  /** Approved SME copilot IA: Chat lives inside the one dashboard shell, so no full-bleed branch. */
  smeCopilot?: boolean
  guided?: boolean
  guidedScope?: GuidedShellScope | null
  sectionTabs?: ReactNode
}) {
  const pathname = usePathname() ?? ''
  const resolved = resolveGuidedShellMode(guidedScope, pathname, { guided: guidedProp, smeCopilot: smeCopilotProp })
  const guided = resolved.guided
  const smeCopilot = resolved.smeCopilot
  const [mobileNavOpen, setMobileNavOpen] = useState(false)
  const mobileNav = useMemo(() => ({
    open: mobileNavOpen,
    close: () => setMobileNavOpen(false),
    toggle: () => setMobileNavOpen(open => !open),
  }), [mobileNavOpen])
  useEffect(() => {
    if (!mobileNavOpen) return
    const desktop = window.matchMedia('(min-width: 48rem)')
    const onResize = () => {
      if (desktop.matches) setMobileNavOpen(false)
    }
    desktop.addEventListener('change', onResize)
    return () => desktop.removeEventListener('change', onResize)
  }, [mobileNavOpen])
  const studio = conversationStudio && /^\/(en|zh-HK)\/dashboard\/[a-f0-9-]{36}\/studio(?:\/|$)/i.test(pathname)
  if (studio && !smeCopilot && !guided) return <div className="h-dvh min-w-0 overflow-auto">{children}</div>
  return <DashboardMobileNavProvider value={mobileNav}>
    <div className="flex h-dvh flex-col overflow-hidden bg-background print:h-auto print:overflow-visible print:bg-white">
      {banner}
      <div className="flex flex-col md:flex-row flex-1 min-h-0 overflow-hidden print:block print:overflow-visible">
        {sidebar}
        <div className="flex-1 min-w-0 w-full flex flex-col overflow-auto print:block print:overflow-visible">
          {topbar}{guided ? <Suspense fallback={null}>{sectionTabs}</Suspense> : smeCopilot && <Suspense fallback={null}><SmeSectionTabs /></Suspense>}{children}
        </div>
      </div>
    </div>
  </DashboardMobileNavProvider>
}
