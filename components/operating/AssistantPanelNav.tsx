'use client'

import Link from 'next/link'
import { usePathname, useSearchParams } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { readAssistantViewPanel } from '@/lib/operating-loop/assistant'
import { guidedAssistantConnectionsHref, guidedAssistantHref } from '@/lib/operating-loop/links'
import { cn } from '@/lib/utils'

export function AssistantPanelNav({ lang, clientId, staff = false }: {
  lang: string
  clientId: string
  staff?: boolean
}) {
  const pathname = usePathname()
  const query = useSearchParams()
  const panel = pathname.endsWith('/connections') ? 'connections'
    : pathname.endsWith('/improvements') ? null
      : readAssistantViewPanel(query.getAll('panel').length === 1 ? query.get('panel') : null)
  const t = useTranslations('operatingLoop.assistantDock')
  const tabs = [
    { key: 'chat', href: guidedAssistantHref(lang, clientId) },
    { key: 'history', href: guidedAssistantHref(lang, clientId, { panel: 'history' }) },
    { key: 'weekly', href: guidedAssistantHref(lang, clientId, { panel: 'weekly' }) },
    ...(!staff ? [
      { key: 'documents', href: guidedAssistantHref(lang, clientId, { panel: 'documents' }) },
      { key: 'tools', href: guidedAssistantHref(lang, clientId, { panel: 'tools' }) },
      { key: 'connections', href: guidedAssistantConnectionsHref(lang, clientId) },
    ] : []),
  ]
  return <nav aria-label={t('panelNavLabel')} className="mx-auto flex w-full max-w-6xl min-w-0 gap-1 overflow-x-auto px-4 pt-3 print:hidden sm:px-6">
    {tabs.map(tab => <Link
      key={tab.key}
      href={tab.href}
      aria-current={panel === tab.key ? 'page' : undefined}
      className={cn(
        'inline-flex min-h-11 shrink-0 items-center whitespace-nowrap rounded-lg px-3 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary',
        panel === tab.key
          ? 'as-tab-active bg-primary text-primary-foreground'
          : 'as-tab-idle text-muted-foreground hover:bg-secondary hover:text-foreground',
      )}
    >{t(`panels.${tab.key}`)}</Link>)}
  </nav>
}
