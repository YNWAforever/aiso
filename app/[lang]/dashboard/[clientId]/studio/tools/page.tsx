import { StudioTools } from '@/components/dashboard/StudioSecondaryViews'
import { isStudioMcpConfigured } from '@/lib/conversation-studio/mcp/token'
import { isSmeCopilotUiEnabled, isStudioMcpEnabled } from '@/lib/flags'
import { requireStudioBrand } from '@/lib/conversation-studio/secondary'
import { resolveCommercialEntitlement } from '@/lib/tier'
import { serveGuidedMigration } from '@/lib/operating-loop/server-redirect'

export default async function StudioToolsPage({ params, assistant = false }: { params: Promise<{ lang: string; clientId: string }>; assistant?: boolean }) {
  const { lang, clientId } = await params
  const { accountId, profile, staff } = await requireStudioBrand(lang, clientId)
  if (!assistant) await serveGuidedMigration(lang === 'zh-HK' ? 'zh-HK' : 'en', clientId, 'studio', ['tools'], {}, { accountId })
  // The assistant card only exists when the internal MCP is enabled for this brand
  // and its signing secret is configured; otherwise it would advertise a dead door.
  const mcpEnabled = isStudioMcpEnabled(clientId) && isStudioMcpConfigured()
  return <StudioTools clientId={clientId} features={resolveCommercialEntitlement(profile.accounts).features} admin={Boolean(profile.is_admin)} mcpEnabled={mcpEnabled} showTabs={!assistant && !staff && isSmeCopilotUiEnabled({ clientId, accountId })} />
}
