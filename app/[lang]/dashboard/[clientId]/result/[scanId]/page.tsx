import { legacyBrandRedirect } from '@/lib/operating-loop/server-redirect'

export default async function LegacyResultRedirect({
  params,
}: {
  params: Promise<{ lang: string; clientId: string; scanId: string }>
}) {
  const { lang, clientId, scanId } = await params
  return legacyBrandRedirect(lang, clientId, 'result', [scanId])
}
