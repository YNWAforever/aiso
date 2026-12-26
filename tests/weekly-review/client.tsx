import { createRoot } from 'react-dom/client'
import { NextIntlClientProvider } from 'next-intl'
import { WeeklyConnection, WeeklyReview } from '@/components/enterprise/WeeklyReview'
import { WeeklyMonitor } from '@/components/enterprise/WeeklyMonitor'
import { WeeklyCustomers } from '@/components/enterprise/WeeklyCustomers'
import { ExecutiveReportBody } from '@/components/enterprise/ExecutiveReportBody'
import en from '@/messages/en.json'
import zh from '@/messages/zh-HK.json'
import '@/app/globals.css'

const lang = document.documentElement.lang
const { clientId, artifactId, hash } = document.body.dataset
createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale={lang} timeZone="Asia/Hong_Kong" messages={{ weeklyReview: (lang === 'en' ? en : zh).weeklyReview }}>
    <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
      {location.pathname.endsWith('/dashboard') ? <WeeklyCustomers /> :
        location.pathname.endsWith('/actions') ? <WeeklyMonitor clientId={clientId!} /> : artifactId && hash ? <>
        <WeeklyReview clientId={clientId!} release={{ artifactId, hash }} />
        <ExecutiveReportBody snapshot={JSON.parse(document.getElementById('snapshot')!.textContent!)}
          visibilityId="weekly-evidence" lang={lang} />
      </> : <WeeklyConnection clientId={clientId!} />}
    </main>
  </NextIntlClientProvider>
)
