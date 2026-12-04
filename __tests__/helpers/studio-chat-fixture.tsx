import { NextIntlClientProvider } from 'next-intl'
import { ConversationStudio } from '@/components/dashboard/ConversationStudio'
import { StudioSessionProvider } from '@/components/dashboard/StudioSession'
import { readStudioTask } from '@/lib/conversation-studio/task-handoff'
import { savedStudioEvidence } from './studio-evidence'
import en from '@/messages/en.json'
import zh from '@/messages/zh-HK.json'

export function StudioChatFixture({ lang, clientId, search = '' }: { lang: string; clientId: string; search?: string }) {
  const params = new URLSearchParams(search)
  return <NextIntlClientProvider locale={lang} messages={lang === 'zh-HK' ? zh : en} timeZone="UTC">
    <StudioSessionProvider key={'fixture-owner:' + clientId} historyScope={'fixture-account:' + clientId + ':fixture-owner'} clientId={clientId}>
      <div id="aiso-studio"><ConversationStudio brandName="Chat fixture brand" clientId={clientId}
        evidence={savedStudioEvidence} smeCopilot sourceStatus="unavailable"
        initialDraft={params.get('ask') || ''} initialTask={readStudioTask(params.get('task'))}
        live={{ platforms: ['gemini-flash'], cap: 10 }} /></div>
    </StudioSessionProvider>
  </NextIntlClientProvider>
}
