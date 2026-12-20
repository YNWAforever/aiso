import { StudioSessionProvider } from '@/components/dashboard/StudioSession'
import { auditStudioStaffOpen, requireStudioBrand } from '@/lib/conversation-studio/secondary'
import { getTranslations } from 'next-intl/server'
import { Suspense } from 'react'
import Link from 'next/link'
import { AssistantPanelNav } from '@/components/operating/AssistantPanelNav'

export default async function AssistantLayout({
  children, params,
}: {
  children: React.ReactNode
  params: Promise<{ lang: string; clientId: string }>
}) {
  const { lang, clientId } = await params
  const { profile, brand, accountId, staff } = await requireStudioBrand(lang, clientId, { allowStaff: true })
  if (staff) await auditStudioStaffOpen({ actorId: profile.id, accountId, clientId })
  const scope = `${accountId}:${clientId}:${profile.id}`
  const t = staff ? await getTranslations('conversationStudio') : null
  return (
    <StudioSessionProvider key={scope} historyScope={scope} clientId={clientId}>
      <div id="aiso-studio">
        {t && (
          <section className="mx-auto max-w-6xl space-y-1 px-4 pt-4">
            <p className="font-semibold">{brand.name}</p>
            <p role="note" className="as-staff-banner">{t('staff.banner')}</p>
            <Link href={`/admin?lang=${lang}&view=brands`} className="inline-flex min-h-11 items-center text-sm underline">{t('staff.backToAdmin')}</Link>
          </section>
        )}
        <Suspense fallback={null}><AssistantPanelNav lang={lang} clientId={clientId} staff={staff} /></Suspense>
        {children}
      </div>
    </StudioSessionProvider>
  )
}
