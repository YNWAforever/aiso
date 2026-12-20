import { legacyThisMonthRedirect } from '@/lib/operating-loop/server-redirect'

export default async function LegacyThisMonthRedirect({
  params,
}: {
  params: Promise<{ lang: string }>
}) {
  const { lang } = await params
  return legacyThisMonthRedirect(lang)
}
