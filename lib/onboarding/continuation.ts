import { onboardingDomain } from './domain'

const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i

export function workspaceAfterSetup(lang: string, clientId: string, scanId: string | null): string {
  const locale = lang === 'zh-HK' ? 'zh-HK' : 'en'
  if (!UUID.test(clientId)) return `/${locale}/dashboard`
  const query = new URLSearchParams({ step: 'overview' })
  if (scanId && UUID.test(scanId)) query.set('scanId', scanId)
  return `/${locale}/dashboard/${clientId}?${query}`
}

function normalizedDomain(value: string): string | null {
  try {
    return onboardingDomain(value)
  } catch {
    return null
  }
}

export function stepAfterName(initialDomain: string, editedDomain: string, includeScan: boolean): 2 | 3 {
  if (!includeScan) return 2
  const initial = normalizedDomain(initialDomain)
  const edited = normalizedDomain(editedDomain)
  return initial && edited === initial ? 3 : 2
}
