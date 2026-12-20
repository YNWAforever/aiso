import { legacyBrandRedirect } from '@/lib/operating-loop/server-redirect'
import type { RawSearchParams } from '@/lib/operating-loop/redirects'

export default async function LegacyBrandMonthRedirect({
  params, searchParams,
}: {
  params: Promise<{ lang: string; clientId: string }>
  searchParams?: Promise<RawSearchParams>
}) {
  const { lang, clientId } = await params
  return legacyBrandRedirect(lang, clientId, 'month', [], (await searchParams) ?? {})
}
