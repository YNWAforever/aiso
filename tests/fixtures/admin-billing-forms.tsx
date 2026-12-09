import { createRoot } from 'react-dom/client'
import { NextIntlClientProvider } from 'next-intl'
import { PerFixBillingPanel } from '@/components/admin/PerFixBillingPanel'
import { ApproverAccessWorkspace } from '@/components/approvals/ApproverAccessWorkspace'
import type { AccessPageDTO } from '@/lib/approvals/access-store'
import en from '@/messages/en.json'

const roster: AccessPageDTO | null = JSON.parse(document.getElementById('roster')!.textContent!)
createRoot(document.getElementById('app')!).render(
  <NextIntlClientProvider locale="en" timeZone="UTC" messages={{ adminBilling: en.adminBilling, approverAccess: en.approverAccess }}>
    {roster ? <ApproverAccessWorkspace accountId="fixture" verified initial={roster} /> : <PerFixBillingPanel administratorId="fixture" />}
  </NextIntlClientProvider>,
)
