import { legacyPulseRedirect } from '@/lib/operating-loop/server-redirect'

export default async function LegacyPulseRedirect({
  params,
}: {
  params: Promise<{ lang: string; clientId: string }>
}) {
  const { lang, clientId } = await params
  return legacyPulseRedirect(lang, clientId)
}
