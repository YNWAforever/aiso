import type { RegionCode } from '@/lib/types'

export const SCAN_REGIONS = ['HK', 'TW', 'SG', 'JP', 'KR', 'US', 'UK', 'EU', 'AU', 'CA', 'global'] as const satisfies readonly RegionCode[]

export function readScanRegion(value: unknown): RegionCode | null {
  return SCAN_REGIONS.find(region => region === value) ?? null
}

export function getScanResultId(payload: unknown): string {
  const id = payload && typeof payload === 'object' && 'id' in payload ? payload.id : undefined
  if (typeof id !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) {
    throw new Error('invalid_response')
  }
  return id
}

/** Syntax shared by the form and API; server DNS/redirect checks remain mandatory. */
export function normalizeScanUrl(value: string): string {
  const input = value.trim()
  if (!input) throw new Error('empty_url')
  const hasScheme = /^[a-z][a-z\d+.-]*:/i.test(input)
  const url = new URL(hasScheme ? input : `https://${input}`)
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('invalid_protocol')
  if (url.username || url.password) throw new Error('invalid_credentials')
  const host = url.hostname.replace(/\.$/, '')
  if ((!host.includes('.') && !host.startsWith('[')) || /(^|\.)(localhost|local|internal)$/i.test(host)) {
    throw new Error('invalid_hostname')
  }
  return url.href
}
