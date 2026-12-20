import { StudioShell } from '@/components/dashboard/StudioShell'
import { StudioSessionProvider } from '@/components/dashboard/StudioSession'
import { isGuidedOperatingLoopEnabled, isSmeCopilotUiEnabled } from '@/lib/flags'
import { auditStudioStaffOpen, requireStudioBrand } from '@/lib/conversation-studio/secondary'
import { listOwnedBrands } from '@/lib/workspace/list-owned-brands'
import { resolveCommercialEntitlement } from '@/lib/tier'
import Link from 'next/link'
import { getTranslations } from 'next-intl/server'

export default async function StudioLayout({ children, params }: { children: React.ReactNode; params: Promise<{ lang: string; clientId: string }> }) {
  const { lang, clientId } = await params
  const { profile, brand, accountId, staff } = await requireStudioBrand(lang, clientId, { allowStaff: true })
  // Staff view (R3, only under a live grant): the switcher lists only this brand,
  // threads are saved in the client account, and the open is recorded in its
  // audit before anything renders.
  if (staff) await auditStudioStaffOpen({ actorId: profile.id, accountId, clientId })
  let brands = null
  if (!staff) try { brands = await listOwnedBrands(profile.account_id) } catch { /* Current owned brand is still usable. */ }
  // Approved SME copilot IA: Chat is a dashboard destination, so the Studio-owned
  // rail is not rendered. The dashboard chrome (one sidebar + one top bar) already
  // surrounds this layout; #aiso-studio keeps the Studio token scope without the
  // full-bleed `.as-shell` grid. Staff view keeps its rail for the R3 banner.
  const smeCopilot = !staff && isSmeCopilotUiEnabled({ clientId, accountId })
  const guided = isGuidedOperatingLoopEnabled({ clientId, accountId })
  const t = guided && staff ? await getTranslations('conversationStudio') : null
  const base = `/${lang}/dashboard/${clientId}/studio`
  const content = guided && staff && t
    ? <div id="aiso-studio">
      <section className="mx-auto max-w-6xl space-y-2 px-4 pt-4">
        <p className="font-semibold">{brand.name}</p>
        <p role="note" className="as-staff-banner">{t('staff.banner')}</p>
        <nav aria-label={t('sidebarLabel')} className="flex flex-wrap gap-1">
          {[
            { path: '', label: t('title') },
            { path: '/overview', label: t('nav.overview') },
            { path: '/threads', label: t('threadsTitle') },
            { path: '/weekly', label: t('nav.weekly') },
          ].map(item => <Link key={item.path} href={`${base}${item.path}`} className="inline-flex min-h-11 items-center rounded-lg px-3 text-sm underline">{item.label}</Link>)}
        </nav>
      </section>
      {children}
    </div>
    : smeCopilot
    ? <div id="aiso-studio">{children}</div>
    : <StudioShell clientId={clientId} brandName={brand.name} brands={brands} features={resolveCommercialEntitlement(profile.accounts).features} admin={Boolean(profile.is_admin)} staff={staff}>{children}</StudioShell>
  const scope = `${accountId}:${clientId}:${profile.id}`
  return <StudioSessionProvider key={scope} historyScope={scope} clientId={clientId}>{content}</StudioSessionProvider>
}
