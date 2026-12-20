import Link from 'next/link'
import { redirect } from 'next/navigation'
import { getTranslations } from 'next-intl/server'
import StudioPage from '../studio/page'
import StudioThreadsPage from '../studio/threads/page'
import StudioWeeklyPage from '../studio/weekly/page'
import StudioDocumentsPage from '../studio/documents/page'
import StudioToolsPage from '../studio/tools/page'
import { isConversationStudioEnabled, isGuidedOperatingLoopEnabled, isGuidedRolloutRestricted } from '@/lib/flags'
import { requireAuth } from '@/lib/auth'
import { GuidedAssistantPanelOpened } from '@/components/operating/GuidedBeacons'
import { readAssistantViewPanel } from '@/lib/operating-loop/assistant'
import { guidedAssistantConnectionsHref, guidedAssistantHref } from '@/lib/operating-loop/links'
import { cn } from '@/lib/utils'

type Search = Record<string, string | string[] | undefined>

export default async function AssistantPage({
  params, searchParams,
}: {
  params: Promise<{ lang: string; clientId: string }>
  searchParams?: Promise<Search>
}) {
  const { lang, clientId } = await params
  const raw = (await searchParams) ?? {}
  const locale = lang === 'zh-HK' ? 'zh-HK' : 'en'
  if (!isConversationStudioEnabled(clientId)) redirect(`/${locale}/dashboard/${encodeURIComponent(clientId)}`)
  const profile = await requireAuth(locale)
  const guided = isGuidedOperatingLoopEnabled({ clientId, accountId: profile.account_id })
  if (!guided && isGuidedRolloutRestricted()) {
    const base = `/${locale}/dashboard/${encodeURIComponent(clientId)}/studio`
    const panelParam = typeof raw.panel === 'string' ? raw.panel : ''
    if (panelParam === 'history') redirect(`${base}/threads${raw.archived === '1' ? '?archived=1' : ''}`)
    if (panelParam === 'weekly') {
      const week = typeof raw.week === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.week) ? `?week=${raw.week}` : ''
      redirect(`${base}/weekly${week}`)
    }
    if (panelParam === 'documents') redirect(`${base}/documents`)
    if (panelParam === 'tools') redirect(`${base}/tools`)
    const query = new URLSearchParams()
    if (typeof raw.thread === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(raw.thread)) query.set('thread', raw.thread)
    if (raw.task === 'pulse' || raw.task === 'improve') query.set('task', raw.task)
    redirect(`${base}${query.size ? `?${query}` : ''}`)
  }
  const panel = readAssistantViewPanel(raw.panel)
  const first = (key: string) => typeof raw[key] === 'string' ? raw[key] as string : undefined
  if (panel === 'chat') {
    return StudioPage({
      params: Promise.resolve({ lang: locale, clientId }),
      searchParams: Promise.resolve({ ask: first('ask'), task: first('task'), thread: first('thread') }),
      assistant: true,
    })
  }
  const t = await getTranslations({ locale, namespace: 'operatingLoop' })
  const tabs = [
    { key: 'chat' as const, href: guidedAssistantHref(locale, clientId), current: false },
    { key: 'history' as const, href: guidedAssistantHref(locale, clientId, { panel: 'history' }), current: panel === 'history' },
    { key: 'weekly' as const, href: guidedAssistantHref(locale, clientId, { panel: 'weekly' }), current: panel === 'weekly' },
    { key: 'documents' as const, href: guidedAssistantHref(locale, clientId, { panel: 'documents' }), current: panel === 'documents' },
    { key: 'tools' as const, href: guidedAssistantHref(locale, clientId, { panel: 'tools' }), current: panel === 'tools' },
    { key: 'connections' as const, href: guidedAssistantConnectionsHref(locale, clientId), current: false },
  ]
  const sharedParams = Promise.resolve({ lang: locale, clientId })
  let content: React.ReactNode = null
  if (panel === 'history') {
    content = await StudioThreadsPage({ params: sharedParams, assistant: true })
  } else if (panel === 'weekly') {
    content = await StudioWeeklyPage({
      params: sharedParams,
      searchParams: Promise.resolve({ week: first('week') }) as never,
      assistant: true,
    })
  } else if (panel === 'documents') {
    content = await StudioDocumentsPage({ params: sharedParams, assistant: true })
  } else if (panel === 'tools') {
    content = await StudioToolsPage({ params: sharedParams, assistant: true })
  }
  return (
    <>
    {guided && <GuidedAssistantPanelOpened locale={locale} panel={panel} />}
    <div className="min-w-0">
      <header className="mx-auto w-full max-w-6xl px-4 pt-5 sm:px-6 print:hidden">
        <h1 className="text-2xl font-black tracking-tight text-foreground sm:text-3xl">{t('assistantDock.title')}</h1>
        <nav aria-label={t('assistantDock.panelNavLabel')} className="mt-3 flex flex-wrap gap-1.5">
          {tabs.map(tab => (
            <Link
              key={tab.key}
              href={tab.href}
              aria-current={tab.current ? 'page' : undefined}
              className={cn(
                'inline-flex min-h-11 items-center rounded-lg px-3 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary',
                tab.current ? 'bg-primary text-primary-foreground' : 'border border-border bg-card text-muted-foreground hover:bg-secondary hover:text-foreground',
              )}
            >
              {t(`assistantDock.panels.${tab.key}`)}
            </Link>
          ))}
        </nav>
      </header>
      {content}
    </div>
    </>
  )
}
