import { StudioThreads } from '@/components/dashboard/StudioSecondaryViews'
import { requireStudioBrand } from '@/lib/conversation-studio/secondary'
import { isSmeCopilotUiEnabled } from '@/lib/flags'
import { serveGuidedMigration } from '@/lib/operating-loop/server-redirect'

export default async function StudioThreadsPage({ params, assistant = false }: { params: Promise<{ lang: string; clientId: string }>; assistant?: boolean }) {
  const { lang, clientId } = await params
  if (!assistant) serveGuidedMigration(lang === 'zh-HK' ? 'zh-HK' : 'en', clientId, 'studio', ['threads'])
  // A staff view exists only under a live grant, and its threads are saved there (A2b).
  const { staff } = await requireStudioBrand(lang, clientId, { allowStaff: true })
  // The five Chat tabs replace the old Studio rail only in the SME copilot layout;
  // staff still get the rail, so they must not see a second section nav.
  return <StudioThreads clientId={clientId} showTabs={!assistant && !staff && isSmeCopilotUiEnabled()} />
}
