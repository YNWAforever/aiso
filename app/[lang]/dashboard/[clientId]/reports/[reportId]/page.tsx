import { legacyBrandRedirect } from '@/lib/operating-loop/server-redirect'

export default async function LegacyEditClientReportRedirect({
  params,
}: {
  params: Promise<{ lang: string; clientId: string; reportId: string }>
}) {
  const { lang, clientId, reportId } = await params
  return legacyBrandRedirect(lang, clientId, 'reports', [reportId])
}
