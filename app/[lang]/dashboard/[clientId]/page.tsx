import { BrandHomeScreen } from '@/components/workspace/BrandHomeScreen'
import { BrandRoiScreen } from '@/components/workspace/BrandRoiScreen'
import { legacyStepRedirect } from '@/lib/operating-loop/server-redirect'
import type { RawSearchParams } from '@/lib/operating-loop/redirects'

/**
 * Canonical Brand Home. Legacy `?step=` aliases are permanent redirects;
 * `?view=roi` is the single Home ROI section; everything else is Home.
 */
export default async function DashboardPage({
  params,
  searchParams,
}: {
  params: Promise<{ lang: string; clientId: string }>
  searchParams: Promise<RawSearchParams>
}) {
  const { lang, clientId } = await params
  const raw = (await searchParams) ?? {}
  if (Object.hasOwn(raw, 'step')) legacyStepRedirect(lang, clientId, raw)
  const view = typeof raw.view === 'string' ? raw.view : undefined
  const scanId = typeof raw.scanId === 'string' ? raw.scanId : undefined
  if (view === 'roi') {
    return <BrandRoiScreen
      params={Promise.resolve({ lang, clientId })}
      searchParams={Promise.resolve({ scanId })}
    />
  }
  return <BrandHomeScreen
    params={Promise.resolve({ lang, clientId })}
    searchParams={Promise.resolve({ scanId })}
  />
}
