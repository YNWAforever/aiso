'use client'

import { useEffect, useRef } from 'react'
import { trackGuidedEvent } from '@/lib/funnel-client'

type FunnelLocale = 'en' | 'zh-HK'

const funnelLocale = (locale: string): FunnelLocale => locale === 'zh-HK' ? 'zh-HK' : 'en'

/** Emits one redacted assistant-panel view beacon per panel mount. Renders nothing. */
export function GuidedAssistantPanelOpened({ locale, panel }: {
  locale: string
  panel: 'chat' | 'history' | 'weekly' | 'documents' | 'tools' | 'connections'
}) {
  const sent = useRef(false)
  useEffect(() => {
    if (sent.current) return
    sent.current = true
    trackGuidedEvent({ name: 'guided_assistant_panel_opened', locale: funnelLocale(locale), panel })
  }, [locale, panel])
  return null
}

/** Emits one redacted reports-library view beacon per filter render. Renders nothing. */
export function GuidedReportLibraryViewed({ locale, filterType, enabled = true }: {
  locale: string
  filterType: 'all' | 'scan' | 'monthly' | 'combined' | 'executive'
  enabled?: boolean
}) {
  const sent = useRef(false)
  useEffect(() => {
    if (!enabled || sent.current) return
    sent.current = true
    trackGuidedEvent({ name: 'guided_report_library_viewed', locale: funnelLocale(locale), filterType })
  }, [enabled, locale, filterType])
  return null
}
