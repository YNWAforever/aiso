import { legacyBrandRedirect } from '@/lib/operating-loop/server-redirect'

export default async function LegacyCompetitorsRedirect({
  params,
}: {
  params: Promise<{ lang: string; clientId: string }>
}) {
  const { lang, clientId } = await params
  return legacyBrandRedirect(lang, clientId, 'competitors')
}
