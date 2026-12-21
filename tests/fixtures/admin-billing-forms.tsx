import { createRoot } from 'react-dom/client'
import { NextIntlClientProvider } from 'next-intl'
import { PerFixBillingPanel } from '@/components/admin/PerFixBillingPanel'
import { AdminBilling } from '@/components/admin/AdminBilling'
import { ApproverAccessWorkspace } from '@/components/approvals/ApproverAccessWorkspace'
import type { AccessPageDTO } from '@/lib/approvals/access-store'
import en from '@/messages/en.json'
import zh from '@/messages/zh-HK.json'

const roster: AccessPageDTO | null = JSON.parse(document.getElementById('roster')!.textContent!)
const lang = document.documentElement.lang === 'zh-HK' ? 'zh-HK' : 'en'
const { adminBilling, approverAccess, ui } = lang === 'en' ? en : zh
createRoot(document.getElementById('app')!).render(
  <NextIntlClientProvider locale={lang} timeZone="UTC" messages={{ adminBilling, approverAccess, ui }}>
    {roster ? <ApproverAccessWorkspace accountId="fixture" verified initial={roster} />
      : document.body.dataset.accounts ? <AdminBilling administratorId="fixture" /> : <PerFixBillingPanel administratorId="fixture" />}
  </NextIntlClientProvider>,
)
