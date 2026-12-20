import { legacyBrandRedirect } from '@/lib/operating-loop/server-redirect'
import type { RawSearchParams } from '@/lib/operating-loop/redirects'

export default async function LegacyStudioImprovementsRedirect({
  params, searchParams,
}: {
  params: Promise<{ lang: string; clientId: string }>
  searchParams?: Promise<RawSearchParams>
}) {
  const { lang, clientId } = await params
  return legacyBrandRedirect(lang, clientId, 'studio', ['improvements'], (await searchParams) ?? {})
}
