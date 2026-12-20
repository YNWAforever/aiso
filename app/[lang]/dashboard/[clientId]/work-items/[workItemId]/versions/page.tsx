import { legacyBrandRedirect } from '@/lib/operating-loop/server-redirect'
import type { RawSearchParams } from '@/lib/operating-loop/redirects'

export default async function LegacyWorkItemVersionsRedirect({
  params, searchParams,
}: {
  params: Promise<{ lang: string; clientId: string; workItemId: string }>
  searchParams?: Promise<RawSearchParams>
}) {
  const { lang, clientId, workItemId } = await params
  return legacyBrandRedirect(lang, clientId, 'work-items', [workItemId, 'versions'], (await searchParams) ?? {})
}
