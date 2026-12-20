import { redirect } from 'next/navigation'
import {
  AssistantChatScreen, AssistantThreadsScreen, AssistantWeeklyScreen, AssistantDocumentsScreen, AssistantToolsScreen,
} from '@/components/conversation-studio/AssistantScreens'
import { isConversationStudioEnabled, isGuidedOperatingLoopEnabled } from '@/lib/flags'
import { requireAuth } from '@/lib/auth'
import { GuidedAssistantPanelOpened } from '@/components/operating/GuidedBeacons'
import { readAssistantViewPanel } from '@/lib/operating-loop/assistant'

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
  const panel = readAssistantViewPanel(raw.panel)
  const first = (key: string) => typeof raw[key] === 'string' ? raw[key] as string : undefined
  if (panel === 'chat') {
    return AssistantChatScreen({
      params: Promise.resolve({ lang: locale, clientId }),
      searchParams: Promise.resolve({ ask: first('ask'), task: first('task'), thread: first('thread') }),
    })
  }
  const sharedParams = Promise.resolve({ lang: locale, clientId })
  let content: React.ReactNode = null
  if (panel === 'history') {
    content = await AssistantThreadsScreen({ params: sharedParams })
  } else if (panel === 'weekly') {
    content = await AssistantWeeklyScreen({
      params: sharedParams,
      searchParams: Promise.resolve({ week: first('week') }) as never,
    })
  } else if (panel === 'documents') {
    content = await AssistantDocumentsScreen({ params: sharedParams })
  } else if (panel === 'tools') {
    content = await AssistantToolsScreen({ params: sharedParams })
  }
  return (
    <>
      {guided && <GuidedAssistantPanelOpened locale={locale} panel={panel} />}
      {content}
    </>
  )
}
