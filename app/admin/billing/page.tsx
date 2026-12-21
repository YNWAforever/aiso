import { NextIntlClientProvider } from 'next-intl'
import { getMessages } from 'next-intl/server'
import { requireAdmin } from '@/lib/auth'
import { AdminBilling } from '@/components/admin/AdminBilling'

export default async function BillingPage({ searchParams }: { searchParams: Promise<{ lang?: string }> }) {
  const lang = (await searchParams).lang === 'zh-HK' ? 'zh-HK' : 'en'
  const admin = await requireAdmin(lang)
  const messages = await getMessages({ locale: lang })
  return <NextIntlClientProvider locale={lang} messages={{ adminBilling: messages.adminBilling, ui: messages.ui }} timeZone="UTC">
    <AdminBilling administratorId={admin.id} />
  </NextIntlClientProvider>
}
