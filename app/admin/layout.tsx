import { SessionRefresh } from '@/components/auth/SessionRefresh'
import { Suspense } from 'react'
import { getTranslations } from 'next-intl/server'
import { AdminNavigation } from '@/components/admin/AdminNavigation'
import { requireAdmin } from '@/lib/auth'

async function navigationLabels(locale: 'en' | 'zh-HK') {
  const translate = await getTranslations({ locale, namespace: 'adminDirectory' })
  return { console: translate('eyebrow'), dashboard: translate('dashboard') }
}

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  await requireAdmin() // Redirects non-admins to /en/dashboard
  const [english, chinese] = await Promise.all([navigationLabels('en'), navigationLabels('zh-HK')])
  return (
    <div className="min-h-screen bg-background text-foreground [overflow-wrap:anywhere]">
      <SessionRefresh />
      <Suspense fallback={<div className="h-15 bg-slate-900" />}>
        <AdminNavigation labels={{ en: english, 'zh-HK': chinese }} />
      </Suspense>
      <main className="mx-auto max-w-6xl px-3 py-6 sm:px-6">{children}</main>
    </div>
  )
}
