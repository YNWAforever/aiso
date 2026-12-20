import { legacyCombinedRedirect } from '@/lib/operating-loop/server-redirect'

export default async function LegacyCombinedReportRedirect({
  params,
}: {
  params: Promise<{ lang: string; clientId: string }>
}) {
  const { lang, clientId } = await params
  return legacyCombinedRedirect(lang, clientId)
}
