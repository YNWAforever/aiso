import { NextIntlClientProvider } from 'next-intl'
import { getMessages, getTranslations } from 'next-intl/server'
import { requireAdmin } from '@/lib/auth'
import { AdminDirectory } from '@/components/admin/AdminDirectory'
import { parseDirectoryQuery, requestsActivation } from '@/lib/admin/directory-schema'
import { isFeatureEnabled } from '@/lib/flags'
import { notFound } from 'next/navigation'
import { Suspense } from 'react'
import { readAdminSchemaHealth } from '@/lib/admin/schema-health'
import { SchemaHealthPanel } from '@/components/admin/SchemaHealthPanel'

async function SchemaStatus() {
  return <SchemaHealthPanel health={await readAdminSchemaHealth()} />
}

function searchParamsFrom(raw: Record<string, string | string[] | undefined>, preserveRepeats: boolean) {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value === 'string') params.append(key, value)
    else if (preserveRepeats && Array.isArray(value)) for (const item of value) params.append(key, item)
  }
  return params
}

export default async function AdminPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireAdmin()
  const activationEnabled = isFeatureEnabled('admin_activation_health')
  const cohortsEnabled = activationEnabled && isFeatureEnabled('admin_activation_cohorts')
  const raw = await searchParams, lang = raw.lang === 'zh-HK' ? 'zh-HK' : 'en'
  const activationRequested = requestsActivation(searchParamsFrom(raw, true))
  const params = searchParamsFrom(raw, activationRequested)
  let query: ReturnType<typeof parseDirectoryQuery>
  try { query = parseDirectoryQuery(params, activationEnabled) } catch { notFound() }
  const messages = await getMessages({ locale: lang })
  const t = await getTranslations({ locale: lang, namespace: 'adminDirectory.schemaHealth' })
  return <NextIntlClientProvider locale={lang} messages={messages} timeZone="UTC"><AdminDirectory key={`${params.toString()}:${lang}:${activationEnabled ? '1' : '0'}:${cohortsEnabled ? '1' : '0'}`} lang={lang} query={query} activationEnabled={activationEnabled} cohortsEnabled={cohortsEnabled}>
    <Suspense fallback={<p role="status">{t('loading')}</p>}><SchemaStatus /></Suspense>
  </AdminDirectory></NextIntlClientProvider>
}
