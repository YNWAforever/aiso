'use client'

import Link from 'next/link'
import { useLocale, useTranslations } from 'next-intl'
import { ArrowLeft } from 'lucide-react'
import { useOptionalStudioSession } from '@/components/dashboard/StudioSession'
import { guidedAssistantConnectionsHref, guidedAssistantHref } from '@/lib/operating-loop/links'
import type { ReactNode } from 'react'

export type StudioSectionView = 'threads' | 'weekly' | 'documents' | 'connections' | 'tools'

type TabLabelKey = 'threadsTitle' | 'nav.weekly' | 'nav.documents' | 'nav.connections' | 'nav.tools'

const TABS: { view: StudioSectionView; labelKey: TabLabelKey; panel?: 'history' | 'weekly' | 'documents' | 'tools' }[] = [
  { view: 'threads', labelKey: 'threadsTitle', panel: 'history' },
  { view: 'weekly', labelKey: 'nav.weekly', panel: 'weekly' },
  { view: 'documents', labelKey: 'nav.documents', panel: 'documents' },
  { view: 'connections', labelKey: 'nav.connections' },
  { view: 'tools', labelKey: 'nav.tools', panel: 'tools' },
]

/**
 * Shared page header for the five Chat sections.
 *
 * The section links exist only in the SME copilot layout, where the old Studio rail is
 * absent. Passing `showTabs` from the server keeps the legacy rail from being duplicated.
 */
export function StudioSectionHeader({ clientId, active, title, description, action, backThreadId, showTabs = false }: {
  clientId: string
  active: StudioSectionView
  title: string
  description?: string
  action?: ReactNode
  backThreadId?: string | null
  showTabs?: boolean
}) {
  const t = useTranslations('conversationStudio')
  const lang = useLocale()
  const session = useOptionalStudioSession()
  const currentThread = backThreadId ?? session?.activeId
  const base = guidedAssistantHref(lang, clientId)
  return <header className="space-y-4">
    <Link href={currentThread && !currentThread.startsWith('local-') ? `${base}?thread=${encodeURIComponent(currentThread)}` : base} className="as-link inline-flex min-h-11 items-center gap-1"><ArrowLeft className="size-4" aria-hidden="true" />{t(currentThread ? 'sections.backToCurrentThread' : 'sections.backToStudioHome')}</Link>
    {/* Section tabs sit above the heading: navigation first, then the page it opened,
        so the active tab and the heading no longer read as a repeated title. */}
    {showTabs && <nav aria-label={t('sections.label')} tabIndex={0} className="relative overflow-x-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
      <ul className="flex w-max gap-1 py-1">
        {TABS.map(tab => {
          const current = tab.view === active
          return <li key={tab.view}><Link
            href={tab.panel ? guidedAssistantHref(lang, clientId, { panel: tab.panel }) : guidedAssistantConnectionsHref(lang, clientId)}
            aria-current={current ? 'page' : undefined}
            className={current
              ? 'as-tab-active inline-flex min-h-11 items-center gap-1 whitespace-nowrap rounded-full px-4 py-2 text-sm font-semibold no-underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
              : 'as-tab-idle inline-flex min-h-11 items-center gap-1 whitespace-nowrap rounded-full px-4 py-2 text-sm font-medium no-underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'}
          >{t(tab.labelKey)}</Link></li>
        })}
      </ul>
    </nav>}
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0 space-y-1"><h1>{title}</h1>{description && <p className="as-muted max-w-[65ch]">{description}</p>}</div>
      {action}
    </div>
  </header>
}
