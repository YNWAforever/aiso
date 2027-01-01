import { createRoot } from 'react-dom/client'
import { useState } from 'react'
import { NextIntlClientProvider } from 'next-intl'
import { PageReviewPlanner } from '@/components/operating/PageReviewPlanner'
import en from '@/messages/en.json'
import zh from '@/messages/zh-HK.json'
import '@/app/globals.css'

function Fixture() {
  const [client, setClient] = useState('aurora')
  const [session, setSession] = useState(0)
  const [, render] = useState(0)
  const locale = document.documentElement.lang
  const { siteSample } = locale === 'en' ? en : zh
  return (
    <NextIntlClientProvider locale={locale} timeZone="UTC" messages={{ siteSample }}>
      <button onClick={() => setClient(current => current === 'aurora' ? 'other' : 'aurora')}>Switch client</button>
      <button onClick={() => setSession(current => current + 1)}>Renew session</button>
      <button onClick={() => render(current => current + 1)}>Render again</button>
      <PageReviewPlanner key={session} clientId={client} origin="https://catalog.example" />
    </NextIntlClientProvider>
  )
}

createRoot(document.getElementById('root')!).render(<Fixture />)
