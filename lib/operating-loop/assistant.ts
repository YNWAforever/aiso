import type { AssistantPanel } from './links'
import { isUuid } from './links'

export type AssistantSurface = 'home' | 'monitor' | 'actions' | 'reports' | 'work'

export interface AssistantContext {
  brandId: string
  surface: AssistantSurface
  workId?: string
  scanId?: string
  reportId?: string
  selectionSummary?: string
}

export type AssistantViewPanel = 'chat' | AssistantPanel

export const ASSISTANT_PANELS: readonly AssistantPanel[] = ['history', 'weekly', 'documents', 'tools']

export function readAssistantPanel(value: unknown): AssistantPanel | undefined {
  return typeof value === 'string' && (ASSISTANT_PANELS as readonly string[]).includes(value)
    ? value as AssistantPanel
    : undefined
}

export function readAssistantViewPanel(value: unknown): AssistantViewPanel {
  return readAssistantPanel(value) ?? 'chat'
}

export type AssistantLocationQuery = Pick<URLSearchParams, 'get' | 'getAll'>

export function assistantSurfaceForPath(pathname: string): AssistantSurface {
  const parts = pathname.split(/[?#]/, 1)[0]!.split('/').filter(Boolean)
  if (parts[1] !== 'dashboard') return 'home'
  if (parts[2] === 'reports') return 'reports'
  const rest = parts.slice(3)
  if (rest[0] === 'monitor') return 'monitor'
  if (rest[0] === 'actions') {
    if (rest[1] && rest[1] !== 'scan' && rest[1] !== 'scans') return 'work'
    return 'actions'
  }
  if (rest[0] === 'reports') return 'reports'
  return 'home'
}

/** Pure context derivation for the dock and full-screen view. Never guesses another brand. */
export function assistantContextFromLocation(
  pathname: string,
  query: AssistantLocationQuery,
): Pick<AssistantContext, 'brandId' | 'surface' | 'workId' | 'scanId' | 'reportId'> | null {
  const parts = pathname.split(/[?#]/, 1)[0]!.split('/').filter(Boolean)
  const surface = assistantSurfaceForPath(pathname)
  const single = (key: string) => query.getAll(key).length === 1 ? query.get(key) : null
  const pathClient = parts[2] && isUuid(parts[2]) ? parts[2].toLowerCase() : undefined
  const queryBrand = single('brand')
  const brandId = pathClient ?? (queryBrand && isUuid(queryBrand) ? queryBrand.toLowerCase() : undefined)
  if (parts[1] !== 'dashboard' || !brandId) return null
  const rest = parts.slice(3)
  let workId: string | undefined
  let scanId: string | undefined
  let reportId: string | undefined
  if (rest[0] === 'actions' && rest[1]) {
    if (rest[1] === 'scans' && rest[2]) scanId = rest[2]
    else if (rest[1] !== 'scan' && isUuid(rest[1])) workId = rest[1].toLowerCase()
  }
  if (rest[0] === 'reports') {
    if (rest[1] === 'combined' || rest[1] === 'monthly' || rest[1] === 'executive') reportId = undefined
    else if (rest[1] && rest[1] !== 'new' && isUuid(rest[1])) reportId = rest[1].toLowerCase()
  }
  const queryScan = single('scanId')
  if (!scanId && queryScan && /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(queryScan)) scanId = queryScan
  return {
    brandId,
    surface,
    ...(workId ? { workId } : {}),
    ...(scanId ? { scanId } : {}),
    ...(reportId ? { reportId } : {}),
  }
}
