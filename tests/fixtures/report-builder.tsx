import { createRoot } from 'react-dom/client'
import { NextIntlClientProvider } from 'next-intl'
import { ReportBuilder } from '@/components/reports/ReportBuilder'
import en from '@/messages/en.json'
import zhHK from '@/messages/zh-HK.json'

const props = JSON.parse(document.getElementById('builder-props')!.textContent!)
createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale={props.lang} messages={props.lang === 'en' ? en : zhHK} timeZone="UTC">
    <ReportBuilder {...props} />
  </NextIntlClientProvider>,
)
