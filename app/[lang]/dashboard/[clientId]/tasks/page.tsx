import { legacyBrandRedirect } from '@/lib/operating-loop/server-redirect'

export default async function LegacyTasksRedirect({
  params,
}: {
  params: Promise<{ lang: string; clientId: string }>
}) {
  const { lang, clientId } = await params
  return legacyBrandRedirect(lang, clientId, 'tasks')
}
