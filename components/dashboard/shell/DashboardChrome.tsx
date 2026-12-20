'use client'

import { Suspense, useEffect, useMemo, useState, type ReactNode } from 'react'
import { DashboardMobileNavProvider } from '@/components/dashboard/shell/dashboard-shell-context'

/** Route-aware presentation only. Server layouts/pages retain all authorization. */
export function DashboardChrome({ children, sidebar, topbar, banner, sectionTabs }: {
  children: ReactNode
  sidebar: ReactNode
  topbar: ReactNode
  banner?: ReactNode
  sectionTabs?: ReactNode
}) {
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
  return <DashboardMobileNavProvider value={mobileNav}>
    <div className="flex h-dvh flex-col overflow-hidden bg-background print:h-auto print:overflow-visible print:bg-white">
      {banner}
      <div className="flex flex-col md:flex-row flex-1 min-h-0 overflow-hidden print:block print:overflow-visible">
        {sidebar}
        <div className="flex-1 min-w-0 w-full flex flex-col overflow-auto print:block print:overflow-visible">
          {topbar}
          {/* useSearchParams inside section tabs requires a Suspense boundary for prerendering. */}
          <Suspense fallback={null}>{sectionTabs}</Suspense>
          {children}
        </div>
      </div>
    </div>
  </DashboardMobileNavProvider>
}
