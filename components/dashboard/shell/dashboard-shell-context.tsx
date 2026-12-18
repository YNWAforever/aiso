'use client'

import { createContext, useContext } from 'react'

export interface DashboardMobileNavState {
  open: boolean
  close: () => void
  toggle: () => void
}

const noop = () => {}

const DashboardMobileNavContext = createContext<DashboardMobileNavState>({
  open: false,
  close: noop,
  toggle: noop,
})

export const DashboardMobileNavProvider = DashboardMobileNavContext.Provider

export function useDashboardMobileNav(): DashboardMobileNavState {
  return useContext(DashboardMobileNavContext)
}
