import { StudioDocuments } from '@/components/dashboard/StudioSecondaryViews'
import { requireStudioBrand, loadStudioOutputs } from '@/lib/conversation-studio/secondary'
import { loadStudioDocuments } from '@/lib/conversation-studio/inspector'
import { isSmeCopilotUiEnabled } from '@/lib/flags'
import { serveGuidedMigration } from '@/lib/operating-loop/server-redirect'

export default async function StudioDocumentsPage({ params, assistant = false }: { params: Promise<{ lang: string; clientId: string }>; assistant?: boolean }) {
  const { lang, clientId } = await params
  const { accountId, staff } = await requireStudioBrand(lang, clientId)
  if (!assistant) await serveGuidedMigration(lang === 'zh-HK' ? 'zh-HK' : 'en', clientId, 'studio', ['documents'], {}, { accountId })
  const [documents, outputs] = await Promise.all([
    loadStudioDocuments(clientId).catch(() => null), loadStudioOutputs(clientId),
  ])
  return <StudioDocuments clientId={clientId} documents={documents} outputs={outputs} showTabs={!assistant && !staff && isSmeCopilotUiEnabled({ clientId, accountId })} />
}
